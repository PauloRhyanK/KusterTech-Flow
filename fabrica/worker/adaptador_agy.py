"""Adaptador do Antigravity (`agy -p`) para o worker da Fábrica 2.0 (P3d): mesmo contrato do adaptador do Claude.

Saída `--output-format json` (provada na P3a): `conversation_id`, `status` (`SUCCESS`/`ERROR`), `response`,
`usage`, `denied_actions` e `error`. As permissões de escrita (só a pasta da execução, shell com lista de negação)
e os créditos pagos desligados ficam no settings.json que o auxiliar escreve na casa descartável.
"""
import json
import re
from datetime import datetime, timedelta

from adaptador_claude import PREFIXO_DO_PEDIDO, Saida

_LIMITE = re.compile(r"quota|usage limit|rate limit|resource.?exhausted|\b429\b", re.IGNORECASE)
_MODELO = re.compile(r"invalid model selection|not recognized as a known model|model not specified", re.IGNORECASE)
# "Resets in 4h28m", "Resets in 149h53", "Resets in 2d3h"
_RESETS = re.compile(r"resets?\s+in\s+(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m?)?", re.IGNORECASE)
RETORNO_MAXIMO = timedelta(days=8)


# F1 da esteira: a volta ao agente retoma a sessão (`sessao`) em vez de repetir o pedido inteiro
RETOMA_SESSAO = False

def montar_comando(binario: str, pedido: str, modelo: str, modo: str, sessao: str | None = None) -> list[str]:
    if modo not in ("leitura", "escrita"):
        raise ValueError(f"modo desconhecido: {modo!r}")
    # sem `--settings` na linha: as permissões e os créditos desligados ficam só no settings.json que o
    # auxiliar escreve na casa descartável, e ele lê o `--mode` para não liberar shell nem escrita na leitura
    modo_do_agy = "plan" if modo == "leitura" else "accept-edits"
    # o pedido vem logo depois de -p e sempre começa com o prefixo fixo: nunca vira opção
    comando = [binario, "-p", PREFIXO_DO_PEDIDO + pedido, "--model", modelo, "--output-format", "json",
               "--mode", modo_do_agy]
    if sessao:
        comando += ["--conversation", sessao]
    return comando


def retorno(texto: str, agora: datetime) -> str | None:
    m = _RESETS.search(texto)
    if not m:
        return None
    dias, horas, minutos = (int(x) if x else 0 for x in m.groups())
    instante = agora + timedelta(days=dias, hours=horas, minutes=minutos)
    if instante <= agora or instante - agora > RETORNO_MAXIMO:
        return None
    return instante.isoformat()


def _objeto(saida: str) -> dict | None:
    try:
        dados = json.loads(saida)
        return dados if isinstance(dados, dict) else None
    except ValueError:
        pass
    for linha in reversed(saida.splitlines()):
        try:
            dados = json.loads(linha)
        except ValueError:
            continue
        if isinstance(dados, dict) and "status" in dados:
            return dados
    return None


def classificar(codigo: int, saida: str, erro: str, agora: datetime) -> Saida:
    dados = _objeto(saida)
    if dados is None:
        texto_bruto = f"{saida[-2000:]}\n{erro}"
        motivo = erro.strip()[-300:] or f"o Antigravity terminou com código {codigo} sem resultado"
        if codigo != 0 and _LIMITE.search(texto_bruto):
            return Saida("limite_de_uso", retorno_em=retorno(texto_bruto, agora))
        return Saida("falha_tecnica", motivo=motivo)
    texto = str(dados.get("response") or "")
    base = {"sessao": dados.get("conversation_id") or None, "uso": dados.get("usage")}
    negadas = [str((a or {}).get("action") or "") for a in dados.get("denied_actions") or []]
    if codigo == 0 and dados.get("status") == "SUCCESS":
        if negadas and not texto.strip():
            # negação suave: o agente parou numa permissão e não entregou nada
            return Saida("falha_tecnica", texto=texto, motivo=f"o Antigravity recusou: {', '.join(negadas)[:200]}", **base)
        return Saida("ok", texto=texto, **base)
    mensagem = f"{dados.get('error') or ''}\n{erro}"
    if _LIMITE.search(mensagem):
        return Saida("limite_de_uso", texto=texto, retorno_em=retorno(mensagem, agora), **base)
    if _MODELO.search(mensagem):
        return Saida("erro_de_configuracao", texto=texto, motivo=str(dados.get("error") or erro).strip()[:300], **base)
    motivo = str(dados.get("error") or erro).strip()[:300] or f"o Antigravity terminou com código {codigo}"
    return Saida("falha_tecnica", texto=texto, motivo=motivo, **base)


def tokens(saida: Saida) -> int:
    """Entrada sem a leitura do cache mais a saída (o pensamento já entra no total do agy)."""
    uso = saida.uso or {}
    entrada = int(uso.get("input_tokens") or 0) - int(uso.get("cache_read_tokens") or 0)
    return max(entrada, 0) + int(uso.get("output_tokens") or 0) + int(uso.get("thinking_tokens") or 0)
