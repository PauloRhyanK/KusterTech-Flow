"""Verificação de uma raia no host: o comando roda num contêiner Docker descartável por chamada.

O código verificado foi escrito por agente e não é confiável. Enquanto ele rodasse no host com o
mesmo usuário do despachante, nenhuma contenção dentro do processo seria suficiente. Por isso, a
cada chamada:

- o commit é exportado (`exportar.py`, sem atributos, filtros nem replace) para `base/src`, um
  diretório novo com modo 0700;
- um contêiner novo (usuário do despachante via `--user`, sem capabilities, sem novos privilégios,
  com limites de memória, CPU e processos) monta só esse `src` em `/w` e roda o comando; o
  `repo_dir` nunca é montado e os arquivos gravados ficam com o dono do despachante;
- o contêiner, os serviços de apoio (com os volumes anônimos), a rede e o diretório são removidos
  no `finally`, sem recursão e sem seguir symlink; tudo recebe o rótulo `fabrica.verif=1`, e
  `limpar_residuos()` recolhe o que uma queda deixou, só depois de 2 h.

O `docker` roda com o ambiente do pai (ele é confiável); o contêiner recebe só os `-e` explícitos.
Passe sempre o sha completo (40 hex minúsculos).
"""

import datetime
import os
import pathlib
import re
import secrets
import select
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import exportar as _exportar  # noqa: E402

LIMITE_SAIDA = 4000
LIMITE_LEITURA_BYTES = 65536
IDADE_MAXIMA_RESIDUO_S = 2 * 60 * 60
ROTULO = "fabrica.verif=1"
PREFIXO_ROTULO_ID = "fabrica.verif.id="
# F2b: o worker que chama a verificação grava aqui a raiz dele; na partida ele remove só o que tem o rótulo dele
VARIAVEL_DONO = "FABRICA_DONO_DA_VERIFICACAO"
PREFIXO_ROTULO_DONO = "fabrica.dono="
# Cache de pacotes por repositório (npm, pnpm, pip, corepack, yarn): o worker grava aqui a pasta do repositório; sem ela,
# cada verificação baixa todas as dependências do zero. Os gerenciadores conferem a integridade pelo lockfile.
VARIAVEL_CACHE = "FABRICA_CACHE_DA_VERIFICACAO"
ENV_DO_CACHE = (
    "npm_config_cache=/cache/npm",
    "npm_config_store_dir=/cache/pnpm-store",
    "PIP_CACHE_DIR=/cache/pip",
    "COREPACK_HOME=/cache/corepack",
    "YARN_CACHE_FOLDER=/cache/yarn",
)
HOSTS_NEUTRALIZADOS = ("host.docker.internal:127.0.0.1", "gateway.docker.internal:127.0.0.1")
LIMITE_AVISOS = 1000
TIMEOUT_DOCKER_S = 120
# o pull de uma imagem ausente tem prazo próprio: a limpeza diária da oficina apaga imagens sem contêiner há 72 h, e a
# dos `servicos` (descartáveis) volta a ser baixada; dentro dos 120 s do `docker run -d` ela às vezes não chegava
TIMEOUT_PULL_S = 1200
TIMEOUT_LIMPEZA_S = 60
CODIGO_TIMEOUT = 124
CODIGO_ENTRADA_INVALIDA = 2
CODIGO_NAO_EXECUTOU = 127

_SHA = re.compile(r"[0-9a-f]{40}")
_IMAGEM = re.compile(r"[a-z0-9][a-z0-9._/:@-]{0,199}")
_NOME_SERVICO = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}")
_CHAVE_ENV = re.compile(r"[A-Z_][A-Z0-9_]*")
_MEMORIA = re.compile(r"[1-9][0-9]{0,8}[bkmgBKMG]?")
_CPUS = re.compile(r"[0-9]{1,2}(\.[0-9]{1,2})?")
# Qualquer posição da chave conta (substring), não só o começo.
_PROIBIDAS_SEMPRE = ("GH_", "GITHUB_", "WARREN", "ANTHROPIC")
_PROIBIDAS_FORA_DE_SERVICO = ("TOKEN", "SECRET", "PASSWORD")
_CHAVES_DO_CONTEINER = {"imagem", "env", "servicos", "memoria", "cpus", "pids", "shell", "rede", "preparo", "prazo"}


class _ConfigInvalida(Exception):
    pass


def _texto(valor) -> str:
    if valor is None:
        return ""
    if isinstance(valor, bytes):
        return valor.decode("utf-8", errors="replace")
    return valor


def _env_valido(env, campo: str, em_servico: bool) -> dict:
    if not isinstance(env, dict):
        raise _ConfigInvalida(campo)
    for chave, valor in env.items():
        if not isinstance(chave, str) or _CHAVE_ENV.fullmatch(chave) is None:
            raise _ConfigInvalida("%s.%s" % (campo, chave))
        proibidas = _PROIBIDAS_SEMPRE + (() if em_servico else _PROIBIDAS_FORA_DE_SERVICO)
        if any(p in chave for p in proibidas):
            raise _ConfigInvalida("%s.%s" % (campo, chave))
        if not isinstance(valor, str) or "\0" in valor:
            raise _ConfigInvalida("%s.%s" % (campo, chave))
    return env


def _validar_conteiner(conteiner) -> dict:
    """Config normalizada ou `_ConfigInvalida` com o nome do campo."""
    if not isinstance(conteiner, dict):
        raise _ConfigInvalida("conteiner")
    for chave in conteiner:
        if chave not in _CHAVES_DO_CONTEINER:
            raise _ConfigInvalida(str(chave))
    imagem = conteiner.get("imagem")
    if not isinstance(imagem, str) or _IMAGEM.fullmatch(imagem) is None:
        raise _ConfigInvalida("imagem")
    memoria = conteiner.get("memoria", "3g")
    if not isinstance(memoria, str) or _MEMORIA.fullmatch(memoria) is None:
        raise _ConfigInvalida("memoria")
    cpus = conteiner.get("cpus", "2")
    if not isinstance(cpus, str) or _CPUS.fullmatch(cpus) is None or float(cpus) <= 0:
        raise _ConfigInvalida("cpus")
    pids = conteiner.get("pids", 512)
    if not isinstance(pids, int) or isinstance(pids, bool) or not 1 <= pids <= 65536:
        raise _ConfigInvalida("pids")
    shell = conteiner.get("shell", "bash")
    if shell not in ("bash", "sh"):
        raise _ConfigInvalida("shell")
    rede = conteiner.get("rede", "internet")
    if rede not in ("internet", "isolada"):
        raise _ConfigInvalida("rede")
    # segundos que a verificação do repositório pode levar (None: o padrão de quem chama)
    prazo = conteiner.get("prazo")
    if prazo is not None and (not isinstance(prazo, int) or isinstance(prazo, bool) or not 60 <= prazo <= 7200):
        raise _ConfigInvalida("prazo")
    env = _env_valido(conteiner.get("env", {}), "env", False)
    # preparo do repositório (instalar dependências etc.), roda antes de todo comando de verificação
    preparo = conteiner.get("preparo", "")
    if not isinstance(preparo, str) or "\0" in preparo:
        raise _ConfigInvalida("preparo")
    servicos = conteiner.get("servicos", [])
    if not isinstance(servicos, list):
        raise _ConfigInvalida("servicos")
    nomes = set()
    normalizados = []
    for indice, servico in enumerate(servicos):
        campo = "servicos[%d]" % indice
        if not isinstance(servico, dict) or set(servico) - {"nome", "imagem", "env"}:
            raise _ConfigInvalida(campo)
        nome = servico.get("nome")
        if not isinstance(nome, str) or _IMAGEM.fullmatch(nome) is None or _NOME_SERVICO.fullmatch(nome) is None:
            raise _ConfigInvalida(campo + ".nome")
        if nome in nomes:
            raise _ConfigInvalida(campo + ".nome")
        nomes.add(nome)
        imagem_servico = servico.get("imagem")
        if not isinstance(imagem_servico, str) or _IMAGEM.fullmatch(imagem_servico) is None:
            raise _ConfigInvalida(campo + ".imagem")
        normalizados.append(
            {
                "nome": nome,
                "imagem": imagem_servico,
                "env": _env_valido(servico.get("env", {}), campo + ".env", True),
            }
        )
    return {
        "imagem": imagem,
        "env": env,
        "servicos": normalizados,
        "memoria": memoria,
        "cpus": cpus,
        "pids": pids,
        "shell": shell,
        "rede": rede,
        "preparo": preparo.strip(),
        "prazo": prazo,
    }


# ---------------------------------------------------------------- config `qa` (teste em ambiente temporário)

_CHAVES_DO_QA = {
    "imagem", "preparo", "subir", "porta", "servicos", "semente", "usuario", "login", "env", "memoria", "cpus", "shell",
}
LOGIN_PADRAO = {"rota": "/entrar", "campoEmail": "E-mail", "campoSenha": "Senha", "botao": "Entrar"}
# o usuário do ambiente é falso: só e-mail de domínio reservado para teste (RFC 2606/6761)
_EMAIL_DE_TESTE = re.compile(
    r"[^@\s]{1,64}@([a-z0-9-]+\.)*([a-z0-9-]+\.(test|invalid|example|localhost)|example\.(com|org|net))"
)
_LIMITE_DO_TEXTO = 200
NOME_DO_APP = "app"


class ConfigDeQaInvalida(Exception):
    pass


def _comando(qa: dict, campo: str, obrigatorio: bool = False) -> str:
    valor = qa.get(campo, "")
    if not isinstance(valor, str) or "\0" in valor or (obrigatorio and not valor.strip()):
        raise ConfigDeQaInvalida(campo)
    return valor.strip()


def _porta(valor, campo: str) -> int:
    if not isinstance(valor, int) or isinstance(valor, bool) or not 1 <= valor <= 65535:
        raise ConfigDeQaInvalida(campo)
    return valor


def _texto_curto(valor, campo: str) -> str:
    if not isinstance(valor, str) or not valor.strip() or "\0" in valor or len(valor) > _LIMITE_DO_TEXTO:
        raise ConfigDeQaInvalida(campo)
    return valor


def validar_qa(qa) -> dict:
    """A config `qa` normalizada ou `ConfigDeQaInvalida` com o nome do campo.

    Tudo aqui é falso e só do ambiente: o `env` aceita nomes como SECRET e PASSWORD (o valor está no
    repositório), mas nunca uma credencial da Fábrica; o e-mail do `usuario` é de domínio de teste.
    """
    if not isinstance(qa, dict):
        raise ConfigDeQaInvalida("qa")
    for chave in qa:
        if chave not in _CHAVES_DO_QA:
            raise ConfigDeQaInvalida(str(chave))
    imagem = qa.get("imagem")
    if not isinstance(imagem, str) or _IMAGEM.fullmatch(imagem) is None:
        raise ConfigDeQaInvalida("imagem")
    subir = _comando(qa, "subir", obrigatorio=True)
    porta = _porta(qa.get("porta"), "porta")
    memoria = qa.get("memoria", "3g")
    if not isinstance(memoria, str) or _MEMORIA.fullmatch(memoria) is None:
        raise ConfigDeQaInvalida("memoria")
    cpus = qa.get("cpus", "2")
    if not isinstance(cpus, str) or _CPUS.fullmatch(cpus) is None or float(cpus) <= 0:
        raise ConfigDeQaInvalida("cpus")
    shell = qa.get("shell", "bash")
    if shell not in ("bash", "sh"):
        raise ConfigDeQaInvalida("shell")
    try:
        env = _env_valido(qa.get("env", {}), "env", True)
    except _ConfigInvalida as erro:
        raise ConfigDeQaInvalida(str(erro)) from None

    servicos = qa.get("servicos", [])
    if not isinstance(servicos, list):
        raise ConfigDeQaInvalida("servicos")
    nomes = {NOME_DO_APP}
    normalizados = []
    for indice, servico in enumerate(servicos):
        campo = "servicos[%d]" % indice
        if not isinstance(servico, dict) or set(servico) - {"nome", "imagem", "env", "porta"}:
            raise ConfigDeQaInvalida(campo)
        nome = servico.get("nome")
        if not isinstance(nome, str) or _NOME_SERVICO.fullmatch(nome) is None or nome in nomes:
            raise ConfigDeQaInvalida(campo + ".nome")
        nomes.add(nome)
        imagem_servico = servico.get("imagem")
        if not isinstance(imagem_servico, str) or _IMAGEM.fullmatch(imagem_servico) is None:
            raise ConfigDeQaInvalida(campo + ".imagem")
        try:
            env_servico = _env_valido(servico.get("env", {}), campo + ".env", True)
        except _ConfigInvalida as erro:
            raise ConfigDeQaInvalida(str(erro)) from None
        porta_servico = servico.get("porta")
        normalizados.append(
            {
                "nome": nome,
                "imagem": imagem_servico,
                "env": env_servico,
                "porta": None if porta_servico is None else _porta(porta_servico, campo + ".porta"),
            }
        )

    usuario = qa.get("usuario")
    if usuario is not None:
        if not isinstance(usuario, dict) or set(usuario) - {"email", "senha"}:
            raise ConfigDeQaInvalida("usuario")
        email = usuario.get("email")
        if not isinstance(email, str) or _EMAIL_DE_TESTE.fullmatch(email) is None:
            raise ConfigDeQaInvalida("usuario.email")
        usuario = {"email": email, "senha": _texto_curto(usuario.get("senha"), "usuario.senha")}

    login = qa.get("login", {})
    if not isinstance(login, dict) or set(login) - set(LOGIN_PADRAO):
        raise ConfigDeQaInvalida("login")
    login = {**LOGIN_PADRAO, **login}
    for campo, valor in login.items():
        _texto_curto(valor, "login." + campo)
    if not login["rota"].startswith("/") or login["rota"].startswith("//") or login["rota"] == "/":
        raise ConfigDeQaInvalida("login.rota")

    return {
        "imagem": imagem,
        "preparo": _comando(qa, "preparo"),
        "subir": subir,
        "porta": porta,
        "servicos": normalizados,
        "semente": _comando(qa, "semente"),
        "usuario": usuario,
        "login": login,
        "env": env,
        "memoria": memoria,
        "cpus": cpus,
        "shell": shell,
    }


FILTRO_VAZIO = "No projects matched the filters"
AVISO_FILTRO_VAZIO = (
    "verificação reprovada: o --filter do pnpm não achou nenhum pacote, então nenhum teste rodou. "
    "Confira o nome do pacote no comando de verificação da raia."
)


def _aviso_e_saida(avisos: list[str], saida: str) -> str:
    """Os avisos ficam no começo, sempre inteiros; a saída entra com o que sobrar dos 4.000."""
    texto = "".join(a + "\n" for a in avisos)[:LIMITE_AVISOS]
    if not texto:
        return saida[-LIMITE_SAIDA:]
    restante = LIMITE_SAIDA - len(texto)
    return texto + (saida[-restante:] if restante > 0 else "")


def _resposta(
    sha, codigo: int, saida: str = "", avisos: list[str] | None = None, *, interno: bool = False, imagem: bool = False
) -> dict:
    """F2a: `interno: True` quando a falha é do próprio verificador (config, export, docker de controle, binário do
    host), não do comando no contêiner; o despachante pausa em vez de chamar o fixer."""
    if codigo == 0 and not interno and FILTRO_VAZIO in saida:
        # o pnpm sai com 0 quando o --filter não acha o pacote: nenhum teste rodou, e isso não prova nada
        codigo = 1
        saida = saida + "\n" + AVISO_FILTRO_VAZIO
    resposta = {"sha": sha, "codigo": codigo, "saida": _aviso_e_saida(avisos or [], saida)}
    if interno:
        resposta["interno"] = True
    if imagem:
        # o pull de uma imagem não terminou (rede, registro): passageiro, o despachante tenta de novo sem pausar
        resposta["imagemIndisponivel"] = True
    return resposta


def _env_flags(env: dict) -> list[str]:
    flags = []
    for chave, valor in env.items():
        flags += ["-e", "%s=%s" % (chave, valor)]
    return flags


def _cache() -> list[str]:
    """O volume e as variáveis do cache de pacotes, quando o worker indicou uma pasta que existe."""
    pasta = os.environ.get(VARIAVEL_CACHE, "").strip()
    if not pasta or not os.path.isdir(pasta):
        return []
    flags = ["-v", "%s:/cache" % pasta]
    for par in ENV_DO_CACHE:
        flags += ["-e", par]
    return flags


def _usuario() -> str:
    """`uid:gid` do despachante: os arquivos gravados em /w ficam com o dono dele."""
    return "%d:%d" % (os.getuid(), os.getgid())


def _rotulos(ident: str) -> list[str]:
    rotulos = ["--label", ROTULO, "--label", PREFIXO_ROTULO_ID + ident]
    dono = os.environ.get(VARIAVEL_DONO, "").strip()
    return rotulos + (["--label", PREFIXO_ROTULO_DONO + dono] if dono else [])


# Leitura em streaming com buffer limitado


def _anexar(buffer: bytearray, bloco: bytes, limite: int) -> None:
    """Acrescenta `bloco` e corta o começo, de modo que `buffer` nunca passe de `limite` bytes."""
    buffer += bloco
    excesso = len(buffer) - limite
    if excesso > 0:
        del buffer[:excesso]


def _rodar_limitado(argv, timeout_s, *, limite_bytes=LIMITE_LEITURA_BYTES, popen=subprocess.Popen):
    """Roda `argv` guardando só os últimos `limite_bytes` de stdout e stderr combinados.

    Devolve um `CompletedProcess` com `stdout` em bytes. No timeout, mata o processo cliente e
    levanta `TimeoutExpired` com o que sobrou do buffer (quem chamou mata o contêiner).
    """
    proc = popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    buffer = bytearray()
    fim = time.monotonic() + timeout_s
    expirou = False
    try:
        fd = proc.stdout.fileno()
        while True:
            restante = fim - time.monotonic()
            if restante <= 0:
                expirou = True
                break
            if not select.select([fd], [], [], min(restante, 1.0))[0]:
                continue
            bloco = os.read(fd, LIMITE_LEITURA_BYTES)
            if not bloco:
                break
            _anexar(buffer, bloco, limite_bytes)
        if not expirou:
            try:
                proc.wait(timeout=max(fim - time.monotonic(), 0.1))
            except subprocess.TimeoutExpired:
                expirou = True
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.wait()
        proc.stdout.close()
    if expirou:
        raise subprocess.TimeoutExpired(argv, timeout_s, output=bytes(buffer))
    return subprocess.CompletedProcess(argv, proc.returncode, bytes(buffer), b"")


def verificar(
    repo_dir,
    sha: str,
    comando: str,
    *,
    conteiner: dict,
    timeout_s: int = 1800,
    executar=subprocess.run,
    popen=subprocess.Popen,
) -> dict:
    """`{"sha", "codigo", "saida"}`; `sha` precisa ter 40 hex minúsculos.

    `executar` roda o git e os comandos docker de controle; o docker run principal vai sempre por
    `_rodar_limitado` com `popen`, para a saída nunca ficar inteira em memória.
    """
    if not isinstance(sha, str) or _SHA.fullmatch(sha) is None:
        return _resposta(sha, CODIGO_ENTRADA_INVALIDA, "sha inválido", interno=True)
    if not isinstance(comando, str) or not comando.strip() or "\0" in comando:
        return _resposta(sha, CODIGO_ENTRADA_INVALIDA, "comando inválido", interno=True)
    try:
        config = _validar_conteiner(conteiner)
    except _ConfigInvalida as erro:
        return _resposta(sha, CODIGO_ENTRADA_INVALIDA, "config de contêiner inválida: %s" % erro, interno=True)
    timeout_s = config["prazo"] or timeout_s

    avisos: list[str] = []
    ambiente_git = _exportar.ambiente_git()

    try:
        resultado = executar(
            _exportar.GIT + ["fetch", "--quiet", "origin"],
            cwd=repo_dir,
            env=ambiente_git,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=_exportar.TIMEOUT_GIT_S,
        )
    except subprocess.TimeoutExpired as erro:
        aviso = "git fetch: tempo esgotado após %s s" % _exportar.TIMEOUT_GIT_S
        return _resposta(sha, CODIGO_TIMEOUT, _texto(erro.stdout) + _texto(erro.stderr), [aviso])
    except OSError as erro:
        return _resposta(sha, CODIGO_NAO_EXECUTOU, _falha_ao_executar("git", erro), interno=True)
    if resultado.returncode != 0:
        return _resposta(sha, resultado.returncode, _texto(resultado.stdout) + _texto(resultado.stderr))

    ident = secrets.token_hex(6)
    rede = principal = "fabrica-verif-" + ident
    base = tempfile.mkdtemp(prefix="fabrica-verif-")
    src = os.path.join(base, "src")
    criados = {"rede": False, "servicos": []}
    interno = []  # F2a: marcado quando a falha é do verificador, não do comando no contêiner
    sem_imagem = []  # F2c: o pull de uma imagem não terminou

    def docker(args: list[str], timeout: int):
        return executar(["docker"] + args, capture_output=True, text=True, errors="replace", timeout=timeout)

    def corpo() -> tuple[int, str]:
        os.chmod(base, 0o700)
        os.mkdir(src, 0o755)
        if ":" in src or "," in src:
            interno.append(True)
            return CODIGO_ENTRADA_INVALIDA, "diretório temporário inválido para montar no contêiner"
        try:
            avisos.extend(_exportar.exportar(repo_dir, sha, src, executar))
        except _exportar.ExportInvalido as erro:
            interno.append(True)
            return CODIGO_ENTRADA_INVALIDA, "export inválido: %s" % erro
        except _exportar.GitFalhou as erro:
            return erro.codigo, erro.saida
        except subprocess.TimeoutExpired as erro:
            avisos.insert(0, "git: tempo esgotado após %s s" % _exportar.TIMEOUT_GIT_S)
            return CODIGO_TIMEOUT, _texto(erro.stdout) + _texto(erro.stderr)
        except OSError as erro:
            interno.append(True)
            return CODIGO_NAO_EXECUTOU, _falha_ao_executar("git", erro)

        try:
            for imagem in dict.fromkeys([config["imagem"]] + [s["imagem"] for s in config["servicos"]]):
                if docker(["image", "inspect", "--format", "{{.Id}}", imagem], TIMEOUT_DOCKER_S).returncode == 0:
                    continue
                try:
                    baixada = docker(["pull", "--quiet", imagem], TIMEOUT_PULL_S)
                except subprocess.TimeoutExpired as erro:
                    # falha do host (rede, registro), não do código: o despachante pausa em vez de chamar o fixer
                    interno.append(True)
                    sem_imagem.append(True)
                    avisos.insert(0, "docker pull %s: tempo esgotado após %s s" % (imagem, TIMEOUT_PULL_S))
                    return CODIGO_TIMEOUT, _texto(erro.stdout) + _texto(erro.stderr)
                if baixada.returncode != 0:
                    interno.append(True)
                    sem_imagem.append(True)
                    return baixada.returncode, "docker pull %s: %s%s" % (imagem, _texto(baixada.stdout), _texto(baixada.stderr))
            criados["rede"] = True
            criar_rede = ["network", "create"] + _rotulos(ident) + (["--internal"] if config["rede"] == "isolada" else [])
            resultado = docker(criar_rede + [rede], TIMEOUT_DOCKER_S)
            if resultado.returncode != 0:
                criados["rede"] = False
                interno.append(True)
                return resultado.returncode, "docker network create: " + _texto(resultado.stdout) + _texto(resultado.stderr)
            for servico in config["servicos"]:
                nome_servico = "%s-%s" % (principal, servico["nome"])
                criados["servicos"].append(nome_servico)
                resultado = docker(
                    ["run", "-d", "--rm", "--name", nome_servico]
                    + _rotulos(ident)
                    + ["--network", rede, "--network-alias", servico["nome"]]
                    + ["--pids-limit", str(config["pids"]), "--memory", config["memoria"]]
                    + _env_flags(servico["env"])
                    + [servico["imagem"]],
                    TIMEOUT_DOCKER_S,
                )
                if resultado.returncode != 0:
                    interno.append(True)
                    return resultado.returncode, "serviço %s: %s%s" % (
                        servico["nome"],
                        _texto(resultado.stdout),
                        _texto(resultado.stderr),
                    )
            argumentos = (
                ["run", "--rm", "--init", "--name", principal]
                + _rotulos(ident)
                + ["--network", rede, "--user", _usuario()]
                + [opcao for host in HOSTS_NEUTRALIZADOS for opcao in ("--add-host", host)]
                + ["--cap-drop", "ALL", "--security-opt", "no-new-privileges"]
                + ["--pids-limit", str(config["pids"]), "--memory", config["memoria"], "--cpus", config["cpus"]]
                + ["--tmpfs", "/tmp:rw,exec", "-e", "CI=1", "-e", "HOME=/tmp/home", "-e", "LANG=C.UTF-8", "-e", "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"]
                + _cache()
                + _env_flags(config["env"])
                + ["-v", "%s:/w" % src, "-w", "/w", config["imagem"], config["shell"], "-lc"]
                + ['mkdir -p "$HOME" && ' + (config["preparo"] + " || exit $?\n" if config["preparo"] else "") + comando]
            )
            try:
                resultado = _rodar_limitado(["docker"] + argumentos, timeout_s, popen=popen)
            except subprocess.TimeoutExpired as erro:
                avisos.insert(0, "tempo esgotado após %s s" % timeout_s)
                try:
                    docker(["kill", principal], TIMEOUT_LIMPEZA_S)
                except Exception as falha:  # noqa: BLE001 - a limpeza continua no finally
                    avisos.append("erro ao matar o contêiner (%s)" % type(falha).__name__)
                return CODIGO_TIMEOUT, _texto(erro.stdout) + _texto(erro.stderr)
            return resultado.returncode, _texto(resultado.stdout) + _texto(resultado.stderr)
        except subprocess.TimeoutExpired as erro:
            avisos.insert(0, "docker: tempo esgotado")
            return CODIGO_TIMEOUT, _texto(erro.stdout) + _texto(erro.stderr)
        except OSError as erro:
            interno.append(True)
            return CODIGO_NAO_EXECUTOU, _falha_ao_executar("docker", erro)

    try:
        codigo, saida = corpo()
    finally:
        _limpar(executar, principal, criados, rede, base, avisos)
    return _resposta(sha, codigo, saida, avisos, interno=bool(interno), imagem=bool(sem_imagem))


def _falha_ao_executar(programa: str, erro: OSError) -> str:
    return "não foi possível executar %s (%s)" % (programa, type(erro).__name__)


# Limpeza

_FLAGS_DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def _identidade(fd: int) -> tuple[int, int]:
    estado = os.fstat(fd)
    return estado.st_dev, estado.st_ino


def _abrir_sem_leitura(nome: str, dir_fd: int) -> int | None:
    """Diretório sem permissão de leitura (`000`): dá 0700 sem nunca seguir symlink e o abre.

    No Linux, `O_PATH|O_DIRECTORY|O_NOFOLLOW` abre o próprio diretório (nunca um symlink) sem pedir
    leitura, e o chmod vai pelo descritor (`/proc/self/fd/N` aponta para o inode aberto, não para o
    nome). Sem `O_PATH` (macOS),
    não há como abrir um `000` por descritor; aí vale `fchmodat` com `AT_SYMLINK_NOFOLLOW`, que o
    kernel resolve de uma vez, relativo ao descritor do pai, e nunca segue o symlink.
    """
    if hasattr(os, "O_PATH"):
        fd = os.open(nome, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=dir_fd)
        try:
            pelo_fd = "/proc/self/fd/%d" % fd
            os.chmod(pelo_fd, 0o700)
            return os.open(pelo_fd, os.O_RDONLY | os.O_DIRECTORY)
        finally:
            os.close(fd)
    os.chmod(nome, 0o700, dir_fd=dir_fd, follow_symlinks=False)
    return os.open(nome, _FLAGS_DIR, dir_fd=dir_fd)


def _abrir_subdiretorio(nome: str, dir_fd: int) -> int | None:
    """Abre `nome` relativo a `dir_fd` sem seguir symlink; `None` se não for possível."""
    try:
        return os.open(nome, _FLAGS_DIR, dir_fd=dir_fd)
    except PermissionError:
        pass
    except OSError:
        return None
    try:
        return _abrir_sem_leitura(nome, dir_fd)
    except OSError:
        return None


def _entrar(fd: int, remover: bool) -> dict:
    """Dá 0700 ao diretório aberto, lista os subdiretórios e, com `remover`, apaga o resto."""
    try:
        os.fchmod(fd, 0o700)
    except OSError:
        pass
    subdiretorios, outros = [], []
    try:
        with os.scandir(fd) as entradas:
            for entrada in entradas:
                try:
                    eh_diretorio = entrada.is_dir(follow_symlinks=False)
                except OSError:
                    continue
                (subdiretorios if eh_diretorio else outros).append(entrada.name)
    except OSError:
        pass
    if remover:
        for nome in outros:
            try:
                os.unlink(nome, dir_fd=fd)
            except OSError:
                pass
    # Ordem estável: `pop()` visita em ordem alfabética.
    subdiretorios.sort(reverse=True)
    return {"identidade": _identidade(fd), "faltam": subdiretorios, "filho": None}


def _percorrer(base: str, remover: bool) -> None:
    """Percorre `base` sem recursão e sem seguir symlink, com no máximo três descritores abertos.

    A pilha explícita guarda, por nível, a identidade (dev, ino) do diretório e os nomes dos
    subdiretórios que faltam visitar. Descer abre o filho pelo descritor do pai (`O_NOFOLLOW`) e
    fecha o pai; subir abre `..` e confere a identidade guardada, de modo que a travessia nunca sai
    de `base` e para se a árvore mudar no meio. Com `remover`, apaga arquivos e symlinks ao entrar
    e cada subdiretório ao voltar dele. A profundidade não tem limite (nem de recursão nem de fds).
    """
    try:
        fd = os.open(base, _FLAGS_DIR)
    except OSError:
        return
    try:
        pilha = [_entrar(fd, remover)]
        while pilha:
            topo = pilha[-1]
            if topo["faltam"]:
                nome = topo["faltam"].pop()
                filho = _abrir_subdiretorio(nome, fd)
                if filho is None:
                    continue
                os.close(fd)
                fd = filho
                topo["filho"] = nome
                pilha.append(_entrar(fd, remover))
                continue
            pilha.pop()
            if not pilha:
                break
            try:
                pai = os.open("..", _FLAGS_DIR, dir_fd=fd)
            except OSError:
                return
            os.close(fd)
            fd = pai
            if _identidade(fd) != pilha[-1]["identidade"]:
                return
            if remover:
                try:
                    os.rmdir(pilha[-1]["filho"], dir_fd=fd)
                except OSError:
                    pass
    finally:
        os.close(fd)
    if remover:
        try:
            os.rmdir(base)
        except OSError:
            pass


def _liberar_diretorios(base: str) -> None:
    """Dá 0700 a todos os diretórios de `base`, para o rmtree conseguir apagá-los (iterativo, por fd)."""
    _percorrer(base, remover=False)


def _remover_por_fd(base: str) -> None:
    """Remoção iterativa própria (unlinkat/rmdir com `dir_fd`), para quando o rmtree falha."""
    _percorrer(base, remover=True)


def _apagar_diretorio(base: str) -> None:
    """Libera, tenta o `shutil.rmtree` e, se ele lançar, remove por descritor.

    O rmtree é recursivo em Pythons antigos (RecursionError numa árvore funda) e guarda um fd por
    nível nos novos (EMFILE): nos dois casos a remoção própria termina o serviço.
    """
    _liberar_diretorios(base)
    try:
        shutil.rmtree(base)
    except (RecursionError, OSError):
        _remover_por_fd(base)


def _limpar(executar, principal: str, criados: dict, rede: str, base: str, avisos: list[str]) -> None:
    """Remove contêiner, serviços, rede e diretório. Nunca lança `Exception`; anota o que falhar.

    `rm -f -v`: os volumes anônimos de imagens com VOLUME (o Postgres) saem junto com o contêiner.
    """

    def docker(args: list[str], timeout: int = TIMEOUT_LIMPEZA_S):
        try:
            return executar(["docker"] + args, capture_output=True, text=True, errors="replace", timeout=timeout)
        except Exception as erro:  # noqa: BLE001 - a limpeza segue para o próximo passo
            avisos.append("erro na limpeza: docker %s (%s)" % (args[0], type(erro).__name__))
            return None

    try:
        docker(["rm", "-f", "-v", principal])
        for nome in reversed(criados["servicos"]):
            docker(["rm", "-f", "-v", nome])
        if criados["rede"]:
            resultado = docker(["network", "rm", rede])
            if resultado is not None and resultado.returncode != 0:
                avisos.append("erro na limpeza: docker network rm (código %s)" % resultado.returncode)
    except Exception as erro:  # noqa: BLE001
        avisos.append("erro na limpeza: docker (%s)" % type(erro).__name__)
    try:
        _apagar_diretorio(base)
    except Exception as erro:  # noqa: BLE001
        avisos.append("erro na limpeza: diretório temporário (%s)" % type(erro).__name__)
    if os.path.lexists(base):
        avisos.append("erro na limpeza: não foi possível apagar o diretório temporário")


def _residuos_antigos(listagem: str, agora: float) -> list[str]:
    """Os ids de `ID<tab>CreatedAt` (formato do `docker ps`/`docker network ls`) criados há mais de
    `IDADE_MAXIMA_RESIDUO_S`; linha com data ilegível fica de fora (na dúvida, não remove)."""
    ids = []
    for linha in listagem.splitlines():
        partes = linha.split("\t")
        if len(partes) != 2 or not partes[0].strip():
            continue
        try:
            dia, hora, fuso = partes[1].split()[:3]
            criado = datetime.datetime.strptime("%s %s %s" % (dia, hora.split(".")[0], fuso), "%Y-%m-%d %H:%M:%S %z")
        except ValueError:  # também a linha com menos de três campos
            continue
        if agora - criado.timestamp() >= IDADE_MAXIMA_RESIDUO_S:
            ids.append(partes[0].strip())
    return ids


def limpar_residuos(*, executar=subprocess.run) -> dict:
    """Remove o que uma execução interrompida (SIGKILL, queda) deixou para trás.

    Contêineres (com os volumes anônimos), redes com o rótulo `fabrica.verif=1` e diretórios
    `fabrica-verif-*` do tempdir, todos com mais de 2 horas. Devolve as contagens e os erros; nunca
    lança `Exception`. O despachante chama na partida. A idade protege o gate que outro despachante
    (um por plano) roda agora: o teto do gate é 30 min, então nada vivo passa de 2 h.
    """
    resultado = {"conteineres": 0, "redes": 0, "diretorios": 0, "erros": []}

    def docker(args: list[str]):
        try:
            return executar(["docker"] + args, capture_output=True, text=True, errors="replace", timeout=TIMEOUT_DOCKER_S)
        except Exception as erro:  # noqa: BLE001
            resultado["erros"].append("docker %s (%s)" % (args[0], type(erro).__name__))
            return None

    formato = ["--no-trunc", "--filter", "label=" + ROTULO, "--format", "{{.ID}}\t{{.CreatedAt}}"]
    agora = time.time()
    for chave, listar, remover in (
        ("conteineres", ["ps", "-a"] + formato, ["rm", "-f", "-v"]),
        ("redes", ["network", "ls"] + formato, ["network", "rm"]),
    ):
        try:
            listagem = docker(listar)
            if listagem is None or listagem.returncode != 0:
                if listagem is not None:
                    resultado["erros"].append("docker %s (código %s)" % (listar[0], listagem.returncode))
                continue
            ids = _residuos_antigos(_texto(listagem.stdout), agora)
            if not ids:
                continue
            remocao = docker(remover + ids)
            if remocao is not None and remocao.returncode == 0:
                resultado[chave] = len(ids)
            elif remocao is not None:
                resultado["erros"].append("docker %s (código %s)" % (remover[0], remocao.returncode))
        except Exception as erro:  # noqa: BLE001
            resultado["erros"].append("docker %s (%s)" % (listar[0], type(erro).__name__))

    try:
        caminhos = list(pathlib.Path(tempfile.gettempdir()).glob("fabrica-verif-*"))
    except Exception as erro:  # noqa: BLE001
        resultado["erros"].append("tempdir (%s)" % type(erro).__name__)
        caminhos = []
    for caminho in caminhos:
        try:
            if caminho.is_symlink() or not caminho.is_dir() or agora - caminho.lstat().st_mtime < IDADE_MAXIMA_RESIDUO_S:
                continue
            _apagar_diretorio(str(caminho))
            if not os.path.lexists(caminho):
                resultado["diretorios"] += 1
            else:
                resultado["erros"].append("diretório %s não removido" % caminho.name)
        except Exception as erro:  # noqa: BLE001
            resultado["erros"].append("diretório %s (%s)" % (caminho.name, type(erro).__name__))
    return resultado
