"""Cliente HTTP do worker para a API de operação do Flow (só biblioteca padrão).

Pedir tarefa, sinal (heartbeat), resultado e as rotas da busca com IA (M6). Qualquer falha de rede, 401, 5xx ou
resposta inesperada vira `FlowIndisponivel`; a mensagem nunca leva o token nem o texto da exceção.
"""
import json
import re
import shutil
import urllib.error
import urllib.request

TIMEOUT_S = 30
# a espera longa do atendente responde em até 25 s; o prazo da chamada passa disso
TIMEOUT_DA_ESPERA_S = 35


class FlowIndisponivel(Exception):
    """Transitório: tente de novo depois."""


class ResultadoRecusado(Exception):
    """Definitivo: o Flow recusou o corpo (4xx); reenviar não adianta."""


class ArquivoRecusado(ResultadoRecusado):
    """O Flow recusou o arquivo por tamanho ou espaço (413): reenviar não adianta."""


class IdeiaFechada(Exception):
    """A ideia da sessão ao vivo foi fechada no Flow (409): o atendente encerra a sessão dela."""


class TurnoObsoleto(Exception):
    """O turno não é mais deste worker (encerrado, vencido ou de outro): pare a execução."""


TRANSITORIOS = (401, 408, 429)
# tela aprovada no Estúdio (E10): 250 mil caracteres no Flow, até 4 bytes cada em UTF-8
LIMITE_DA_TELA = 1_000_000
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
# o worker sabe rodar turnos do planejador e do crítico; worker antigo não declara e não os recebe
CAPACIDADES = "planejamento,estudio"
# o worker reservado para a conversa do Estúdio (`FABRICA_SO_ESTUDIO=1`): o Flow só lhe dá o turno da conversa
CAPACIDADES_SO_ESTUDIO = "estudio,so-estudio"


def _transporte_urllib(metodo, url, headers, corpo, timeout=None):
    req = urllib.request.Request(url, data=corpo, headers=dict(headers), method=metodo)
    try:
        with urllib.request.urlopen(req, timeout=timeout or TIMEOUT_S) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read()


def _baixar_urllib(url, headers, destino, timeout=300):
    req = urllib.request.Request(url, headers=dict(headers), method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r, open(destino, "wb") as f:
            shutil.copyfileobj(r, f, 1024 * 1024)
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def tamanho_do_corpo(corpo: dict) -> int:
    """Os bytes que uma rota do atendente manda (JSON em UTF-8, sem escapar acentos): o limite do Flow é sobre eles."""
    return len(_json_da_sessao(corpo))


def _json_da_sessao(corpo: dict) -> bytes:
    return json.dumps(corpo, ensure_ascii=False).encode("utf-8")


class ClienteFlow:
    def __init__(
        self, base_url: str, token: str, transporte=None, baixar=None, vaga: int | None = None,
        isolamento: str | None = None, so_estudio: bool = False,
    ):
        """`vaga`: o token é o do aparelho e este worker é a vaga dele (`<token>.<vaga>`). `isolamento`: `caixa`
        avisa o Flow de que o login das contas é do aparelho (vários workers usam a mesma conta)."""
        self.base = base_url.rstrip("/")
        self._token = f"{token}.{vaga}" if vaga else token
        self._isolamento = isolamento
        self._so_estudio = so_estudio
        self._transporte = transporte or _transporte_urllib
        self._baixar = baixar or _baixar_urllib

    def _post(
        self, caminho: str, corpo: dict | None, aceitos: tuple[int, ...], recusa_definitiva: bool = False,
        extras: dict | None = None, timeout: float | None = None, utf8: bool = False,
    ) -> tuple[int, dict]:
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json", **(extras or {})}
        dados = None
        if corpo is not None:
            headers["Content-Type"] = "application/json"
            dados = _json_da_sessao(corpo) if utf8 else json.dumps(corpo).encode()
        try:
            if timeout is None:
                status, _, bruto = self._transporte("POST", self.base + caminho, headers, dados)
            else:
                status, _, bruto = self._transporte("POST", self.base + caminho, headers, dados, timeout=timeout)
        except Exception as erro:  # noqa: BLE001 - rede: só o nome da classe sai daqui
            raise FlowIndisponivel(f"POST {caminho}: {type(erro).__name__}") from None
        if status not in aceitos:
            if recusa_definitiva and 400 <= status < 500 and status not in TRANSITORIOS:
                raise ResultadoRecusado(f"POST {caminho}: HTTP {status}")
            raise FlowIndisponivel(f"POST {caminho}: HTTP {status}")
        try:
            resposta = json.loads(bruto or b"{}")
        except ValueError:
            raise FlowIndisponivel(f"POST {caminho}: resposta não é JSON") from None
        if not isinstance(resposta, dict):
            raise FlowIndisponivel(f"POST {caminho}: resposta inesperada")
        return status, resposta

    def _post_da_sessao(self, caminho: str, corpo: dict, extras: dict | None = None, timeout=None) -> dict:
        """Rotas do atendente: 409 é a ideia fechada (`IdeiaFechada`); o resto segue as regras do `_post`."""
        status, resposta = self._post(caminho, corpo, (200, 409), extras=extras, timeout=timeout, utf8=True)
        if status == 409:
            raise IdeiaFechada(f"POST {caminho}: ideia fechada")
        return resposta

    def proximas_da_sessao(self, abertas: list[str], contas: str | None = None, esperando: list[str] | None = None,
                           inicio: bool = False) -> dict:
        """Espera longa (até 25 s no Flow): `{mensagens, fechar, parar}` das ideias com sessão ao vivo. `abertas` são
        as ideias com processo aberto aqui; `contas`, as contas com login conferido; `esperando`, as que esperam vaga
        (a tela mostra "Na fila do parceiro"); `inicio`, a primeira chamada depois de subir (o Flow devolve o que foi
        entregue e não respondido)."""
        extras = {"X-Fabrica-Contas": contas} if contas is not None else None
        corpo: dict = {"abertas": list(abertas)}
        if esperando:
            corpo["esperando"] = list(esperando)
        if inicio:
            corpo["inicio"] = True
        return self._post_da_sessao("/api/estudio/atendente/proximas", corpo, extras, timeout=TIMEOUT_DA_ESPERA_S)

    def eventos_da_sessao(self, ideia_id: str, eventos: list[dict]) -> bool:
        """Manda os eventos da sessão para a tela ao vivo; devolve `parar` (o dono apertou Parar)."""
        resposta = self._post_da_sessao("/api/estudio/atendente/eventos", {"ideiaId": ideia_id, "eventos": eventos})
        return bool(resposta.get("parar"))

    def ferramenta_da_sessao(self, ideia_id: str, nome: str, entrada: dict) -> dict:
        """Uma chamada de ferramenta do agente: `{resultado}` ou `{erro}`."""
        return self._post_da_sessao(
            "/api/estudio/atendente/ferramentas", {"ideiaId": ideia_id, "nome": nome, "entrada": entrada}
        )

    def fechar_resposta(self, ideia_id: str, envio: dict) -> dict:
        """Fecha a resposta: `envio` leva texto, sessaoClaude, conta, modelo e, se houver, custoUsd, tokens, erro.
        Devolve `{mensagemId, continuar}`."""
        return self._post_da_sessao("/api/estudio/atendente/fechar", {"ideiaId": ideia_id, **envio})

    def enviar_captura(
        self, turno_id: str, captura_id: str, tela: str, png: bytes, papel: str = "implementada",
        indice: int | None = None,
    ) -> None:
        """Uma captura do teste no navegador (M5b), antes do resultado do turno. `papel` `aprovada` ou `diferenca`
        (E20) é uma imagem da comparação visual da rota `indice`."""
        caminho = f"/api/fabrica/operacao/turnos/{turno_id}/capturas?id={captura_id}&tela={tela}"
        if papel != "implementada":
            caminho += f"&papel={papel}&indice={int(indice or 0)}"
        headers = {
            "Authorization": f"Bearer {self._token}",
            "Accept": "application/json",
            "Content-Type": "image/png",
            "Content-Length": str(len(png)),
        }
        try:
            status, _, _ = self._transporte("POST", self.base + caminho, headers, png)
        except Exception as erro:  # noqa: BLE001 - rede: só o nome da classe
            raise FlowIndisponivel(f"POST captura: {type(erro).__name__}") from None
        if status == 413:
            raise ArquivoRecusado("POST captura: HTTP 413")
        if status not in (200, 201):
            raise FlowIndisponivel(f"POST captura: HTTP {status}")

    def pedir_tarefa(
        self, toolkit: str | None = None, teste: str | None = None, contas: str | None = None,
        login_vencido: str | None = None,
    ) -> dict | None:
        """`toolkit`: o que o worker conferiu (`ok` ou perfis com ferramenta faltando); None não manda.
        `teste`: a capacidade do teste no navegador (`teste=dono/repo;...`), se configurado.
        `contas`: as contas com login de assinatura conferido (P3), separadas por vírgula; None não manda.
        `login_vencido`: as contas cujo login venceu numa tarefa; vazio ou None não manda."""
        if self._so_estudio:
            extras = {"X-Fabrica-Capacidades": CAPACIDADES_SO_ESTUDIO}
        else:
            extras = {"X-Fabrica-Capacidades": CAPACIDADES + (f",{teste}" if teste else "")}
        if toolkit is not None:
            extras["X-Fabrica-Toolkit"] = toolkit
        if contas is not None:
            extras["X-Fabrica-Contas"] = contas
        if login_vencido:
            extras["X-Fabrica-Login-Vencido"] = login_vencido
        if self._isolamento:
            extras["X-Fabrica-Isolamento"] = self._isolamento
        _, r = self._post("/api/fabrica/operacao/tarefas", None, (200,), extras=extras)
        tarefa = r.get("tarefa")
        return tarefa if isinstance(tarefa, dict) else None

    def tela_da_execucao(self, execucao_id: str, versao_id: str) -> str:
        """O HTML de uma tela aprovada no Estúdio para a etapa de código (E10). É conteúdo de fora: o worker só o
        grava em `.fabrica-telas/`. Qualquer falha (rede, status, limite, não UTF-8) vira `FlowIndisponivel`."""
        if not _UUID.match(versao_id or ""):
            raise FlowIndisponivel("GET tela: id fora do formato")
        caminho = f"/api/fabrica/operacao/execucoes/{execucao_id}/telas/{versao_id}"
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "text/html"}
        try:
            status, _, bruto = self._transporte("GET", self.base + caminho, headers, None)
        except Exception as erro:  # noqa: BLE001 - rede: só o nome da classe
            raise FlowIndisponivel(f"GET tela: {type(erro).__name__}") from None
        if status != 200:
            raise FlowIndisponivel(f"GET tela: HTTP {status}")
        if not isinstance(bruto, bytes) or len(bruto) > LIMITE_DA_TELA:
            raise FlowIndisponivel("GET tela: passou do limite")
        try:
            return bruto.decode("utf-8")
        except UnicodeDecodeError:
            raise FlowIndisponivel("GET tela: não é UTF-8") from None

    def sinal(self, execucao_id: str, geracao: int) -> str:
        status, _ = self._post(
            f"/api/fabrica/operacao/execucoes/{execucao_id}/sinal", {"geracao": geracao}, (200, 409)
        )
        return "renovado" if status == 200 else "obsoleto"

    def enviar_resultado(self, execucao_id: str, envio: dict) -> str:
        _, r = self._post(
            f"/api/fabrica/operacao/execucoes/{execucao_id}/resultado", envio, (200, 409), recusa_definitiva=True
        )
        resultado = r.get("resultado")
        if resultado not in ("aplicado", "repetido", "conflito", "obsoleto"):
            raise FlowIndisponivel("resultado inesperado")
        return resultado

    # ------------------------------------------------------------ busca com IA (M6)

    def _chamar(self, metodo: str, caminho: str, corpo: dict | None = None) -> tuple[int, object]:
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}
        dados = None
        if corpo is not None:
            headers["Content-Type"] = "application/json"
            dados = json.dumps(corpo, ensure_ascii=False).encode()
        try:
            status, _, bruto = self._transporte(metodo, self.base + caminho, headers, dados)
        except Exception as erro:  # noqa: BLE001 - rede: só o nome da classe
            raise FlowIndisponivel(f"{metodo} {caminho}: {type(erro).__name__}") from None
        try:
            return status, json.loads(bruto or b"{}")
        except ValueError:
            return status, None

    def buscar_busca(self) -> dict | None:
        status, r = self._chamar("GET", "/api/fabrica/buscas")
        if status != 200 or not isinstance(r, dict):
            raise FlowIndisponivel(f"GET buscas: HTTP {status}")
        b = r.get("busca")
        return b if isinstance(b, dict) else None

    def textos_da_busca(self, busca_id: str, ids: list[str]) -> list[dict]:
        status, r = self._chamar("GET", f"/api/fabrica/buscas/{busca_id}/demandas?ids=" + ",".join(ids))
        if status != 200 or not isinstance(r, dict) or not isinstance(r.get("demandas"), list):
            raise FlowIndisponivel(f"GET textos da busca: HTTP {status}")
        return [
            {"id": d["id"], "titulo": d["titulo"], "texto": d["texto"]}
            for d in r["demandas"]
            if isinstance(d, dict) and all(isinstance(d.get(k), str) for k in ("id", "titulo", "texto"))
        ]

    def responder_busca(self, busca_id: str, corpo: dict) -> str:
        """`aplicado` (201), `repetido` (200), `recusado` (409/422) ou `encerrada` (404/410)."""
        status, _ = self._chamar("POST", f"/api/fabrica/buscas/{busca_id}/respostas", corpo)
        por_status = {201: "aplicado", 200: "repetido", 409: "recusado", 422: "recusado", 404: "encerrada", 410: "encerrada"}
        if status not in por_status:
            raise FlowIndisponivel(f"POST resposta da busca: HTTP {status}")
        return por_status[status]

    # ------------------------------------------------------------ consertos de publicação (M6)

    def pegar_conserto(self) -> dict | None:
        status, r = self._chamar("POST", "/api/fabrica/operacao/consertos")
        if status != 200 or not isinstance(r, dict):
            raise FlowIndisponivel(f"POST consertos: HTTP {status}")
        c = r.get("conserto")
        return c if isinstance(c, dict) else None

    def enviar_conserto(self, conserto_id: str, resultado: dict) -> None:
        """`{estado: com_pr|desistiu, prUrl, motivo}`. 4xx é definitivo: reenviar não adianta."""
        status, _ = self._chamar("POST", f"/api/fabrica/operacao/consertos/{conserto_id}/resultado", resultado)
        if status == 200:
            return
        if 400 <= status < 500 and status not in TRANSITORIOS:
            raise ResultadoRecusado(f"POST resultado do conserto: HTTP {status}")
        raise FlowIndisponivel(f"POST resultado do conserto: HTTP {status}")

    # ------------------------------------------------------------ rodada da noite

    def enviar_rodada(self, envio: dict) -> dict:
        """`{repo, sha, codigo, comando, saida}` da suíte inteira sobre o main. Devolve `{resultado, demandaId}`."""
        status, r = self._chamar("POST", "/api/fabrica/operacao/rodadas", envio)
        if status == 200 and isinstance(r, dict):
            return r
        if 400 <= status < 500 and status not in TRANSITORIOS:
            raise ResultadoRecusado(f"POST rodada da noite: HTTP {status}")
        raise FlowIndisponivel(f"POST rodada da noite: HTTP {status}")

    def rodadas_vermelhas(self) -> list[dict]:
        """`[{repo, sha}]`: os repositórios cuja última rodada ficou vermelha e o commit que falhou."""
        status, r = self._chamar("GET", "/api/fabrica/operacao/rodadas")
        if status == 200 and isinstance(r, dict) and isinstance(r.get("vermelhas"), list):
            return [v for v in r["vermelhas"] if isinstance(v, dict) and isinstance(v.get("repo"), str)]
        raise FlowIndisponivel(f"GET rodadas vermelhas: HTTP {status}")

    # ------------------------------------------------------------ conhecimento (K2)

    def pegar_tarefa_de_conhecimento(self, tipos: list[str]) -> dict | None:
        """A tarefa mais antiga dos tipos pedidos. 404: módulo `conhecimento` desligado (nada a fazer)."""
        status, r = self._chamar("POST", "/api/conhecimento/worker/tarefas", {"tipos": list(tipos)})
        if status == 404:
            return None
        if status != 200 or not isinstance(r, dict):
            raise FlowIndisponivel(f"POST tarefas de conhecimento: HTTP {status}")
        t = r.get("tarefa")
        return t if isinstance(t, dict) else None

    def baixar_original(self, tarefa_id: str, destino: str) -> None:
        """Grava o original em `destino` aos pedaços (até 200 MB não cabem na memória)."""
        caminho = f"/api/conhecimento/worker/tarefas/{tarefa_id}/original"
        headers = {"Authorization": f"Bearer {self._token}"}
        try:
            status = self._baixar(self.base + caminho, headers, destino)
        except Exception as erro:  # noqa: BLE001 - rede: só o nome da classe
            raise FlowIndisponivel(f"GET original: {type(erro).__name__}") from None
        if status != 200:
            raise FlowIndisponivel(f"GET original: HTTP {status}")

    def enviar_resultado_de_conhecimento(self, tarefa_id: str, corpo: dict) -> str:
        """`aplicado`/`repetido` (200), `obsoleto` (409) ou `encerrada` (404); 4xx de corpo é definitivo."""
        status, r = self._chamar("POST", f"/api/conhecimento/worker/tarefas/{tarefa_id}/resultado", corpo)
        if status == 200 and isinstance(r, dict) and r.get("resultado") in ("aplicado", "repetido"):
            return r["resultado"]
        if status == 409:
            return "obsoleto"
        if status == 404:
            return "encerrada"
        if status in (400, 413, 415, 422):
            raise ResultadoRecusado(f"POST resultado de conhecimento: HTTP {status}")
        raise FlowIndisponivel(f"POST resultado de conhecimento: HTTP {status}")

    # ------------------------------------------------------------ ferramentas do Estúdio (E5)

    def usar_ferramenta(self, turno_id: str, pedido: dict) -> dict:
        """Executa no Flow um pedido de ferramenta do parceiro. 200: o resultado; 403/429 (e pedido fora
        do contrato, 413/422): `{"negado": erro}` para o agente; 409: `TurnoObsoleto`; outro: indisponível."""
        status, r = self._chamar("POST", f"/api/estudio/worker/turnos/{turno_id}/ferramentas", pedido)
        if status == 200 and isinstance(r, dict):
            return r
        if status in (403, 413, 422, 429):
            erro = r.get("erro") if isinstance(r, dict) else None
            return {"negado": erro if isinstance(erro, str) and erro else f"HTTP {status}"}
        if status == 409:
            raise TurnoObsoleto("POST ferramenta: o turno não é mais deste worker")
        raise FlowIndisponivel(f"POST ferramenta: HTTP {status}")

    def confirmar_leitura(self, turno_id: str, projeto_id: str, caminhos: list[str], ms: int | None = None) -> list[str]:
        """Conta ao Flow os caminhos lidos de fato de um projeto autorizado; devolve as refs citáveis. `ms`: quanto
        a leitura levou no worker (E21; o Flow limita). 403/413/422: nenhuma; 409: `TurnoObsoleto`; outro:
        indisponível."""
        corpo = {"leitura": {"projetoId": projeto_id, "caminhos": list(caminhos)}}
        if ms is not None:
            corpo["leitura"]["ms"] = ms
        status, r = self._chamar("POST", f"/api/estudio/worker/turnos/{turno_id}/ferramentas", corpo)
        if status == 200 and isinstance(r, dict) and isinstance(r.get("refs"), list):
            return [x for x in r["refs"] if isinstance(x, str)]
        if status in (403, 413, 422):
            return []
        if status == 409:
            raise TurnoObsoleto("POST leitura: o turno não é mais deste worker")
        raise FlowIndisponivel(f"POST leitura: HTTP {status}")
