#!/usr/bin/python3 -I
"""Auxiliar que roda COMO O AGENTE (usuário `fabrica`), chamado pelo worker com `sudo -n -u fabrica`.

Instalado como `/usr/local/sbin/fabrica-agente` (dono root, 0755); é o único comando que o sudoers libera.
O worker nunca percorre a pasta do agente: tudo o que entra e sai passa por um pacote tar pela entrada e
saída padrão, lido e escrito aqui com os privilégios do próprio agente (que não alcança os tokens do worker).

    fabrica-agente preparar <id>            < pacote.tar   cria a pasta da execução (0700) e extrai o pacote
    fabrica-agente entregar <id>            > pacote.tar   empacota a pasta, sem `.git` nem arquivos especiais
    fabrica-agente rodar <id> <binário> ...                roda o Claude, o Codex ou o agy de /opt na pasta,
                                                           com uma casa (HOME) nova
    fabrica-agente sessao <ideia> <binário> ...            a sessão contínua de uma ideia do Estúdio: pasta e casa
                                                           da ideia, que ficam; `saida/` aponta para
                                                           /run/estudio/saida e o pacote vem de /run/estudio
    fabrica-agente conferir <executor>                     {"login": bool, "assinatura": bool, "api": bool},
                                                           sem conteúdo (o token de longa duração conta como login)
    fabrica-agente limpar <id>                             apaga a pasta e a casa da execução
    fabrica-agente limpar-tudo                             apaga tudo o que houver na pasta-mãe
    fabrica-agente matar                                   mata todos os outros processos do agente e limpa /tmp

A conta `api` (chave de API da Anthropic, só Claude) é a do usuário listado em `/etc/fabrica/contas-api` (root:root,
0644, um usuário por linha). A chave não fica em disco da oficina: o worker a manda como PRIMEIRA linha da entrada
padrão do `rodar`; o auxiliar a lê byte a byte (o resto da entrada segue para o Claude) e a passa só em
`ANTHROPIC_API_KEY` do processo do Claude. Os outros usuários continuam recusando a chave paga (P3).

O Claude também aceita um token de longa duração (`claude setup-token`, vale um ano) no arquivo `claude-oauth-token`
da casa real (0600). Com ele, o Claude roda com `CLAUDE_CODE_OAUTH_TOKEN` e sem o `.credentials.json` na casa
descartável: nenhuma renovação acontece, e os workers que dividem a conta não derrubam o login uns dos outros. O
valor sai da saída trocado por `[chave]`, como a chave de API.

Cada execução tem uma casa descartável (`casa-<id>`) com só a credencial do executor: o que o agente plantar
na configuração (hooks, MCP, CLAUDE.md, .bashrc) some com ela.
"""
import errno
import io
import json
import os
import pwd
import re
import resource
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import threading
import time

BASE = "/srv/fabrica-agente"
# P3: um prefixo por executor; o binário (caminho real) tem de começar por um deles
PREFIXOS = {"claude": "/opt/claude/claude-", "codex": "/opt/codex/codex-", "agy": "/opt/agy/agy-"}
# o único arquivo de login de cada um (caminho na casa); nada mais da casa real entra na descartável
CREDENCIAIS = {
    "claude": (".claude/.credentials.json",),
    "codex": (".codex/auth.json",),
    "agy": (".gemini/antigravity-cli/antigravity-oauth-token",),
}
# token de longa duração do Claude (`claude setup-token`): arquivo na casa real; só o formato OAuth (`sk-ant-oat…`),
# nunca uma chave de API paga
TOKEN_DO_CLAUDE = "claude-oauth-token"
VARIAVEL_DO_TOKEN = "CLAUDE_CODE_OAUTH_TOKEN"
FORMATO_DO_TOKEN = re.compile(r"^sk-ant-oat[0-9]*-[A-Za-z0-9_-]{20,}$")
MAX_TOKEN = 1024
CODIGO_SEGREDO_NO_PACOTE = 3  # saída do `entregar` quando a pasta traz o token: o worker recusa a entrega
_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
LIMITE_DO_PACOTE = 512 * 1024 * 1024
MAX_ARQUIVOS = 50_000
# dependências e restos de build que o agente gera ao rodar os testes: o Git os ignora e o worker não
# precisa deles de volta (sem isso, um `pnpm install` estoura o limite de arquivos)
DESCARTADAS = frozenset({"node_modules", ".next", ".pnpm-store", ".turbo", "test-results", "playwright-report", "coverage"})
MAX_PROCESSOS = 256
MAX_ARQUIVO_GRAVADO = 2 * 1024 * 1024 * 1024
PASTAS_TEMPORARIAS = ("/tmp", "/var/tmp", "/dev/shm")
# o que o agy nunca roda no shell: publicar ou escalar (o worker é quem entrega; o agente não tem token)
NEGADOS_AO_AGY = (
    "command(git push)", "command(gh)", "command(sudo)", "command(su)",
    "command(regex:.*\\bgit\\b.*\\bpush\\b.*)", "command(regex:.*\\bsudo\\b.*)",
)


# o que o agy nunca usa na leitura (turnos do Estúdio): pesquisa na web, leitura de URL e navegador. Nomes das
# ferramentas conhecidas do Antigravity e do Gemini CLI; a web no Estúdio é só do Claude (decisão 8 do P3)
NEGADOS_DA_WEB_AO_AGY = (
    "search_web", "read_url_content", "read_url", "web_fetch", "google_web_search", "browser_subagent",
    "open_browser_url", "read_browser_page",
)


class Recusado(Exception):
    pass


# as contas `api`: a lista do dono (o caminho nunca vem de argumento); a chave chega pela entrada padrão do `rodar`
CONTAS_API = "/etc/fabrica/contas-api"
MAX_LISTA_DE_CONTAS = 64 * 1024
VARIAVEL_DA_CHAVE = "ANTHROPIC_API_KEY"
FORMATO_DA_CHAVE = re.compile(r"^sk-ant-[A-Za-z0-9_-]{20,}$")
MAX_LINHA_DA_CHAVE = 300
FD_ENTRADA = 0


_USUARIO = re.compile(r"^[a-z][a-z0-9-]{0,31}$")
# vagas (workers) por aparelho: o mesmo teto de `MAX_VAGAS_DO_APARELHO` no Flow e dos usuários `fabrica-<n>` da imagem
MAX_VAGAS = 12


def base_do_usuario(nome: str) -> str:
    """Pasta-mãe do agente (0700, dele): o `fabrica` original fica em BASE; cada outro agente, com o seu
    próprio worker em paralelo, tem a sua (`/srv/fabrica-agente-<usuário>`)."""
    if not _USUARIO.fullmatch(nome or "") or nome == "root":
        raise Recusado("usuário do agente inválido")
    return BASE if nome == "fabrica" else f"{BASE}-{nome}"


def pasta_da_execucao(base: str, execucao_id: str) -> str:
    if not _ID.fullmatch(execucao_id or ""):
        raise Recusado("id de execução inválido")
    return os.path.join(base, execucao_id)


def _casa(base: str, execucao_id: str) -> str:
    return os.path.join(base, "casa-" + os.path.basename(pasta_da_execucao(base, execucao_id)))


def _listar(pasta: str, extras: dict) -> list[str]:
    """Os caminhos que vão ao pacote, já conferidos: sem `.git`, sem especiais, dentro dos limites."""
    caminhos, total = [], 0
    for raiz, pastas, arquivos in os.walk(pasta, followlinks=False):
        pastas[:] = sorted(p for p in pastas if p.lower() != ".git" and p not in DESCARTADAS)
        for nome in sorted(pastas) + sorted(arquivos):
            if nome.lower() == ".git":
                continue
            caminho = os.path.join(raiz, nome)
            if os.path.relpath(caminho, pasta) in extras:
                continue  # o extra substitui o que o repositório tiver com o mesmo nome (até um atalho)
            info = os.lstat(caminho)
            if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode)):
                continue
            if stat.S_ISREG(info.st_mode):
                total += info.st_size  # tamanho declarado: um arquivo esparso de 1 TB conta 1 TB
            caminhos.append(caminho)
            if len(caminhos) > MAX_ARQUIVOS or total > LIMITE_DO_PACOTE:
                raise Recusado("a pasta passou do limite de tamanho ou de arquivos")
    return caminhos


def empacotar(pasta: str, extras: dict | None = None, saida=None) -> bytes | None:
    """Tar da pasta sem seguir atalhos, sem `.git` em nenhum nível e sem FIFO, socket ou dispositivo.
    `extras` (nome → texto) entram por último. Com `saida`, escreve em fluxo e devolve None."""
    extras = extras or {}
    caminhos = _listar(pasta, extras)
    destino = saida if saida is not None else io.BytesIO()
    with tarfile.open(fileobj=destino, mode="w|") as tar:
        for caminho in caminhos:
            tar.add(caminho, arcname=os.path.relpath(caminho, pasta), recursive=False)
        for nome, texto in extras.items():
            dados = texto.encode()
            info = tarfile.TarInfo(nome)
            info.size = len(dados)
            info.mode = 0o600
            tar.addfile(info, io.BytesIO(dados))
    return None if saida is not None else destino.getvalue()


def desempacotar(pacote: bytes, destino: str) -> None:
    """Extrai com o filtro `data` (recusa caminho para fora, `..`, atalho para fora e arquivos especiais),
    e antes recusa `.git` em qualquer nível e pacotes acima dos limites."""
    with tarfile.open(fileobj=io.BytesIO(pacote), mode="r") as tar:
        membros = tar.getmembers()
        if len(membros) > MAX_ARQUIVOS + 16 or sum(m.size for m in membros) > LIMITE_DO_PACOTE:
            raise Recusado("pacote acima dos limites")
        for m in membros:
            if any(parte.lower() == ".git" for parte in m.name.replace("\\", "/").split("/")):
                raise Recusado(f"pacote com .git: {m.name[:100]}")
        tar.extractall(destino, members=membros, filter="data")


def _uid_real(pid: str) -> int | None:
    try:
        with open(f"/proc/{pid}/status") as f:
            for linha in f:
                if linha.startswith("Uid:"):
                    return int(linha.split()[1])
    except OSError:
        return None
    return None


def _outros_processos(uid: int) -> list[str]:
    proprio = str(os.getpid())
    return [p for p in os.listdir("/proc") if p.isdigit() and p != proprio and _uid_real(p) == uid]


def matar() -> None:
    """kill(-1) mata tudo o que este usuário pode sinalizar (inclusive processo não-dumpable); repete até
    o /proc não mostrar mais ninguém dele. O limite de processos por execução impede o fork vencer."""
    uid = os.getuid()
    for _ in range(100):
        try:
            os.kill(-1, signal.SIGKILL)
        except ProcessLookupError:
            pass
        if not _outros_processos(uid):
            break
        time.sleep(0.05)
    for pasta in PASTAS_TEMPORARIAS:
        try:
            entradas = os.listdir(pasta)
        except OSError:
            continue
        for nome in entradas:
            caminho = os.path.join(pasta, nome)
            try:
                if os.lstat(caminho).st_uid != uid:
                    continue
                if os.path.isdir(caminho) and not os.path.islink(caminho):
                    shutil.rmtree(caminho, ignore_errors=True)
                else:
                    os.unlink(caminho)
            except OSError:
                continue


def executor_do_binario(binario: str) -> str:
    real = os.path.realpath(binario)
    for executor, prefixo in PREFIXOS.items():
        if real.startswith(prefixo):
            return executor
    raise Recusado("só o Claude, o Codex ou o agy de /opt rodam aqui")


def exigir_do_root(real: str) -> None:
    """O binário e cada pasta acima dele são do root e ninguém mais escreve: o agente não troca o executor."""
    caminho = real
    while True:
        info = os.lstat(caminho)
        if info.st_uid != 0 or info.st_mode & 0o022:
            raise Recusado("binário ou pasta acima dele não é só do root")
        pai = os.path.dirname(caminho)
        if pai == caminho:
            return
        caminho = pai


def credencial_de_assinatura(executor: str, caminho: str) -> bool:
    """O arquivo de login é de assinatura? (o mesmo critério do `conferir`; chave de API paga, não)."""
    if not _arquivo_comum(caminho):
        return False
    if executor == "claude":
        return bool(_json(caminho).get("claudeAiOauth"))
    if executor == "codex":
        auth = _json(caminho)
        return auth.get("auth_mode") == "chatgpt" and bool(auth.get("tokens")) and not auth.get("OPENAI_API_KEY")
    return os.path.getsize(caminho) > 0


def _arquivo_comum(caminho: str) -> bool:
    return os.path.isfile(caminho) and not os.path.islink(caminho)


def token_do_claude(real: str) -> str | None:
    """O token de longa duração da casa real, se houver um arquivo comum (sem atalho) com um token no formato OAuth.
    Fora disso, None: a conta segue no login de sempre."""
    try:
        fd = os.open(os.path.join(real, TOKEN_DO_CLAUDE), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return None
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return None
        bruto = os.read(fd, MAX_TOKEN + 1)
    finally:
        os.close(fd)
    try:
        token = bruto.decode("ascii").strip()
    except UnicodeDecodeError:
        return None
    return token if len(bruto) <= MAX_TOKEN and FORMATO_DO_TOKEN.fullmatch(token) else None


MARCA_DA_CASA = ".fabrica-executor"


def _preparar_casa(casa: str, executor: str, pasta: str, leitura: bool = False, sem_credencial: bool = False) -> str:
    """A casa descartável do turno, com só a credencial do executor, copiada da casa real do agente (nenhuma com
    `sem_credencial`: o Claude com token de longa duração). Devolve a casa real. Vive o turno inteiro (revisão do
    #384): a rodada seguinte do mesmo turno e do mesmo executor reaproveita a casa, onde ficou a sessão que o
    `--resume` (Claude) e o `--conversation` (agy) retomam; `preparar` (começo do turno) e `limpar` (fim) a apagam.
    Outro executor na mesma pasta começa de uma casa nova."""
    real = pwd.getpwuid(os.getuid()).pw_dir
    marca = os.path.join(casa, MARCA_DA_CASA)
    try:
        with open(marca) as f:
            reaproveita = f.read() == executor and not os.path.islink(casa)
    except OSError:
        reaproveita = False
    if not reaproveita:
        shutil.rmtree(casa, ignore_errors=True)
        os.makedirs(os.path.join(casa, "tmp"), 0o700)
        with open(marca, "w") as f:
            f.write(executor)
    os.makedirs(os.path.join(casa, "tmp"), 0o700, exist_ok=True)
    for relativo in CREDENCIAIS[executor]:
        origem = os.path.join(real, relativo)
        destino = os.path.join(casa, relativo)
        os.makedirs(os.path.dirname(destino), 0o700, exist_ok=True)
        if sem_credencial:
            if _arquivo_comum(destino):
                os.unlink(destino)  # de uma rodada anterior do turno, antes de o token existir
        elif _arquivo_comum(origem):
            shutil.copyfile(origem, destino)
    if executor == "claude":
        os.makedirs(os.path.join(casa, ".claude"), 0o700, exist_ok=True)
        if not os.path.exists(os.path.join(casa, ".claude.json")):
            with open(os.path.join(casa, ".claude.json"), "w") as f:
                json.dump({"hasCompletedOnboarding": True}, f)
    if executor == "agy":
        # créditos pagos depois da cota sempre desligados; só a pasta da execução é confiável. Na leitura,
        # nada liberado (sem shell e sem escrita); na escrita, a pasta e o shell (como o Bash do Claude), menos
        # o que publica ou escala. A negação é só reforço: o controle real é o usuário Unix sem token nem sudo.
        liberado = [] if leitura else ["command(regex:.*)", f"write_file({pasta}/)", f"write_file({pasta})"]
        with open(os.path.join(casa, ".gemini", "antigravity-cli", "settings.json"), "w") as f:
            json.dump({
                "useG1Credits": False,
                "agentMode": "plan" if leitura else "accept-edits",
                "trustedWorkspaces": [pasta],
                "permissions": {
                    "allow": liberado,
                    "deny": [*NEGADOS_AO_AGY, *(NEGADOS_DA_WEB_AO_AGY if leitura else ()),
                             f"write_file({casa}/.gemini/)"],
                },
            }, f)
    return real


def _devolver_credencial(casa: str, real: str, executor: str) -> None:
    """Se o executor renovou o login durante a execução, a casa real fica com o novo, só se ele ainda for de
    assinatura e mudou (o agente não troca o login por uma chave paga nem por lixo)."""
    for relativo in CREDENCIAIS[executor]:
        nova = os.path.join(casa, relativo)
        try:
            if not credencial_de_assinatura(executor, nova):
                continue
            alvo = os.path.join(real, relativo)
            temporario = alvo + ".novo"
            shutil.copyfile(nova, temporario)
            os.chmod(temporario, 0o600)
            os.replace(temporario, alvo)
        except (OSError, ValueError):
            continue


def _json(caminho: str) -> dict:
    try:
        if not _arquivo_comum(caminho):
            return {}
        with open(caminho) as f:
            dados = json.load(f)
        return dados if isinstance(dados, dict) else {}
    except (OSError, ValueError):
        return {}


AVISO_DA_LISTA_INSEGURA = "fabrica-agente: lista de contas de API insegura; ignorada"


def _lista_insegura() -> bool:
    """A lista não concede nada (a chave só vem do worker): insegura vale como "fora da lista", com um aviso fixo.
    Assim a conta de assinatura não depende dela, e a `fabrica-api` (sem login de assinatura) segue recusada."""
    print(AVISO_DA_LISTA_INSEGURA, file=sys.stderr)
    return False


def conta_de_api() -> bool:
    """O usuário atual está em `CONTAS_API`? O arquivo é aberto sem seguir atalho e conferido no próprio descritor:
    arquivo comum, um nome só, dono e grupo root e modo 0644. Sem arquivo, não está; inseguro, também não (com aviso)."""
    nome = pwd.getpwuid(os.getuid()).pw_name
    if not isinstance(nome, str) or not _USUARIO.fullmatch(nome) or nome == "root":
        return False
    try:
        fd = os.open(CONTAS_API, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError as erro:
        # sem arquivo ou ilegível para ele: não há chave, e a assinatura segue; atalho (ELOOP) e o resto, inseguro
        if erro.errno in (errno.ENOENT, errno.ENOTDIR, errno.EACCES):
            return False
        return _lista_insegura()
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != 0 or info.st_gid != 0
                or stat.S_IMODE(info.st_mode) != 0o644):
            return _lista_insegura()
        bruto = os.read(fd, MAX_LISTA_DE_CONTAS + 1)
    finally:
        os.close(fd)
    return len(bruto) <= MAX_LISTA_DE_CONTAS and nome.encode() in [l.strip() for l in bruto.splitlines()]


def ler_chave_da_entrada() -> str:
    """A primeira linha da entrada padrão, lida byte a byte (nada além dela é consumido: o resto segue para o
    processo), terminada em `\n`, no máximo `MAX_LINHA_DA_CHAVE` bytes e no formato da chave. Fora disso, `Recusado` de mensagem fixa."""
    bruto = b""
    while len(bruto) < MAX_LINHA_DA_CHAVE:
        byte = os.read(FD_ENTRADA, 1)
        if byte == b"\n":
            break
        if byte == b"":  # fim da entrada sem a quebra de linha
            bruto = None
            break
        bruto += byte
    else:
        bruto = None
    chave = None
    if bruto is not None:
        try:
            chave = bruto.decode("ascii").strip()
        except UnicodeDecodeError:
            chave = None
    if chave is None or not FORMATO_DA_CHAVE.fullmatch(chave):
        raise Recusado("chave de API inválida")
    return chave


MARCA_DA_CHAVE = b"[chave]"
# depois que o processo sai, quanto os leitores da saída ainda têm para esvaziar o que ficou no pipe
PRAZO_DOS_LEITORES_S = 5


def _repassar(origem, destino, chave: str) -> None:
    """Copia `origem` para `destino` linha a linha, já com o valor da chave trocado (ele não tem quebra de linha)."""
    valor = chave.encode()
    with origem:
        for linha in iter(origem.readline, b""):
            destino.write(linha.replace(valor, MARCA_DA_CHAVE))
            destino.flush()


def _tem_chave_de_api(executor: str) -> bool:
    return executor == "claude" and conta_de_api()


def conferir(executor: str) -> dict:
    """Há login, e ele é de assinatura? Nunca chave de API paga na casa (P3). Lê só a presença das chaves. `api` diz
    se este usuário está na lista de contas de API (só o Claude); a chave nunca passa por aqui."""
    if executor not in CREDENCIAIS:
        raise Recusado("executor desconhecido")
    real = pwd.getpwuid(os.getuid()).pw_dir
    credencial = os.path.join(real, CREDENCIAIS[executor][0])
    assinatura = credencial_de_assinatura(executor, credencial)
    if executor == "claude":
        assinatura = assinatura or token_do_claude(real) is not None
        paga = bool(_json(os.path.join(real, ".claude.json")).get("primaryApiKey"))
        return {"login": assinatura or paga, "assinatura": assinatura and not paga, "api": _tem_chave_de_api(executor)}
    if executor == "codex":
        auth = _json(credencial)
        return {"login": bool(auth.get("tokens") or auth.get("OPENAI_API_KEY")), "assinatura": assinatura, "api": False}
    login = assinatura
    ajustes = _json(os.path.join(real, ".gemini", "antigravity-cli", "settings.json"))
    paga = ajustes.get("modelProvider") == "gemini" or ajustes.get("useG1Credits") is True
    return {"login": login, "assinatura": login and not paga, "api": False}


def _limites() -> None:
    resource.setrlimit(resource.RLIMIT_NPROC, (MAX_PROCESSOS, MAX_PROCESSOS))
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_ARQUIVO_GRAVADO, MAX_ARQUIVO_GRAVADO))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def _rodar(resto: list[str], pasta: str, casa: str, umask: int | None = None) -> int:
    if len(resto) < 2:
        raise Recusado("falta o binário")
    executor = executor_do_binario(resto[1])
    binario = os.path.realpath(resto[1])
    exigir_do_root(binario)
    # usuário da lista: só o Claude, e a chave vem na primeira linha da entrada; os outros seguem na assinatura
    # (sem ler a entrada)
    chave = None
    if conta_de_api():
        if executor != "claude":
            raise Recusado("a conta de API só roda o Claude")
        chave = ler_chave_da_entrada()
    elif not conferir(executor)["assinatura"]:
        raise Recusado("a conta não tem login de assinatura deste executor")
    # Claude de assinatura com token de longa duração: vai no ambiente, e o `.credentials.json` fica fora
    token = token_do_claude(pwd.getpwuid(os.getuid()).pw_dir) if executor == "claude" and chave is None else None
    # o agy em modo plano (leitura) não recebe nenhuma permissão no settings.json
    leitura = executor == "agy" and "--mode" in resto and resto[resto.index("--mode") + 1 :][:1] == ["plan"]
    real = _preparar_casa(casa, executor, pasta, leitura, sem_credencial=token is not None)
    ambiente = {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "HOME": casa,
        "TMPDIR": os.path.join(casa, "tmp"),
        "LANG": "C.UTF-8",
    }
    if chave is not None:
        ambiente[VARIAVEL_DA_CHAVE] = chave
    if token is not None:
        ambiente[VARIAVEL_DO_TOKEN] = token
    segredo = chave if chave is not None else token

    def preparar_filho() -> None:
        _limites()
        if umask is not None:
            os.umask(umask)

    if segredo is None:
        processo = subprocess.Popen([binario, *resto[2:]], cwd=pasta, env=ambiente, preexec_fn=preparar_filho,
                                   stdin=FD_ENTRADA)
        codigo = processo.wait()
    else:
        # com a chave ou o token, a saída passa pelo auxiliar, linha a linha (o worker lê o stream-json enquanto
        # o Claude roda), com o valor trocado por `[chave]`
        processo = subprocess.Popen([binario, *resto[2:]], cwd=pasta, env=ambiente, preexec_fn=preparar_filho,
                                    stdin=FD_ENTRADA, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        leitores = [
            threading.Thread(target=_repassar, args=(origem, destino, segredo), daemon=True)
            for origem, destino in ((processo.stdout, sys.stdout.buffer), (processo.stderr, sys.stderr.buffer))
        ]
        for leitor in leitores:
            leitor.start()
        # espera o processo e dá um prazo aos leitores: um descendente que herdou a saída não segura o auxiliar
        codigo = processo.wait()
        for leitor in leitores:
            leitor.join(PRAZO_DOS_LEITORES_S)
    if token is None:
        _devolver_credencial(casa, real, executor)
    return codigo


def _ligar_a_saida(pasta_da_sessao: str, estudio: str) -> bool:
    """Com a pasta `saida` do atendente montada em `<estudio>/saida`, a `saida/` da sessão vira um atalho para ela
    (o atendente lê os desenhos de fora da caixa); sem a montagem, uma pasta comum. Devolve se ligou."""
    externa = os.path.join(estudio, "saida")
    local = os.path.join(pasta_da_sessao, "saida")
    if not os.path.isdir(externa) or os.path.islink(externa):
        if os.path.islink(local):
            os.unlink(local)
        os.makedirs(local, 0o700, exist_ok=True)
        return False
    if os.path.islink(local) or os.path.isfile(local):
        os.unlink(local)
    elif os.path.isdir(local):
        shutil.rmtree(local)
    os.symlink(externa, local)
    return True


def _copiar_o_pacote(pasta_da_sessao: str, estudio: str) -> None:
    """O pacote da abertura (montado só leitura) entra na pasta da sessão, onde o prompt manda ler."""
    origem = os.path.join(estudio, ARQUIVO_DO_PACOTE_DA_SESSAO)
    if _arquivo_comum(origem):
        shutil.copyfile(origem, os.path.join(pasta_da_sessao, ARQUIVO_DO_PACOTE_DA_SESSAO))


# o que o atendente do Estúdio monta na caixa da sessão (só em /run/estudio/, conferido pelo worker)
ESTUDIO_DA_SESSAO = "/run/estudio"
ARQUIVO_DO_PACOTE_DA_SESSAO = "_ESTUDIO_TURNO.json"
# na sessão ligada à saída do atendente, o que o agente grava precisa ser legível de fora da caixa
UMASK_DA_SAIDA = 0o022


def principal(args: list[str], base: str = BASE, estudio: str = ESTUDIO_DA_SESSAO) -> int:
    if not args:
        raise Recusado("sem comando")
    comando, resto = args[0], args[1:]
    if comando == "matar":
        matar()
        return 0
    if comando == "conferir":
        if len(resto) != 1:
            raise Recusado("conferir pede o executor")
        print(json.dumps(conferir(resto[0])))
        return 0
    if comando == "limpar-tudo":
        for nome in os.listdir(base):
            caminho = os.path.join(base, nome)
            if os.path.isdir(caminho) and not os.path.islink(caminho):
                shutil.rmtree(caminho, ignore_errors=True)
            else:
                os.unlink(caminho)
        return 0
    if not resto:
        raise Recusado("falta o id")
    pasta = pasta_da_execucao(base, resto[0])
    if comando == "preparar":
        pacote = sys.stdin.buffer.read(LIMITE_DO_PACOTE + 1)
        if len(pacote) > LIMITE_DO_PACOTE:
            raise Recusado("pacote grande demais")
        shutil.rmtree(pasta, ignore_errors=True)
        # o turno começa sem nada de outro: a casa nasce na primeira rodada e vive até o `limpar`
        shutil.rmtree(_casa(base, resto[0]), ignore_errors=True)
        os.mkdir(pasta, 0o700)
        desempacotar(pacote, pasta)
        return 0
    if comando == "entregar":
        # a barreira contra a chave de API é do worker, que compara os bytes exatos da chave que ele mandou. O token
        # só é legível aqui na oficina (a casa é do agente), então o auxiliar também o compara. Só o valor exato
        # barra: um arquivo de teste com cara de chave não pode barrar a execução
        token = token_do_claude(pwd.getpwuid(os.getuid()).pw_dir)
        if token is None:
            empacotar(pasta, saida=sys.stdout.buffer)
            return 0
        pacote = empacotar(pasta)
        if token.encode() in pacote:
            return CODIGO_SEGREDO_NO_PACOTE
        sys.stdout.buffer.write(pacote)
        return 0
    if comando == "limpar":
        shutil.rmtree(pasta, ignore_errors=True)
        shutil.rmtree(_casa(base, resto[0]), ignore_errors=True)
        return 0
    if comando == "rodar":
        return _rodar(resto, pasta, _casa(base, resto[0]))
    if comando == "sessao":
        # conversa contínua do Estúdio: casa e pasta próprias da ideia, que sobrevivem entre aberturas
        # (a sessão do Claude mora na casa); o `limpar` não as alcança, os nomes têm outro prefixo
        pasta_da_sessao = os.path.join(base, "sessao-" + resto[0])
        os.makedirs(pasta_da_sessao, 0o700, exist_ok=True)
        # a `saida/` aponta para a pasta montada pelo atendente, e o pacote da abertura entra na pasta
        ligada = _ligar_a_saida(pasta_da_sessao, estudio)
        _copiar_o_pacote(pasta_da_sessao, estudio)
        return _rodar(resto, pasta_da_sessao, os.path.join(base, "casa-sessao-" + resto[0]),
                      umask=UMASK_DA_SAIDA if ligada else None)
    raise Recusado(f"comando desconhecido: {comando}")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(principal(sys.argv[1:], base=base_do_usuario(pwd.getpwuid(os.getuid()).pw_name)))
    except Recusado as erro:
        print(f"fabrica-agente: {erro}", file=sys.stderr)
        sys.exit(2)
