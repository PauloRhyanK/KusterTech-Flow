"""Teste no navegador da Fábrica 2.0 (M5b): o worker (nunca o agente) abre as telas do plano no site no ar.

Roda o Playwright na imagem oficial em Docker (sem instalar nada no sistema), com o usuário só de leitura
cuja senha fica num arquivo 0600 do worker e vai pela entrada padrão. Cada rota é aberta em computador e
celular; erro HTTP, erro no console, "Algo deu errado" ou volta ao login reprovam. As capturas vão ao Flow
antes do resultado, que segue o contrato do evento `teste` da demanda.
"""
import json
import pathlib
import shutil
import subprocess
import uuid

SCRIPT = pathlib.Path(__file__).resolve().parent / "qa_navegador.mjs"
PRAZO_S = 600
LIMITE_DA_CAPTURA = 4 * 1024 * 1024


def disponivel(config) -> bool:
    """O worker só declara a capacidade `teste` com tudo no lugar."""
    return bool(
        config.qa_sites
        and config.qa_credenciais
        and pathlib.Path(config.qa_credenciais).is_file()
        and (pathlib.Path(config.qa_dir) / "node_modules" / "playwright").is_dir()
    )


def _credenciais(caminho) -> tuple[str, str]:
    linhas = pathlib.Path(caminho).read_text().splitlines()
    if len(linhas) < 2 or not linhas[0].strip() or not linhas[1].strip():
        raise ValueError("arquivo de credenciais do QA sem e-mail e senha")
    return linhas[0].strip(), linhas[1].strip()


def testar(tarefa: dict, config, flow, rodar=subprocess.run) -> dict:
    base = (config.qa_sites or {}).get(tarefa["repo"])
    if not base:
        return {"tipo": "erro_de_configuracao", "motivo": f"sem endereço de QA para {tarefa['repo']}"}
    try:
        email, senha = _credenciais(config.qa_credenciais)
    except (OSError, ValueError) as erro:
        return {"tipo": "erro_de_configuracao", "motivo": f"credenciais do QA: {type(erro).__name__}"}
    qa_dir = pathlib.Path(config.qa_dir)
    saida = qa_dir / "saida"
    shutil.rmtree(saida, ignore_errors=True)
    saida.mkdir(parents=True)
    shutil.copyfile(SCRIPT, qa_dir / "qa_navegador.mjs")
    entrada = json.dumps({"base": base, "email": email, "senha": senha, "rotas": tarefa["qa"]["rotas"]})
    comando = [
        "docker", "run", "--rm", "-i", "--network", "host", "--ipc", "host",
        "-v", f"{qa_dir}:/qa", "-w", "/qa", config.qa_imagem, "node", "/qa/qa_navegador.mjs",
    ]
    try:
        r = rodar(comando, input=entrada.encode(), capture_output=True, timeout=PRAZO_S, check=False)
    except subprocess.TimeoutExpired:
        return {"tipo": "falha_tecnica", "motivo": "o teste no navegador passou do prazo"}
    if r.returncode != 0:
        detalhe = (r.stderr or b"").decode(errors="replace").strip().splitlines()[-1:] or ["sem detalhe"]
        return {"tipo": "falha_tecnica", "motivo": f"o navegador não rodou: {detalhe[0][:300]}"}
    try:
        dados = json.loads(r.stdout)
    except ValueError:
        return {"tipo": "falha_tecnica", "motivo": "o teste no navegador não devolveu o resultado"}
    if not dados.get("login"):
        return {"tipo": "erro_de_configuracao", "motivo": "o usuário de QA não conseguiu entrar no site"}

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
