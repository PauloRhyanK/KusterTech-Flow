#!/usr/bin/env python3
"""CLI falsa do Antigravity (`agy -p --output-format json`) para os testes."""
import json
import pathlib
import sys

args = sys.argv[1:]
pedido = args[args.index("-p") + 1]
modo = args[args.index("--mode") + 1]
base = {"conversation_id": "agy-falso-1", "usage": {"input_tokens": 50, "output_tokens": 3, "cache_read_tokens": 0}}
if "LIMITE" in pedido:
    print(json.dumps({**base, "status": "ERROR", "response": "", "error": "Individual quota reached. Resets in 1h5m."}))
    sys.exit(1)
if "ESCREVE" in pedido and modo == "plan":
    print(json.dumps({**base, "status": "SUCCESS", "response": "", "denied_actions": [{"action": "write_file"}]}))
    sys.exit(0)
if "ESCREVE" in pedido:
    pathlib.Path("feito.txt").write_text("ok\n")
print(json.dumps({**base, "status": "SUCCESS", "response": "pronto"}))
