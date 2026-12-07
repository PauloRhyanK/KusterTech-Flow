#!/usr/bin/env python3
"""CLI falsa do Claude Code para os testes do adaptador: o comportamento sai do texto do pedido."""
import json
import os
import pathlib
import sys
import time

args = sys.argv[1:]
pedido = args[args.index("-p") + 1]
sessao = args[args.index("--resume") + 1] if "--resume" in args else "sessao-falsa-1"


EVENTOS = []  # eventos do stream antes do resultado (ferramentas usadas)


def fim(texto, erro=False, codigo=0):
    print(json.dumps({"type": "system", "subtype": "init", "session_id": sessao}))
    for evento in EVENTOS:
        print(json.dumps(evento))
    print(json.dumps({
        "type": "result", "is_error": erro, "result": texto, "session_id": sessao,
        "usage": {"input_tokens": 10, "output_tokens": 5}, "total_cost_usd": 0.0123,
    }))
    sys.exit(codigo)


if "LIMITE" in pedido:
    fim("Claude AI usage limit reached. Resets in 2 hours.", erro=True, codigo=1)
if "MODELO" in pedido:
    fim("There's an issue with the selected model (x). It may not exist or you may not have access to it.", True, 1)
if "DEMORA" in pedido:
    time.sleep(120)
if "QUEBRA" in pedido:
    print("lixo sem json")
    sys.exit(3)
if "ESCREVE" in pedido:
    pathlib.Path("feito.txt").write_text("ok\n")
if "RESOLVE" in pedido:  # resolve o conflito do LEIA.md (tira os marcadores)
    pathlib.Path("LEIA.md").write_text("do branch e da base\n")
if "ESCREVE_CHANGELOG" in pedido:
    pathlib.Path("CHANGELOG.md").write_text("- 1.8.1\n")
if "SOBE_VERSAO" in pedido:
    pathlib.Path("package.json").write_text('{"name": "x", "version": "1.8.1"}\n')
if "PLANTA_VOLTA" in pedido:
    pathlib.Path("volta_fora.txt").write_text("fora\n")
if "Desfaça a mudança" in pedido:
    for linha in pedido.splitlines():  # desfaz só os arquivos `volta_*` que a volta listou
        nome = linha[2:].strip() if linha.startswith("- ") else ""
        if nome.startswith("volta_") and pathlib.Path(nome).exists():
            pathlib.Path(nome).unlink()
if "PLANTA_FORA" in pedido:
    pathlib.Path("fora.txt").write_text("fora\n")
if "Desfaça a mudança" in pedido and pathlib.Path("feito.txt").exists():
    pathlib.Path("feito.txt").unlink()  # a volta do escopo: desfaz só o feito.txt (o fora.txt fica)
if "VE_TELAS" in pedido:
    # o que o executor achou em .fabrica-telas/; e mexe numa tela (nada disso pode ir ao commit)
    pasta = pathlib.Path(".fabrica-telas")
    nomes = sorted(p.name for p in pasta.iterdir()) if pasta.is_dir() else []
    pathlib.Path("vistas.txt").write_text("\n".join(nomes) + "\n")
    for p in nomes:
        (pasta / p).write_text((pasta / p).read_text() + "<!-- mexido -->")
if "DESENHA" in pedido:
    pathlib.Path("_FABRICA_DESENHO.html").write_text("<!doctype html><title>Custos</title><h1>Custos</h1>\n")
    fim("desenhei")
if "_FABRICA_PLANEJAMENTO.json" in pedido:
    # turno de planejamento: lê o pacote e responde entre os marcadores, como o prompt pede
    pacote = json.loads(pathlib.Path("_FABRICA_PLANEJAMENTO.json").read_text())
    if "crítico independente" in pedido:
        resposta = {"veredito": "aprovado", "achados": []}
    elif "analista de pedidos da Fábrica" in pedido:
        resposta = {
            "classe": "pedido",
            "analise": f"O usuário pede: {pacote['titulo']}.",
            "recomendacao": "aceitar",
        }
    elif "atendente da Fábrica" in pedido:
        resposta = {
            "mensagem": f"Sobre {pacote['item']['titulo']}: nada foi para o ar.",
            "acaoSugerida": pacote["acoes"][0]["chave"],
        }
    else:
        resposta = {
            "tipo": "pergunta", "texto": f"Sobre {pacote['demanda']['titulo']}: real ou estimado?",
            "opcoes": [{"rotulo": "Os dois", "recomendada": True}, {"rotulo": "Só o real"}],
        }
    fim("investiguei.\nFABRICA_RESPOSTA_INICIO\n```json\n" + json.dumps(resposta) + "\n```\nFABRICA_RESPOSTA_FIM")
CONHECIMENTO = {"ferramenta": "conhecimento", "consulta": "retorno"}
if "Resultados das ferramentas" in pedido:
    # continuação do Estúdio (--resume): devolve o que recebeu e o que vê na pasta
    pacote = json.loads(pathlib.Path("_ESTUDIO_TURNO.json").read_text())
    ultima = (pacote.get("mensagens") or [{}])[-1].get("texto", "")
    resposta = {
        "mensagem": "com os resultados",
        "sessao": sessao,
        "tamanho": len(pedido),
        "resultados": pedido[:3000],
        "arquivos": sorted(p for p in os.listdir(".") if p != "_ESTUDIO_TURNO.json"),
    }
    if "SEMPRE_PEDE" in ultima:
        resposta["pedidosDeFerramenta"] = [CONHECIMENTO] * 5
    fim("FABRICA_RESPOSTA_INICIO\n" + json.dumps(resposta) + "\nFABRICA_RESPOSTA_FIM")
def lista(opcao):
    if opcao not in args:
        return []
    valores = []
    for a in args[args.index(opcao) + 1:]:
        if a.startswith("--"):
            break
        valores.append(a)
    return valores


if "tela.html" in pedido and pathlib.Path("tela.html").exists() and pathlib.Path("_ESTUDIO_TURNO.json").exists():
    # turno desenhar do Estúdio: o comportamento sai do pedido do dono no pacote
    pacote = json.loads(pathlib.Path("_ESTUDIO_TURNO.json").read_text())
    pedido_do_dono = pacote.get("pedido", "")
    if "LIMITE" in pedido_do_dono:
        fim("Claude AI usage limit reached. Resets in 2 hours.", erro=True, codigo=1)
    if "SEM_MARCADOR" in pedido_do_dono:
        fim("desenhei sem os marcadores")
    arquivos = sorted(os.listdir("."))
    tela = pathlib.Path("tela.html")
    if "ATALHO" in pedido_do_dono:
        tela.unlink()
        tela.symlink_to("_ESTUDIO_TURNO.json")
    elif "GRANDE" in pedido_do_dono:
        tela.write_text("a" * 250_001)
    elif "SEM_MUDANCA" not in pedido_do_dono:
        tela.write_text(tela.read_text().replace("<button ", '<button class="maior" '))
    resposta = {
        "mensagem": "Fiz o botão maior.",
        "resumo": "Botão maior",
        "mudancas": [{"sinal": "~", "texto": "Botão maior"}],
        "pedidoLido": pedido_do_dono,
        "arquivos": arquivos,
        "modoDePermissao": args[args.index("--permission-mode") + 1],
        "fontesDeConfiguracao": args[args.index("--setting-sources") + 1] if "--setting-sources" in args else None,
        "mcpEstrito": "--strict-mcp-config" in args,
        "mcpConfig": args[args.index("--mcp-config") + 1] if "--mcp-config" in args else None,
        "permitidas": lista("--allowedTools"),
        "bloqueadas": lista("--disallowedTools"),
    }
    fim("FABRICA_RESPOSTA_INICIO\n" + json.dumps(resposta) + "\nFABRICA_RESPOSTA_FIM")
if "_ESTUDIO_TURNO.json" in pedido:
    # turno do parceiro do Estúdio: o comportamento sai da última mensagem do dono no pacote
    pacote = json.loads(pathlib.Path("_ESTUDIO_TURNO.json").read_text())
    ultima = (pacote.get("mensagens") or [{}])[-1].get("texto", "")
    if "LIMITE" in ultima:
        fim("Claude AI usage limit reached. Resets in 2 hours.", erro=True, codigo=1)
    if "SEM_MARCADOR" in ultima:
        fim("respondi sem os marcadores")
    bloqueadas = lista("--disallowedTools")
    resposta = {
        "fontesDeConfiguracao": args[args.index("--setting-sources") + 1] if "--setting-sources" in args else None,
        "mcpEstrito": "--strict-mcp-config" in args,
        "mcpConfig": args[args.index("--mcp-config") + 1] if "--mcp-config" in args else None,
        "permitidas": lista("--allowedTools"),
        "mensagem": f"Sobre {pacote['ideia']['titulo']}",
        "arquivos": sorted(p for p in os.listdir(".") if p != "_ESTUDIO_TURNO.json"),
        "bloqueadas": [b for b in bloqueadas if not b.startswith("--")],
    }
    if "USA_A_WEB" in ultima:
        # duas buscas e um navegador que deram certo, uma busca negada e uma leitura (não é da web)
        for i, (nome, erro) in enumerate([("WebSearch", False), ("WebSearch", False), ("WebSearch", True),
                                         ("mcp__playwright__browser_navigate", False), ("Read", False)]):
            EVENTOS.append({"type": "assistant", "message": {"content": [
                {"type": "tool_use", "id": f"u{i}", "name": nome, "input": {}}]}})
            EVENTOS.append({"type": "user", "message": {"content": [
                {"type": "tool_result", "tool_use_id": f"u{i}", "is_error": erro}]}})
    if "PEDE_FERRAMENTA" in ultima:
        resposta["pedidosDeFerramenta"] = [CONHECIMENTO]
    if "SEMPRE_PEDE" in ultima:
        resposta["pedidosDeFerramenta"] = [CONHECIMENTO] * 5
    if "PEDE_MATERIAL" in ultima:
        resposta["pedidosDeFerramenta"] = [{
            "ferramenta": "ler_material",
            "caminhos": [{"pacoteId": "55555555-aaaa-4bbb-8ccc-000000000005", "caminho": "cais/regras.md", "secao": "Prazos"}],
        }]
    if "PEDE_PROJETO" in ultima:
        resposta["pedidosDeFerramenta"] = [{
            "ferramenta": "ler_projeto", "projetoId": "33333333-aaaa-4bbb-8ccc-000000000003",
            "caminhos": ["LEIA.md", "../fora.txt"],
        }]
    if "GRANDE" in ultima:
        resposta["mensagem"] = "x" * 70_000
    fim("pensei.\nFABRICA_RESPOSTA_INICIO\n" + json.dumps(resposta) + "\nFABRICA_RESPOSTA_FIM")
if "AMBIENTE" in pedido:
    fim(json.dumps(sorted(os.environ)))
fim("pronto " + " ".join(a for a in args if a.startswith("--")))
