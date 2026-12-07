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


_ARQUIVO_DA_TELA = r"^saida/telas/[a-z0-9-]{1,60}\.html$"
_ARQUIVO_DO_DIAGRAMA = r"^saida/diagramas/[a-z0-9-]{1,60}\.html$"
_PAPEIS = ["seguranca", "dados", "interface", "segunda_opiniao"]

# os campos são os do Flow (`src/modules/estudio/ferramentas-da-sessao.ts`; as leituras, `pedidoDeFerramentaSchema`)
FERRAMENTAS: dict[str, dict] = {
    "propor_decisao": {
        "description": "Propõe uma decisão no painel da ideia, numa frase curta (acima de 500 caracteres é cortada). "
                       "Para trocar uma decisão aprovada, `substitui` é o id dela; `ref` é uma ref que uma leitura "
                       "desta resposta devolveu.",
        "inputSchema": _objeto({
            "texto": _texto(500), "substitui": _texto(None, description="id da decisão aprovada que esta troca"),
            "ref": _texto(None, description="ref devolvida por uma leitura desta resposta"),
        }, ["texto"]),
    },
    "abrir_pendencia": {
        "description": "Abre uma pendência no painel: o que falta para o plano, dito para o dono.",
        "inputSchema": _objeto({"texto": _texto(500), "bloqueia": {"type": "boolean"}}, ["texto"]),
    },
    "registrar_material": {
        "description": "Registra um material da ideia (referência ou pesquisa).",
        "inputSchema": _objeto({
            "titulo": _texto(200), "tipo": _texto(None, enum=["referencia", "pesquisa"]), "resumo": _texto(500),
            "ref": _texto(None, description="ref devolvida por uma leitura desta resposta"),
        }, ["titulo", "tipo"]),
    },
    "perguntar": {
        "description": "Faz uma pergunta ao dono, com até 4 botões, que aparece no fim da resposta. Uma por vez.",
        "inputSchema": _objeto({
            "texto": _texto(1000),
            "opcoes": {"type": "array", "maxItems": 4, "items": _texto(120)},
            "bloqueia": {"type": "boolean"},
        }, ["texto"]),
    },
    "gravar_tela": {
        "description": "Publica no Canvas uma tela que você gravou em saida/telas/<nome>.html. Mesmo nome de uma "
                       "tela do Canvas vira versão nova dela (`sobre` é o número da versão de que você partiu).",
        "inputSchema": _objeto({
            "nome": _texto(80), "trilha": _texto(60), "formato": _texto(None, enum=["computador", "celular"]),
            "arquivo": _texto(None, pattern=_ARQUIVO_DA_TELA, description="saida/telas/<nome>.html"),
            "resumo": _texto(120), "sobre": {"type": "integer", "minimum": 1},
        }, ["nome", "trilha", "arquivo", "resumo"]),
    },
    "gravar_diagrama": {
        "description": "Publica como material da ideia um diagrama HTML que você gravou em saida/diagramas/.",
        "inputSchema": _objeto({
            "titulo": _texto(200),
            "arquivo": _texto(None, pattern=_ARQUIVO_DO_DIAGRAMA, description="saida/diagramas/<nome>.html"),
            "resumo": _texto(500),
        }, ["titulo", "arquivo"]),
    },
    "ler_material": {
        "description": "Lê até 5 arquivos dos pacotes anexados à ideia (ou só uma seção ##). Copie o caminho do "
                       "índice do pacote; nunca adivinhe.",
        "inputSchema": _objeto({
            "caminhos": {"type": "array", "minItems": 1, "maxItems": 5, "items": _objeto({
                "pacoteId": _texto(), "caminho": _texto(300), "secao": _texto(200),
            }, ["pacoteId", "caminho"])},
        }, ["caminhos"]),
    },
    "conhecimento": {
        "description": "Busca regras, decisões e trechos de reuniões no conhecimento, dentro do escopo da ideia.",
        "inputSchema": _objeto({"consulta": _texto(300)}, ["consulta"]),
    },
    "demandas_parecidas": {
        "description": "Procura demandas parecidas nos projetos do escopo (\"já existe algo assim?\").",
        "inputSchema": _objeto({"consulta": _texto(300)}, ["consulta"]),
    },
    "ler_projeto": {
        "description": ("Confere os repositórios liberados de um projeto do escopo. Na sessão ao vivo não lê "
                        "arquivos nem a árvore: só confirma quais repositórios existem."),
        "inputSchema": _objeto({
            "projetoId": _texto(None, description="id de escopo.projetos"),
            "caminhos": {"type": "array", "maxItems": 5, "items": _texto(300)},
        }, ["projetoId"]),
    },
    "chamar_especialista": {
        "description": "Põe um pedido para um especialista na fila da Fábrica; ele responde na conversa depois.",
        "inputSchema": _objeto({"papel": _texto(None, enum=_PAPEIS), "pergunta": _texto(500)}, ["papel", "pergunta"]),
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
