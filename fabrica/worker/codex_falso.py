#!/usr/bin/env python3
"""CLI falsa do Codex (`codex exec --json`) para os testes: o comportamento sai do texto do pedido."""
import json
import pathlib
import sys

args = sys.argv[1:]
pedido = args[args.index("--") + 1]


def evento(**e):
    print(json.dumps(e))


evento(type="thread.started", thread_id="codex-falso-1")
evento(type="turn.started")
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
