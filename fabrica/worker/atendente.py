#!/usr/bin/env python3
"""Atendente do Estúdio (sessão ao vivo): um processo do Claude vivo por ideia, na oficina, fora da fila da Fábrica.

O laço faz espera longa em `proximas` (até 25 s no Flow) e recebe as mensagens do dono das ideias com sessão ao vivo.
A primeira mensagem de uma ideia sem processo vem com `abrir` (conta, modelo, sessão a retomar, web e o pacote): o
atendente grava o pacote como `_ESTUDIO_TURNO.json` e abre na caixa

    claude --input-format stream-json --output-format stream-json --verbose --include-partial-messages ...

com o prompt `parceiro-sessao.md`, isolado (sem configuração nem MCP do repositório ou da conta), sem shell, com
escrita só em `./saida/**` (quando "diagramas_e_telas" está liberada), a web e o navegador só com a ideia liberada, e
o MCP `flow-estudio`. Cada mensagem seguinte é escrita na entrada do mesmo processo. O pacote já traz as mensagens
entregues junto da abertura: só a mais nova vai como mensagem (as outras não se repetem).

A saída do Claude vira eventos da tela ao vivo (texto, passos, estado), mandados em lote a cada 500 ms; o evento
`result` fecha a resposta no Flow com a sessão, o custo e os tokens. Com `continuar`, o atendente manda o texto fixo
de seguir. Parar interrompe o passo (`control_request interrupt`) sem fechar a sessão.

Ferramentas: o MCP `flow-estudio` roda dentro da caixa, sem token, e só fala com o socket desta sessão
(`<raiz>/estudio/<ideia>/ferramentas.sock`, montado em `/run/estudio/ferramentas.sock`). Do lado de cá, cada linha vira
uma chamada ao Flow com o token do atendente; `gravar_tela` e `gravar_diagrama` levam o HTML lido aqui, da pasta
`saida/` da sessão (montada em `/run/estudio/saida`), com os limites do desenho. Nada além de `/run/estudio/` é
montado na caixa.

Falhas: o processo que cai no meio de uma resposta é reaberto com `--resume` uma vez, com "Continue de onde parou.";
se cair de novo, a resposta fecha com erro. Login vencido fecha a resposta com a conta. Ideia fechada no Flow (409)
encerra a sessão sem gravar nada. SIGTERM fecha as respostas em curso com o texto parcial e encerra os processos.
"""
import collections
import dataclasses
import json
import os
import pathlib
import re
import signal
import socket
import subprocess
import sys
import threading
import time

import adaptador_claude as ad
import config as config_
import estudio
import flow as flow_
import mcp_estudio
import workspace as workspace_

TEXTO_DO_CONTINUE = "Continue de onde parou, seguindo a autonomia da ideia."
TEXTO_DA_RETOMADA = "Continue de onde parou."
INTERVALO_DOS_EVENTOS_S = 0.5
PROMPT = pathlib.Path(__file__).resolve().parent / "prompts" / "parceiro-sessao.md"
MCP = pathlib.Path(__file__).resolve().parent / "mcp_estudio.py"
SERVIDOR = "flow-estudio"
# o que a caixa da sessão enxerga do atendente (só em /run/estudio/, conferido por `AgenteEmCaixa._prefixo`)
NA_CAIXA = "/run/estudio"
SOCKET_NA_CAIXA = f"{NA_CAIXA}/ferramentas.sock"
SAIDA_NA_CAIXA = f"{NA_CAIXA}/saida"
PACOTE_NA_CAIXA = f"{NA_CAIXA}/{estudio.ARQUIVO_DO_PACOTE}"
MCP_NA_CAIXA = f"{NA_CAIXA}/mcp_estudio.py"
PYTHON_NA_CAIXA = "/usr/bin/python3"
# o CLI sem login válido: token vencido ("Failed to authenticate") ou sem login nenhum ("Not logged in")
LOGIN_VENCIDO = ("Failed to authenticate", "Not logged in", "Please run /login", "OAuth token has expired")


def _sem_login(texto: str) -> bool:
    return any(m in texto for m in LOGIN_VENCIDO)
# limites do Flow (atendente-service.ts): texto da resposta e corpo dos eventos
MAX_TEXTO = 20_000
MAX_EVENTOS_POR_LOTE = 200
MAX_TRECHO_POR_LOTE = 16_000
MAX_ROTULO = 120
# a linha que o MCP manda pelo socket só leva texto e o caminho do arquivo
MAX_LINHA_DO_SOCKET = 1024 * 1024
CONFERIR_CONTAS_S = 600
ESPERA_DO_FIM_S = 5
TENTATIVAS_DO_FECHAR = 3
_SESSAO = re.compile(r"^[A-Za-z0-9-]{1,200}$")
_ARQUIVO = {"gravar_tela": re.compile(r"^saida/telas/[a-z0-9-]{1,60}\.html$"),
            "gravar_diagrama": re.compile(r"^saida/diagramas/[a-z0-9-]{1,60}\.html$")}
_LIMITE_DO_ARQUIVO = {"gravar_tela": estudio.LIMITE_DO_DESENHO, "gravar_diagrama": estudio.LIMITE_DO_DIAGRAMA}
ROTULOS_DO_FLOW = {
    "propor_decisao": "Propondo uma decisão", "abrir_pendencia": "Abrindo uma pendência",
    "registrar_material": "Registrando um material", "perguntar": "Preparando uma pergunta",
    "gravar_tela": "Publicando a tela no Canvas", "gravar_diagrama": "Publicando o diagrama",
    "ler_material": "Lendo o material do pacote", "conhecimento": "Consultando o conhecimento",
    "demandas_parecidas": "Buscando demandas parecidas", "ler_projeto": "Lendo o projeto",
    "chamar_especialista": "Chamando um especialista",
}


def _log(texto: str) -> None:
    print(f"atendente: {texto}", file=sys.stderr, flush=True)


def _curto(texto: str, n: int = MAX_ROTULO) -> str:
    texto = " ".join(str(texto).split())
    return texto if len(texto) <= n else texto[: n - 1] + "…"


def _nome_do_arquivo(caminho) -> str:
    return pathlib.PurePosixPath(str(caminho or "")).name or "um arquivo"


# ferramentas internas do CLI (carregar as ferramentas do MCP, lista de tarefas): não são passos para o dono
INTERNAS = ("ToolSearch", "TodoWrite")


def rotulo_do_passo(nome: str, entrada) -> tuple[str, bool]:
    """O rótulo legível de uma ferramenta do Claude e se ela é do Flow (o Flow grava o passo dela sozinho)."""
    entrada = entrada if isinstance(entrada, dict) else {}
    prefixo = f"mcp__{SERVIDOR}__"
    if nome.startswith(prefixo):
        ferramenta = nome[len(prefixo):]
        rotulo = ROTULOS_DO_FLOW.get(ferramenta, "Usando uma ferramenta do Flow")
        if ferramenta == "gravar_tela" and entrada.get("nome"):
            rotulo = f"Publicando a tela {entrada['nome']} no Canvas"
        return _curto(rotulo), True
    caminho = entrada.get("file_path") or entrada.get("path") or ""
    if nome in ("Write", "Edit"):
        partes = pathlib.PurePosixPath(str(caminho)).parts
        alvo = pathlib.PurePosixPath(str(caminho)).stem
        if "telas" in partes:
            return _curto(f"Desenhando a tela {alvo}"), False
        if "diagramas" in partes:
            return _curto(f"Desenhando o diagrama {alvo}"), False
        return _curto(f"Escrevendo {_nome_do_arquivo(caminho)}"), False
    if nome == "Read":
        return _curto(f"Lendo {_nome_do_arquivo(caminho)}"), False
    if nome in ("Glob", "Grep"):
        return "Procurando nos arquivos", False
    if nome == "WebSearch":
        return _curto(f"Pesquisando na web: {entrada.get('query') or ''}".rstrip(": ")), False
    if nome == "WebFetch":
        return "Lendo uma página da web", False
    if nome.startswith("mcp__") and "__browser_" in nome:
        return "Usando o navegador", False
    return _curto(f"Usando {nome}"), False


def ler_arquivo_da_saida(pasta: pathlib.Path, arquivo: str, limite: int) -> str | dict:
    """O HTML de `saida/` da sessão (`arquivo` relativo à pasta da ideia), com os limites do desenho: sem atalho em
    nenhuma parte do caminho, 0 < tamanho ≤ limite, UTF-8. Fora deles, `{"erro": ...}` para o agente corrigir."""
    raiz = (pasta / "saida").resolve()
    alvo = pasta / arquivo
    try:
        if (pasta / "saida").is_symlink() or alvo.is_symlink() or not alvo.is_file():
            return {"erro": f"não achei {arquivo}: grave o arquivo antes de publicar"}
        if raiz not in alvo.resolve().parents or any(
            p.is_symlink() for p in alvo.parents if raiz in p.resolve().parents
        ):
            return {"erro": f"{arquivo} está fora de saida/"}
        tamanho = alvo.lstat().st_size  # antes de ler: o agente não decide quanto o atendente carrega
        if tamanho == 0 or tamanho > limite:
            return {"erro": f"{arquivo} está vazio ou passou de {limite} caracteres"}
        html = alvo.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        return {"erro": f"{arquivo} não está em UTF-8"}
    except OSError:
        return {"erro": f"não consegui ler {arquivo}"}
    if len(html) > limite:
        return {"erro": f"{arquivo} passou de {limite} caracteres"}
    return html


def _arquivo_normalizado(valor) -> str | None:
    if not isinstance(valor, str):
        return None
    valor = valor.strip()
    for prefixo in (f"{NA_CAIXA}/", "./"):
        if valor.startswith(prefixo):
            valor = valor[len(prefixo):]
    return valor


@dataclasses.dataclass
class Caminhos:
    """Onde a sessão encontra as coisas: no aparelho (sem caixa, desenvolvimento e testes) ou dentro da caixa."""
    socket: str
    mcp: str
    python: str
    saida_extra: str | None  # a saída montada fora da pasta da sessão (só na caixa)


def montar_comando(binario: str, modelo: str, abertura: dict, caminhos: Caminhos, sessao: str | None = None,
                   mcp_do_navegador: str | None = None) -> list[str]:
    """O comando do Claude da sessão: entrada e saída em stream-json, isolado, sem shell, escrita só em `saida/`
    quando os desenhos estão liberados, a web e o navegador só com a ideia liberada, e o MCP `flow-estudio`."""
    opcoes = estudio.opcoes_do_agente({"ferramentas": {"web": bool(abertura.get("web"))}}, mcp_do_navegador)
    servidores = {}
    if opcoes.get("mcp_config"):
        servidores.update(json.loads(opcoes["mcp_config"]).get("mcpServers") or {})
    servidores[SERVIDOR] = {
        "command": caminhos.python, "args": ["-I", "-B", caminhos.mcp],
        "env": {"FLOW_ESTUDIO_SOCKET": caminhos.socket},
    }
    desenhos = estudio.desenhos_liberados(abertura.get("pacote") or {})
    escrita: tuple[str, ...] = ("Read", "Glob", "Grep")
    extras: list[str] = []
    if desenhos:
        escrita = estudio.FERRAMENTAS_DOS_DESENHOS
        if caminhos.saida_extra:
            # `./saida` é um atalho para a pasta montada: a regra vale também pelo caminho real
            escrita = (*escrita, f"Write(/{caminhos.saida_extra}/**)", f"Edit(/{caminhos.saida_extra}/**)")
            extras = ["--add-dir", caminhos.saida_extra]
    permitir = (*opcoes.get("permitir", ()), *(f"mcp__{SERVIDOR}__{n}" for n in mcp_estudio.FERRAMENTAS))
    base = ad.montar_comando(
        binario, "", modelo, "escrita", sessao=sessao, bloquear=opcoes.get("bloquear", ()), isolar=True,
        permitir=permitir, mcp_config=json.dumps({"mcpServers": servidores}), escrita_permitida=escrita,
    )
    # sem `-p <pedido>`: as mensagens vêm pela entrada; o resto (modelo, saída, isolamento, permissões) é o mesmo
    return [binario, "--input-format", "stream-json", "--include-partial-messages",
            "--append-system-prompt", PROMPT.read_text(encoding="utf-8"), *extras, *base[3:]]


class ServidorDeFerramentas:
    """O socket Unix da sessão: uma linha `{"nome", "entrada"}` por conexão, uma linha de resposta."""

    def __init__(self, caminho: pathlib.Path, tratar):
        self.caminho = caminho
        self.tratar = tratar
        try:
            caminho.unlink()
        except FileNotFoundError:
            pass
        self._socket = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self._socket.bind(str(caminho))
        # o usuário da caixa é outro: o socket fica aberto a ele (a pasta do atendente é fechada aos outros do aparelho)
        os.chmod(caminho, 0o666)
        self._socket.listen(8)
        threading.Thread(target=self._aceitar, daemon=True).start()

    def _aceitar(self) -> None:
        while True:
            try:
                conexao, _ = self._socket.accept()
            except OSError:
                return
            threading.Thread(target=self._atender, args=(conexao,), daemon=True).start()

    def _atender(self, conexao) -> None:
        with conexao:
            try:
                conexao.settimeout(30)
                dados = b""
                while not dados.endswith(b"\n") and len(dados) <= MAX_LINHA_DO_SOCKET:
                    pedaco = conexao.recv(65536)
                    if not pedaco:
                        break
                    dados += pedaco
                if len(dados) > MAX_LINHA_DO_SOCKET:
                    resposta = {"erro": "pedido grande demais"}
                else:
                    try:
                        pedido = json.loads(dados.decode("utf-8"))
                    except (ValueError, UnicodeDecodeError):
                        pedido = None
                    if not isinstance(pedido, dict) or not isinstance(pedido.get("nome"), str):
                        resposta = {"erro": "pedido inválido"}
                    else:
                        conexao.settimeout(None)
                        resposta = self.tratar(pedido["nome"], pedido.get("entrada"))
                conexao.sendall((json.dumps(resposta, ensure_ascii=False) + "\n").encode("utf-8"))
            except OSError:
                pass

    def fechar(self) -> None:
        try:
            self._socket.close()
        finally:
            try:
                self.caminho.unlink()
            except OSError:
                pass


class SessaoDaIdeia:
    """Um processo do Claude vivo para uma ideia, com a leitura da saída, os lotes de eventos e o socket."""

    def __init__(self, ideia_id: str, abertura: dict, conta, modelo: str, flow, pasta: pathlib.Path,
                 agente=None, mcp_do_navegador: str | None = None, ao_login_vencido=None, relogio=time.monotonic):
        self.ideia_id = ideia_id
        self.abertura = abertura
        self.conta = conta
        self.modelo = modelo
        self.flow = flow
        self.pasta = pathlib.Path(pasta)
        self.agente = agente
        self.mcp_do_navegador = mcp_do_navegador
        self.ao_login_vencido = ao_login_vencido
        self.relogio = relogio
        self.chave = abertura.get("chaveApi") if isinstance(abertura.get("chaveApi"), str) else None
        sessao = abertura.get("sessaoClaude")
        self.sessao_claude: str | None = sessao if isinstance(sessao, str) and _SESSAO.fullmatch(sessao) else None
        self.fechada = False  # o atendente tira da lista na próxima volta
        self._trava = threading.RLock()
        self._trava_da_entrada = threading.Lock()
        self._trava_do_envio = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._servidor: ServidorDeFerramentas | None = None
        self._encerrando = False
        self._ocupada = False
        self._texto = ""
        self._eventos: list[dict] = []
        self._estado = None
        self._passos: dict[str, str] = {}  # id do tool_use → rótulo em curso
        self._com_trechos: set[str] = set()  # mensagens do assistente que já chegaram em trechos
        self._custo_anterior = 0.0
        self._retomadas = 0
        self._interrompida = False
        self._login_vencido = False
        self.ultima_atividade = relogio()
        self._parar_lotes = threading.Event()

    # ------------------------------------------------------------------ processo

    @property
    def ocupada(self) -> bool:
        return self._ocupada

    def abrir(self, retomar: str | None = None) -> None:
        self.pasta.mkdir(parents=True, exist_ok=True)
        saida = self.pasta / "saida"
        for p in (saida, saida / "telas", saida / "diagramas"):
            p.mkdir(exist_ok=True)
            if self.agente is not None:
                os.chmod(p, 0o777)  # o usuário da caixa grava aqui
        if self._servidor is None:
            self._servidor = ServidorDeFerramentas(self.pasta / "ferramentas.sock", self.tratar_ferramenta)
            threading.Thread(target=self._lotes, daemon=True).start()
        if self.agente is None:
            caminhos = Caminhos(str(self.pasta / "ferramentas.sock"), str(MCP), sys.executable, None)
        else:
            caminhos = Caminhos(SOCKET_NA_CAIXA, MCP_NA_CAIXA, PYTHON_NA_CAIXA, SAIDA_NA_CAIXA)
        comando = montar_comando(self.conta.binario, self.modelo, self.abertura, caminhos, sessao=retomar,
                                 mcp_do_navegador=self.mcp_do_navegador)
        if self.agente is None:
            argv, cwd, ambiente = comando, str(self.pasta), ad.ambiente_do_agente(dict(os.environ))
        else:
            montagens = (
                (str(self.pasta / "ferramentas.sock"), SOCKET_NA_CAIXA, "rw"),
                (str(saida), SAIDA_NA_CAIXA, "rw"),
                (str(self.pasta / estudio.ARQUIVO_DO_PACOTE), PACOTE_NA_CAIXA, "ro"),
                (str(MCP), MCP_NA_CAIXA, "ro"),
            )
            argv, cwd = self.agente.comando_da_sessao(self.ideia_id, comando, montagens)
            ambiente = workspace_._ambiente(None)
        self._login_vencido = False
        self._custo_anterior = 0.0  # o custo do `result` soma por processo
        proc = subprocess.Popen(argv, cwd=cwd, env=ambiente, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, start_new_session=True)
        with self._trava_da_entrada:
            self._proc = proc
            if self.chave and self.agente is not None:
                # a chave de API: primeira linha da entrada, lida pelo auxiliar na caixa (nunca argumento nem arquivo)
                self._escrever(proc, self.chave + "\n")
        threading.Thread(target=self._ler_saida, args=(proc,), daemon=True).start()
        threading.Thread(target=self._ler_erros, args=(proc,), daemon=True).start()

    def _escrever(self, proc, texto: str) -> bool:
        try:
            proc.stdin.write(texto.encode("utf-8"))
            proc.stdin.flush()
            return True
        except (OSError, ValueError):
            return False

    def _linha(self, mensagem: dict) -> bool:
        with self._trava_da_entrada:
            if self._proc is None:
                return False
            return self._escrever(self._proc, json.dumps(mensagem, ensure_ascii=False) + "\n")

    def enviar(self, texto: str) -> bool:
        with self._trava:
            if not self._ocupada:
                self._interrompida = False
                self._ocupada = True
                self._mudar_estado("Pensando…")
            self.ultima_atividade = self.relogio()
        return self._linha({"type": "user", "message": {"role": "user", "content": texto}})

    def interromper(self) -> None:
        with self._trava:
            if not self._ocupada:
                return
            self._interrompida = True
            self._mudar_estado("Parando…")
        self._linha({"type": "control_request", "request_id": f"parar-{time.time_ns()}",
                     "request": {"subtype": "interrupt"}})

    def encerrar(self, fechar_parcial: str | None = None) -> None:
        """Fecha o processo. `fechar_parcial`: com uma resposta em curso, ela fecha antes com o texto que já houver e
        esta nota de erro (SIGTERM, ideia que saiu da sessão)."""
        with self._trava:
            if self._encerrando:
                return
            self._encerrando = True
            ocupada = self._ocupada
        if ocupada and fechar_parcial is not None:
            self._fechar_resposta(erro=fechar_parcial, continuar_permitido=False)
        self._matar()
        self._parar_lotes.set()
        if self._servidor is not None:
            self._servidor.fechar()
        self.fechada = True

    def descartar(self) -> None:
        """A ideia foi fechada no Flow: encerra sem gravar nada."""
        with self._trava:
            self._encerrando = True
            self._eventos.clear()
            self._ocupada = False
        self._matar()
        self._parar_lotes.set()
        if self._servidor is not None:
            self._servidor.fechar()
        self.fechada = True

    def _matar(self) -> None:
        with self._trava_da_entrada:
            proc = self._proc
        if proc is None:
            return
        try:
            proc.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            proc.wait(timeout=ESPERA_DO_FIM_S)
            return
        except subprocess.TimeoutExpired:
            pass
        for sinal in (signal.SIGTERM, signal.SIGKILL):
            try:
                os.killpg(proc.pid, sinal)
            except (ProcessLookupError, PermissionError):
                return
            try:
                proc.wait(timeout=ESPERA_DO_FIM_S)
                return
            except subprocess.TimeoutExpired:
                continue

    def ociosa(self, agora: float, limite_s: float) -> bool:
        with self._trava:
            return not self._ocupada and agora - self.ultima_atividade >= limite_s

    # ------------------------------------------------------------------ saída do Claude

    def _mascarar(self, texto: str) -> str:
        return texto.replace(self.chave, "[chave]") if self.chave else texto

    def _ler_erros(self, proc) -> None:
        with proc.stderr:
            for bruto in proc.stderr:
                if _sem_login(bruto.decode("utf-8", "replace")):
                    self._login_vencido = True

    def _ler_saida(self, proc) -> None:
        for bruto in proc.stdout:
            linha = self._mascarar(bruto.decode("utf-8", "replace"))
            try:
                evento = json.loads(linha)
            except ValueError:
                if _sem_login(linha):
                    self._login_vencido = True
                continue
            if isinstance(evento, dict):
                try:
                    self._evento(evento)
                except Exception as erro:  # noqa: BLE001 - um evento estranho não derruba a sessão
                    _log(f"evento ignorado na ideia {self.ideia_id}: {type(erro).__name__}")
        proc.stdout.close()
        proc.wait()
        try:
            proc.stdin.close()
        except (OSError, ValueError):
            pass
        self._saiu(proc)

    def _evento(self, e: dict) -> None:
        if isinstance(e.get("session_id"), str) and _SESSAO.fullmatch(e["session_id"]):
            self.sessao_claude = e["session_id"]
        tipo = e.get("type")
        if tipo == "result":
            self._resultado(e)
            return
        if tipo not in ("stream_event", "assistant", "user"):
            return
        with self._trava:
            self.ultima_atividade = self.relogio()
            self._ocupada = True  # uma mensagem que estava na fila começou a ser respondida
            if tipo == "stream_event":
                self._trecho(e.get("event") or {})
            elif tipo == "assistant":
                self._assistente(e.get("message") or {})
            else:
                self._resultados_de_ferramenta(e.get("message") or {})

    def _trecho(self, ev: dict) -> None:
        if ev.get("type") == "message_start":
            mid = (ev.get("message") or {}).get("id")
            if isinstance(mid, str):
                self._com_trechos.add(mid)
        elif ev.get("type") == "content_block_start" and (ev.get("content_block") or {}).get("type") == "text":
            if self._texto and not self._texto.endswith("\n\n"):
                self._acrescentar("\n\n")
        elif ev.get("type") == "content_block_delta":
            delta = ev.get("delta") or {}
            if delta.get("type") == "text_delta" and isinstance(delta.get("text"), str):
                self._mudar_estado("Escrevendo…")
                self._acrescentar(delta["text"])

    def _assistente(self, mensagem: dict) -> None:
        conteudo = mensagem.get("content") if isinstance(mensagem.get("content"), list) else []
        sem_trechos = mensagem.get("id") not in self._com_trechos
        for bloco in conteudo:
            if not isinstance(bloco, dict):
                continue
            if bloco.get("type") == "text" and sem_trechos and isinstance(bloco.get("text"), str):
                if self._texto and not self._texto.endswith("\n\n"):
                    self._acrescentar("\n\n")
                self._acrescentar(bloco["text"])
            elif (bloco.get("type") == "tool_use" and isinstance(bloco.get("name"), str)
                  and bloco["name"] not in INTERNAS):
                rotulo, do_flow = rotulo_do_passo(bloco["name"], bloco.get("input"))
                self._mudar_estado(_curto(rotulo + "…"))
                if not do_flow and isinstance(bloco.get("id"), str):
                    self._passos[bloco["id"]] = rotulo
                    self._eventos.append({"tipo": "passo", "rotulo": rotulo, "estado": "em_curso"})

    def _resultados_de_ferramenta(self, mensagem: dict) -> None:
        conteudo = mensagem.get("content") if isinstance(mensagem.get("content"), list) else []
        for bloco in conteudo:
            if isinstance(bloco, dict) and bloco.get("type") == "tool_result":
                rotulo = self._passos.pop(bloco.get("tool_use_id"), None)
                if rotulo is not None:
                    estado = "erro" if bloco.get("is_error") is True else "feito"
                    self._eventos.append({"tipo": "passo", "rotulo": rotulo, "estado": estado})

    def _acrescentar(self, trecho: str) -> None:
        self._texto += trecho
        if self._eventos and self._eventos[-1]["tipo"] == "texto":
            self._eventos[-1]["trecho"] += trecho
        else:
            self._eventos.append({"tipo": "texto", "trecho": trecho})

    def _mudar_estado(self, rotulo: str) -> None:
        if rotulo != self._estado:
            self._estado = rotulo
            self._eventos.append({"tipo": "estado", "rotulo": rotulo})

    def _resultado(self, e: dict) -> None:
        with self._trava:
            self._retomadas = 0
            interrompida = self._interrompida
        texto_do_fim = e.get("result") if isinstance(e.get("result"), str) else ""
        erro = None
        if self._login_vencido or (e.get("is_error") and _sem_login(texto_do_fim)):
            erro = f"o login da conta {self.conta.chave} venceu"
        elif e.get("is_error") and not interrompida:
            if ad._LIMITE.search(texto_do_fim):
                erro = f"a conta {self.conta.chave} chegou ao limite de uso"
            else:
                erro = f"a resposta terminou com erro ({_curto(e.get('subtype') or 'sem detalhe', 60)})"
        with self._trava:
            if not self._texto and texto_do_fim and not e.get("is_error"):
                self._acrescentar(texto_do_fim)  # nenhum trecho chegou: vale o texto final
        custo = e.get("total_cost_usd")
        uso = e.get("usage") if isinstance(e.get("usage"), dict) else {}
        self._fechar_resposta(erro=erro, custo_total=custo if isinstance(custo, (int, float)) else None,
                              tokens=ad.tokens(ad.Saida("ok", uso=uso)),
                              continuar_permitido=not interrompida and erro is None)
        if erro is not None and erro.startswith("o login"):
            if self.ao_login_vencido is not None:
                self.ao_login_vencido(self.conta.chave)
            threading.Thread(target=self.encerrar, daemon=True).start()

    def _saiu(self, proc) -> None:
        """O processo terminou. Fechando de propósito: nada. Com resposta em curso: reabre uma vez com `--resume`."""
        with self._trava:
            if self._encerrando or proc is not self._proc:
                return
            ocupada = self._ocupada
            retomar = self._retomadas == 0 and not self._login_vencido
            if ocupada and retomar:
                self._retomadas += 1
        if not ocupada:
            self.encerrar()
            return
        if self._login_vencido:
            self._fechar_resposta(erro=f"o login da conta {self.conta.chave} venceu", continuar_permitido=False)
            if self.ao_login_vencido is not None:
                self.ao_login_vencido(self.conta.chave)
            self.encerrar()
            return
        if retomar:
            _log(f"a sessão da ideia {self.ideia_id} caiu (código {proc.returncode}); reabrindo com --resume")
            try:
                if self.sessao_claude:
                    self.abrir(retomar=self.sessao_claude)
                    self.enviar(TEXTO_DA_RETOMADA)
                else:
                    # sem sessão a retomar (caiu antes de começar): recomeça pelo pacote com a última mensagem
                    self.abrir()
                    self.enviar(self.abertura.get("_ultima") or TEXTO_DA_RETOMADA)
                return
            except (OSError, ValueError) as erro:
                _log(f"não reabriu a ideia {self.ideia_id}: {type(erro).__name__}")
        self._fechar_resposta(erro="o parceiro caiu duas vezes no meio da resposta; escreva de novo para retomar",
                              continuar_permitido=False)
        self.encerrar()

    # ------------------------------------------------------------------ Flow

    def _lote(self) -> list[dict]:
        """Tira da fila um lote dentro dos limites do Flow (eventos e tamanho do texto)."""
        with self._trava:
            lote, tamanho = [], 0
            while self._eventos and len(lote) < MAX_EVENTOS_POR_LOTE:
                ev = self._eventos[0]
                if ev["tipo"] == "texto":
                    folga = MAX_TRECHO_POR_LOTE - tamanho
                    if folga <= 0:
                        break
                    if len(ev["trecho"]) > folga:
                        lote.append({"tipo": "texto", "trecho": ev["trecho"][:folga]})
                        ev["trecho"] = ev["trecho"][folga:]
                        tamanho += folga
                        break
                    tamanho += len(ev["trecho"])
                lote.append(self._eventos.pop(0))
            return lote

    def despejar(self) -> None:
        """Manda ao Flow o que estiver na fila. Flow fora: devolve à fila; ideia fechada: descarta a sessão."""
        with self._trava_do_envio:
            while True:
                lote = self._lote()
                if not lote:
                    return
                try:
                    parar = self.flow.eventos_da_sessao(self.ideia_id, lote)
                except flow_.IdeiaFechada:
                    threading.Thread(target=self.descartar, daemon=True).start()
                    return
                except flow_.FlowIndisponivel:
                    with self._trava:
                        self._eventos[:0] = lote
                    return
                if parar:
                    self.interromper()

    def _lotes(self) -> None:
        while not self._parar_lotes.wait(INTERVALO_DOS_EVENTOS_S):
            self.despejar()

    def _fechar_resposta(self, erro: str | None = None, custo_total: float | None = None, tokens: int | None = None,
                         continuar_permitido: bool = True) -> None:
        self.despejar()
        with self._trava:
            texto = self._texto
            self._texto = ""
            self._eventos = [ev for ev in self._eventos if ev["tipo"] != "texto"]
            self._ocupada = False
            self._passos.clear()
            self._com_trechos.clear()
            self._estado = None
            self.ultima_atividade = self.relogio()
            custo = None
            if custo_total is not None:
                custo = custo_total - self._custo_anterior if custo_total >= self._custo_anterior else custo_total
                self._custo_anterior = custo_total
        if len(texto) > MAX_TEXTO:
            texto = texto[: MAX_TEXTO - 1] + "…"
        envio = {"texto": texto, "sessaoClaude": self.sessao_claude or "sem-sessao", "conta": self.conta.chave,
                 "modelo": self.modelo}
        if custo is not None:
            envio["custoUsd"] = round(max(custo, 0.0), 6)
        if tokens:
            envio["tokens"] = int(tokens)
        if erro:
            envio["erro"] = erro[:500]
        resposta = None
        for tentativa in range(TENTATIVAS_DO_FECHAR):
            try:
                resposta = self.flow.fechar_resposta(self.ideia_id, envio)
                break
            except flow_.IdeiaFechada:
                threading.Thread(target=self.descartar, daemon=True).start()
                return
            except flow_.FlowIndisponivel as e:
                _log(f"fechar a resposta da ideia {self.ideia_id}: {e}")
                if tentativa + 1 < TENTATIVAS_DO_FECHAR:
                    time.sleep(2)
        if resposta and resposta.get("continuar") and continuar_permitido and not self._encerrando:
            self.enviar(TEXTO_DO_CONTINUE)

    def tratar_ferramenta(self, nome: str, entrada) -> dict:
        """Uma chamada do MCP: confere, lê o HTML dos desenhos e repassa ao Flow. Volta `{resultado}` ou `{erro}`."""
        if nome not in mcp_estudio.FERRAMENTAS:
            return {"erro": f"ferramenta desconhecida: {_curto(nome, 60)}"}
        if not isinstance(entrada, dict):
            return {"erro": "a entrada tem de ser um objeto"}
        if nome in _ARQUIVO:
            arquivo = _arquivo_normalizado(entrada.get("arquivo"))
            if arquivo is None or not _ARQUIVO[nome].fullmatch(arquivo):
                pasta = "telas" if nome == "gravar_tela" else "diagramas"
                return {"erro": f"arquivo tem de ser saida/{pasta}/<nome>.html (minúsculas, números e hífen)"}
            html = ler_arquivo_da_saida(self.pasta, arquivo, _LIMITE_DO_ARQUIVO[nome])
            if isinstance(html, dict):
                return html
            entrada = {**{k: v for k, v in entrada.items() if k != "arquivo"}, "html": html}
        with self._trava:
            self.ultima_atividade = self.relogio()
        try:
            r = self.flow.ferramenta_da_sessao(self.ideia_id, nome, entrada)
        except flow_.IdeiaFechada:
            threading.Thread(target=self.descartar, daemon=True).start()
            return {"erro": "a ideia foi fechada"}
        except flow_.FlowIndisponivel:
            return {"erro": "o Flow não respondeu; tente de novo em instantes"}
        if r.get("erro"):
            return {"erro": str(r["erro"])}
        return {"resultado": r.get("resultado")}


class Atendente:
    """O laço de `proximas`, as sessões abertas (no máximo `max_sessoes`) e a fila das ideias que esperam vaga."""

    def __init__(self, flow, contas: dict, raiz, modelo_padrao: str, agentes: dict | None = None,
                 mcp_do_navegador: str | None = None, max_sessoes: int = 3, ociosidade_s: float = 1200,
                 relogio=time.monotonic):
        self.flow = flow
        self.contas = {k: c for k, c in contas.items() if c.executor == "claude"}
        self.raiz = pathlib.Path(raiz)
        self.modelo_padrao = modelo_padrao
        self.agentes = agentes  # None: sem caixa (desenvolvimento e testes)
        self.mcp_do_navegador = mcp_do_navegador
        self.max_sessoes = max(1, int(max_sessoes))
        self.ociosidade_s = ociosidade_s
        self.relogio = relogio
        self.sessoes: dict[str, SessaoDaIdeia] = {}
        self.espera: collections.OrderedDict[str, dict] = collections.OrderedDict()
        self.ultimas_aberturas: dict[str, dict] = {}
        self.vencidas: set[str] = set()
        self._contas_declaradas: str | None = None
        self._contas_conferidas_em = 0.0
        self._trava = threading.Lock()
        self._encerrado = False
        pasta = self.raiz / "estudio"
        pasta.mkdir(parents=True, exist_ok=True)
        os.chmod(pasta, 0o700)

    def abertas(self) -> list[str]:
        with self._trava:
            return [i for i, s in self.sessoes.items() if not s.fechada] + list(self.espera)

    def contas_declaradas(self) -> str | None:
        """As contas com login conferido (refeito a cada 10 min); sem caixa, todas. Login vencido fica fora."""
        if self.agentes is None:
            return ",".join(c for c in self.contas if c not in self.vencidas)
        if self._contas_conferidas_em == 0.0 or self.relogio() - self._contas_conferidas_em > CONFERIR_CONTAS_S:
            boas = []
            for chave, conta in self.contas.items():
                agente = self.agentes.get(chave)
                if agente is None:
                    continue
                try:
                    r = agente.conferir("claude")
                except Exception as erro:  # noqa: BLE001 - conta sem conferência fica fora
                    _log(f"conta {chave} sem conferência: {type(erro).__name__}")
                    continue
                ok = r.get("api") is True if conta.tipo == "api" else bool(r.get("login") and r.get("assinatura"))
                if ok:
                    boas.append(chave)
            self._contas_declaradas = ",".join(boas)
            self._contas_conferidas_em = self.relogio()
        return ",".join(c for c in self._contas_declaradas.split(",") if c and c not in self.vencidas)

    def _login_vencido(self, conta: str) -> None:
        self.vencidas.add(conta)

    def _pasta(self, ideia_id: str) -> pathlib.Path:
        if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", ideia_id or ""):
            raise ValueError("id da ideia inválido")
        return self.raiz / "estudio" / ideia_id

    # ------------------------------------------------------------------ sessões

    def _abrir(self, ideia_id: str, abertura: dict, textos: list[str]) -> None:
        conta = self.contas.get(abertura.get("conta") or "")
        modelo = abertura.get("modelo") or self.modelo_padrao
        if conta is None:
            self._recusar(ideia_id, abertura, modelo, f"a conta {abertura.get('conta')} não está no atendente")
            return
        pasta = self._pasta(ideia_id)
        pasta.mkdir(parents=True, exist_ok=True)
        pacote = pasta / estudio.ARQUIVO_DO_PACOTE
        pacote.write_text(json.dumps(abertura.get("pacote") or {}, ensure_ascii=False, indent=2), encoding="utf-8")
        os.chmod(pacote, 0o644)  # lido pelo usuário da caixa (a pasta do atendente continua fechada)
        abertura = {**abertura, "_ultima": textos[-1] if textos else None}
        agente = None
        if self.agentes is not None:
            agente = self.agentes.get(conta.chave)
            if agente is None:
                self._recusar(ideia_id, abertura, modelo, f"a conta {conta.chave} não tem caixa neste atendente")
                return
        sessao = SessaoDaIdeia(ideia_id, abertura, conta, modelo, self.flow, pasta, agente=agente,
                               mcp_do_navegador=self.mcp_do_navegador, ao_login_vencido=self._login_vencido,
                               relogio=self.relogio)
        try:
            sessao.abrir(retomar=sessao.sessao_claude)
        except (OSError, ValueError) as erro:
            _log(f"não abriu a sessão da ideia {ideia_id}: {type(erro).__name__}")
            sessao.descartar()
            self._recusar(ideia_id, abertura, modelo, "não consegui abrir a sessão do parceiro")
            return
        with self._trava:
            self.sessoes[ideia_id] = sessao
            self.ultimas_aberturas[ideia_id] = abertura
        for texto in textos:
            sessao.enviar(texto)

    def _recusar(self, ideia_id: str, abertura: dict, modelo: str, motivo: str) -> None:
        sessao = abertura.get("sessaoClaude") if isinstance(abertura.get("sessaoClaude"), str) else None
        try:
            self.flow.fechar_resposta(ideia_id, {
                "texto": "", "sessaoClaude": sessao or "sem-sessao", "conta": abertura.get("conta") or "nenhuma",
                "modelo": modelo, "erro": motivo,
            })
        except (flow_.IdeiaFechada, flow_.FlowIndisponivel) as erro:
            _log(f"recusa da ideia {ideia_id} não chegou ao Flow: {type(erro).__name__}")

    def fechar(self, ideia_id: str) -> None:
        with self._trava:
            self.espera.pop(ideia_id, None)
            sessao = self.sessoes.get(ideia_id)
        if sessao is not None:
            sessao.encerrar(fechar_parcial="a sessão ao vivo foi desligada no meio da resposta")

    def _limpar(self) -> None:
        with self._trava:
            for ideia_id in [i for i, s in self.sessoes.items() if s.fechada]:
                del self.sessoes[ideia_id]

    def _fechar_ociosas(self) -> None:
        agora = self.relogio()
        with self._trava:
            ociosas = [s for s in self.sessoes.values() if not s.fechada and s.ociosa(agora, self.ociosidade_s)]
        for sessao in ociosas:
            _log(f"sessão da ideia {sessao.ideia_id} fechada por ociosidade")
            sessao.encerrar()
        self._limpar()

    def _abrir_da_espera(self) -> None:
        while True:
            with self._trava:
                if not self.espera or len(self.sessoes) >= self.max_sessoes:
                    return
                ideia_id, item = self.espera.popitem(last=False)
            self._abrir(ideia_id, item["abrir"], item["textos"])

    def volta(self) -> None:
        """Uma volta: fecha as ociosas, abre as que esperavam vaga e trata uma resposta de `proximas`."""
        self._limpar()
        self._fechar_ociosas()
        self._abrir_da_espera()
        r = self.flow.proximas_da_sessao(self.abertas(), self.contas_declaradas())
        for ideia_id in r.get("fechar") or []:
            self.fechar(ideia_id)
        self._limpar()
        for ideia_id in r.get("parar") or []:
            sessao = self.sessoes.get(ideia_id)
            if sessao is not None:
                sessao.interromper()
        por_ideia: collections.OrderedDict[str, list[dict]] = collections.OrderedDict()
        for m in r.get("mensagens") or []:
            if isinstance(m, dict) and isinstance(m.get("ideiaId"), str) and isinstance(m.get("texto"), str):
                por_ideia.setdefault(m["ideiaId"], []).append(m)
        for ideia_id, mensagens in por_ideia.items():
            try:
                self._entregar(ideia_id, mensagens)
            except ValueError as erro:
                _log(f"mensagens da ideia {ideia_id} ignoradas: {erro}")
        self._abrir_da_espera()

    def _entregar(self, ideia_id: str, mensagens: list[dict]) -> None:
        self._pasta(ideia_id)  # confere o id
        sessao = self.sessoes.get(ideia_id)
        if sessao is not None and not sessao.fechada:
            for m in mensagens:
                sessao.enviar(m["texto"])
            return
        if ideia_id in self.espera:
            self.espera[ideia_id]["textos"] += [m["texto"] for m in mensagens]
            return
        # abertura: o pacote já traz as mensagens entregues agora; só a mais nova vai como mensagem
        abertura = next((m["abrir"] for m in mensagens if isinstance(m.get("abrir"), dict)), None)
        if abertura is None:
            # a sessão fechou enquanto `proximas` esperava: reabre com a última abertura (e a sessão dela)
            abertura = self.ultimas_aberturas.get(ideia_id)
            if abertura is None:
                raise ValueError("mensagem sem abertura de uma ideia sem sessão")
            textos = [m["texto"] for m in mensagens]
        else:
            textos = [mensagens[-1]["texto"]]
        with self._trava:
            cheio = len([s for s in self.sessoes.values() if not s.fechada]) >= self.max_sessoes
            if cheio:
                self.espera[ideia_id] = {"abrir": abertura, "textos": textos}
        if not cheio:
            self._abrir(ideia_id, abertura, textos)

    def encerrar_tudo(self, nota: str = "a resposta parou: o atendente do Estúdio foi reiniciado") -> None:
        with self._trava:
            if self._encerrado:
                return
            self._encerrado = True
            sessoes = list(self.sessoes.values())
        threads = [threading.Thread(target=s.encerrar, kwargs={"fechar_parcial": nota}) for s in sessoes]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

    def rodar(self, parar: threading.Event, espera_s: float = 5) -> None:
        try:
            while not parar.is_set():
                try:
                    self.volta()
                except (flow_.FlowIndisponivel, flow_.IdeiaFechada) as erro:
                    _log(f"Flow fora: {erro}")
                    parar.wait(espera_s)
                except Exception as erro:  # noqa: BLE001 - uma volta ruim não derruba as sessões abertas
                    _log(f"volta com erro: {type(erro).__name__}")
                    parar.wait(espera_s)
        finally:
            self.encerrar_tudo()


def main() -> int:
    ambiente = dict(os.environ)
    # o atendente não usa o GitHub: o arquivo do token é opcional aqui
    ambiente.setdefault("FABRICA_GITHUB_TOKEN_ARQUIVO", os.devnull)
    config = config_.do_ambiente(ambiente)
    contas = config.contas_efetivas()
    if config.isolamento == "caixa":
        agentes = {
            chave: workspace_.AgenteEmCaixa(chave, config.pasta_das_contas, config.imagem_do_agente, config.raiz,
                                            config.vaga or 1)
            for chave, conta in contas.items() if conta.executor == "claude"
        }
    elif ambiente.get("FABRICA_ATENDENTE_SEM_CAIXA") == "1":
        agentes = None  # desenvolvimento: o Claude roda direto, sem isolamento
    else:
        print("atendente: o atendente do Estúdio só roda com FABRICA_ISOLAMENTO=caixa", file=sys.stderr)
        return 2
    atendente = Atendente(
        # token do worker `oficina-estudio` (nunca o do aparelho): a vaga só escolhe o usuário da caixa
        flow_.ClienteFlow(config.flow_url, config.token_do_worker, isolamento="caixa" if agentes is not None else None),
        contas, config.raiz, config.modelo("parceiro"), agentes=agentes, mcp_do_navegador=config.mcp_do_navegador,
        max_sessoes=config.atendente_sessoes, ociosidade_s=config.atendente_ociosidade_s,
    )
    if agentes:
        # restos de uma queda: as caixas de sessão deste atendente
        for agente in agentes.values():
            agente.matar()
            break
    parar = threading.Event()

    def encerrar(*_):
        parar.set()
        # as respostas em curso fecham já, com o texto parcial (a espera longa pode levar até 25 s)
        threading.Thread(target=atendente.encerrar_tudo, daemon=True).start()

    signal.signal(signal.SIGTERM, encerrar)
    signal.signal(signal.SIGINT, encerrar)
    atendente.rodar(parar)
    return 0


if __name__ == "__main__":
    sys.exit(main())
