#!/usr/bin/env python3
"""CLI falsa do Codex (`codex exec --json`) para os testes: o comportamento sai do texto do pedido."""
import json
import pathlib
import sys

args = sys.argv[1:]
if args and args[0] == "--version":
    print("codex-cli 0.172.0")
    sys.exit(0)
# `codex exec ... -`: o pedido vem pela entrada padrão (o Estúdio); senão, depois de `--`
pedido = sys.stdin.read() if args and args[-1] == "-" else args[args.index("--") + 1]


def evento(**e):
    print(json.dumps(e))


evento(type="thread.started", thread_id="codex-falso-1")
evento(type="turn.started")


def fim(texto):
    evento(type="item.completed", item={"type": "agent_message", "text": texto})
    evento(type="turn.completed", usage={"input_tokens": 100, "cached_input_tokens": 40, "output_tokens": 7})
    sys.exit(0)


def isolamento():
    return {
        "sandbox": args[args.index("--sandbox") + 1],
        "rede": "sandbox_workspace_write.network_access=true" in args,
        "buscaDesligada": 'web_search="disabled"' in args,
        "busca": "--search" in args,
    }


MARCADO = "FABRICA_RESPOSTA_INICIO\n{}\nFABRICA_RESPOSTA_FIM"
if "tela.html" in pedido and pathlib.Path("tela.html").exists() and pathlib.Path("_ESTUDIO_TURNO.json").exists():
    # turno desenhar do Estúdio (E22): muda a tela e responde entre os marcadores
    tela = pathlib.Path("tela.html")
    tela.write_text(tela.read_text().replace("<button ", '<button class="maior" '))
    fim(MARCADO.format(json.dumps({"mensagem": "Fiz o botão maior.", "resumo": "Botão maior", **isolamento()})))
if "_ESTUDIO_TURNO.json" in pedido or "Resultados das ferramentas" in pedido:
    # turnos do Estúdio (E22): o comportamento sai da última mensagem do pacote
    pacote = json.loads(pathlib.Path("_ESTUDIO_TURNO.json").read_text())
    ultima = (pacote.get("mensagens") or [{}])[-1].get("texto", "")
    continuacao = "Resultados das ferramentas" in pedido
    if "LIMITE" in ultima:
        msg = "You've hit your usage limit. Try again in 2 hours."
        evento(type="error", message=msg)
        evento(type="turn.failed", error={"message": msg})
        sys.exit(1)
    if "SEM_JSON" in ultima:
        fim("Não sei responder no formato.")
    resposta = {
        "mensagem": f"Sobre {pacote['ideia']['titulo']}",
        "webNoPacote": (pacote.get("ferramentas") or {}).get("web"),
        "liberadas": (pacote.get("ferramentas") or {}).get("liberadas"),
        "continuacao": continuacao,
        "pedidoTemOPrompt": "FABRICA_RESPOSTA_INICIO" in pedido,
        "resultadosNoPedido": "Retorno só até 30 dias" in pedido,
        "pacoteNoPedido": "_ESTUDIO_TURNO.json" in pedido,
        "bytesDoPedido": len(pedido.encode("utf-8")),
        "notaDeCorte": "cortados para caber" in pedido,
        **isolamento(),
    }
    if "PEDE_FERRAMENTA" in ultima and not continuacao:
        resposta["pedidosDeFerramenta"] = [{"ferramenta": "conhecimento", "consulta": "retorno"}]
    if "SEMPRE_PEDE" in ultima:
        resposta["pedidosDeFerramenta"] = [{"ferramenta": "conhecimento", "consulta": "retorno"}]
    if "CERCA" in ultima:
        fim("Aqui está:\n```json\n" + json.dumps(resposta) + "\n```")
    fim("pensei.\n" + MARCADO.format(json.dumps(resposta)))
if "LIMITE" in pedido:
    msg = "You've hit your usage limit. Try again in 2 hours."
    evento(type="error", message=msg)
    evento(type="turn.failed", error={"message": msg})
    sys.exit(1)
if "ESCREVE" in pedido:
    if "read-only" in args:
        evento(type="item.completed", item={"type": "agent_message", "text": "pasta só de leitura"})
    else:
        pathlib.Path("feito.txt").write_text("ok\n")
        evento(type="item.completed", item={"type": "agent_message", "text": "escrevi"})
else:
    evento(type="item.completed", item={"type": "agent_message", "text": "pronto"})
evento(type="turn.completed", usage={"input_tokens": 100, "cached_input_tokens": 40, "output_tokens": 7})
