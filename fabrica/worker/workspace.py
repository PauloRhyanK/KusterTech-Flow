"""Cópias de trabalho de cada execução.

O worker guarda uma `git worktree` limpa (`limpa/<id>`) que o agente nunca toca. O agente recebe só os
arquivos, sem `.git`, num pacote tar; no fim, o worker recebe outro pacote e o abre com o filtro `data`
(sem atalho para fora, sem `..`, sem arquivo especial) numa pasta dele, e só então copia para a limpa e
faz o commit e o push, com hooks desligados e sem configuração global. **O worker nunca percorre a pasta
do agente**: com o agente isolado (`AgenteIsolado`), quem cria, empacota e apaga a pasta é o auxiliar
`fabrica-agente`, rodando como o próprio agente.

A credencial do GitHub vai só no ambiente do `git fetch`/`git push` (`GIT_CONFIG_*`): nunca na URL
(o Git a gravaria em FETCH_HEAD), nunca em argumento (visível no `ps`), nunca em arquivo.
"""
import json
import base64
import hashlib
import dataclasses
import os
import pathlib
import re
import shutil
import subprocess
import time
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import fabrica_agente  # noqa: E402

AUTOR = ("Fábrica KusterTech", "fabrica@kustertech.invalid")
PRAZO_DO_GIT_S = 600
# hooks e fsmonitor desligados; nada da configuração do sistema ou do usuário
_SEGURO = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.autocrlf=false"]


class ErroDeGit(Exception):
    pass


@dataclasses.dataclass
class Copia:
    execucao_id: str
    limpa: pathlib.Path
    # o git da cópia limpa vai sempre com --git-dir/--work-tree explícitos: um `.git` que apareça na
    # árvore nunca redireciona o git do worker
    gitdir: pathlib.Path | None = None
    # a cópia saiu do ramo de reserva (o que uma tentativa que parou no prazo deixou), não da branch nem da base
    da_reserva: bool = False
    # o ramo de reserva existe no repositório (mesmo quando a branch da etapa já existia e ele foi ignorado)
    tem_reserva: bool = False


class ErroDoAgente(Exception):
    pass


class ChaveNoPacote(Exception):
    """O pacote que o agente devolveu contém a chave de API da tarefa ou o token de longa duração da conta: nada
    dele chega à cópia nem ao commit."""


def cabecalho_do_token(token: str) -> str:
    basico = base64.b64encode(f"x-access-token:{token}".encode()).decode()
    return f"AUTHORIZATION: basic {basico}"


def _ambiente(cabecalho: str | None) -> dict:
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": os.environ.get("HOME", "/"),
        "LANG": "C",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_TERMINAL_PROMPT": "0",
    }
    if cabecalho:
        env.update({"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "http.extraheader", "GIT_CONFIG_VALUE_0": cabecalho})
    return env


def _git(*args, cwd, cabecalho: str | None = None) -> str:
    try:
        p = subprocess.run(
            ["git", *_SEGURO, *args], cwd=cwd, capture_output=True, text=True,
            env=_ambiente(cabecalho), timeout=PRAZO_DO_GIT_S,
        )
    except subprocess.TimeoutExpired:
        raise ErroDeGit(f"git {args[0]} passou de {PRAZO_DO_GIT_S} s") from None
    if p.returncode != 0:
        # sem stderr: ele pode trazer a URL ou dados do repositório
        raise ErroDeGit(f"git {args[0]} falhou (código {p.returncode})")
    return p.stdout.strip()


def _sincronizar(origem: pathlib.Path, destino: pathlib.Path) -> None:
    """Deixa `destino` (sem contar `.git`) igual a `origem`. `origem` é do worker (extraída com filtro)."""
    for item in list(destino.iterdir()):
        if item.name == ".git":
            continue
        if item.is_dir() and not item.is_symlink():
            shutil.rmtree(item)
        else:
            item.unlink()
    shutil.copytree(origem, destino, symlinks=True, dirs_exist_ok=True, ignore=_sem_git)


def _sem_git(_pasta, nomes):
    return [n for n in nomes if n.lower() == ".git"]


class AgenteLocal:
    """Sem isolamento (testes e desenvolvimento): a pasta do agente é do próprio worker."""

    isolado = False

    def __init__(self, base):
        self.base = pathlib.Path(base)

    def pasta(self, execucao_id: str) -> pathlib.Path:
        return pathlib.Path(fabrica_agente.pasta_da_execucao(str(self.base), execucao_id))

    def receber(self, execucao_id: str, pacote: bytes) -> None:
        pasta = self.pasta(execucao_id)
        shutil.rmtree(pasta, ignore_errors=True)
        pasta.mkdir(parents=True)
        fabrica_agente.desempacotar(pacote, str(pasta))

    def entregar(self, execucao_id: str) -> bytes:
        return fabrica_agente.empacotar(str(self.pasta(execucao_id)))

    def limpar(self, execucao_id: str) -> None:
        shutil.rmtree(self.pasta(execucao_id), ignore_errors=True)

    def comando(self, execucao_id: str, comando: list[str]) -> tuple[list[str], str]:
        return comando, str(self.pasta(execucao_id))

    def conferir(self, executor: str) -> dict:
        """Sem isolamento, o login é o do próprio worker (desenvolvimento): vale."""
        return {"login": True, "assinatura": True}

    def token(self) -> str | None:
        return None

    def matar(self) -> None:
        pass

    def limpar_tudo(self) -> None:
        shutil.rmtree(self.base, ignore_errors=True)


class AgenteIsolado:
    """O agente é outro usuário Unix; tudo na pasta dele passa pelo auxiliar `fabrica-agente` via sudo."""

    isolado = True

    def __init__(self, usuario: str, auxiliar: str = "/usr/local/sbin/fabrica-agente"):
        self.usuario = usuario
        self.auxiliar = auxiliar

    def _prefixo(self) -> list[str]:
        return ["sudo", "-n", "-u", self.usuario, self.auxiliar]

    def _chamar(self, *args, entrada: bytes | None = None) -> bytes:
        """Lê no máximo o limite do pacote + 1 byte da saída: um agente não enche a memória do worker."""
        try:
            p = subprocess.run(
                [*self._prefixo(), *args], input=entrada or b"", stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, timeout=PRAZO_DO_GIT_S, env=_ambiente(None),
            )
        except subprocess.TimeoutExpired:
            raise ErroDoAgente(f"fabrica-agente {args[0]} passou do prazo") from None
        if args[0] == "entregar" and p.returncode == fabrica_agente.CODIGO_SEGREDO_NO_PACOTE:
            raise ChaveNoPacote("pacote com a chave de API")
        if p.returncode != 0:
            # só a linha do próprio auxiliar ("fabrica-agente: ..."), nunca o que o agente escreveu
            linhas = [l for l in p.stderr.decode(errors="replace").splitlines() if l.startswith("fabrica-agente:")]
            motivo = f": {linhas[-1][len('fabrica-agente:'):].strip()[:200]}" if linhas else ""
            raise ErroDoAgente(f"fabrica-agente {args[0]} falhou (código {p.returncode}){motivo}")
        if len(p.stdout) > fabrica_agente.LIMITE_DO_PACOTE:
            raise ErroDoAgente("pacote do agente acima do limite")
        return p.stdout

    def receber(self, execucao_id: str, pacote: bytes) -> None:
        self._chamar("preparar", execucao_id, entrada=pacote)

    def entregar(self, execucao_id: str) -> bytes:
        return self._chamar("entregar", execucao_id)

    def limpar(self, execucao_id: str) -> None:
        try:
            self._chamar("limpar", execucao_id)
        except ErroDoAgente:
            pass

    def comando(self, execucao_id: str, comando: list[str]) -> tuple[list[str], str]:
        # o auxiliar entra na pasta (0700, do agente) e executa o Claude; o worker fica fora dela
        return [*self._prefixo(), "rodar", execucao_id, *comando], "/"

    def conferir(self, executor: str) -> dict:
        """Login e assinatura da conta (P3) e se ela está na lista das contas de API, sem ver o conteúdo do login."""
        dados = json.loads(self._chamar("conferir", executor))
        return {
            "login": dados.get("login") is True,
            "assinatura": dados.get("assinatura") is True,
            "api": dados.get("api") is True,
        }

    def token(self) -> str | None:
        """Na oficina o worker não lê a casa do agente: quem compara o token é o `entregar` do auxiliar."""
        return None

    def matar(self) -> None:
        try:
            self._chamar("matar")
        except ErroDoAgente:
            pass

    def limpar_tudo(self) -> None:
        try:
            self._chamar("limpar-tudo")
        except ErroDoAgente:
            pass


MONTAGEM_PERMITIDA = "/run/estudio/"


class AgenteEmCaixa(AgenteIsolado):
    """O agente roda num contêiner (aparelhos fora da oficina: o Mac, uma VPS). Cada chamada do auxiliar é um
    `docker run` da imagem `fabrica-agente`, que traz o mesmo `fabrica_agente.py` e os executores em `/opt`, todos
    do root. A caixa só enxerga duas coisas de fora: o volume das execuções deste worker e a pasta do login da conta
    (a "casa real" do agente). Nada do usuário do aparelho, nenhum token e nenhum acesso ao Docker.

    Cada vaga do aparelho tem o seu usuário dentro da imagem (`fabrica-<vaga>`): o limite de processos é por
    usuário, e duas execuções ao mesmo tempo não dividem o mesmo. O login é da conta, não da vaga: a mesma pasta
    serve a todos os workers do aparelho.
    """

    AUXILIAR = "/usr/local/sbin/fabrica-agente"

    def __init__(self, conta: str, pasta_das_contas, imagem: str, raiz, vaga: int = 1, docker: str = "docker"):
        if not fabrica_agente._USUARIO.fullmatch(conta or "") or not 1 <= int(vaga) <= fabrica_agente.MAX_VAGAS:
            raise ValueError("conta ou vaga inválida para o agente na caixa")
        super().__init__(f"fabrica-{int(vaga)}", auxiliar=self.AUXILIAR)
        self.conta = conta
        self.casa = pathlib.Path(pasta_das_contas).expanduser() / conta
        self.imagem = imagem
        self.docker = docker
        # o rótulo acha (para matar) só as caixas deste worker; o volume guarda as pastas das execuções dele
        self.rotulo = f"fabrica.agente={pathlib.Path(raiz)}"
        self.volume = f"fabrica-agente-{hashlib.sha256(str(pathlib.Path(raiz)).encode()).hexdigest()[:12]}"

    def _prefixo(self, executor: bool = False, montagens: tuple[tuple[str, str, str], ...] = ()) -> list[str]:
        # só a caixa do executor leva o rótulo: o `matar` não derruba um `conferir` que roda fora da trava do agente
        extras: list[str] = []
        for origem, destino, modo in montagens:
            # só `/run/estudio/` entra (o socket das ferramentas e a pasta de saída da sessão); sem `..`, sem `:`
            if (not destino.startswith(MONTAGEM_PERMITIDA) or ".." in destino.split("/") or modo not in ("ro", "rw")
                    or ":" in destino or ":" in str(origem)):
                raise ValueError("montagem recusada: só /run/estudio/ pode ser montado, em ro ou rw")
            extras += ["-v", f"{origem}:{destino}:{modo}"]
        return [
            self.docker, "run", "--rm", "-i", "--init",
            "--user", self.usuario,
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--pids-limit", "1024",
            *(["--label", self.rotulo] if executor else []),
            "-v", f"{self.volume}:{fabrica_agente.base_do_usuario(self.usuario)}",
            "-v", f"{self.casa}:/home/{self.usuario}",
            *extras,
            self.imagem, self.auxiliar,
        ]

    def token(self) -> str | None:
        """O token de longa duração da conta, lido antes de o agente rodar (ele divide a pasta e poderia apagá-lo)."""
        return fabrica_agente.token_do_claude(str(self.casa))

    def comando(self, execucao_id: str, comando: list[str]) -> tuple[list[str], str]:
        return [*self._prefixo(executor=True), "rodar", execucao_id, *comando], "/"

    def comando_da_sessao(
        self, ideia_id: str, comando: list[str], montagens: tuple[tuple[str, str, str], ...] = ()
    ) -> tuple[list[str], str]:
        """A sessão contínua de uma ideia do Estúdio: a mesma caixa, com as montagens extras e o subcomando `sessao`."""
        if not fabrica_agente._ID.fullmatch(ideia_id or ""):
            raise ValueError("id da ideia inválido")
        return [*self._prefixo(executor=True, montagens=tuple(montagens)), "sessao", ideia_id, *comando], "/"

    def matar(self) -> None:
        """Derruba as caixas deste worker (o `matar` do auxiliar só alcançaria a caixa nova em que ele roda)."""
        try:
            ids = subprocess.run(
                [self.docker, "ps", "-q", "--filter", f"label={self.rotulo}"], capture_output=True, text=True,
                timeout=PRAZO_DO_GIT_S, env=_ambiente(None),
            ).stdout.split()
            if ids:
                subprocess.run(
                    [self.docker, "kill", *ids], capture_output=True, timeout=PRAZO_DO_GIT_S, env=_ambiente(None),
                )
        except (OSError, subprocess.TimeoutExpired):
            pass


class Workspace:
    def __init__(self, raiz, agente=None):
        self.raiz = pathlib.Path(raiz)
        self.agente = agente or AgenteLocal(self.raiz / "agente")
        self.segredo: str | None = None  # a chave de API da tarefa em curso (o worker define e limpa)
        self.token_da_conta: str | None = None  # o token de longa duração da conta em uso (idem)
        self.achou_segredo = False  # o pacote do agente trouxe um dos dois; o worker lê e zera

    def _espelho(self, repo: str) -> pathlib.Path:
        return self.raiz / "espelhos" / (repo.replace("/", "__") + ".git")

    def preparar(
        self, url: str, repo: str, branch: str, base: str, execucao_id: str, cabecalho: str | None = None,
        reserva: str | None = None,
    ) -> Copia:
        """Cria só a cópia limpa no head da branch (ou da base); `levar_ao_agente` entrega os arquivos. Com
        `reserva`, a branch que ainda não existe começa do ramo de reserva, se ele existir (`copia.da_reserva`)."""
        fabrica_agente.pasta_da_execucao("/", execucao_id)  # valida o id antes de usar como nome de pasta
        espelho = self._espelho(repo)
        if not espelho.exists():
            espelho.parent.mkdir(parents=True, exist_ok=True)
            _git("init", "-q", "--bare", str(espelho), cwd=self.raiz)
            # `origin` aponta para o próprio espelho: o verificador do kit faz `git fetch origin`
            _git("config", "remote.origin.url", str(espelho.resolve()), cwd=espelho)
            _git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*", cwd=espelho)
        _git("fetch", "-q", "--prune", url, "+refs/heads/*:refs/heads/*", cwd=espelho, cabecalho=cabecalho)
        copia = Copia(execucao_id, self.raiz / "limpa" / execucao_id)
        self.limpar(copia)
        copia.gitdir = espelho.resolve() / "worktrees" / execucao_id
        copia.limpa.parent.mkdir(parents=True, exist_ok=True)
        def existe(ramo: str) -> bool:
            return subprocess.run(
                ["git", "show-ref", "--verify", "--quiet", f"refs/heads/{ramo}"], cwd=espelho,
                env=_ambiente(None), timeout=PRAZO_DO_GIT_S,
            ).returncode == 0

        origem = branch if existe(branch) else base
        copia.tem_reserva = bool(reserva) and existe(reserva)
        if origem == base and copia.tem_reserva:
            origem, copia.da_reserva = reserva, True
        _git("worktree", "add", "-q", "--detach", str(copia.limpa), origem, cwd=espelho)
        if not copia.gitdir.is_dir():
            raise ErroDeGit("worktree sem o diretório esperado no espelho")
        return copia

    def preparar_vazia(self, execucao_id: str) -> Copia:
        """Pasta limpa vazia, sem git (conversa do Estúdio sem repositório); `limpar` apaga igual."""
        fabrica_agente.pasta_da_execucao("/", execucao_id)  # valida o id antes de usar como nome de pasta
        copia = Copia(execucao_id, self.raiz / "limpa" / execucao_id)
        self.limpar(copia)
        copia.limpa.mkdir(parents=True)
        return copia

    def _git_limpa(self, copia: Copia, *args, cabecalho: str | None = None) -> str:
        return _git("--git-dir", str(copia.gitdir), "--work-tree", str(copia.limpa), *args, cwd=copia.limpa, cabecalho=cabecalho)

    def ler_na_base(self, copia: Copia, base: str, caminho: str) -> str | None:
        """Texto de `caminho` na ponta da base (None quando o arquivo não existe lá)."""
        try:
            return self._git_limpa(copia, "show", f"refs/heads/{base}:{caminho}")
        except ErroDeGit:
            return None

    def juntar_base(self, copia: Copia, base: str) -> list[str]:
        """Junta a base no head da cópia sem commitar (o commit da entrega fecha o merge). Devolve os arquivos em
        conflito, que ficam com os marcadores para o agente resolver; base já contida não muda nada."""
        nome, email = AUTOR  # o merge pede identidade mesmo sem commitar; a oficina não tem uma configurada
        try:
            p = subprocess.run(
                ["git", *_SEGURO, "-c", f"user.name={nome}", "-c", f"user.email={email}",
                 "--git-dir", str(copia.gitdir), "--work-tree", str(copia.limpa),
                 "merge", "--no-commit", "--no-ff", "-q", f"refs/heads/{base}"],
                cwd=copia.limpa, capture_output=True, text=True, env=_ambiente(None), timeout=PRAZO_DO_GIT_S,
            )
        except subprocess.TimeoutExpired:
            raise ErroDeGit(f"git merge passou de {PRAZO_DO_GIT_S} s") from None
        # -z: nome com acento ou espaço vem cru (sem aspas nem escape), para achar o arquivo depois
        saida = self._git_limpa(copia, "diff", "--name-only", "-z", "--diff-filter=U")
        conflitos = [a for a in saida.split("\0") if a]
        if p.returncode != 0 and not conflitos:
            raise ErroDeGit(f"git merge da base falhou (código {p.returncode})")
        return conflitos

    def conflitos_restantes(self, copia: Copia, arquivos: list[str]) -> list[str]:
        """Dos arquivos que tiveram conflito, os que ainda têm marcador (depois de `tem_mudancas` trazer o agente)."""
        restantes = []
        for nome in arquivos:
            caminho = copia.limpa / nome
            if caminho.is_symlink() or not caminho.is_file():
                continue  # apagado pelo agente: resolveu removendo
            linhas = caminho.read_text(errors="replace").splitlines()
            # só as pontas: "=======" sozinho é sublinhado de título em Markdown
            if any(linha.startswith(("<<<<<<< ", ">>>>>>> ")) for linha in linhas):
                restantes.append(nome)
        return restantes

    def levar_ao_agente(self, copia: Copia, extras: dict[str, str] | None = None) -> None:
        self.agente.receber(copia.execucao_id, fabrica_agente.empacotar(str(copia.limpa), extras or {}))

    def trazer_do_agente(self, copia: Copia) -> None:
        """Traz para a cópia limpa o que o agente deixou na pasta dele (sem git: a conversa do Estúdio)."""
        self._trazer_do_agente(copia)

    def _trazer_do_agente(self, copia: Copia) -> None:
        recebido = self.raiz / "recebido" / copia.execucao_id
        shutil.rmtree(recebido, ignore_errors=True)
        recebido.mkdir(parents=True)
        try:
            try:
                pacote = self.agente.entregar(copia.execucao_id)
                if any(s and s.encode("utf-8") in pacote for s in (self.segredo, self.token_da_conta)):
                    raise ChaveNoPacote("pacote com a chave de API")
            except ChaveNoPacote:
                self.achou_segredo = True
                raise
            fabrica_agente.desempacotar(pacote, str(recebido))
            _sincronizar(recebido, copia.limpa)
        finally:
            shutil.rmtree(recebido, ignore_errors=True)

    def head(self, copia: Copia) -> str:
        return self._git_limpa(copia, "rev-parse", "HEAD")

    def diff(self, copia: Copia, base: str) -> str:
        """O diff do head contra o ponto em que saiu da base (o que o PR muda)."""
        return self._git_limpa(copia, "diff", "--no-ext-diff", "--no-textconv", f"refs/heads/{base}...HEAD")

    def arquivos_do_diff(self, copia: Copia, base: str) -> list[str]:
        """Os caminhos que o PR muda (head contra o ponto em que saiu da base)."""
        # -z: nome com acento ou espaço vem cru (sem aspas nem escape), para achar o arquivo depois
        saida = self._git_limpa(
            copia, "diff", "--no-ext-diff", "--name-only", "--no-renames", "-z", f"refs/heads/{base}...HEAD"
        )
        return [nome for nome in saida.split("\0") if nome]

    def excluir_do_git(self, copia: Copia, padrao: str) -> None:
        """Põe `padrao` no `info/exclude` do repositório da cópia (o comum do espelho: vale para todas as
        cópias dele); nada que case com ele entra no commit da Fábrica."""
        caminho = pathlib.Path(self._git_limpa(copia, "rev-parse", "--git-path", "info/exclude"))
        if not caminho.is_absolute():
            caminho = copia.limpa / caminho
        caminho.parent.mkdir(parents=True, exist_ok=True)
        atual = caminho.read_text() if caminho.exists() else ""
        if padrao not in atual.splitlines():
            with open(caminho, "a") as f:
                f.write(("" if atual == "" or atual.endswith("\n") else "\n") + padrao + "\n")

    def tem_mudancas(self, copia: Copia) -> bool:
        self._trazer_do_agente(copia)
        return self._git_limpa(copia, "status", "--porcelain", "--untracked-files=all") != ""

    def arquivos_mudados(self, copia: Copia, base: str) -> list[str]:
        """Os caminhos que o PR muda: o que a entrega levaria (`add -A`) contra a ponta da base; o que veio do
        merge da base não conta e renomear lista o antigo e o novo. Chame depois de `tem_mudancas`."""
        self._git_limpa(copia, "add", "-A")  # a entrega faz o mesmo; o merge em andamento continua
        # -z deixa o caminho cru (acento e espaço sem aspas)
        # com o merge da base em andamento, a ponta da base; sem ele, o ponto em que a branch saiu da base (a base
        # pode ter andado depois de um push sem PR, e o que ela trouxe não é desta etapa)
        if (copia.gitdir / "MERGE_HEAD").is_file():
            contra = f"refs/heads/{base}"
        else:
            contra = self._git_limpa(copia, "merge-base", "HEAD", f"refs/heads/{base}")
        saida = self._git_limpa(copia, "diff", "--cached", "--name-only", "-z", "--no-renames", contra)
        return [c for c in saida.split("\0") if c]

    def sha_da_base(self, copia: Copia, base: str) -> str:
        return self._git_limpa(copia, "rev-parse", f"refs/heads/{base}")

    def contem(self, copia: Copia, sha: str) -> bool:
        """O HEAD da cópia já contém `sha` (a base não traria nada)."""
        p = subprocess.run(
            ["git", *_SEGURO, "--git-dir", str(copia.gitdir), "merge-base", "--is-ancestor", sha, "HEAD"],
            cwd=copia.limpa, capture_output=True, env=_ambiente(None), timeout=PRAZO_DO_GIT_S,
        )
        return p.returncode == 0

    def arquivos_mudados_desde_o_head(self, copia: Copia) -> list[str]:
        """Os caminhos do índice (depois do `add -A` de `arquivos_mudados`) que diferem do HEAD da branch: o que a
        entrega muda além do que o branch já tinha, incluindo o que veio do merge da base."""
        saida = self._git_limpa(copia, "diff", "--cached", "--name-only", "-z", "--no-renames", "HEAD")
        return [c for c in saida.split("\0") if c]

    def mudou_desde_o_head(self, copia: Copia) -> bool:
        """O índice (depois do `add -A` de `arquivos_mudados`) difere do HEAD: há o que commitar. Uma correção em
        que o agente desfez tudo o que mudou não tem, mesmo com o PR mudando arquivos contra a base."""
        p = subprocess.run(
            ["git", *_SEGURO, "--git-dir", str(copia.gitdir), "--work-tree", str(copia.limpa),
             "diff", "--cached", "--quiet", "HEAD"],
            cwd=copia.limpa, capture_output=True, env=_ambiente(None), timeout=PRAZO_DO_GIT_S,
        )
        return p.returncode != 0 or (copia.gitdir / "MERGE_HEAD").is_file()

    def commitar_local(self, copia: Copia, mensagem: str) -> str:
        """Commit do que já foi trazido por `tem_mudancas`, sem push (a cópia limpa é só do worker)."""
        self._git_limpa(copia, "add", "-A")
        nome, email = AUTOR
        self._git_limpa(copia, "-c", f"user.name={nome}", "-c", f"user.email={email}", "commit", "-q", "--no-verify", "-m", mensagem)
        return self._git_limpa(copia, "rev-parse", "HEAD")

    def desfazer_commit_local(self, copia: Copia) -> None:
        """Tira o último commit local; os arquivos ficam como estavam (a checagem rápida roda sobre ele). Se ele
        fechava o merge da base, o merge volta a ficar em andamento: a entrega continua sendo o merge."""
        pais = self._git_limpa(copia, "rev-list", "--parents", "-n1", "HEAD").split()[1:]
        self._git_limpa(copia, "reset", "-q", "--soft", "HEAD~1")
        if len(pais) > 1:
            # o git recusa `update-ref` em pseudo-ref; o MERGE_HEAD é só um arquivo no gitdir da worktree
            (copia.gitdir / "MERGE_HEAD").write_text(pais[1] + "\n")

    def enviar(self, copia: Copia, branch: str, url: str, cabecalho: str | None = None) -> None:
        self._git_limpa(copia, "push", "-q", "--no-verify", url, f"HEAD:refs/heads/{branch}", cabecalho=cabecalho)

    def ramos_parados(self, copia: Copia, padrao: re.Pattern, dias: int, agora: float | None = None) -> list[str]:
        """Ramos do espelho (como vieram do último fetch) cujo nome inteiro casa com `padrao` e cujo último commit
        tem mais de `dias` dias. O espelho traz todos os ramos do repositório, os de pessoas e de sessões também:
        quem chama passa um padrão que só os ramos da Fábrica têm."""
        limite = (agora if agora is not None else time.time()) - dias * 86400
        saida = self._git_limpa(copia, "for-each-ref", "--format=%(committerdate:unix) %(refname:short)", "refs/heads/")
        parados = []
        for linha in saida.splitlines():
            quando, _, nome = linha.partition(" ")
            if padrao.fullmatch(nome) and quando.isdigit() and int(quando) < limite:
                parados.append(nome)
        return parados

    def apagar_ramo(self, copia: Copia, ramo: str, url: str, cabecalho: str | None = None) -> None:
        self._git_limpa(copia, "push", "-q", "--no-verify", url, f":refs/heads/{ramo}", cabecalho=cabecalho)

    def entregar(self, copia: Copia, branch: str, mensagem: str, url: str, cabecalho: str | None = None) -> str:
        """Commit e push do que já foi trazido por `tem_mudancas`."""
        sha = self.commitar_local(copia, mensagem)
        self.enviar(copia, branch, url, cabecalho)
        return sha

    def limpar(self, copia: Copia) -> None:
        self.agente.limpar(copia.execucao_id)
        if copia.limpa.exists():
            shutil.rmtree(copia.limpa, ignore_errors=True)
        espelhos = self.raiz / "espelhos"
        if espelhos.exists():
            for espelho in espelhos.glob("*.git"):
                subprocess.run(["git", "worktree", "prune"], cwd=espelho, capture_output=True, env=_ambiente(None), timeout=60)

    def limpar_tudo(self) -> None:
        """No início do worker: nada de execução anterior fica no disco (a reconciliação cuida do resto)."""
        self.agente.matar()
        self.agente.limpar_tudo()
        limpas = self.raiz / "limpa"
        for pasta in limpas.glob("*") if limpas.exists() else []:
            shutil.rmtree(pasta, ignore_errors=True)
        espelhos = self.raiz / "espelhos"
        for espelho in espelhos.glob("*.git") if espelhos.exists() else []:
            subprocess.run(["git", "worktree", "prune"], cwd=espelho, capture_output=True, env=_ambiente(None), timeout=60)
