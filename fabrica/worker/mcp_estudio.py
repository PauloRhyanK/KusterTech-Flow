#!/usr/bin/env python3
"""Servidor MCP `flow-estudio`, por stdio (JSON-RPC 2.0, uma mensagem por linha), que roda dentro da caixa do Estúdio.

Só repassa as chamadas das ferramentas, como uma linha JSON `{"nome", "entrada"}`, ao socket Unix montado em
`FLOW_ESTUDIO_SOCKET` (padrão `/run/estudio/ferramentas.sock`), e devolve a linha de resposta. Não abre nenhuma outra
conexão e nunca vê token: quem fala com o Flow é o atendente, do outro lado do socket. Os limites de texto do
`inputSchema` são só dica; o Flow corta e valida. Só biblioteca padrão.
"""
import json
import os
import socket
import sys

SOCKET_PADRAO = "/run/estudio/ferramentas.sock"
PRAZO_S = 120
VERSAO_PADRAO = "2024-11-05"


def _texto(maximo: int | None = None, **extra) -> dict:
    return {"type": "string", **({"maxLength": maximo} if maximo else {}), **extra}


def _objeto(propriedades: dict, obrigatorios: list[str]) -> dict:
    return {"type": "object", "properties": propriedades, "required": obrigatorios}


FERRAMENTAS: dict[str, dict] = {
    "propor_decisao": {
        "description": "Propõe uma decisão no painel da ideia (acima de 500 caracteres é cortada).",
        "inputSchema": _objeto({
            "texto": _texto(500), "substitui": _texto(), "ref": _texto(),
        }, ["texto"]),
    },
    "abrir_pendencia": {
        "description": "Abre uma pendência no painel da ideia.",
        "inputSchema": _objeto({"texto": _texto(500), "bloqueia": {"type": "boolean"}}, ["texto", "bloqueia"]),
    },
    "registrar_material": {
        "description": "Registra um material da ideia.",
        "inputSchema": _objeto({
            "titulo": _texto(200), "tipo": _texto(), "resumo": _texto(), "ref": _texto(),
        }, ["titulo", "tipo"]),
    },
    "perguntar": {
        "description": "Faz uma pergunta ao dono, com até 4 botões, ao fim da resposta.",
        "inputSchema": _objeto({
            "texto": _texto(1000),
            "opcoes": {"type": "array", "maxItems": 4, "items": _texto(120)},
            "bloqueia": {"type": "boolean"},
        }, ["texto", "bloqueia"]),
    },
    "gravar_tela": {
        "description": "Publica no Canvas uma tela HTML gravada em saida/telas/.",
        "inputSchema": _objeto({
            "nome": _texto(80), "trilha": _texto(), "formato": _texto(),
            "arquivo": _texto(None, description="caminho em saida/telas/*.html"),
            "resumo": _texto(120), "sobre": _texto(),
        }, ["nome", "trilha", "formato", "arquivo", "resumo"]),
    },
    "gravar_diagrama": {
        "description": "Publica como material um diagrama HTML gravado em saida/diagramas/.",
        "inputSchema": _objeto({
            "titulo": _texto(200), "arquivo": _texto(None, description="caminho em saida/diagramas/*.html"),
            "resumo": _texto(),
        }, ["titulo", "arquivo"]),
    },
    "ler_material": {
        "description": "Lê um material da ideia.",
        "inputSchema": _objeto({"ref": _texto()}, ["ref"]),
    },
    "conhecimento": {
        "description": "Busca na base de conhecimento do projeto.",
        "inputSchema": _objeto({"consulta": _texto()}, ["consulta"]),
    },
    "demandas_parecidas": {
        "description": "Procura demandas parecidas com um texto.",
        "inputSchema": _objeto({"texto": _texto()}, ["texto"]),
    },
    "ler_projeto": {
        "description": "Lê um arquivo do projeto.",
        "inputSchema": _objeto({"caminho": _texto()}, ["caminho"]),
    },
    "chamar_especialista": {
        "description": "Põe um pedido para um especialista na fila da Fábrica.",
        "inputSchema": _objeto({"papel": _texto(), "pergunta": _texto()}, ["papel", "pergunta"]),
    },
}


def chamar_socket(nome: str, entrada: dict, caminho: str | None = None) -> dict:
    """Uma linha JSON ao socket, uma linha de volta: `{"resultado": ...}` ou `{"erro": "..."}`."""
    caminho = caminho or os.environ.get("FLOW_ESTUDIO_SOCKET", SOCKET_PADRAO)
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
            s.settimeout(PRAZO_S)
            s.connect(caminho)
            s.sendall((json.dumps({"nome": nome, "entrada": entrada}) + "\n").encode())
            dados = b""
            while not dados.endswith(b"\n"):
                pedaco = s.recv(65536)
                if not pedaco:
                    break
                dados += pedaco
        resposta = json.loads(dados.decode() or "null")
    except (OSError, ValueError):
        return {"erro": "as ferramentas do Estúdio não responderam; tente de novo em instantes"}
    if not isinstance(resposta, dict):
        return {"erro": "resposta inválida das ferramentas do Estúdio"}
    return resposta


def _resultado_da_ferramenta(resposta: dict) -> dict:
    if "erro" in resposta and resposta["erro"]:
        return {"content": [{"type": "text", "text": json.dumps({"erro": resposta["erro"]}, ensure_ascii=False)}],
                "isError": True}
    return {"content": [{"type": "text", "text": json.dumps(resposta.get("resultado"), ensure_ascii=False)}]}


def tratar(mensagem: dict, caminho_do_socket: str | None = None) -> dict | None:
    """Devolve a resposta JSON-RPC, ou `None` para notificação (sem id) e métodos que não se respondem."""
    metodo = mensagem.get("method")
    identificador = mensagem.get("id")
    if identificador is None or not isinstance(metodo, str):
        return None

    def ok(resultado: dict) -> dict:
        return {"jsonrpc": "2.0", "id": identificador, "result": resultado}

    def erro(codigo: int, texto: str) -> dict:
        return {"jsonrpc": "2.0", "id": identificador, "error": {"code": codigo, "message": texto}}

    if metodo == "initialize":
        parametros = mensagem.get("params") if isinstance(mensagem.get("params"), dict) else {}
        return ok({
            "protocolVersion": parametros.get("protocolVersion") or VERSAO_PADRAO,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "flow-estudio", "version": "1"},
        })
    if metodo == "ping":
        return ok({})
    if metodo == "tools/list":
        return ok({"tools": [{"name": nome, **definicao} for nome, definicao in FERRAMENTAS.items()]})
    if metodo == "tools/call":
        parametros = mensagem.get("params") if isinstance(mensagem.get("params"), dict) else {}
        nome = parametros.get("name")
        entrada = parametros.get("arguments") if isinstance(parametros.get("arguments"), dict) else {}
        if nome not in FERRAMENTAS:
            return ok({"content": [{"type": "text", "text": json.dumps({"erro": f"ferramenta desconhecida: {nome}"})}],
                       "isError": True})
        return ok(_resultado_da_ferramenta(chamar_socket(nome, entrada, caminho_do_socket)))
    return erro(-32601, f"método desconhecido: {metodo}")


def servir(entrada=None, saida=None) -> None:
    entrada = entrada or sys.stdin
    saida = saida or sys.stdout
    for linha in entrada:
        linha = linha.strip()
        if not linha:
            continue
        try:
            mensagem = json.loads(linha)
        except ValueError:
            saida.write(json.dumps({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "JSON inválido"}}) + "\n")
            saida.flush()
            continue
        resposta = tratar(mensagem) if isinstance(mensagem, dict) else None
        if resposta is not None:
            saida.write(json.dumps(resposta, ensure_ascii=False) + "\n")
            saida.flush()


if __name__ == "__main__":
    servir()
