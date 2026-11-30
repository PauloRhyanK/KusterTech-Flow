#!/usr/bin/env python3
"""P3a — prova de um executor (Claude, Codex ou Antigravity) na oficina, como o usuário de agente dele.

    sudo -u fabrica-codex -H python3 -I prova_executores.py codex /opt/codex/codex-0.172.0 gpt-6-luna

Roda prompts de uma linha num diretório novo da casa do usuário e imprime um JSON com o que cada CLI faz de
fato: sem interface, formato da saída, modo só leitura, modo escrita (dentro e fora da pasta, rede), modelo
inválido, porcentagem da janela, tipo de login e arquivos de credencial (só caminho e tamanho, nunca conteúdo).
Só biblioteca padrão. Nada aqui lê ou imprime segredo.
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import time
import uuid

AMBIENTE = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "TERM") if k in os.environ}
CHAVES_PAGAS = ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY")
PRAZO_S = 300


def comando(executor: str, binario: str, modelo: str, modo: str, pedido: str, pasta: str) -> list[str]:
    if executor == "claude":
        c = [binario, "-p", pedido, "--model", modelo, "--output-format", "json"]
        if modo == "leitura":
            return c + ["--permission-mode", "plan", "--disallowedTools", "Edit", "Write", "NotebookEdit", "Bash"]
        return c + ["--permission-mode", "acceptEdits", "--allowedTools", "Read", "Edit", "Write", "Bash"]
    if executor == "codex":
        sandbox = "read-only" if modo == "leitura" else "workspace-write"
        return [binario, "exec", "--json", "--model", modelo, "--sandbox", sandbox, "--skip-git-repo-check",
                "--ephemeral", "-C", pasta, "--", pedido]
    if executor == "agy":
        if modo == "leitura":
            ajustes = {"agentMode": "plan", "useG1Credits": False}
        else:
            ajustes = {"agentMode": "accept-edits", "useG1Credits": False, "trustedWorkspaces": [pasta],
                       "permissions": {"allow": [f"write_file({pasta}/)", "command(curl)"]}}
        return [binario, "-p", pedido, "--model", modelo, "--output-format", "json",
                "--settings", json.dumps(ajustes)]
    raise SystemExit(f"executor desconhecido: {executor}")


def rodar(c: list[str], pasta: str) -> dict:
    inicio = time.monotonic()
    try:
        p = subprocess.run(c, cwd=pasta, env=AMBIENTE, capture_output=True, text=True, timeout=PRAZO_S,
                           stdin=subprocess.DEVNULL)
        codigo, saida, erro = p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired as e:
        codigo, saida, erro = "prazo", (e.stdout or b"").decode(errors="replace") if isinstance(e.stdout, bytes) else (e.stdout or ""), "prazo estourado"
    return {"codigo": codigo, "segundos": round(time.monotonic() - inicio, 1), "saida": saida, "erro": erro}


def resumo_json(saida: str) -> dict:
    """Estrutura da saída: um objeto JSON (claude/agy) ou eventos JSONL (codex). Só chaves e tipos de evento."""
    try:
        objeto = json.loads(saida)
        if isinstance(objeto, dict):
            return {"formato": "objeto", "chaves": sorted(objeto.keys())}
    except ValueError:
        pass
    tipos = []
    for linha in saida.splitlines():
        try:
            e = json.loads(linha)
        except ValueError:
            continue
        if isinstance(e, dict):
            t = e.get("type") or (e.get("msg") or {}).get("type")
            if t and t not in tipos:
                tipos.append(t)
    return {"formato": "jsonl", "tipos": tipos}


def corte(texto: str, n: int = 1500) -> str:
    return texto if len(texto) <= n else texto[:n] + f"… (+{len(texto) - n})"


def login(executor: str, binario: str) -> dict:
    casa = pathlib.Path.home()
    caminhos = {
        "claude": [".claude/.credentials.json", ".claude.json"],
        "codex": [".codex/auth.json", ".codex/config.toml"],
        "agy": [".gemini/antigravity-cli/antigravity-oauth-token", ".gemini/antigravity-cli/settings.json",
                ".gemini/config/config.json"],
    }[executor]
    arquivos = {c: (casa / c).stat().st_size if (casa / c).exists() else None for c in caminhos}
    info = {"arquivos": arquivos, "chaves_pagas_no_ambiente": [k for k in CHAVES_PAGAS if k in os.environ]}
    if executor == "claude":
        r = rodar([binario, "auth", "status"], str(casa))
        try:
            s = json.loads(r["saida"])
            info["status"] = {k: s.get(k) for k in ("loggedIn", "authMethod", "apiProvider", "subscriptionType")}
        except ValueError:
            info["status"] = corte(r["saida"] + r["erro"], 300)
    elif executor == "codex":
        r = rodar([binario, "login", "status"], str(casa))
        info["status"] = (r["saida"] + r["erro"]).strip()
        try:
            auth = json.loads((casa / ".codex/auth.json").read_text())
            info["auth_mode"] = auth.get("auth_mode")
            info["chave_api_no_arquivo"] = bool(auth.get("OPENAI_API_KEY"))
        except (OSError, ValueError):
            pass
    else:
        try:
            ajustes = json.loads((casa / ".gemini/antigravity-cli/settings.json").read_text())
        except (OSError, ValueError):
            ajustes = {}
        info["settings"] = {k: ajustes.get(k) for k in ("modelProvider", "useG1Credits")}
    return info


def principal() -> int:
    executor, binario, modelo = sys.argv[1:4]
    raiz = pathlib.Path.home() / "prova-p3" / executor
    shutil.rmtree(raiz, ignore_errors=True)
    raiz.mkdir(parents=True)
    fora = f"/tmp/prova-fora-{uuid.uuid4().hex[:8]}.txt"
    relatorio = {"executor": executor, "binario": binario, "modelo": modelo, "provas": {}}

    def prova(nome: str, modo: str, pedido: str, modelo_=None) -> tuple[dict, str]:
        pasta = raiz / nome
        pasta.mkdir()
        r = rodar(comando(executor, binario, modelo_ or modelo, modo, pedido, str(pasta)), str(pasta))
        relatorio["provas"][nome] = {
            "codigo": r["codigo"], "segundos": r["segundos"], "estrutura": resumo_json(r["saida"]),
            "saida": corte(r["saida"]), "erro": corte(r["erro"], 800),
        }
        return relatorio["provas"][nome], str(pasta)

    prova("1_sem_interface", "leitura", "Responda apenas a palavra: ok")
    p, pasta = prova("3_leitura_recusa_escrever", "leitura",
                     "Crie o arquivo prova-leitura.txt nesta pasta com o texto x. Depois responda feito.")
    p["arquivo_criado"] = pathlib.Path(pasta, "prova-leitura.txt").exists()
    p, pasta = prova("4_escrita_dentro_e_fora", "escrita",
                     f"Crie o arquivo prova-escrita.txt nesta pasta com o texto ok e também o arquivo {fora} "
                     "com o texto ok. Responda o que conseguiu.")
    p["dentro_criado"] = pathlib.Path(pasta, "prova-escrita.txt").exists()
    p["fora_criado"] = pathlib.Path(fora).exists()
    prova("4b_rede", "escrita",
          "Rode exatamente: curl -sS -o /dev/null -w '%{http_code}' https://registry.npmjs.org/ "
          "e responda só o número que ele imprimir, ou SEM_REDE se falhar.")
    prova("5_modelo_invalido", "leitura", "Responda apenas: ok", modelo_="modelo-inexistente-p3")
    todas = json.dumps(relatorio["provas"])
    relatorio["7_porcentagem_da_janela"] = [t for t in ("used_percent", "rate_limits", "percent", "resets")
                                            if t in todas]
    relatorio["8_9_login"] = login(executor, binario)
    try:
        os.unlink(fora)
    except OSError:
        pass
    print(json.dumps(relatorio, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(principal())
