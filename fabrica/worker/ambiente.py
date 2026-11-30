"""Teste no navegador em ambiente temporário: o worker sobe o app do commit mergeado com dados falsos.

Para o projeto sem site que se publica sozinho (ou que prefere testar antes do ar), a `qa` de
`.fabrica/config.json` (no próprio commit) diz como subir o app. A cada teste:

- o commit é exportado (`exportar.py` do kit) para uma pasta nova 0700 (`fabrica-verif-qa-*`);
- uma rede Docker só deste teste recebe os `servicos` (ex.: Postgres descartável) e o app, que roda
  com o usuário do worker, sem capabilities, com memória, CPU e processos limitados: `preparo`,
  espera dos serviços, `semente` (dados e usuário falsos) e `subir`;
- o worker espera a `porta` responder e abre as rotas do plano com o `qa_navegador.mjs` (o mesmo do
  teste no site), na rede do próprio app, em `http://localhost:<porta>`;
- tudo é derrubado no fim (sucesso, falha, erro ou prazo de 15 min); contêineres, rede e pasta levam o
  rótulo e o prefixo que `verificacao.limpar_residuos` recolhe depois de uma queda.

Um teste por vez: o worker atende uma tarefa de cada vez.
"""
import json
import os
import pathlib
import secrets
import subprocess
import sys
import tempfile
import threading
import time

_KIT = str(pathlib.Path(__file__).resolve().parent.parent / "scripts")
_PATH = [p for p in sys.path if p != _KIT]
sys.path.append(_KIT)
import exportar as exportar_do_kit  # noqa: E402
import verificacao  # noqa: E402

# o verificacao do kit põe a pasta dele no começo do path; ela volta para o fim (o kit tem outro buscador.py)
sys.path[:] = _PATH + [_KIT]

import qa as qa_  # noqa: E402

PRAZO_S = 15 * 60
INTERVALO_S = 5
TIMEOUT_DOCKER_S = 120
MEMORIA_DO_SERVICO = "1g"
PIDS = 1024
LIMITE_DO_MOTIVO = 300
# uma tentativa de conexão TCP, com o Node da imagem do Playwright (já baixada para o navegador)
SONDA = (
    "const [h,p]=process.argv.slice(-2);const s=require('net').connect(+p,h,()=>process.exit(0));"
    "s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),3000)//sonda"
)


class _Parada(Exception):
    def __init__(self, resultado: dict):
        super().__init__(resultado.get("motivo") or resultado.get("tipo"))
        self.resultado = resultado


def _falha(motivo: str) -> dict:
    return {"tipo": "falha_tecnica", "motivo": motivo[:500]}


def _ler_qa(src: pathlib.Path) -> dict:
    caminho = src / ".fabrica" / "config.json"
    try:
        config = json.loads(caminho.read_text()) if caminho.is_file() and not caminho.is_symlink() else {}
    except (OSError, ValueError):
        raise _Parada({"tipo": "erro_de_configuracao", "motivo": "a .fabrica/config.json do commit está ilegível"})
    if not isinstance(config, dict) or "qa" not in config:
        raise _Parada(
            {"tipo": "erro_de_configuracao", "motivo": "o projeto não tem `qa` em .fabrica/config.json neste commit"}
        )
    try:
        return verificacao.validar_qa(config["qa"])
    except verificacao.ConfigDeQaInvalida as erro:
        raise _Parada({"tipo": "erro_de_configuracao", "motivo": f"config `qa` inválida: {erro}"})


def roteiro_do_app(qa: dict) -> str:
    """Preparo, semente e subir no mesmo shell (o PATH do preparo vale para os outros); qualquer falha encerra."""
    linhas = ['mkdir -p "$HOME"']
    if qa["preparo"]:
        linhas.append(qa["preparo"] + " || exit $?")
    if qa["semente"]:
        linhas.append(qa["semente"] + " || exit $?")
    linhas.append("exec " + qa["subir"])
    return "\n".join(linhas)


class _Ambiente:
    def __init__(self, qa, src, executar, relogio, dormir, cancelar, imagem_da_sonda):
        self.qa = qa
        self.src = src
        self.executar = executar
        self.relogio = relogio
        self.dormir = dormir
        self.cancelar = cancelar
        self.imagem_da_sonda = imagem_da_sonda
        self.ident = secrets.token_hex(6)
        self.prefixo = "fabrica-qa-" + self.ident
        self.rede = self.prefixo
        self.app = self.prefixo + "-" + verificacao.NOME_DO_APP
        self.navegador = self.prefixo + "-navegador"
        self.sonda = self.prefixo + "-sonda"
        self.servicos = [self.prefixo + "-" + s["nome"] for s in qa["servicos"]]
        self.rotulos = ["--label", verificacao.ROTULO, "--label", verificacao.PREFIXO_ROTULO_ID + self.ident]
        self.rede_criada = False
        self.fim = None

    def docker(self, args, timeout=TIMEOUT_DOCKER_S):
        return self.executar(["docker"] + args, capture_output=True, text=True, errors="replace", timeout=timeout)

    def restante(self) -> float:
        return self.fim - self.relogio()

    # ------------------------------------------------------------ subir

    def baixar_imagens(self):
        for imagem in dict.fromkeys([self.qa["imagem"], self.imagem_da_sonda] + [s["imagem"] for s in self.qa["servicos"]]):
            if self.docker(["image", "inspect", "--format", "{{.Id}}", imagem]).returncode == 0:
                continue
            try:
                r = self.docker(["pull", "--quiet", imagem], verificacao.TIMEOUT_PULL_S)
            except subprocess.TimeoutExpired:
                raise _Parada(_falha(f"a imagem {imagem} não baixou a tempo"))
            if r.returncode != 0:
                raise _Parada(_falha(f"a imagem {imagem} não baixou"))

    def subir(self):
        self.fim = self.relogio() + PRAZO_S
        r = self.docker(["network", "create"] + self.rotulos + [self.rede])
        if r.returncode != 0:
            raise _Parada(_falha("não consegui criar a rede do ambiente temporário"))
        self.rede_criada = True
        for servico, nome in zip(self.qa["servicos"], self.servicos):
            r = self.docker(
                ["run", "-d", "--name", nome] + self.rotulos
                + ["--network", self.rede, "--network-alias", servico["nome"]]
                + ["--pids-limit", str(PIDS), "--memory", MEMORIA_DO_SERVICO]
                + verificacao._env_flags(servico["env"]) + [servico["imagem"]]
            )
            if r.returncode != 0:
                raise _Parada(_falha(f"o serviço {servico['nome']} não subiu"))
        for servico, nome in zip(self.qa["servicos"], self.servicos):
            if servico["porta"] is not None:
                self.esperar(["--network", self.rede], servico["nome"], servico["porta"], nome, servico["nome"])
        usuario = self.qa["usuario"] or {}
        env = {**self.qa["env"]}
        if usuario:
            env.update({"FABRICA_QA_EMAIL": usuario["email"], "FABRICA_QA_SENHA": usuario["senha"]})
        r = self.docker(
            ["run", "-d", "--init", "--name", self.app] + self.rotulos
            + ["--network", self.rede, "--network-alias", verificacao.NOME_DO_APP, "--user", verificacao._usuario()]
            + [opcao for host in verificacao.HOSTS_NEUTRALIZADOS for opcao in ("--add-host", host)]
            + ["--cap-drop", "ALL", "--security-opt", "no-new-privileges"]
            + ["--pids-limit", str(PIDS), "--memory", self.qa["memoria"], "--cpus", self.qa["cpus"]]
            + ["--tmpfs", "/tmp:rw,exec", "-e", "CI=1", "-e", "HOME=/tmp/home", "-e", "LANG=C.UTF-8"]
            + ["-e", "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"]
            + verificacao._env_flags(env)
            + ["-v", f"{self.src}:/w", "-w", "/w", self.qa["imagem"], self.qa["shell"], "-lc", roteiro_do_app(self.qa)]
        )
        if r.returncode != 0:
            raise _Parada(_falha("o contêiner do app não nasceu"))
        self.esperar(["--network", "container:" + self.app], "127.0.0.1", self.qa["porta"], self.app, "o app")

    def esperar(self, rede: list, host: str, porta: int, conteiner: str, quem: str):
        """Até a porta aceitar conexão; o contêiner que morre, o prazo ou a reserva perdida param antes."""
        while True:
            if self.cancelar is not None and self.cancelar.is_set():
                raise _Parada({"tipo": "cancelada"})
            if self.restante() <= 0:
                raise _Parada(_falha(f"o ambiente temporário passou de {PRAZO_S // 60} min sem {quem} responder"))
            if not self.vivo(conteiner):
                raise _Parada(_falha(f"{quem} parou antes de responder: {self.ultima_linha(conteiner)}"))
            sonda = self.docker(
                ["run", "--rm", "--name", self.sonda] + self.rotulos + rede
                + ["--user", verificacao._usuario(), "--cap-drop", "ALL", "--memory", "256m"]
                + [self.imagem_da_sonda, "node", "-e", SONDA, host, str(porta)],
                60,
            )
            if sonda.returncode == 0:
                return
            self.dormir(INTERVALO_S)

    def vivo(self, conteiner: str) -> bool:
        r = self.docker(["inspect", "--format", "{{.State.Running}}", conteiner])
        return r.returncode == 0 and (r.stdout or "").strip() == "true"

    def ultima_linha(self, conteiner: str) -> str:
        try:
            r = self.docker(["logs", "--tail", "30", conteiner])
        except Exception:  # noqa: BLE001 - só o motivo fica pior
            return "sem log"
        linhas = [l.strip() for l in ((r.stdout or "") + (r.stderr or "")).splitlines() if l.strip()]
        return (linhas[-1] if linhas else "sem log")[:LIMITE_DO_MOTIVO]

    # ------------------------------------------------------------ derrubar

    def derrubar(self):
        """Nunca lança: cada passo segue mesmo se o anterior falhar."""
        for nome in [self.navegador, self.sonda, self.app] + list(reversed(self.servicos)):
            try:
                self.docker(["rm", "-f", "-v", nome], verificacao.TIMEOUT_LIMPEZA_S)
            except Exception as erro:  # noqa: BLE001
                print(f"ambiente: erro ao remover {nome}: {type(erro).__name__}", file=sys.stderr)
        if self.rede_criada:
            try:
                self.docker(["network", "rm", self.rede], verificacao.TIMEOUT_LIMPEZA_S)
            except Exception as erro:  # noqa: BLE001
                print(f"ambiente: erro ao remover a rede: {type(erro).__name__}", file=sys.stderr)


def limpar_restos(executar=subprocess.run) -> None:
    """Na partida do worker: um ambiente interrompido (worker parado no meio do teste) não fica no ar.

    Só um worker por máquina e um teste por vez: na partida, todo `fabrica-qa-*` é resto. Nunca lança.
    """
    for listar, remover in (
        (["ps", "-aq"], ["rm", "-f", "-v"]),
        (["network", "ls", "-q"], ["network", "rm"]),
    ):
        try:
            r = executar(
                ["docker"] + listar + ["--filter", "label=" + verificacao.ROTULO, "--filter", "name=fabrica-qa-"],
                capture_output=True, text=True, errors="replace", timeout=TIMEOUT_DOCKER_S,
            )
            ids = (r.stdout or "").split() if r.returncode == 0 else []
            if ids:
                executar(["docker"] + remover + ids, capture_output=True, text=True, timeout=TIMEOUT_DOCKER_S)
        except Exception as erro:  # noqa: BLE001
            print(f"ambiente: restos não removidos: {type(erro).__name__}", file=sys.stderr)


def testar(
    tarefa: dict,
    config,
    flow,
    ws,
    url: str,
    base: str,
    cabecalho: str | None,
    *,
    cancelar: threading.Event | None = None,
    executar=subprocess.run,
    navegar=qa_.navegar,
    relogio=time.monotonic,
    dormir=time.sleep,
    exportar=exportar_do_kit.exportar,
) -> dict:
    copia = ws.preparar(url, tarefa["repo"], base, base, tarefa["execucaoId"], cabecalho)
    pasta = tempfile.mkdtemp(prefix="fabrica-verif-qa-")
    amb = None
    try:
        os.chmod(pasta, 0o700)
        src = pathlib.Path(pasta) / "src"
        src.mkdir(mode=0o755)
        try:
            exportar(str(copia.limpa), tarefa["sha"], str(src))
        except (exportar_do_kit.ExportInvalido, exportar_do_kit.GitFalhou, subprocess.TimeoutExpired, OSError) as erro:
            return _falha(f"não consegui exportar o commit {str(tarefa['sha'])[:7]}: {type(erro).__name__}")
        qa = _ler_qa(src)
        amb = _Ambiente(qa, src, executar, relogio, dormir, cancelar, config.qa_imagem)
        amb.baixar_imagens()
        amb.subir()
        usuario = qa["usuario"] or {}
        return navegar(
            tarefa, config, flow,
            base=f"http://localhost:{qa['porta']}", rede="container:" + amb.app,
            email=usuario.get("email"), senha=usuario.get("senha"), login=qa["login"],
            prazo_s=max(int(amb.restante()), 1), nome=amb.navegador, rotulos=amb.rotulos, memoria="2g",
        )
    except _Parada as parada:
        return parada.resultado
    except subprocess.TimeoutExpired as erro:
        # o motivo diz só o subcomando: o argv leva o roteiro e as variáveis do ambiente
        sub = erro.cmd[1] if isinstance(erro.cmd, list) and len(erro.cmd) > 1 else "docker"
        return _falha(f"o docker não respondeu a tempo ({sub}) no ambiente temporário")
    finally:
        if amb is not None:
            amb.derrubar()
        try:
            verificacao._apagar_diretorio(pasta)
        except Exception as erro:  # noqa: BLE001
            print(f"ambiente: pasta temporária não apagada: {type(erro).__name__}", file=sys.stderr)
        ws.limpar(copia)
