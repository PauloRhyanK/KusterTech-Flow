"""Turno `conversar` do Estúdio no worker: o parceiro de planejamento responde ao dono.

Roda o Claude só leitura numa pasta vazia, ou numa cópia só leitura do repositório do projeto quando a
ideia tem projeto no escopo. O pacote do Flow (memória da conversa, painel, escopo, ferramentas) vai num
arquivo dentro da pasta do agente; a resposta é o JSON do último bloco entre os marcadores, validada pelo
Flow com o contrato do parceiro. Pesquisa na web e navegador ficam bloqueados até o dono liberar.
"""
import json
import pathlib
import threading

import adaptador_claude as ad
import gates_do_pr
import planejamento

ARQUIVO_DO_PACOTE = "_ESTUDIO_TURNO.json"
PROMPT = pathlib.Path(__file__).resolve().parent / "prompts" / "parceiro.md"


def montar_pedido() -> str:
    return PROMPT.read_text(encoding="utf-8")


def bloqueadas(conversa: dict) -> tuple[str, ...]:
    web = bool(((conversa or {}).get("ferramentas") or {}).get("web"))
    return () if web else ad.FERRAMENTAS_DA_WEB


def turno(tarefa: dict, ws, url, base, cabecalho, rodar_agente, claude: str, modelo: str,
          cancelar: threading.Event, flow, prazo_s: int) -> dict:
    """`rodar_agente(comando, copia, cancelar, prazo_s=...)`. `flow` fica para as rodadas de ferramenta (E5)."""
    conversa = tarefa.get("conversa") or {}
    repo = conversa.get("repositorio")
    if repo:
        copia = ws.preparar(url, repo, base, base, tarefa["execucaoId"], cabecalho)
    else:
        copia = ws.preparar_vazia(tarefa["execucaoId"])
    try:
        pacote = json.dumps(conversa, ensure_ascii=False, indent=2)
        ws.levar_ao_agente(copia, {ARQUIVO_DO_PACOTE: pacote})
        comando = ad.montar_comando(claude, montar_pedido(), modelo, "leitura", bloquear=bloqueadas(conversa))
        s = rodar_agente(comando, copia, cancelar, prazo_s=prazo_s)
        falha = gates_do_pr.resultado_de_falha(s)
        if falha is not None:
            return falha
        saida = planejamento.extrair_resposta(s.texto)
        if saida is None:
            return {"tipo": "saida_invalida", "motivo": "o agente não trouxe a resposta entre os marcadores"}
        if len(json.dumps(saida).encode("utf-8")) > planejamento.LIMITE_DA_SAIDA:
            return {"tipo": "saida_invalida", "motivo": "a resposta do agente passou do tamanho aceito"}
        return {"tipo": "turno", "modelo": modelo, "saida": saida}
    finally:
        ws.limpar(copia)
