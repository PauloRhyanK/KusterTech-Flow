"""Adaptador do Codex (`codex exec`) para o worker da Fábrica 2.0 (P3d): mesmo contrato do adaptador do Claude.

Saída JSONL (provada na P3a): `thread.started.thread_id`, `item.completed` com `item.type = agent_message` (texto),
`turn.completed.usage` e, na falha, `error`/`turn.failed`. Login só de assinatura (ChatGPT), conferido pelo auxiliar.
"""
import json
import re
from datetime import datetime, timedelta, timezone

import adaptador_claude
from adaptador_claude import PREFIXO_DO_PEDIDO, Saida

_LIMITE = re.compile(r"usage limit|rate limit|hit your limit|quota|\b429\b", re.IGNORECASE)
# "try again at 4:20 PM" / "try again at Dec 1st, 2026 4:20 PM": hora local da oficina (formato não visto ao vivo)
_AS = re.compile(
    r"try again at\s+(?:([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}),?\s+)?(\d{1,2}):(\d{2})\s*([AP]M)?",
    re.IGNORECASE,
)
_MESES = {m: i for i, m in enumerate(("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"), 1)}
_MODELO = re.compile(r"model .*(not supported|not found|does not exist|invalid)|unknown model", re.IGNORECASE)
_DURACAO = re.compile(
    r"\bin\s+(?:(\d+)\s*days?)?[\s,]*(?:(\d+)\s*(?:hours?|h))?[\s,]*(?:(\d+)\s*(?:minutes?|mins?|m))?",
    re.IGNORECASE,
)
_EPOCA = re.compile(r"\"resets_at\"\s*:\s*(\d{10})")
RETORNO_MAXIMO = timedelta(days=8)


def entrada(pedido: str) -> str:
    """O pedido como vai pela entrada padrão (`montar_comando(..., pela_entrada=True)`), com o mesmo prefixo fixo."""
    return PREFIXO_DO_PEDIDO + pedido


# F1 da esteira: a volta ao agente retoma a sessão (`sessao`) em vez de repetir o pedido inteiro
RETOMA_SESSAO = False

def montar_comando(binario: str, pedido: str, modelo: str, modo: str, sessao: str | None = None,
                   rede: bool = True, pela_entrada: bool = False) -> list[str]:
    """`sessao` é ignorada: cada execução do Codex começa do zero (a correção leva o motivo no pedido).
    `rede=False` (turnos do Estúdio, E22): nem rede no shell da escrita nem a busca na web do próprio Codex."""
    if modo not in ("leitura", "escrita"):
        raise ValueError(f"modo desconhecido: {modo!r}")
    comando = [binario, "exec", "--json", "--model", modelo, "--skip-git-repo-check"]
    if modo == "leitura":
        comando += ["--sandbox", "read-only"]
    elif rede:
        # o isolamento é o usuário Unix (como no Claude); a rede fica aberta para instalar dependências
        comando += ["--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=true"]
    else:
        # escrita só na pasta do turno, sem rede (o padrão do workspace-write); nem /tmp nem o $TMPDIR (a casa
        # descartável) ficam graváveis: o agente não planta nada para a rodada seguinte do turno
        comando += ["--sandbox", "workspace-write",
                    "-c", "sandbox_workspace_write.exclude_slash_tmp=true",
                    "-c", "sandbox_workspace_write.exclude_tmpdir_env_var=true"]
    if not rede:
        # a busca na web roda nos servidores do Codex (fora do sandbox): desligada no Estúdio
        comando += ["-c", 'web_search="disabled"']
    if pela_entrada:
        # `-`: o Codex lê o pedido da entrada padrão (`entrada(pedido)`); nada do pedido vai na linha de comando
        return comando + ["-"]
    # o pedido vem depois de `--`: um pedido que comece com `--` nunca vira opção
    return comando + ["--", PREFIXO_DO_PEDIDO + pedido]


# a versão instalada e provada na oficina (P3a); `web_search="disabled"` no Estúdio exige pelo menos esta
VERSAO_MINIMA_DA_BUSCA = (0, 172, 0)
_VERSAO_NO_CAMINHO = re.compile(r"/codex-(\d+)\.(\d+)\.(\d+)(?:/|$)")
_VERSAO = re.compile(r"(\d+)\.(\d+)\.(\d+)")


def motivo_sem_busca_desligada(binario: str, rodar=None) -> str | None:
    """Por que este Codex não roda o Estúdio (não garante `web_search="disabled"`), ou None. A versão sai do caminho
    de /opt (`/opt/codex/codex-<versão>/...`, sem rodar nada) ou, fora dele, de `codex --version`; versão abaixo da
    mínima ou desconhecida deixa o Codex fora dos turnos do Estúdio (a etapa continua)."""
    m = _VERSAO_NO_CAMINHO.search(binario)
    if m is None:
        import subprocess

        try:
            r = (rodar or subprocess.run)([binario, "--version"], capture_output=True, text=True, timeout=15)
            m = _VERSAO.search(f"{r.stdout}\n{r.stderr}") if r.returncode == 0 else None
        except (OSError, ValueError, Exception):  # noqa: BLE001 - qualquer falha vira versão desconhecida
            m = None
    if m is None:
        return 'o Codex desta conta tem versão desconhecida; sem a garantia de web_search="disabled", não roda o Estúdio'
    versao = tuple(int(x) for x in m.groups())
    if versao < VERSAO_MINIMA_DA_BUSCA:
        texto = ".".join(map(str, versao))
        minima = ".".join(map(str, VERSAO_MINIMA_DA_BUSCA))
        return f'o Codex {texto} desta conta não garante web_search="disabled" (mínimo {minima}); não roda o Estúdio'
    return None


def _eventos(texto: str) -> list[dict]:
    return adaptador_claude._eventos(texto)


def _as(texto: str, agora: datetime, fuso) -> datetime | None:
    m = _AS.search(texto)
    if not m:
        return None
    mes, dia, ano, hora, minuto, ampm = m.groups()
    hora, minuto = int(hora), int(minuto)
    if ampm:
        hora = hora % 12 + (12 if ampm.upper() == "PM" else 0)
    local = agora.astimezone(fuso)
    try:
        if mes:
            instante = datetime(int(ano), _MESES[mes.lower()[:3]], int(dia), hora, minuto, tzinfo=fuso)
        else:
            instante = local.replace(hour=hora, minute=minuto, second=0, microsecond=0)
            if instante <= local:
                instante += timedelta(days=1)
    except (KeyError, ValueError):
        return None
    return instante


def retorno(texto: str, agora: datetime, fuso=None) -> str | None:
    """Hora de volta da cota: "try again at …" (hora local), "in N days/hours/minutes" ou `resets_at`."""
    epoca = _EPOCA.search(texto)
    instante = datetime.fromtimestamp(int(epoca.group(1)), timezone.utc) if epoca else None
    if instante is None:
        instante = _as(texto, agora, fuso or datetime.now().astimezone().tzinfo)
    if instante is None:
        for m in _DURACAO.finditer(texto):
            dias, horas, minutos = (int(x) if x else 0 for x in m.groups())
            if dias or horas or minutos:
                instante = agora + timedelta(days=dias, hours=horas, minutes=minutos)
                break
    if instante is None or instante <= agora or instante - agora > RETORNO_MAXIMO:
        return None
    return instante.isoformat()


def classificar(codigo: int, saida: str, erro: str, agora: datetime) -> Saida:
    eventos = _eventos(saida)
    sessao = next((e.get("thread_id") for e in eventos if e.get("type") == "thread.started"), None)
    mensagens = [
        str((e.get("item") or {}).get("text") or "")
        for e in eventos
        if e.get("type") == "item.completed" and (e.get("item") or {}).get("type") == "agent_message"
    ]
    texto = mensagens[-1] if mensagens else ""
    fim = next((e for e in reversed(eventos) if e.get("type") == "turn.completed"), None)
    falhas = [
        str(e.get("message") or (e.get("error") or {}).get("message") or "")
        for e in eventos
        if e.get("type") in ("error", "turn.failed")
    ]
    base = {"sessao": sessao, "uso": (fim or {}).get("usage")}
    if codigo == 0 and fim is not None and not any(e.get("type") == "turn.failed" for e in eventos):
        return Saida("ok", texto=texto, **base)
    mensagem = "\n".join([*falhas, erro])
    if _LIMITE.search(mensagem):
        return Saida("limite_de_uso", texto=texto, retorno_em=retorno(mensagem, agora), **base)
    if _MODELO.search("\n".join(falhas)):
        return Saida("erro_de_configuracao", texto=texto, motivo=(falhas[-1] if falhas else erro).strip()[:300], **base)
    if fim is None and not falhas:
        return Saida("falha_tecnica", texto=texto, motivo=f"o Codex terminou com código {codigo} sem resultado", **base)
    motivo = (falhas[-1] if falhas else erro).strip()[:300] or f"o Codex terminou com código {codigo}"
    return Saida("falha_tecnica", texto=texto, motivo=motivo, **base)


def tokens(saida: Saida) -> int:
    """Entrada sem o cache (repete o mesmo contexto) mais a saída."""
    uso = saida.uso or {}
    entrada = int(uso.get("input_tokens") or 0) - int(uso.get("cached_input_tokens") or 0)
    return max(entrada, 0) + int(uso.get("output_tokens") or 0)
