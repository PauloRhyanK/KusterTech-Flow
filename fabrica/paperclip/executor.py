"""Consumidor do canal nativo. Derivado da sessão com reserva validada no piloto."""
import argparse
import base64
import fcntl
import hmac
import json
import os
import queue
import shutil
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

PROTOCOLO = "flow.paperclip.v1"
MODELO = "gpt-5.6-luna"
RESERVA_SEGUNDOS = 30
FOLGA_DA_RESERVA = 10
TETO_SEGUNDOS = 600
ESQUEMA_RESULTADO = {
    "type": "object",
    "additionalProperties": False,
    "required": ["resumo", "evidencias", "aprendizado", "bloqueado"],
    "properties": {
        "resumo": {"type": "string"},
        "evidencias": {"type": "array", "items": {"type": "string"}},
        "aprendizado": {"type": ["string", "null"]},
        "bloqueado": {"type": "boolean"},
    },
}


class SemRedirecionamento(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def cliente(url, token):
    endereco = urlsplit(url)
    if (endereco.username or endereco.password or endereco.query or endereco.fragment
            or endereco.path not in ("", "/") or not endereco.hostname
            or not (endereco.scheme == "https"
                    or endereco.scheme == "http" and endereco.hostname == "127.0.0.1")):
        raise ValueError("Endereço do Paperclip inválido")
    abrir = build_opener(SemRedirecionamento()).open

    def chamar(path, dados):
        try:
            with abrir(Request(
                url.rstrip("/") + "/api" + path,
                data=json.dumps(dados).encode(),
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                method="POST",
            ), timeout=24 if "waitSec" in dados else 4) as resposta:
                return resposta.status, json.load(resposta) if resposta.status != 204 else None
        except HTTPError as erro:
            return erro.code, None
        except (URLError, OSError, HTTPException, ValueError):
            return 0, None

    return chamar


def pacote_da_tarefa(issue, empresa, canal, repositorios, chave):
    try:
        envelope = json.loads(issue.get("description") or "")
        mensagem = envelope["mensagem"]
        assinatura = hmac.digest(chave, mensagem.encode(), "sha256").hex()
        if not hmac.compare_digest(assinatura, envelope["assinatura"]):
            raise ValueError("Assinatura inválida.")
        pacote = json.loads(mensagem)
        demanda = str(UUID(pacote["demanda"]))
        repositorio = pacote["repositorio"].lower()
        escopo = pacote["escopo"].strip()
        corresponde = (
            pacote["protocolo"] == PROTOCOLO and 0 < len(escopo) <= 4000
            and issue["companyId"] == pacote["empresa"] == empresa
            and issue["channel"] == pacote["canal"] == canal
            and issue["kvLabels"]["flow.demanda"] == demanda
            and issue["kvLabels"]["flow.ready"] == "true"
            and repositorio in repositorios
        )
    except (KeyError, TypeError, AttributeError, ValueError):
        corresponde = False
    if not corresponde:
        raise ValueError("Pacote fora do escopo do executor.")
    return {"demanda": demanda, "repositorio": repositorio, "escopo": escopo}


def executar_reserva(api, claim, rodar, chave):
    rota = f"/issues/{UUID(claim['issue']['id'])}/claim/"
    titular = {"claimToken": claim["claimToken"], "claimEpoch": claim["claimEpoch"]}
    vigente = True
    confirmada = time.monotonic()

    def renovar():
        nonlocal vigente, confirmada
        if not vigente:
            return False
        pedida = time.monotonic()
        status, _ = api(rota + "renew", {**titular, "leaseSec": RESERVA_SEGUNDOS})
        if status == 200:
            confirmada = pedida
        elif status == 0 or status >= 500:
            # Resposta lenta ou instável não é recusa: a reserva confirmada ainda vale.
            vigente = time.monotonic() - confirmada < RESERVA_SEGUNDOS - FOLGA_DA_RESERVA
        else:
            vigente = False
        return vigente

    if not renovar():
        return False
    try:
        resultado = rodar(renovar)
    except (ValueError, OSError, subprocess.SubprocessError) as erro:
        resultado = None
        motivo = str(erro) if isinstance(erro, ValueError) else "Falha local ao preparar a execução."
    else:
        motivo = "O processo encerrou sem resultado verificável."
    if not renovar():
        return False
    if resultado is None:
        api(rota + "fail", {**titular, "reason": motivo, "requeue": False})
        return False
    mensagem = json.dumps({
        **resultado, "protocolo": PROTOCOLO, "tarefaId": claim["issue"]["id"],
        "tentativa": claim["issue"].get("claimAttemptCount", 1),
        "epoch": claim["claimEpoch"],
    }, ensure_ascii=False)
    assinatura = hmac.digest(chave, ("resultado:" + mensagem).encode(), "sha256").hex()
    status, _ = api(rota + "complete", {
        **titular, "message": json.dumps({"mensagem": mensagem, "assinatura": assinatura}, ensure_ascii=False),
    })
    return status == 200


def ler_eventos(saida, eventos):
    for linha in saida:
        try:
            eventos.put(json.loads(linha))
        except ValueError:
            continue


def git(pasta, *args):
    return subprocess.run(
        ["git", "-c", "core.hooksPath=/dev/null", "-C", str(pasta), *args],
        check=True, capture_output=True, timeout=12,
    ).stdout


def guardiao(comando):
    # O pipe fecha também se o consumidor morrer sem executar finally.
    def vigiar():
        # A leitura bloqueante sem buffer deixa o Python encerrar quando o filho termina.
        os.read(sys.stdin.fileno(), 1)
        os.killpg(os.getpgrp(), signal.SIGKILL)

    threading.Thread(target=vigiar, daemon=True).start()
    return subprocess.call(comando, stdin=subprocess.DEVNULL)


def perfil_de_permissoes(git_comum, ecc_tdd=None):
    somente_leitura = [git_comum]
    if ecc_tdd is not None:
        somente_leitura.append(str(ecc_tdd))
    caminhos = ",".join(f'{json.dumps(path, ensure_ascii=False)}="read"' for path in somente_leitura)
    return [
        "-c", 'default_permissions="fabrica-paperclip"',
        "-c", (
            'permissions.fabrica-paperclip.filesystem={":minimal"="read",":tmpdir"="write",'
            '":workspace_roots"={"."="write",".git"="read",".agents"="read",".codex"="read",'
            '".env"="deny",".env.local"="deny"},'
            f'{caminhos},"/proc"="deny","~/.codex"="deny","~/.ssh"="deny"'
            '}'
        ),
        "-c", "permissions.fabrica-paperclip.network.enabled=false",
    ]


def copiar_dependencias(origem, destino, renovar, copiadas):
    """Copia os node_modules do checkout de referência: a execução não tem rede para instalar."""
    for fonte in [origem / "node_modules", *origem.glob("*/node_modules")]:
        alvo = destino / fonte.relative_to(origem)
        if not fonte.is_dir() or not alvo.parent.is_dir() or alvo.exists():
            continue
        if not renovar():
            return False
        copiadas.append(alvo)
        with subprocess.Popen(["cp", "-a", str(fonte), str(alvo)]) as copia:
            while True:
                try:
                    codigo = copia.wait(timeout=4)
                    break
                except subprocess.TimeoutExpired:
                    if not renovar():
                        copia.kill()
                        return False
        if codigo:
            raise ValueError("Não foi possível copiar as dependências para a worktree.")
    return True


def codex(pasta, escopo, renovar, ecc_tdd):
    ecc = (
        f"Se houver bug ou regra de negócio, consulte a skill ECC em {ecc_tdd}. "
        if ecc_tdd is not None else ""
    )
    prompt = (
        "Execute exclusivamente a demanda abaixo. Leia as instruções do repositório e "
        "o contexto mínimo. Reproduza, corrija e rode a verificação proporcional. "
        "Faça TDD quando aplicável. Preserve a worktree para revisão. "
        "Sem commit, rede, publicação, produção, dados de clientes ou segredos. "
        + ecc +
        'Responda com um único JSON com resumo, evidencias (lista de comandos e resultados), '
        'aprendizado (null se ausente) e bloqueado (true se não puder validar).\n\n'
        + escopo
    )
    env = {k: os.environ[k] for k in ("HOME", "PATH", "USER") if k in os.environ}
    temp = pasta.parent / "temporarios"
    temp.mkdir(mode=0o700)
    env["TMPDIR"] = str(temp)
    esquema = temp / "resultado.schema.json"
    esquema.write_text(json.dumps(ESQUEMA_RESULTADO), encoding="utf-8")
    git_comum = git(pasta, "rev-parse", "--path-format=absolute", "--git-common-dir").decode().strip()
    inicio = time.monotonic()
    processo = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve()), "--guardiao",
         "codex", "--ask-for-approval", "never", "--disable", "apps", "--disable", "plugins",
         "exec", "--ignore-user-config", "--ephemeral",
         "--json", "--strict-config", "--output-schema", str(esquema), "-m", MODELO,
         "-c", 'forced_login_method="chatgpt"', "-c", 'model_reasoning_effort="low"',
         *perfil_de_permissoes(git_comum, ecc_tdd), "--", prompt],
        cwd=pasta, env=env, start_new_session=True, stdin=subprocess.PIPE,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
    )
    eventos = queue.SimpleQueue()
    coletor = threading.Thread(target=ler_eventos, args=(processo.stdout, eventos), daemon=True)
    coletor.start()
    try:
        while processo.poll() is None:
            try:
                processo.wait(timeout=4)
            except subprocess.TimeoutExpired:
                if time.monotonic() - inicio >= TETO_SEGUNDOS:
                    raise ValueError("O executor atingiu o teto de 10 minutos.")
                if not renovar():
                    return None, {}
    finally:
        try:
            os.killpg(processo.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        processo.wait(timeout=4)
        processo.stdin.close()
        coletor.join(timeout=2)
    metricas = {"segundos": round(time.monotonic() - inicio, 3), "modelo": MODELO, "harness": "Codex"}
    campos = {"input_tokens": "entrada", "output_tokens": "saida",
              "cached_input_tokens": "cache", "reasoning_output_tokens": "raciocinio"}
    resultado = ""
    while not eventos.empty():
        evento = eventos.get_nowait()
        if evento.get("type") == "turn.completed":
            uso = evento.get("usage") or {}
            metricas.update({destino: uso[chave] for chave, destino in campos.items() if type(uso.get(chave)) is int})
        if evento.get("type") == "item.completed" and evento.get("item", {}).get("type") == "agent_message":
            resultado = evento["item"].get("text", "").strip()
    try:
        resposta = json.loads(resultado)
    except ValueError:
        resposta = None
    if (processo.returncode or not isinstance(resposta, dict) or resposta.get("bloqueado")
            or not isinstance(resposta.get("resumo"), str) or not resposta["resumo"].strip()
            or not isinstance(resposta.get("evidencias"), list) or not resposta["evidencias"]
            or not all(isinstance(e, str) for e in resposta["evidencias"])):
        raise ValueError("Codex não concluiu a verificação. Confira login, cota e worktree do executor.")
    return resposta, metricas


def rodar_tarefa(issue, epoch, renovar, args, repositorios):
    if issue.get("claimAttemptCount", 1) > 2:
        raise ValueError("O teto de tentativas da demanda foi atingido.")
    pacote = pacote_da_tarefa(issue, args.empresa, args.canal, repositorios, args.chave_pacote)
    demanda_id = pacote["demanda"]
    issue_id = str(UUID(issue["id"]))
    prova = hmac.digest(args.chave_pacote, f"vinculo:{demanda_id}:{issue_id}".encode(), "sha256").hex()
    conferir = cliente(args.flow_url, prova)
    for _ in range(3):
        status, _ = conferir(f"/fabrica/paperclip/vinculo/{demanda_id}/{issue_id}", {})
        if status != 409:
            break
        time.sleep(1)
        if not renovar():
            return None
    if status != 200:
        raise ValueError("O Flow não confirmou a vinculação da tarefa.")
    origem = repositorios[pacote["repositorio"]]
    pasta_da_demanda = args.estado / demanda_id
    pasta_da_demanda.mkdir(mode=0o700, exist_ok=True)
    pai = pasta_da_demanda / str(int(epoch))
    pai.mkdir(parents=True, mode=0o700, exist_ok=False)
    worktree = pai / "checkout"
    base = git(origem, "rev-parse", "--verify", "origin/HEAD").strip()
    git(origem, "worktree", "add", "--detach", str(worktree), base.decode())
    copiadas = []
    try:
        if not copiar_dependencias(Path(origem), worktree, renovar, copiadas) or not renovar():
            return None
        return executar_na_worktree(issue, epoch, renovar, args, pacote, pai, worktree, base)
    finally:
        # Só o diff é a entrega; guardar as cópias encheria o disco.
        for alvo in copiadas:
            shutil.rmtree(alvo, ignore_errors=True)


def executar_na_worktree(issue, epoch, renovar, args, pacote, pai, worktree, base):
    resposta, metricas = codex(worktree, pacote["escopo"], renovar, args.ecc_tdd)
    if resposta is None or not renovar():
        return None
    if git(worktree, "rev-parse", "HEAD").strip() != base:
        raise ValueError("A execução mudou o commit da worktree.")
    arquivos = (git(worktree, "diff", "--name-only", "-z", "HEAD")
                + git(worktree, "ls-files", "-z", "-o", "--exclude-standard", "--exclude=node_modules")).split(b"\0")
    alterados = [os.fsdecode(a) for a in arquivos if a]
    if len(alterados) > 80:
        raise ValueError("O diff excedeu o escopo de uma correção pequena.")
    novos = []
    for arquivo in alterados:
        if any((p.startswith((".env", ".git")) or p in (".fabrica", ".claude", ".warren", ".agents")
                or p.endswith((".pem", ".key", ".p12")))
               for p in Path(arquivo).parts):
            raise ValueError("Alteração em arquivo protegido. A entrega precisa de revisão local.")
        if (worktree / arquivo).is_file():
            novos.append(arquivo)
    if novos:
        git(worktree, "add", "-N", "--", *novos)
    git(worktree, "diff", "--check", "HEAD")
    patch = git(worktree, "diff", "--binary", "HEAD")
    (pai / "entrega.patch").write_bytes(patch)
    try:
        criada = datetime.fromisoformat(issue["createdAt"])
        metricas["espera"] = round(max(0, time.time() - criada.timestamp() - metricas["segundos"]), 3)
    except (KeyError, ValueError):
        pass
    resultado = {
        "resumo": resposta["resumo"][:1500], "metricas": metricas,
        "evidencias": [
            *[e[:500] for e in resposta["evidencias"][:10]],
            "git diff --check HEAD passou",
            f"{pacote['demanda']}/{epoch}/entrega.patch ({len(patch)} bytes)",
        ],
    }
    if isinstance(resposta.get("aprendizado"), str):
        resultado["aprendizado"] = resposta["aprendizado"][:1000]
    return resultado


def executar(args, api, repositorios):
    while True:
        status, claim = api(f"/companies/{args.empresa}/tasks/claim", {
            "channel": args.canal, "labels": ["flow.ready=true"], "leaseSec": RESERVA_SEGUNDOS, "waitSec": 18,
        })
        if status == 204:
            if args.uma:
                return 0
            continue
        if status != 200:
            print(f"Reserva indisponível (HTTP {status}).", file=sys.stderr)
            return 1
        ok = executar_reserva(
            api, claim,
            lambda renovar: rodar_tarefa(claim["issue"], claim["claimEpoch"], renovar, args, repositorios),
            args.chave_pacote,
        )
        if args.uma:
            return 0 if ok else 1


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--flow-url", required=True)
    parser.add_argument("--empresa", type=UUID, required=True)
    parser.add_argument("--canal", required=True)
    parser.add_argument("--estado", type=Path, required=True)
    parser.add_argument("--repo", action="append", required=True, metavar="OWNER/REPO=/checkout")
    parser.add_argument("--ecc-tdd", type=Path, metavar="/caminho/tdd-workflow/SKILL.md")
    parser.add_argument("--uma", action="store_true")
    args = parser.parse_args()
    args.empresa = str(args.empresa)
    if args.ecc_tdd is not None:
        args.ecc_tdd = args.ecc_tdd.resolve()
        if args.ecc_tdd.name != "SKILL.md" or args.ecc_tdd.parent.name != "tdd-workflow" or not args.ecc_tdd.is_file():
            parser.error("Informe somente o SKILL.md revisado de tdd-workflow.")
    args.estado = args.estado.resolve()
    args.estado.mkdir(mode=0o700, parents=True, exist_ok=True)
    repositorios = {}
    for repo in args.repo:
        slug, destino = repo.split("=", 1)
        pasta = Path(destino).resolve(strict=True)
        esperado = slug.lower()
        origem = git(pasta, "remote", "get-url", "origin").decode().strip().lower().removesuffix(".git")
        if origem not in (f"https://github.com/{esperado}", f"git@github.com:{esperado}", f"ssh://git@github.com/{esperado}"):
            parser.error("O origin do checkout não corresponde ao repositório permitido.")
        repositorios[esperado] = pasta
    token = os.environ.get("PAPERCLIP_EXECUTOR_TOKEN")
    if not token:
        parser.error("Forneça PAPERCLIP_EXECUTOR_TOKEN pelo ambiente autorizado.")
    try:
        args.chave_pacote = base64.b64decode(os.environ.get("PAPERCLIP_PACOTE_CHAVE", ""), validate=True)
    except ValueError:
        args.chave_pacote = b""
    if len(args.chave_pacote) != 32:
        parser.error("Forneça a chave de assinatura de 32 bytes em PAPERCLIP_PACOTE_CHAVE.")
    with (args.estado / "executor.lock").open("a") as trava:
        try:
            fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error("Já há um executor usando este diretório.")
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(130))
        return executar(args, cliente(args.url, token), repositorios)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--guardiao"] and os.getpid() == os.getpgrp():
        raise SystemExit(guardiao(sys.argv[2:]))
    raise SystemExit(main())
