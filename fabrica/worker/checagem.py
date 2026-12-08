"""Checagem rápida antes do push (F1 da esteira): vermelha, segura o PR.

Sem veredito por tempo (124), o worker entrega assim mesmo e avisa no PR e na Saúde do Flow.

Roda no mesmo contêiner da verificação (o `verificacao` do `.fabrica/config.json` da base), sobre um commit local
que nunca sai da máquina, com o prazo da checagem. A config vem sempre da base: o agente não afrouxa a checagem.
"""
import contextlib
import json
import shlex

import gates_do_pr

PRAZO_PADRAO = 600
PRAZO_MAXIMO = 1800
PRAZO_MINIMO = 60
MOTIVO_DO_TEMPO = "a checagem rápida estourou o tempo (código 124)"


def _prazo_valido(prazo) -> bool:
    return isinstance(prazo, int) and not isinstance(prazo, bool) and PRAZO_MINIMO <= prazo <= PRAZO_MAXIMO


def checagem_da_config(texto_da_base: str | None, verificacao_da_etapa: str):
    """`{"comando", "conteiner"}`; None sem contêiner de verificação ou sem comando; str com o motivo se inválida."""
    try:
        dados = json.loads(texto_da_base or "")
    except ValueError:
        return None
    if not isinstance(dados, dict) or not isinstance(dados.get("verificacao"), dict):
        return None
    bloco = dados.get("checagemRapida")
    if bloco is None:
        comando, prazo = verificacao_da_etapa or "", PRAZO_PADRAO
    elif not isinstance(bloco, dict):
        return "checagemRapida inválida em .fabrica/config.json"
    else:
        comando = bloco.get("comando")
        if not isinstance(comando, str) or not comando.strip():
            return "checagemRapida.comando inválido em .fabrica/config.json"
        prazo = bloco.get("prazo", PRAZO_PADRAO)
        if not _prazo_valido(prazo):
            return f"checagemRapida.prazo inválido em .fabrica/config.json (de {PRAZO_MINIMO} a {PRAZO_MAXIMO} s)"
    if not comando.strip():
        return None
    return {"comando": comando, "conteiner": {**dados["verificacao"], "prazo": prazo}}


def rodar_checagem(ws, copia, verificador, checagem: dict, mudados: list[str], segredos=(), vaga=None) -> dict:
    """`{"ok": True}`, `{"ok": False, "saida"}` ou `{"falha": resultado_do_contrato}`; o commit local sempre sai."""
    comando = checagem["comando"].replace("$ARQUIVOS", " ".join(shlex.quote(m) for m in mudados))
    # retomando o que uma tentativa anterior guardou, pode não haver nada novo a commitar: confere o head como está
    novo = ws.mudou_desde_o_head(copia)
    sha = ws.commitar_local(copia, "fabrica: checagem rápida") if novo else ws.head(copia)
    try:
        # F2a: uma verificação por vez em cada máquina; o prazo só conta depois da vaga
        with (vaga or contextlib.nullcontext)():
            r = verificador(str(copia.limpa), sha, comando, conteiner=checagem["conteiner"])
    finally:
        if novo:
            ws.desfazer_commit_local(copia)
    if r.get("interno") or r.get("imagemIndisponivel"):
        return {"falha": {"tipo": "falha_tecnica", "motivo": f"verificador: {str(r.get('saida') or '')[:300]}".strip()}}
    codigo = int(r["codigo"])
    if codigo == 124:
        return {"falha": {"tipo": "falha_tecnica", "motivo": MOTIVO_DO_TEMPO}}
    if codigo == 0:
        return {"ok": True}
    return {"ok": False, "saida": gates_do_pr.trecho_da_saida(r.get("saida"), segredos) or f"código {codigo}"}
