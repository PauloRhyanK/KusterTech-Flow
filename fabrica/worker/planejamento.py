"""Turnos de planejamento do worker: o planejador pergunta ou propõe o plano; o crítico confere; o atendente
responde ao dono no Decidir (D8); o analista lê o pedido de um usuário e recomenda ao dono (F4).

Os dois rodam numa cópia só para leitura do repositório da demanda (na branch padrão), sem credencial e sem
entregar nada. O pacote do Flow vai num arquivo dentro do pacote do agente; a resposta é o JSON do último
bloco entre os marcadores. O Flow valida o formato: aqui só se confere que é um objeto e cabe no envio.
"""
import json
import pathlib
import re
import threading

import adaptador_claude as ad
import gates_do_pr

ARQUIVO_DO_PACOTE = "_FABRICA_PLANEJAMENTO.json"
INICIO = "FABRICA_RESPOSTA_INICIO"
FIM = "FABRICA_RESPOSTA_FIM"
# o Flow aceita até 64 KB no envio do turno; sobra espaço para o envelope
LIMITE_DA_SAIDA = 60_000
PROMPTS = pathlib.Path(__file__).resolve().parent / "prompts"
# `atender` (D8): o atendente do Decidir roda como o planejador, com o pacote do atendimento
# `analisar_pedido` (F4): o analista lê o pedido de um usuário e recomenda ao dono (só leitura, como o crítico)
PAPEL = {"planejar": "planejador", "criticar": "critico", "atender": "atendente", "analisar_pedido": "analista"}
PROMPT = {
    "planejar": "planejar.md",
    "criticar": "criticar.md",
    "atender": "atender.md",
    "analisar_pedido": "analisar_pedido.md",
}
CAMPO_DO_PACOTE = {"atender": "atendimento", "analisar_pedido": "analise"}


def montar_pedido(tarefa: dict) -> str:
    return (PROMPTS / PROMPT[tarefa["finalidade"]]).read_text(encoding="utf-8")


def extrair_resposta(texto: str) -> dict | None:
    """O JSON do último bloco entre os marcadores, ou None."""
    if not isinstance(texto, str):
        return None
    inicio = texto.rfind(INICIO)
    if inicio < 0:
        return None
    fim = texto.find(FIM, inicio + len(INICIO))
    if fim < 0:
        return None
    corpo = texto[inicio + len(INICIO):fim].strip()
    corpo = re.sub(r"^```[A-Za-z]*\s*\n", "", corpo)
    corpo = re.sub(r"\n?```\s*$", "", corpo)
    try:
        dados = json.loads(corpo)
    except (ValueError, RecursionError):
        return None
    return dados if isinstance(dados, dict) else None


def turno(tarefa, ws, url, base, cabecalho, rodar_agente, claude, modelo, cancelar: threading.Event) -> dict:
    """`rodar_agente(comando, copia, cancelar)` roda o Claude na pasta do agente (isolada ou local)."""
    copia = ws.preparar(url, tarefa["repo"], base, base, tarefa["execucaoId"], cabecalho)
    try:
        campo = CAMPO_DO_PACOTE.get(tarefa["finalidade"], "planejamento")
        pacote = json.dumps(tarefa.get(campo) or {}, ensure_ascii=False, indent=2)
        ws.levar_ao_agente(copia, {ARQUIVO_DO_PACOTE: pacote})
        comando = ad.montar_comando(claude, montar_pedido(tarefa), modelo, "leitura")
        s = rodar_agente(comando, copia, cancelar)
        falha = gates_do_pr.resultado_de_falha(s)
        if falha is not None:
            return falha
        saida = extrair_resposta(s.texto)
        if saida is None:
            return {"tipo": "saida_invalida", "motivo": "o agente não trouxe a resposta entre os marcadores"}
        # medido como o flow.py envia (json.dumps padrão, com escapes ASCII)
        if len(json.dumps(saida).encode("utf-8")) > LIMITE_DA_SAIDA:
            return {"tipo": "saida_invalida", "motivo": "a resposta do agente passou do tamanho aceito"}
        return {"tipo": "turno", "modelo": modelo, "saida": saida}
    finally:
        ws.limpar(copia)
