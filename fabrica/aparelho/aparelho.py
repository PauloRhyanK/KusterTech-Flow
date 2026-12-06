"""Sobe os workers da Fábrica num aparelho fora da oficina (o Mac, uma VPS): `subir`, `entrar` e `parar`.

O agente roda na caixa (imagem `fabrica-agente`); o worker roda como o usuário do aparelho, com os tokens em
arquivos 0600 de `~/.fabrica`. O login das contas é feito uma vez por aparelho (`entrar`), em
`~/.fabrica/contas/<conta>`, e serve a todos os workers dele. Só a biblioteca padrão.
"""
import argparse
import json
import os
import pathlib
import plistlib
import re
import shutil
import subprocess
import sys

AQUI = pathlib.Path(__file__).resolve().parent
FABRICA = AQUI.parent
sys.path.insert(0, str(FABRICA / "worker"))
import fabrica_agente  # noqa: E402

IMAGEM = "fabrica-agente"
PYTHON_MINIMO = (3, 13, 4)
ROTULO = "tech.kuster.fabrica.worker-{n}"
_NOME = re.compile(r"^[a-z][a-z0-9-]{0,30}$")
# os modelos que o dono liberou em cada executor (D4 do P3); o Flow é quem decide qual usar
MODELOS = {
    "claude": ["opus", "sonnet", "haiku"],
    "codex": ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"],
    "agy": ["gemini-4-neon-high", "gemini-4-carbon-high", "gemini-3.8-flash-medium"],
}


class Falta(Exception):
    """Algo que o dono do aparelho precisa resolver; a mensagem diz o quê."""


def base(home=None) -> pathlib.Path:
    return pathlib.Path(home or pathlib.Path.home()) / ".fabrica"


def _so_do_dono(arquivo: pathlib.Path) -> bool:
    return arquivo.is_file() and not arquivo.is_symlink() and arquivo.stat().st_mode & 0o077 == 0


def conferir_requisitos(pasta: pathlib.Path, versao=sys.version_info, docker_ok=None) -> list[str]:
    """O que falta para subir, em português; lista vazia: pode subir."""
    falta = []
    if tuple(versao[:3]) < PYTHON_MINIMO:
        falta.append("Python 3.13.4 ou mais novo")
    if docker_ok is None:
        docker_ok = shutil.which("docker") is not None and subprocess.run(
            ["docker", "info"], capture_output=True, timeout=30
        ).returncode == 0
    if not docker_ok:
        falta.append("o Docker ligado")
    for nome, o_que in (("token", "o token do aparelho"), ("github-token", "o token do GitHub")):
        arquivo = pasta / nome
        if not arquivo.exists():
            falta.append(f"{o_que} em {arquivo}")
        elif not _so_do_dono(arquivo):
            falta.append(f"{arquivo} só para você (chmod 600)")
    return falta


def contas_do_aparelho(pasta_das_contas: pathlib.Path, binarios: dict) -> dict:
    """As contas com login feito neste aparelho, no formato de `FABRICA_CONTAS`. O executor de cada pasta é o do
    arquivo de login que ela tem; pasta sem login, ou de executor que a imagem não traz, fica de fora."""
    contas = {}
    if not pasta_das_contas.is_dir():
        return contas
    for pasta in sorted(pasta_das_contas.iterdir()):
        if not pasta.is_dir() or pasta.is_symlink() or not fabrica_agente._USUARIO.fullmatch(pasta.name):
            continue
        for executor, credenciais in fabrica_agente.CREDENCIAIS.items():
            if (pasta / credenciais[0]).is_file() and binarios.get(executor):
                contas[pasta.name] = {"executor": executor, "binario": binarios[executor], "modelos": MODELOS[executor]}
                break
    return contas


def env_do_worker(n: int, flow_url: str, pasta: pathlib.Path, contas: dict, mac: bool) -> str:
    """O arquivo de ambiente de um worker. Nenhum segredo aqui: os tokens ficam nos arquivos 0600 apontados."""
    linhas = {
        "FABRICA_FLOW_URL": flow_url,
        "FABRICA_WORKER_TOKEN_ARQUIVO": str(pasta / "token"),
        "FABRICA_GITHUB_TOKEN_ARQUIVO": str(pasta / "github-token"),
        "FABRICA_RAIZ": str(pasta / f"w{n}"),
        "FABRICA_ISOLAMENTO": "caixa",
        "FABRICA_VAGA": str(n),
        "FABRICA_PASTA_DAS_CONTAS": str(pasta / "contas"),
        "FABRICA_IMAGEM_DO_AGENTE": IMAGEM,
        "FABRICA_CONTAS": json.dumps(contas, separators=(",", ":")),
        # teste no navegador em ambiente temporário e transcrição ficam só na oficina
        "FABRICA_QA_TEMPORARIO": "0",
        "FABRICA_TRAVA_DA_VERIFICACAO": str(pasta / "verificacao"),
        "FABRICA_VERIFICACOES_POR_MAQUINA": "2" if mac else "1",
        "FABRICA_PASTA_DO_CACHE": str(pasta / "cache"),
    }
    for valor in linhas.values():
        if "'" in valor or "\n" in valor:
            raise Falta("valor com aspas ou quebra de linha na configuração do worker")
    return "".join(f"{chave}='{valor}'\n" for chave, valor in linhas.items())


def plist(n: int, pasta: pathlib.Path, python: str, caminho: str) -> bytes:
    """Serviço do launchd (macOS). O `caffeinate -is` segura o Mac acordado enquanto o worker roda na tomada; fechar
    a tampa dorme do mesmo jeito, e a Fábrica espera 15 min por ele."""
    worker = FABRICA / "worker" / "worker.py"
    comando = (
        f'set -a; . "{pasta}/worker-{n}.env"; set +a; /usr/bin/caffeinate -is -w $$ & '
        f'exec "{python}" -I -B "{worker}"'
    )
    return plistlib.dumps({
        "Label": ROTULO.format(n=n),
        "ProgramArguments": ["/bin/sh", "-c", comando],
        "EnvironmentVariables": {"PATH": caminho, "HOME": str(pasta.parent)},
        "RunAtLoad": True,
        "KeepAlive": True,
        "ThrottleInterval": 30,
        "ExitTimeOut": 90,
        "ProcessType": "Background",
        "StandardOutPath": str(pasta / f"w{n}" / "worker.log"),
        "StandardErrorPath": str(pasta / f"w{n}" / "worker.log"),
    })


def unit(pasta: pathlib.Path, python: str) -> str:
    """Unit de usuário do systemd (Linux), uma instância por worker (`fabrica-aparelho@<n>`)."""
    worker = FABRICA / "worker" / "worker.py"
    return f"""[Unit]
Description=Worker da Fábrica neste aparelho (%i)
After=network-online.target docker.service

[Service]
Type=simple
EnvironmentFile={pasta}/worker-%i.env
ExecStart={python} -I -B {worker}
KillMode=mixed
TimeoutStopSec=90
Restart=on-failure
RestartSec=30
Nice=5

[Install]
WantedBy=default.target
"""


# ---------------------------------------------------------------- comandos


def _rodar(*args, **k) -> subprocess.CompletedProcess:
    return subprocess.run(list(args), **k)


def _binarios() -> dict:
    r = _rodar("docker", "run", "--rm", IMAGEM, "cat", "/opt/fabrica/binarios.json", capture_output=True, text=True)
    if r.returncode != 0:
        raise Falta("a imagem do agente não respondeu; rode o subir de novo para reconstruí-la")
    return json.loads(r.stdout)


def _garantir_imagem(reconstruir: bool) -> None:
    tem = _rodar("docker", "image", "inspect", IMAGEM, capture_output=True).returncode == 0
    if tem and not reconstruir:
        return
    print("Construindo a caixa do agente (leva alguns minutos na primeira vez)…")
    if _rodar("docker", "build", "-t", IMAGEM, "-f", str(AQUI / "Dockerfile"), str(FABRICA)).returncode != 0:
        raise Falta("a construção da caixa do agente falhou")


def _servicos_do_mac() -> pathlib.Path:
    return pathlib.Path.home() / "Library" / "LaunchAgents"


def _parar_worker(n: int, mac: bool) -> None:
    if mac:
        arquivo = _servicos_do_mac() / f"{ROTULO.format(n=n)}.plist"
        _rodar("launchctl", "bootout", f"gui/{os.getuid()}/{ROTULO.format(n=n)}", capture_output=True)
        arquivo.unlink(missing_ok=True)
    else:
        _rodar("systemctl", "--user", "disable", "--now", f"fabrica-aparelho@{n}", capture_output=True)


def subir(args) -> int:
    pasta, mac = base(), sys.platform == "darwin"
    if not _NOME.fullmatch(args.nome) or not 1 <= args.workers <= 8:
        raise Falta("use um nome simples (letras minúsculas, números e hífen) e de 1 a 8 workers")
    falta = conferir_requisitos(pasta)
    if falta:
        raise Falta("falta " + "; ".join(falta))
    _garantir_imagem(args.reconstruir)
    contas = contas_do_aparelho(pasta / "contas", _binarios())
    if not any(c["executor"] == "claude" for c in contas.values()):
        raise Falta("nenhuma conta do Claude com login neste aparelho; rode: fabrica/aparelho/entrar fabrica claude")
    caminho = os.pathsep.join(dict.fromkeys(
        [str(pathlib.Path(shutil.which("docker")).parent), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin"]
    ))
    for n in range(1, 9):
        _parar_worker(n, mac)
    if not mac:
        destino = pathlib.Path.home() / ".config" / "systemd" / "user" / "fabrica-aparelho@.service"
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_text(unit(pasta, sys.executable))
        _rodar("systemctl", "--user", "daemon-reload")
    for n in range(1, args.workers + 1):
        (pasta / f"w{n}").mkdir(mode=0o700, exist_ok=True)
        env = pasta / f"worker-{n}.env"
        env.write_text(env_do_worker(n, args.flow, pasta, contas, mac))
        env.chmod(0o600)
        if mac:
            arquivo = _servicos_do_mac() / f"{ROTULO.format(n=n)}.plist"
            arquivo.parent.mkdir(parents=True, exist_ok=True)
            arquivo.write_bytes(plist(n, pasta, sys.executable, caminho))
            ligou = _rodar("launchctl", "bootstrap", f"gui/{os.getuid()}", str(arquivo)).returncode == 0
        else:
            ligou = _rodar("systemctl", "--user", "enable", "--now", f"fabrica-aparelho@{n}").returncode == 0
        if not ligou:
            raise Falta(f"o worker {n} não ligou")
    print(f"{args.workers} worker(s) de \"{args.nome}\" no ar, com as contas: {', '.join(contas)}.")
    print(f"Registro de cada um em {pasta}/w<n>/worker.log. Para desligar: fabrica/aparelho/parar")
    return 0


def parar(_args) -> int:
    for n in range(1, 9):
        _parar_worker(n, sys.platform == "darwin")
    print("Workers deste aparelho desligados. A tarefa em curso volta para a fila da Fábrica.")
    return 0


def entrar(args) -> int:
    """Login de uma conta neste aparelho, uma vez: abre a caixa com a pasta da conta e roda o login do executor."""
    if not fabrica_agente._USUARIO.fullmatch(args.conta) or args.executor not in MODELOS:
        raise Falta("use: entrar <conta> <claude|codex|agy>, com a conta como está no Flow (ex.: fabrica)")
    _garantir_imagem(False)
    binario = _binarios().get(args.executor)
    if not binario:
        raise Falta(f"a caixa deste aparelho não traz o {args.executor}")
    casa = base() / "contas" / args.conta
    casa.mkdir(mode=0o700, parents=True, exist_ok=True)
    login = {"claude": [binario, "auth", "login"], "codex": [binario, "login", "--device-auth"], "agy": [binario]}
    if args.executor == "agy":
        print("O Antigravity abre a conversa: faça o login que ele pedir e saia com /quit.")
    caixa = ["docker", "run", "--rm", "--user", "fabrica-1", "-e", "HOME=/home/fabrica-1", "-w", "/home/fabrica-1",
             "-v", f"{casa}:/home/fabrica-1", IMAGEM]
    _rodar(*caixa[:3], "-it", *caixa[3:], *login[args.executor])
    r = _rodar(*caixa, "/usr/local/sbin/fabrica-agente", "conferir", args.executor, capture_output=True, text=True)
    ok = r.returncode == 0 and json.loads(r.stdout).get("assinatura") is True
    print("Login de assinatura conferido." if ok else "O login não ficou gravado como assinatura; tente de novo.")
    return 0 if ok else 1


def principal(argv=None) -> int:
    p = argparse.ArgumentParser(prog="aparelho")
    sub = p.add_subparsers(dest="comando", required=True)
    s = sub.add_parser("subir")
    s.add_argument("--nome", required=True)
    s.add_argument("--flow", required=True)
    s.add_argument("--workers", type=int, default=2)
    s.add_argument("--reconstruir", action="store_true")
    s.set_defaults(rodar=subir)
    sub.add_parser("parar").set_defaults(rodar=parar)
    e = sub.add_parser("entrar")
    e.add_argument("conta")
    e.add_argument("executor")
    e.set_defaults(rodar=entrar)
    args = p.parse_args(argv)
    try:
        return args.rodar(args)
    except Falta as falta:
        print(f"Não deu: {falta}.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(principal())
