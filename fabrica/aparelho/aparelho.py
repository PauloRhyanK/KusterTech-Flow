"""Sobe os workers da Fábrica num aparelho fora da oficina (o Mac, uma VPS): `subir`, `entrar`, `parar` e `noturno`.

O agente roda na caixa (imagem `fabrica-agente`); o worker roda como o usuário do aparelho, com os tokens em
arquivos 0600 de `~/.fabrica`. O login das contas é feito uma vez por aparelho (`entrar`), em
`~/.fabrica/contas/<conta>`, e serve a todos os workers dele. No Claude, o melhor é o token de longa duração
(`entrar <conta> claude --token`): o login comum renova um token rotativo que os workers dividem e derrubam uns dos
outros. Só a biblioteca padrão.
"""
import argparse
import datetime
import getpass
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
ROTULO_DO_NOTURNO = "tech.kuster.fabrica.noturno"
MAX_WORKERS = fabrica_agente.MAX_VAGAS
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
    arquivo de login que ela tem (no Claude, também o token de longa duração); pasta sem login, ou de executor que a
    imagem não traz, fica de fora."""
    contas = {}
    if not pasta_das_contas.is_dir():
        return contas
    for pasta in sorted(pasta_das_contas.iterdir()):
        if not pasta.is_dir() or pasta.is_symlink() or not fabrica_agente._USUARIO.fullmatch(pasta.name):
            continue
        for executor, credenciais in fabrica_agente.CREDENCIAIS.items():
            arquivos = [credenciais[0], *([fabrica_agente.TOKEN_DO_CLAUDE] if executor == "claude" else [])]
            if any((pasta / a).is_file() for a in arquivos) and binarios.get(executor):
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
    # imagem de quando o teto era menor não tem o usuário das vagas novas: o worker subiria sem conseguir rodar
    completa = tem and _rodar(
        "docker", "run", "--rm", "--entrypoint", "id", IMAGEM, f"fabrica-{MAX_WORKERS}", capture_output=True
    ).returncode == 0
    # o auxiliar da imagem é o do kit: um kit atualizado (o token de longa duração, por exemplo) refaz a caixa
    atual = completa and _rodar(
        "docker", "run", "--rm", "--entrypoint", "cat", IMAGEM, "/usr/local/sbin/fabrica-agente", capture_output=True
    ).stdout == (FABRICA / "worker" / "fabrica_agente.py").read_bytes()
    if atual and not reconstruir:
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


def _preparar(reconstruir: bool) -> tuple[pathlib.Path, bool, dict, str]:
    """Confere o aparelho e devolve `(pasta, mac, contas, PATH)` para ligar workers."""
    pasta, mac = base(), sys.platform == "darwin"
    falta = conferir_requisitos(pasta)
    if falta:
        raise Falta("falta " + "; ".join(falta))
    _garantir_imagem(reconstruir)
    contas = contas_do_aparelho(pasta / "contas", _binarios())
    if not any(c["executor"] == "claude" for c in contas.values()):
        raise Falta("nenhuma conta do Claude com login neste aparelho; rode: fabrica/aparelho/entrar fabrica claude")
    caminho = os.pathsep.join(dict.fromkeys(
        [str(pathlib.Path(shutil.which("docker")).parent), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin"]
    ))
    if not mac:
        destino = pathlib.Path.home() / ".config" / "systemd" / "user" / "fabrica-aparelho@.service"
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_text(unit(pasta, sys.executable))
        _rodar("systemctl", "--user", "daemon-reload")
    return pasta, mac, contas, caminho


def _ligar_worker(n: int, flow: str, pasta: pathlib.Path, mac: bool, contas: dict, caminho: str) -> None:
    (pasta / f"w{n}").mkdir(mode=0o700, exist_ok=True)
    env = pasta / f"worker-{n}.env"
    env.write_text(env_do_worker(n, flow, pasta, contas, mac))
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


def _ligados(mac: bool) -> list[int]:
    """Os workers deste aparelho que estão instalados como serviço."""
    if mac:
        return [n for n in range(1, MAX_WORKERS + 1) if (_servicos_do_mac() / f"{ROTULO.format(n=n)}.plist").exists()]
    return [
        n for n in range(1, MAX_WORKERS + 1)
        if _rodar("systemctl", "--user", "is-enabled", f"fabrica-aparelho@{n}", capture_output=True).returncode == 0
    ]


def _conferir_pedido(nome: str, *quantos: int) -> None:
    if not _NOME.fullmatch(nome) or not all(1 <= q <= MAX_WORKERS for q in quantos):
        raise Falta(f"use um nome simples (letras minúsculas, números e hífen) e de 1 a {MAX_WORKERS} workers")


def subir(args) -> int:
    _conferir_pedido(args.nome, args.workers)
    pasta, mac, contas, caminho = _preparar(args.reconstruir)
    for n in range(1, MAX_WORKERS + 1):
        _parar_worker(n, mac)
    for n in range(1, args.workers + 1):
        _ligar_worker(n, args.flow, pasta, mac, contas, caminho)
    print(f"{args.workers} worker(s) de \"{args.nome}\" no ar, com as contas: {', '.join(contas)}.")
    print(f"Registro de cada um em {pasta}/w<n>/worker.log. Para desligar: fabrica/aparelho/parar")
    return 0


# ---------------------------------------------------------------- modo noturno


def eh_noite(hora: int, cfg: dict) -> bool:
    """Dentro da janela `[inicio, fim)`, que pode virar o dia."""
    inicio, fim = cfg["inicio"], cfg["fim"]
    return inicio <= hora < fim if inicio < fim else hora >= inicio or hora < fim


def workers_do_turno(hora: int, cfg: dict) -> int:
    """Quantos workers valem nesta hora: `noite` dentro da janela; senão `dia`."""
    return cfg["noite"] if eh_noite(hora, cfg) else cfg["dia"]


def conteineres_de_fora(linhas: list[str]) -> list[str]:
    """Dos `nome\timagem` em execução, os que não são da Fábrica (a caixa do agente, a verificação, o teste)."""
    fora = []
    for linha in linhas:
        nome, _, imagem = linha.partition("\t")
        if not nome or nome.startswith("fabrica-") or imagem.split(":")[0] == IMAGEM:
            continue
        fora.append(nome)
    return fora


def plist_do_noturno(cfg: dict, python: str, caminho: str, pasta: pathlib.Path) -> bytes:
    """O launchd chama o `turno` na virada da noite e do dia, ao ligar e a cada 10 minutos."""
    return plistlib.dumps({
        "Label": ROTULO_DO_NOTURNO,
        "ProgramArguments": [python, "-I", "-B", str(AQUI / "aparelho.py"), "turno"],
        "EnvironmentVariables": {"PATH": caminho, "HOME": str(pasta.parent)},
        # a cada 10 min, além das duas viradas: pega o Mac que acordou e desliga o worker que estava ocupado na virada
        "StartCalendarInterval": [{"Hour": cfg["inicio"], "Minute": 0}, {"Hour": cfg["fim"], "Minute": 0}],
        "StartInterval": 600,
        "RunAtLoad": True,
        "ProcessType": "Background",
        "StandardOutPath": str(pasta / "noturno.log"),
        "StandardErrorPath": str(pasta / "noturno.log"),
    })


def _arquivo_do_noturno(pasta: pathlib.Path) -> pathlib.Path:
    return pasta / "noturno.json"


def _parar_os_de_fora(pasta: pathlib.Path) -> None:
    """De noite a máquina é da Fábrica: os outros contêineres param e ficam anotados para voltar de manhã."""
    r = _rodar("docker", "ps", "--format", "{{.Names}}\t{{.Image}}", capture_output=True, text=True)
    fora = conteineres_de_fora(r.stdout.splitlines()) if r.returncode == 0 else []
    anotados = pasta / "noturno-parados.json"
    antes = json.loads(anotados.read_text()) if anotados.exists() else []
    if fora:
        _rodar("docker", "stop", *fora, capture_output=True)
    anotados.write_text(json.dumps(sorted({*antes, *fora})))


def _voltar_os_de_fora(pasta: pathlib.Path) -> None:
    anotados = pasta / "noturno-parados.json"
    if not anotados.exists():
        return
    nomes = json.loads(anotados.read_text())
    if nomes:
        _rodar("docker", "start", *nomes, capture_output=True)
    anotados.unlink()


def _ocupado(n: int, pasta: pathlib.Path) -> bool:
    """O worker `n` tem uma tarefa agora: ele mantém a marca `w<n>/ocupado` da reserva ao envio do resultado."""
    return (pasta / f"w{n}" / "ocupado").exists()


def ajuste_do_turno(ligados: list[int], alvo: int, ocupados: set[int]) -> tuple[list[int], list[int]]:
    """`(parar, ligar)` para chegar ao alvo: para os de número acima que estão livres e liga os que faltam. O
    ocupado fica até terminar; a conferência seguinte o desliga."""
    parar = [n for n in ligados if n > alvo and n not in ocupados]
    ligar = [n for n in range(1, alvo + 1) if n not in ligados]
    return parar, ligar


def turno(_args, agora=None) -> int:
    """Põe o aparelho no número de workers da hora. Só mexe na diferença, e nunca desliga quem está trabalhando."""
    pasta = base()
    arquivo = _arquivo_do_noturno(pasta)
    if not arquivo.exists():
        raise Falta("o modo noturno não está ligado; rode: fabrica/aparelho/noturno --nome … --flow …")
    cfg = json.loads(arquivo.read_text())
    hora = (agora or datetime.datetime.now()).hour
    alvo, de_noite = workers_do_turno(hora, cfg), eh_noite(hora, cfg)
    mac = sys.platform == "darwin"
    try:
        if cfg.get("pararConteineres") and de_noite:
            _parar_os_de_fora(pasta)
        ligados = _ligados(mac)
        parar_, ligar = ajuste_do_turno(ligados, alvo, {n for n in ligados if n > alvo and _ocupado(n, pasta)})
        for n in parar_:
            _parar_worker(n, mac)
        if ligar:
            pasta, mac, contas, caminho = _preparar(False)
            for n in ligar:
                _ligar_worker(n, cfg["flow"], pasta, mac, contas, caminho)
    finally:
        # de dia os contêineres do dono voltam mesmo que ligar um worker tenha falhado
        if cfg.get("pararConteineres") and not de_noite:
            _voltar_os_de_fora(pasta)
    if parar_ or ligar:
        print(f"{datetime.datetime.now():%d/%m %H:%M} turno {'da noite' if de_noite else 'do dia'}: alvo {alvo}, "
              f"ligou {ligar or 'nenhum'}, desligou {parar_ or 'nenhum'}.")
    return 0


def noturno(args) -> int:
    """Liga (ou desliga) o modo noturno: mais workers de noite, menos de dia, na hora marcada."""
    if sys.platform != "darwin":
        raise Falta("o modo noturno só existe no macOS por enquanto")
    pasta = base()
    servico = _servicos_do_mac() / f"{ROTULO_DO_NOTURNO}.plist"
    _rodar("launchctl", "bootout", f"gui/{os.getuid()}/{ROTULO_DO_NOTURNO}", capture_output=True)
    servico.unlink(missing_ok=True)
    if args.desligar:
        _voltar_os_de_fora(pasta)
        _arquivo_do_noturno(pasta).unlink(missing_ok=True)
        print("Modo noturno desligado. Os workers ficam como estão; use o subir para mudar a quantidade.")
        return 0
    if not args.nome or not args.flow:
        raise Falta("diga --nome e --flow, como no subir")
    _conferir_pedido(args.nome, args.noite, args.dia)
    if not (0 <= args.inicio <= 23 and 0 <= args.fim <= 23) or args.inicio == args.fim:
        raise Falta("--inicio e --fim são horas de 0 a 23, diferentes uma da outra")
    cfg = {"nome": args.nome, "flow": args.flow, "noite": args.noite, "dia": args.dia, "inicio": args.inicio,
           "fim": args.fim, "pararConteineres": bool(args.parar_conteineres)}
    _pasta, _mac, _contas, caminho = _preparar(args.reconstruir)
    _arquivo_do_noturno(pasta).write_text(json.dumps(cfg))
    servico.parent.mkdir(parents=True, exist_ok=True)
    servico.write_bytes(plist_do_noturno(cfg, sys.executable, caminho, pasta))
    if _rodar("launchctl", "bootstrap", f"gui/{os.getuid()}", str(servico)).returncode != 0:
        raise Falta("o modo noturno não ligou")
    print(f"Modo noturno ligado: {args.noite} worker(s) das {args.inicio}h às {args.fim}h, {args.dia} no resto do dia.")
    print(f"Registro em {pasta}/noturno.log. Para desligar: fabrica/aparelho/noturno --desligar")
    return 0


def parar(_args) -> int:
    for n in range(1, MAX_WORKERS + 1):
        _parar_worker(n, sys.platform == "darwin")
    print("Workers deste aparelho desligados. A tarefa em curso volta para a fila da Fábrica.")
    return 0


def ler_token(entrada=None) -> str:
    """O token do `claude setup-token`, sem eco no terminal (ou da entrada padrão, quando ela não é um terminal).
    Fora do formato, `Falta` sem mostrar o que foi colado."""
    entrada = entrada or sys.stdin
    if entrada.isatty():
        bruto = getpass.getpass("Cole o token do `claude setup-token` (não aparece na tela) e tecle Enter: ")
    else:
        bruto = entrada.readline(fabrica_agente.MAX_TOKEN + 1)
    token = bruto.strip()
    if not fabrica_agente.FORMATO_DO_TOKEN.fullmatch(token):
        raise Falta("isso não é um token do `claude setup-token` (começa por sk-ant-oat); nada foi gravado")
    return token


def gravar_token(casa: pathlib.Path, token: str) -> pathlib.Path:
    """Grava o token na pasta da conta, 0600 desde a criação, trocando o anterior de uma vez."""
    casa.mkdir(mode=0o700, parents=True, exist_ok=True)
    destino = casa / fabrica_agente.TOKEN_DO_CLAUDE
    temporario = casa / f".{fabrica_agente.TOKEN_DO_CLAUDE}.novo"
    temporario.unlink(missing_ok=True)
    fd = os.open(temporario, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(token + "\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(temporario, destino)
    return destino


def entrar(args) -> int:
    """Login de uma conta neste aparelho, uma vez: abre a caixa com a pasta da conta e roda o login do executor. Com
    `--token` (só Claude), grava o token de longa duração do `claude setup-token` no lugar do login."""
    if not fabrica_agente._USUARIO.fullmatch(args.conta) or args.executor not in MODELOS:
        raise Falta("use: entrar <conta> <claude|codex|agy> [--token], com a conta como está no Flow (ex.: fabrica)")
    if args.token and args.executor != "claude":
        raise Falta("o --token é só do Claude")
    _garantir_imagem(False)
    binario = _binarios().get(args.executor)
    if not binario:
        raise Falta(f"a caixa deste aparelho não traz o {args.executor}")
    casa = base() / "contas" / args.conta
    casa.mkdir(mode=0o700, parents=True, exist_ok=True)
    caixa = ["docker", "run", "--rm", "--user", "fabrica-1", "-e", "HOME=/home/fabrica-1", "-w", "/home/fabrica-1",
             "-v", f"{casa}:/home/fabrica-1", IMAGEM]
    if args.token:
        gravar_token(casa, ler_token())
        return _conferir_login(caixa, args.executor, "Token de longa duração gravado e conferido. Rode o subir de novo.")
    login = {"claude": [binario, "auth", "login"], "codex": [binario, "login", "--device-auth"], "agy": [binario]}
    if args.executor == "agy":
        print("O Antigravity abre a conversa: faça o login que ele pedir e saia com /quit.")
    _rodar(*caixa[:3], "-it", *caixa[3:], *login[args.executor])
    return _conferir_login(caixa, args.executor, "Login de assinatura conferido.")


def _conferir_login(caixa: list[str], executor: str, ok_msg: str) -> int:
    r = _rodar(*caixa, "/usr/local/sbin/fabrica-agente", "conferir", executor, capture_output=True, text=True)
    ok = r.returncode == 0 and json.loads(r.stdout).get("assinatura") is True
    print(ok_msg if ok else "O login não ficou gravado como assinatura; tente de novo.")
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
    t = sub.add_parser("noturno")
    t.add_argument("--nome")
    t.add_argument("--flow")
    t.add_argument("--noite", type=int, default=10)
    t.add_argument("--dia", type=int, default=2)
    t.add_argument("--inicio", type=int, default=23)
    t.add_argument("--fim", type=int, default=7)
    t.add_argument("--parar-conteineres", action="store_true")
    t.add_argument("--reconstruir", action="store_true")
    t.add_argument("--desligar", action="store_true")
    t.set_defaults(rodar=noturno)
    sub.add_parser("turno").set_defaults(rodar=turno)
    e = sub.add_parser("entrar")
    e.add_argument("conta")
    e.add_argument("executor")
    e.add_argument("--token", action="store_true", help="grava o token do `claude setup-token` (lido sem eco)")
    e.set_defaults(rodar=entrar)
    args = p.parse_args(argv)
    try:
        return args.rodar(args)
    except Falta as falta:
        print(f"Não deu: {falta}.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(principal())
