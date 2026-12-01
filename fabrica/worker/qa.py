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

from flow import ArquivoRecusado, FlowIndisponivel, ResultadoRecusado

SCRIPT = pathlib.Path(__file__).resolve().parent / "qa_navegador.mjs"
# a diferença de pixels (E20), injetada pelo qa_navegador.mjs na página de comparação
DIFERENCA = pathlib.Path(__file__).resolve().parent / "diferenca_visual.mjs"
# recorte e prazo das comparações (até 1280 × 6000, 120 s no teste todo)
COMPARACAO = pathlib.Path(__file__).resolve().parent / "qa_comparacao.mjs"
MAX_REGIOES = 20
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
    dados_da_entrada = {"base": base, "email": email, "senha": senha, "login": login, "rotas": tarefa["qa"]["rotas"]}
    # comparação visual (E20): o HTML aprovado é conteúdo de fora; o navegador o abre sem JavaScript e sem rede
    aprovadas = [a for a in tarefa["qa"].get("aprovadas") or [] if isinstance(a, dict)]
    if aprovadas:
        dados_da_entrada["aprovadas"] = aprovadas
    entrada = json.dumps(dados_da_entrada)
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
        + ["-v", f"{DIFERENCA}:/qa/diferenca_visual.mjs:ro"]
        + ["-v", f"{COMPARACAO}:/qa/qa_comparacao.mjs:ro"]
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
    # a captura de computador de cada rota (pelo índice): é a "implementada" da comparação visual
    implementadas = {}
    for item in dados.get("rotas", []):
        arquivo = _arquivo_da_saida(saida, item.get("arquivo"))
        if arquivo is not None:
            captura = str(uuid.uuid4())
            try:
                flow.enviar_captura(tarefa["execucaoId"], captura, item["tela"], arquivo.read_bytes())
            except ArquivoRecusado:
                # a demanda está sem espaço (100 MB): não é falha do produto; o dono libera espaço
                shutil.rmtree(saida, ignore_errors=True)
                return {
                    "tipo": "erro_de_configuracao",
                    "motivo": "a demanda está sem espaço para as capturas do teste (limite de 100 MB)",
                }
            capturas.append(captura)
            if item.get("tela") == "desktop" and isinstance(item.get("indice"), int):
                implementadas[item["indice"]] = captura
        for erro in item.get("erros", []):
            problemas.append(f"{item['rota']} ({item['tela']}): {erro}")
    comparacoes = (
        _comparacoes(tarefa, flow, saida, aprovadas, dados.get("comparacoes"), implementadas) if aprovadas else None
    )
    shutil.rmtree(saida, ignore_errors=True)
    passou = not problemas and len(capturas) >= 2
    resumo = (
        f"Abri {len(tarefa['qa']['rotas'])} tela(s) em computador e celular, sem erro."
        if passou
        else "Problemas no teste no navegador:\n" + "\n".join(problemas[:20] or ["faltaram capturas"])
    )
    resultado = {"resultado": "passou" if passou else "falhou", "resumo": resumo[:2000], "capturas": capturas[:20]}
    # a comparação é informação para o dono, nunca portão: não muda o `passou` (E20)
    if comparacoes is not None:
        resultado["comparacoes"] = comparacoes
    return {"tipo": "turno", "modelo": "playwright", "saida": resultado}


def _arquivo_da_saida(saida: pathlib.Path, caminho) -> pathlib.Path | None:
    """O PNG que o navegador gravou em `saida` (só o nome conta), se existe e cabe no limite."""
    if not isinstance(caminho, str) or not caminho:
        return None
    arquivo = saida / pathlib.Path(caminho).name
    if arquivo.is_file() and not arquivo.is_symlink() and 0 < arquivo.stat().st_size <= LIMITE_DA_CAPTURA:
        return arquivo
    return None


def _comparacoes(tarefa, flow, saida, aprovadas, vindas, implementadas) -> list:
    """Uma comparação por tela aprovada que a tarefa pediu: `pronta` (com as três imagens no Flow) ou `falhou`
    com o motivo. Item que o navegador devolveu fora do pedido é ignorado; falha ao enviar a imagem não reprova."""
    pedidas = {a.get("indice"): a for a in aprovadas}
    saida_final = []
    for c in vindas if isinstance(vindas, list) else []:
        if not isinstance(c, dict):
            continue
        pedida = pedidas.pop(c.get("indice"), None)
        if pedida is None or c.get("telaId") != pedida.get("telaId") or c.get("versaoId") != pedida.get("versaoId"):
            continue
        base = {"indice": pedida["indice"], "telaId": pedida["telaId"], "versaoId": pedida["versaoId"]}

        def falhou(motivo, base=base):
            return {**base, "estado": "falhou", "motivo": str(motivo)[:300]}

        if c.get("erro"):
            saida_final.append(falhou(c["erro"]))
            continue
        implementada = implementadas.get(pedida["indice"])
        if implementada is None:
            saida_final.append(falhou("a rota não foi capturada no computador"))
            continue
        imagens = {}
        for papel, chave in (("aprovada", "arquivoAprovada"), ("diferenca", "arquivoDiferenca")):
            arquivo = _arquivo_da_saida(saida, c.get(chave))
            if arquivo is None:
                break
            imagem = str(uuid.uuid4())
            try:
                flow.enviar_captura(
                    tarefa["execucaoId"], imagem, "desktop", arquivo.read_bytes(), papel=papel, indice=pedida["indice"]
                )
            except (FlowIndisponivel, ResultadoRecusado):
                break
            imagens[papel] = imagem
        if len(imagens) < 2:
            saida_final.append(falhou("a imagem da comparação passou do limite ou não foi enviada"))
            continue
        larguras = {
            chave: c[chave] for chave in ("larguraComparada", "larguraImplementada") if c.get(chave) is not None
        }
        saida_final.append({
            **base,
            "estado": "pronta",
            "percentual": c.get("percentual"),
            "regioes": (c.get("regioes") or [])[:MAX_REGIOES],
            "alturaAprovada": c.get("alturaAprovada"),
            "alturaImplementada": c.get("alturaImplementada"),
            "alturaComparada": c.get("alturaComparada"),
            **larguras,
            "implementadaId": implementada,
            "aprovadaId": imagens["aprovada"],
            "diferencaId": imagens["diferenca"],
        })
    # o navegador não devolveu nada para estas (caiu no meio): sem comparação, com o motivo
    for pedida in pedidas.values():
        saida_final.append({
            "indice": pedida.get("indice"), "telaId": pedida.get("telaId"), "versaoId": pedida.get("versaoId"),
            "estado": "falhou", "motivo": "o navegador não comparou esta tela",
        })
    return saida_final
