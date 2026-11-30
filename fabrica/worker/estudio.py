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


def web_liberada(conversa: dict) -> bool:
    return bool(((conversa or {}).get("ferramentas") or {}).get("web"))


def servidores_mcp(mcp_config: str | None) -> list[str]:
    """Os nomes dos servidores na config de MCP do worker (JSON `{"mcpServers": {...}}`); inválida: nenhum."""
    try:
        servidores = json.loads(mcp_config or "{}").get("mcpServers") or {}
    except (ValueError, AttributeError):
        return []
    return [n for n in servidores if isinstance(n, str) and n.replace("-", "").replace("_", "").isalnum()]


def opcoes_do_agente(conversa: dict, mcp_do_navegador: str | None) -> dict:
    """Sempre isolado da configuração e dos MCPs do repositório e da conta. Antes de o dono liberar: busca e
    leitura de páginas bloqueadas, nenhum MCP. Liberada: só elas e o MCP do navegador da config do worker."""
    if not web_liberada(conversa):
        return {"isolar": True, "bloquear": ad.FERRAMENTAS_DA_WEB}
    servidores = servidores_mcp(mcp_do_navegador)
    return {
        "isolar": True,
        "permitir": (*ad.FERRAMENTAS_DA_WEB, *(f"mcp__{n}" for n in servidores)),
        "mcp_config": mcp_do_navegador if servidores else None,
    }


def turno(tarefa: dict, ws, url, base, cabecalho, rodar_agente, claude: str, modelo: str,
          cancelar: threading.Event, flow, prazo_s: int, mcp_do_navegador: str | None = None) -> dict:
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
        comando = ad.montar_comando(
            claude, montar_pedido(), modelo, "leitura", **opcoes_do_agente(conversa, mcp_do_navegador)
        )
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
