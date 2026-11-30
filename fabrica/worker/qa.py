"""Teste no navegador da Fábrica 2.0 (M5b): o worker (nunca o agente) abre as telas do plano no site no ar.

Roda o Playwright na imagem oficial em Docker (sem instalar nada no sistema), com o usuário só de leitura
cuja senha fica num arquivo 0600 do worker e vai pela entrada padrão. Cada rota é aberta em computador e
celular; erro HTTP, erro no console, "Algo deu errado" ou volta ao login reprovam. As capturas vão ao Flow
antes do resultado, que segue o contrato do evento `teste` da demanda.
"""
import json
import os
import pathlib
import shutil
import subprocess
import uuid

SCRIPT = pathlib.Path(__file__).resolve().parent / "qa_navegador.mjs"
PRAZO_S = 600
LIMITE_DA_CAPTURA = 4 * 1024 * 1024
VERSAO_DO_PLAYWRIGHT = "1.64.1"  # a mesma da imagem; outra versão não acha o navegador


def _versao_instalada(qa_dir) -> str | None:
    try:
        pacote = pathlib.Path(qa_dir) / "node_modules" / "playwright" / "package.json"
        return json.loads(pacote.read_text()).get("version")
    except (OSError, ValueError):
        return None


def _playwright_certo(config) -> bool:
    return _versao_instalada(config.qa_dir) == VERSAO_DO_PLAYWRIGHT


def disponivel(config) -> bool:
    """Teste no site no ar: tudo no lugar (endereços, credenciais e a versão certa do Playwright)."""
    return bool(
        config.qa_sites
        and config.qa_credenciais
        and pathlib.Path(config.qa_credenciais).is_file()
        and _playwright_certo(config)
    )


def capacidade(config) -> str | None:
    """`teste=dono/repo;dono/outro` (só os sites que este worker sabe testar) e `teste-temporario` (sobe o app
    do commit num ambiente com dados falsos; basta o Playwright, a config vem do repositório)."""
    partes = []
    if disponivel(config):
        partes.append("teste=" + ";".join(sorted(config.qa_sites)))
    if config.qa_temporario and _playwright_certo(config):
        partes.append("teste-temporario")
    return ",".join(partes) or None


def _credenciais(caminho) -> tuple[str, str]:
    linhas = pathlib.Path(caminho).read_text().splitlines()
    if len(linhas) < 2 or not linhas[0].strip() or not linhas[1].strip():
        raise ValueError("arquivo de credenciais do QA sem e-mail e senha")
    return linhas[0].strip(), linhas[1].strip()


def testar(tarefa: dict, config, flow, rodar=subprocess.run) -> dict:
    """Teste no site no ar (repositório que se publica sozinho), com o usuário só de leitura do worker."""
    base = (config.qa_sites or {}).get(tarefa["repo"])
    if not base:
        return {"tipo": "erro_de_configuracao", "motivo": f"sem endereço de QA para {tarefa['repo']}"}
    try:
        email, senha = _credenciais(config.qa_credenciais)
    except (OSError, ValueError) as erro:
        return {"tipo": "erro_de_configuracao", "motivo": f"credenciais do QA: {type(erro).__name__}"}
    # a rede do host é porque o site responde só em 127.0.0.1
    return navegar(tarefa, config, flow, base=base, rede="host", email=email, senha=senha, rodar=rodar)


def navegar(
    tarefa: dict,
    config,
    flow,
    *,
    base: str,
    rede: str,
    email: str | None,
    senha: str | None,
    login: dict | None = None,
    prazo_s: int = PRAZO_S,
    nome: str | None = None,
    rotulos: list | tuple = (),
    memoria: str | None = None,
    rodar=subprocess.run,
) -> dict:
    """Abre as rotas do plano em `base` (computador e celular) e manda as capturas; sem `email`, não faz login.

    `rede` é a rede do contêiner do navegador (`host` no site no ar; `container:<app>` no ambiente
    temporário). Com `nome`, quem chamou consegue remover o contêiner se o prazo estourar.
    """
    qa_dir = pathlib.Path(config.qa_dir)
    saida = qa_dir / "saida"
    shutil.rmtree(saida, ignore_errors=True)
    saida.mkdir(parents=True, exist_ok=True)
    entrada = json.dumps(
        {"base": base, "email": email, "senha": senha, "login": login, "rotas": tarefa["qa"]["rotas"]}
    )
    # o site testado é código novo: navegador sem root (com o sandbox do Chromium ligado), só a pasta de
    # saída gravável
    comando = (
        ["docker", "run", "--rm", "-i"]
        + (["--name", nome] if nome else [])
        + list(rotulos)
        + ["--network", rede, "--shm-size", "1g"]
        + (["--memory", memoria] if memoria else [])
        + ["--user", f"{os.getuid()}:{os.getgid()}", "-e", "HOME=/tmp"]
        + ["-v", f"{qa_dir / 'node_modules'}:/qa/node_modules:ro"]
        + ["-v", f"{SCRIPT}:/qa/qa_navegador.mjs:ro"]
        + ["-v", f"{saida}:/qa/saida"]
        + ["-w", "/qa", config.qa_imagem, "node", "/qa/qa_navegador.mjs"]
    )
    try:
        r = rodar(comando, input=entrada.encode(), capture_output=True, timeout=prazo_s, check=False)
    except subprocess.TimeoutExpired:
        return {"tipo": "falha_tecnica", "motivo": "o teste no navegador passou do prazo"}
    if r.returncode != 0:
        detalhe = (r.stderr or b"").decode(errors="replace").strip().splitlines()[-1:] or ["sem detalhe"]
        return {"tipo": "falha_tecnica", "motivo": f"o navegador não rodou: {detalhe[0][:300]}"}
    try:
        dados = json.loads(r.stdout)
    except ValueError:
        return {"tipo": "falha_tecnica", "motivo": "o teste no navegador não devolveu o resultado"}
    if dados.get("erro"):
        return {"tipo": "falha_tecnica", "motivo": f"o navegador falhou: {dados['erro'][:300]}"}
    if not dados.get("login"):
        return {"tipo": "erro_de_configuracao", "motivo": "o usuário de QA não conseguiu entrar no site"}
    configuracao = [
        f"{i['rota']} ({i['tela']}): {c}" for i in dados.get("rotas", []) for c in i.get("configuracao", [])
    ]
    if configuracao:
        # tela fora do alcance do leitor: o plano (ou o usuário de QA) precisa mudar, não o código
        return {"tipo": "erro_de_configuracao", "motivo": ("; ".join(configuracao))[:500]}

    capturas, problemas = [], []
    for item in dados.get("rotas", []):
        arquivo = saida / pathlib.Path(item.get("arquivo", "")).name
        if arquivo.is_file() and not arquivo.is_symlink() and 0 < arquivo.stat().st_size <= LIMITE_DA_CAPTURA:
            captura = str(uuid.uuid4())
            flow.enviar_captura(tarefa["execucaoId"], captura, item["tela"], arquivo.read_bytes())
            capturas.append(captura)
        for erro in item.get("erros", []):
            problemas.append(f"{item['rota']} ({item['tela']}): {erro}")
    shutil.rmtree(saida, ignore_errors=True)
    passou = not problemas and len(capturas) >= 2
    resumo = (
        f"Abri {len(tarefa['qa']['rotas'])} tela(s) em computador e celular, sem erro."
        if passou
        else "Problemas no teste no navegador:\n" + "\n".join(problemas[:20] or ["faltaram capturas"])
    )
    return {
        "tipo": "turno",
        "modelo": "playwright",
        "saida": {"resultado": "passou" if passou else "falhou", "resumo": resumo[:2000], "capturas": capturas[:20]},
    }
