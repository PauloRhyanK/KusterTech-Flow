#!/usr/bin/python3 -I
"""Auxiliar que roda COMO O AGENTE (usuário `fabrica`), chamado pelo worker com `sudo -n -u fabrica`.

Instalado como `/usr/local/sbin/fabrica-agente` (dono root, 0755); é o único comando que o sudoers libera.
O worker nunca percorre a pasta do agente: tudo o que entra e sai passa por um pacote tar pela entrada e
saída padrão, lido e escrito aqui com os privilégios do próprio agente (que não alcança os tokens do worker).

    fabrica-agente preparar <id>            < pacote.tar   cria a pasta da execução (0700) e extrai o pacote
    fabrica-agente entregar <id>            > pacote.tar   empacota a pasta, sem `.git` nem arquivos especiais
    fabrica-agente rodar <id> <binário> ...                roda o Claude, o Codex ou o agy de /opt na pasta,
                                                           com uma casa (HOME) nova
    fabrica-agente conferir <executor>                     {"login": bool, "assinatura": bool, "api": bool},
                                                           sem conteúdo
    fabrica-agente limpar <id>                             apaga a pasta e a casa da execução
    fabrica-agente limpar-tudo                             apaga tudo o que houver na pasta-mãe
    fabrica-agente matar                                   mata todos os outros processos do agente e limpa /tmp

A conta `api` (chave de API da Anthropic, só Claude) é a do usuário que tem `/etc/fabrica/chaves/<usuário>.env`,
posto pelo dono com dono root, grupo do usuário e modo 0640: o auxiliar lê só `ANTHROPIC_API_KEY` dele e a passa só
ao Claude. Os outros usuários continuam recusando a chave paga (P3).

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


# a chave de API da conta `api`: um arquivo por usuário, posto pelo dono; o caminho nunca vem de argumento
CHAVES = "/etc/fabrica/chaves"
VARIAVEL_DA_CHAVE = "ANTHROPIC_API_KEY"
_VALOR_DA_CHAVE = re.compile(r"^[A-Za-z0-9_-]{1,512}$")
MAX_ARQUIVO_DA_CHAVE = 4096


_USUARIO = re.compile(r"^[a-z][a-z0-9-]{0,31}$")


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


MARCA_DA_CASA = ".fabrica-executor"


def _preparar_casa(casa: str, executor: str, pasta: str, leitura: bool = False) -> str:
    """A casa descartável do turno, com só a credencial do executor, copiada da casa real do agente. Devolve a casa
    real. Vive o turno inteiro (revisão do #384): a rodada seguinte do mesmo turno e do mesmo executor reaproveita a
    casa, onde ficou a sessão que o `--resume` (Claude) e o `--conversation` (agy) retomam; `preparar` (começo do
    turno) e `limpar` (fim) a apagam. Outro executor na mesma pasta começa de uma casa nova."""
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
        if _arquivo_comum(origem):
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


def chave_de_api() -> str | None:
    """A chave da conta `api` do usuário atual, ou None se ele não tem arquivo. O arquivo é
    `CHAVES/<usuário>.env`, aberto sem seguir atalho e conferido no próprio descritor (sem troca entre a conferência e
    a leitura): arquivo comum, um nome só, dono root, grupo do usuário e modo 0640. Fora disso, `Recusado`, com
    mensagem fixa: nenhuma exceção carrega o conteúdo."""
    usuario = pwd.getpwuid(os.getuid())
    nome = usuario.pw_name
    if not isinstance(nome, str) or not _USUARIO.fullmatch(nome) or nome == "root":
        return None
    try:
        fd = os.open(os.path.join(CHAVES, nome + ".env"), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError as erro:
        # sem arquivo, pasta das chaves fechada para ele (EACCES) ou que não é pasta (ENOTDIR): não tem chave, e as
        # contas de assinatura seguem; atalho (ELOOP) e o resto são recusa
        sem_chave = erro.errno in (errno.ENOENT, errno.EACCES, errno.ENOTDIR)
    else:
        sem_chave = None
    if sem_chave is True:
        return None
    if sem_chave is False:
        raise Recusado("arquivo da chave inseguro")
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != 0
                or info.st_gid != usuario.pw_gid or stat.S_IMODE(info.st_mode) != 0o640):
            raise Recusado("arquivo da chave inseguro")
        bruto = os.read(fd, MAX_ARQUIVO_DA_CHAVE + 1)
    finally:
        os.close(fd)
    chave = _ler_a_chave(bruto)
    if chave is None:  # fora do `except`: a exceção não carrega, nem como contexto, os bytes do arquivo
        raise Recusado("arquivo da chave inválido")
    return chave


def _ler_a_chave(bruto: bytes) -> str | None:
    """O valor da única linha `ANTHROPIC_API_KEY=...` (aspas em volta aceitas), ou None. Ignora as outras linhas."""
    if len(bruto) > MAX_ARQUIVO_DA_CHAVE:
        return None
    try:
        texto = bruto.decode("utf-8")
    except UnicodeDecodeError:
        return None
    valores = []
    for linha in texto.splitlines():
        nome, igual, valor = linha.strip().partition("=")
        if igual and nome == VARIAVEL_DA_CHAVE:
            if len(valor) >= 2 and valor[0] == valor[-1] and valor[0] in "\"'":
                valor = valor[1:-1]
            valores.append(valor)
    return valores[0] if len(valores) == 1 and _VALOR_DA_CHAVE.fullmatch(valores[0]) else None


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
    if executor != "claude":
        return False
    try:
        return chave_de_api() is not None
    except Recusado:
        return False


def conferir(executor: str) -> dict:
    """Há login, e ele é de assinatura? Nunca chave de API paga na casa (P3). Lê só a presença das chaves. `api` diz
    se este usuário tem o arquivo da chave de API em ordem (só o Claude), sem o valor."""
    if executor not in CREDENCIAIS:
        raise Recusado("executor desconhecido")
    real = pwd.getpwuid(os.getuid()).pw_dir
    credencial = os.path.join(real, CREDENCIAIS[executor][0])
    assinatura = credencial_de_assinatura(executor, credencial)
    if executor == "claude":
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


def principal(args: list[str], base: str = BASE) -> int:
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
        chave = chave_de_api()
        if chave is None:
            empacotar(pasta, saida=sys.stdout.buffer)
            return 0
        # usuário da chave de API: o pacote sai só se nenhum arquivo (nem nome) contém o valor. O tar não comprime,
        # então o conteúdo de cada arquivo fica inteiro nele; a mensagem é fixa, sem o valor
        pacote = empacotar(pasta)
        if chave.encode() in pacote:
            raise Recusado("pacote com a chave de API")
        sys.stdout.buffer.write(pacote)
        return 0
    if comando == "limpar":
        shutil.rmtree(pasta, ignore_errors=True)
        shutil.rmtree(_casa(base, resto[0]), ignore_errors=True)
        return 0
    if comando == "rodar":
        if len(resto) < 2:
            raise Recusado("falta o binário")
        executor = executor_do_binario(resto[1])
        binario = os.path.realpath(resto[1])
        exigir_do_root(binario)
        # a chave de API só vale para o Claude e só para o usuário dela; arquivo inseguro recusa a execução
        chave = chave_de_api() if executor == "claude" else None
        if chave is None and not conferir(executor)["assinatura"]:
            raise Recusado("a conta não tem login de assinatura deste executor")
        casa = _casa(base, resto[0])
        # o agy em modo plano (leitura) não recebe nenhuma permissão no settings.json
        leitura = executor == "agy" and "--mode" in resto and resto[resto.index("--mode") + 1 :][:1] == ["plan"]
        real = _preparar_casa(casa, executor, pasta, leitura)
        ambiente = {
            "PATH": "/usr/local/bin:/usr/bin:/bin",
            "HOME": casa,
            "TMPDIR": os.path.join(casa, "tmp"),
            "LANG": "C.UTF-8",
        }
        if chave is not None:
            ambiente[VARIAVEL_DA_CHAVE] = chave
        if chave is None:
            processo = subprocess.Popen([binario, *resto[2:]], cwd=pasta, env=ambiente, preexec_fn=_limites)
            codigo = processo.wait()
        else:
            # com a chave, a saída passa pelo auxiliar, linha a linha (o worker lê o stream-json enquanto o Claude
            # roda), com o valor trocado por `[chave]`
            processo = subprocess.Popen([binario, *resto[2:]], cwd=pasta, env=ambiente, preexec_fn=_limites,
                                        stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            leitores = [
                threading.Thread(target=_repassar, args=(origem, destino, chave), daemon=True)
                for origem, destino in ((processo.stdout, sys.stdout.buffer), (processo.stderr, sys.stderr.buffer))
            ]
            for leitor in leitores:
                leitor.start()
            # espera o processo e dá um prazo aos leitores: um descendente que herdou a saída não segura o auxiliar
            codigo = processo.wait()
            for leitor in leitores:
                leitor.join(PRAZO_DOS_LEITORES_S)
        _devolver_credencial(casa, real, executor)
        return codigo
    raise Recusado(f"comando desconhecido: {comando}")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(principal(sys.argv[1:], base=base_do_usuario(pwd.getpwuid(os.getuid()).pw_name)))
    except Recusado as erro:
        print(f"fabrica-agente: {erro}", file=sys.stderr)
        sys.exit(2)
