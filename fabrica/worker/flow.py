"""Cliente HTTP do worker para a API de operação do Flow (só biblioteca padrão).

Só três chamadas: pedir tarefa, sinal (heartbeat) e resultado. Qualquer falha de rede, 401, 5xx ou
resposta inesperada vira `FlowIndisponivel`; a mensagem nunca leva o token nem o texto da exceção.
"""
import json
import urllib.error
import urllib.request

TIMEOUT_S = 30


class FlowIndisponivel(Exception):
    """Transitório: tente de novo depois."""


class ResultadoRecusado(Exception):
    """Definitivo: o Flow recusou o corpo (4xx); reenviar não adianta."""


TRANSITORIOS = (401, 408, 429)
# o worker sabe rodar turnos do planejador e do crítico; worker antigo não declara e não os recebe
CAPACIDADES = "planejamento"


def _transporte_urllib(metodo, url, headers, corpo):
    req = urllib.request.Request(url, data=corpo, headers=dict(headers), method=metodo)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers or {}), e.read()


class ClienteFlow:
    def __init__(self, base_url: str, token: str, transporte=None):
        self.base = base_url.rstrip("/")
        self._token = token
        self._transporte = transporte or _transporte_urllib

    def _post(
        self, caminho: str, corpo: dict | None, aceitos: tuple[int, ...], recusa_definitiva: bool = False,
        extras: dict | None = None,
    ) -> tuple[int, dict]:
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json", **(extras or {})}
        dados = None
        if corpo is not None:
            headers["Content-Type"] = "application/json"
            dados = json.dumps(corpo).encode()
        try:
            status, _, bruto = self._transporte("POST", self.base + caminho, headers, dados)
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

    def enviar_captura(self, turno_id: str, captura_id: str, tela: str, png: bytes) -> None:
        """Uma captura do teste no navegador (M5b), antes do resultado do turno."""
        caminho = f"/api/fabrica/operacao/turnos/{turno_id}/capturas?id={captura_id}&tela={tela}"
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
        if status not in (200, 201):
            raise FlowIndisponivel(f"POST captura: HTTP {status}")

    def pedir_tarefa(self, toolkit: str | None = None, teste: str | None = None) -> dict | None:
        """`toolkit`: o que o worker conferiu (`ok` ou perfis com ferramenta faltando); None não manda.
        `teste`: a capacidade do teste no navegador (`teste=dono/repo;...`), se configurado."""
        extras = {"X-Fabrica-Capacidades": CAPACIDADES + (f",{teste}" if teste else "")}
        if toolkit is not None:
            extras["X-Fabrica-Toolkit"] = toolkit
        _, r = self._post("/api/fabrica/operacao/tarefas", None, (200,), extras=extras)
        tarefa = r.get("tarefa")
        return tarefa if isinstance(tarefa, dict) else None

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
