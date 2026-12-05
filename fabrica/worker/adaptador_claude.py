"""Adaptador do Claude Code para o worker da Fábrica 2.0 (só biblioteca padrão).

Monta o comando sem interface, roda num grupo de processos próprio com prazo e cancelamento, e
classifica a saída: ok, limite de uso (com horário de retorno quando a mensagem traz), erro de
configuração, falha técnica ou cancelada. O agente roda com ambiente limpo: nenhuma credencial.
"""
import dataclasses
import json
import os
import pathlib
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone

sys.path.append(str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import esgotados  # noqa: E402  (leitura do horário de retorno, a mesma do kit)

FERRAMENTAS_DE_ESCRITA = ("Edit", "Write", "NotebookEdit", "Bash")
FERRAMENTAS_PERMITIDAS = ("Read", "Edit", "Write", "Glob", "Grep", "Bash")
# pesquisa na web e navegador: só com a liberação do dono por ideia (Estúdio, decisão 8 de 30/11)
FERRAMENTAS_DA_WEB = ("WebSearch", "WebFetch")
# uso das ferramentas do CLI no Estúdio (E21): só as da web e as do navegador (MCP), no máximo 50 de cada
PREFIXO_DO_MCP = "mcp__"
MAX_USOS_POR_FERRAMENTA = 50
PREFIXO_DO_PEDIDO = "Pedido da Fábrica:\n"
AMBIENTE_PERMITIDO = ("PATH", "HOME", "LANG", "TERM", "CLAUDE_CONFIG_DIR")
ESPERA_DO_SIGKILL_S = 20

_LIMITE = re.compile(
    r"usage limit|rate limit|limit reached|hit your limit|\b429\b|credit balance is too low|insufficient_quota",
    re.IGNORECASE,
)
# o teto de `--max-budget-usd` estourou (suposição: subtype `error_max_budget_usd` ou texto com "maximum budget"):
# é o fim do orçamento da demanda, não da conta; nunca `limite_de_uso`, que marcaria a chave inteira sem cota
_ORCAMENTO = re.compile(r"max[_ -]?budget|maximum budget|budget (?:exceeded|limit)", re.IGNORECASE)
MOTIVO_DO_ORCAMENTO = "orçamento da chave esgotado"
_MODELO = re.compile(r"selected model|model .*(not exist|not found|invalid)", re.IGNORECASE)
_EPOCA = re.compile(r"\|(\d{10})\b")


@dataclasses.dataclass
class Saida:
    tipo: str
    sessao: str | None = None
    uso: dict | None = None
    custo_usd: float | None = None
    texto: str = ""
    motivo: str | None = None
    retorno_em: str | None = None
    ferramentas: dict | None = None


# F1 da esteira: a volta ao agente retoma a sessão (`sessao`) em vez de repetir o pedido inteiro
RETOMA_SESSAO = True

def montar_comando(
    claude: str, pedido: str, modelo: str, modo: str, sessao: str | None = None, bloquear: tuple[str, ...] = (),
    isolar: bool = False, permitir: tuple[str, ...] = (), mcp_config: str | None = None,
    escrita_permitida: tuple[str, ...] | None = None, max_custo_usd: float | None = None,
) -> list[str]:
    """`isolar`: ignora configuração (hooks, permissões, MCP) do repositório e da conta e qualquer MCP fora de
    `mcp_config` (a config do próprio worker); `permitir`: ferramentas liberadas além das do modo;
    `escrita_permitida`: troca as ferramentas do modo escrita e nega o shell (o Estúdio escreve só arquivos);
    `max_custo_usd`: o orçamento da chave de API para esta chamada (`--max-budget-usd`), sem ele não há limite."""
    if modo not in ("leitura", "escrita"):
        raise ValueError(f"modo desconhecido: {modo!r}")
    # o pedido vem logo depois de -p (opções de lista engoliriam um posicional no fim) e sempre começa com
    # um prefixo fixo: instruções que comecem com `--settings=...` nunca viram opção do Claude
    comando = [claude, "-p", PREFIXO_DO_PEDIDO + pedido, "--model", modelo, "--output-format", "stream-json", "--verbose"]
    if sessao:
        comando += ["--resume", sessao]
    if max_custo_usd is not None:
        comando += ["--max-budget-usd", str(max_custo_usd)]
    if isolar:
        comando += ["--setting-sources", "", "--strict-mcp-config"]
    if mcp_config:
        comando += ["--mcp-config", mcp_config]
    if modo == "leitura":
        comando += ["--permission-mode", "plan", "--disallowedTools", *FERRAMENTAS_DE_ESCRITA, *bloquear]
        if permitir:
            comando += ["--allowedTools", *permitir]
    else:
        negadas = (*bloquear, *(("Bash", "NotebookEdit") if escrita_permitida is not None else ()))
        if negadas:
            comando += ["--disallowedTools", *negadas]
        # com `escrita_permitida`, só ela vale: o resto é negado sem perguntar (dontAsk), e não aceito em
        # bloco como no acceptEdits (que aprovaria qualquer edição na pasta)
        permitidas = FERRAMENTAS_PERMITIDAS if escrita_permitida is None else escrita_permitida
        modo_de_permissao = "acceptEdits" if escrita_permitida is None else "dontAsk"
        comando += ["--permission-mode", modo_de_permissao, "--allowedTools", *permitidas, *permitir]
    return comando


def com_orcamento(comando: list[str], max_custo_usd: float) -> list[str]:
    """O mesmo comando com `--max-budget-usd` logo depois do pedido (quem monta o comando não sabe o orçamento)."""
    return [*comando[:3], "--max-budget-usd", str(max_custo_usd), *comando[3:]]


def ambiente_do_agente(base: dict) -> dict:
    return {k: v for k, v in base.items() if k in AMBIENTE_PERMITIDO}


def _encerrar(proc: subprocess.Popen) -> None:
    for sinal_, espera in ((signal.SIGTERM, ESPERA_DO_SIGKILL_S), (signal.SIGKILL, 5)):
        try:
            os.killpg(proc.pid, sinal_)
        except (ProcessLookupError, PermissionError):
            # grupo sumiu, ou é de outro usuário (agente isolado): quem chama mata pelo auxiliar
            return
        try:
            proc.wait(timeout=espera)
            return
        except subprocess.TimeoutExpired:
            continue


def _eventos(texto: str) -> list[dict]:
    lista = []
    for linha in texto.splitlines():
        try:
            evento = json.loads(linha)
        except ValueError:
            continue
        if isinstance(evento, dict):
            lista.append(evento)
    return lista


def _blocos(evento: dict, tipo: str) -> list[dict]:
    mensagem = evento.get("message")
    conteudo = mensagem.get("content") if isinstance(mensagem, dict) else None
    if not isinstance(conteudo, list):
        return []
    return [b for b in conteudo if isinstance(b, dict) and b.get("type") == tipo]


def ferramentas_usadas(saida: str) -> dict[str, int]:
    """Quantas vezes o agente usou cada ferramenta da web ou do navegador no `stream-json` (E21). Uso negado ou
    com erro (`tool_result` com `is_error`) não conta; no máximo `MAX_USOS_POR_FERRAMENTA` de cada."""
    eventos = _eventos(saida)
    com_erro = {
        b.get("tool_use_id") for e in eventos if e.get("type") == "user"
        for b in _blocos(e, "tool_result") if b.get("is_error") is True
    }
    usadas: dict[str, int] = {}
    for e in eventos:
        if e.get("type") != "assistant":
            continue
        for b in _blocos(e, "tool_use"):
            nome = b.get("name")
            if not isinstance(nome, str) or b.get("id") in com_erro:
                continue
            if nome in FERRAMENTAS_DA_WEB or nome.startswith(PREFIXO_DO_MCP):
                usadas[nome] = min(usadas.get(nome, 0) + 1, MAX_USOS_POR_FERRAMENTA)
    return usadas


def _retorno(texto: str, agora: datetime) -> str | None:
    epoca = _EPOCA.search(texto)
    if epoca:
        instante = datetime.fromtimestamp(int(epoca.group(1)), timezone.utc)
        return instante.isoformat() if instante > agora else None
    instante = esgotados.retorno_da_cota(texto, agora)
    return instante.isoformat() if instante else None


def classificar(codigo: int, saida: str, erro: str, agora: datetime) -> Saida:
    eventos = _eventos(saida)
    fim = next((e for e in reversed(eventos) if e.get("type") == "result"), None)
    sessao = (fim or {}).get("session_id") or next(
        (e.get("session_id") for e in eventos if e.get("session_id")), None
    )
    texto = str((fim or {}).get("result") or "")
    base = {"sessao": sessao, "uso": (fim or {}).get("usage"), "custo_usd": (fim or {}).get("total_cost_usd"),
            "ferramentas": ferramentas_usadas(saida) or None}
    mensagem = f"{texto}\n{erro}"
    falhou = fim is None or bool(fim.get("is_error")) or codigo != 0
    if not falhou:
        # o texto de uma execução boa pode falar de "rate limit" ou de "model": não classifica por ele
        return Saida("ok", texto=texto, **base)
    if _ORCAMENTO.search(f"{mensagem}\n{(fim or {}).get('subtype') or ''}"):
        return Saida("falha_tecnica", texto=texto, motivo=MOTIVO_DO_ORCAMENTO, **base)
    if _LIMITE.search(mensagem):
        return Saida("limite_de_uso", texto=texto, retorno_em=_retorno(mensagem, agora), **base)
    if _MODELO.search(mensagem):
        return Saida("erro_de_configuracao", texto=texto, motivo=(texto or erro).strip()[:300], **base)
    motivo = (texto or erro).strip()[:300] or f"o Claude terminou com código {codigo}"
    if fim is None:
        motivo = f"o Claude terminou com código {codigo} sem resultado"
    return Saida("falha_tecnica", texto=texto, motivo=motivo, **base)


def rodar(
    comando, cwd, ambiente, prazo_s, cancelar: threading.Event, agora=lambda: datetime.now(timezone.utc), ao_encerrar=None,
    classificar=None, entrada: str | None = None, segredo: str | None = None,
) -> Saida:
    """`ao_encerrar` roda no fim, em qualquer caso: com o agente em outro usuário, o `killpg` não alcança os
    filhos dele (o `sudo` não repassa SIGKILL), então quem chama mata o que sobrou. `classificar`: o do
    adaptador do executor (P3d); sem ele, o do Claude. `entrada`: o texto que vai pela entrada padrão (o pedido do
    Codex no Estúdio, que não cabe com folga como argumento).
    `segredo` (a chave de API): vai como a primeira linha da entrada padrão, por um pipe, antes da `entrada`;
    nunca por argumento, ambiente ou arquivo (o auxiliar lê a linha e deixa o resto para o processo filho)."""
    feito = []

    def encerrar() -> None:  # uma vez só: o `_rodar` chama antes de esperar a escritora, este cobre o resto
        if ao_encerrar is not None and not feito:
            feito.append(True)
            ao_encerrar()

    try:
        return _rodar(comando, cwd, ambiente, prazo_s, cancelar, agora, classificar or globals()["classificar"],
                      entrada, segredo, encerrar)
    finally:
        encerrar()


def _alimentar(fd: int, dados: bytes) -> None:
    """Escreve no pipe e fecha a ponta. Se o filho saiu (ou foi morto), a escrita falha com `BrokenPipeError`
    e a thread termina: ninguém espera por ela para sempre."""
    try:
        with os.fdopen(fd, "wb") as ponta:
            ponta.write(dados)
    except OSError:
        pass


def _rodar(comando, cwd, ambiente, prazo_s, cancelar: threading.Event, agora, classificar, entrada=None,
           segredo=None, encerrar=None) -> Saida:
    with tempfile.TemporaryFile("w+", encoding="utf-8", errors="replace") as out, tempfile.TemporaryFile(
        "w+", encoding="utf-8", errors="replace"
    ) as err, tempfile.TemporaryFile("w+", encoding="utf-8") as pedido:
        escritor = None
        leitura = None
        if segredo is not None:
            # nada da chave (nem da entrada) toca o disco: pipe com uma thread escritora
            leitura, escrita = os.pipe()
            escritor = threading.Thread(
                target=_alimentar, args=(escrita, f"{segredo}\n{entrada or ''}".encode("utf-8")), daemon=True,
            )
            stdin = leitura
        else:
            # a entrada vai por um arquivo (nunca um pipe que o worker precise esvaziar enquanto espera)
            if entrada is not None:
                pedido.write(entrada)
                pedido.seek(0)
            stdin = pedido if entrada is not None else subprocess.DEVNULL
        try:
            try:
                proc = subprocess.Popen(
                    comando, cwd=cwd, env=ambiente, stdout=out, stderr=err, stdin=stdin, text=True,
                    start_new_session=True,
                )
            except BaseException:
                if escritor is not None:
                    os.close(escrita)
                raise
            finally:
                if leitura is not None:
                    os.close(leitura)  # só o filho fica com a ponta de leitura: sem ele, a escrita falha
            if escritor is not None:
                escritor.start()
            limite = time.monotonic() + prazo_s
            while True:
                try:
                    proc.wait(timeout=0.5)
                    break
                except subprocess.TimeoutExpired:
                    pass
                if cancelar.is_set():
                    _encerrar(proc)
                    return Saida("cancelada", motivo="cancelada")
                if time.monotonic() >= limite:
                    _encerrar(proc)
                    return Saida("falha_tecnica", motivo=f"prazo de {prazo_s} s estourado")
            # o agente pode ter deixado filhos no grupo: nada sobrevive à execução
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            out.seek(0)
            err.seek(0)
            saida, erro = out.read(), err.read()
            if segredo:  # antes de qualquer corte: um pedaço da chave não casaria mais
                saida, erro = saida.replace(segredo, "[chave]"), erro.replace(segredo, "[chave]")
            return classificar(proc.returncode, saida, erro[-2000:], agora())
        finally:
            if escritor is not None and escritor.is_alive():
                if encerrar is not None:
                    encerrar()  # o auxiliar mata o que sobrou e solta a escritora, em vez de esperar o prazo
                escritor.join(timeout=5)


def tokens(saida: Saida) -> int:
    """Entrada, saída e escrita do cache; a leitura do cache fica de fora (repete o mesmo contexto)."""
    uso = getattr(saida, "uso", None) or {}
    return sum(int(uso.get(k) or 0) for k in ("input_tokens", "output_tokens", "cache_creation_input_tokens"))
