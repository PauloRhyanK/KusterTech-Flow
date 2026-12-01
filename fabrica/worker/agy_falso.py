#!/usr/bin/env python3
"""CLI falsa do Antigravity (`agy -p --output-format json`) para os testes."""
import json
import pathlib
import sys

args = sys.argv[1:]
pedido = args[args.index("-p") + 1]
modo = args[args.index("--mode") + 1]
base = {"conversation_id": "agy-falso-1", "usage": {"input_tokens": 50, "output_tokens": 3, "cache_read_tokens": 0}}
sessao = args[args.index("--conversation") + 1] if "--conversation" in args else None
if "_ESTUDIO_TURNO.json" in pedido or "Resultados das ferramentas" in pedido:
    # turnos do Estúdio (E22): o comportamento sai da última mensagem do pacote
    pacote = json.loads(pathlib.Path("_ESTUDIO_TURNO.json").read_text())
    ultima = (pacote.get("mensagens") or [{}])[-1].get("texto", "")
    continuacao = "Resultados das ferramentas" in pedido
    if "LIMITE" in ultima:
        print(json.dumps({**base, "status": "ERROR", "response": "", "error": "Individual quota reached. Resets in 1h5m."}))
        sys.exit(1)
    resposta = {
        "mensagem": f"Sobre {pacote['ideia']['titulo']}",
        "modo": modo,
        "conversa": sessao,
        "continuacao": continuacao,
        "webNoPacote": (pacote.get("ferramentas") or {}).get("web"),
        "liberadas": (pacote.get("ferramentas") or {}).get("liberadas"),
    }
    if "PEDE_FERRAMENTA" in ultima and not continuacao:
        resposta["pedidosDeFerramenta"] = [{"ferramenta": "conhecimento", "consulta": "retorno"}]
    texto = "FABRICA_RESPOSTA_INICIO\n" + json.dumps(resposta) + "\nFABRICA_RESPOSTA_FIM"
    print(json.dumps({**base, "status": "SUCCESS", "response": texto}))
    sys.exit(0)
if "LIMITE" in pedido:
    print(json.dumps({**base, "status": "ERROR", "response": "", "error": "Individual quota reached. Resets in 1h5m."}))
    sys.exit(1)
if "ESCREVE" in pedido and modo == "plan":
    print(json.dumps({**base, "status": "SUCCESS", "response": "", "denied_actions": [{"action": "write_file"}]}))
    sys.exit(0)
if "ESCREVE" in pedido:
    pathlib.Path("feito.txt").write_text("ok\n")
print(json.dumps({**base, "status": "SUCCESS", "response": "pronto"}))
