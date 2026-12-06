"""Rodada da noite: a suíte inteira de cada projeto sobre o main, uma vez por noite (`fabrica-rodada.timer`).

No meio do dia o PR roda só os testes ligados ao que mudou (`verificacaoDoPr`). O que escapar aparece aqui: o
resultado vai ao Flow, que abre uma demanda de defeito quando a suíte fica vermelha. Usa o contêiner da
`verificacao` do `.fabrica/config.json` do próprio main, com o comando e o prazo de `rodadaDaNoite`, e a mesma vaga
de verificação dos workers (não disputa a máquina com eles).

Repositórios: `FABRICA_RODADA_REPOS` (separados por vírgula). O que não tem `rodadaDaNoite` na config é pulado.
"""
import datetime
import fcntl
import json
import os
import pathlib
import re
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import config as config_  # noqa: E402
import flow as flow_  # noqa: E402
import gates_do_pr  # noqa: E402
import github as github_  # noqa: E402
import vaga as vaga_  # noqa: E402
import workspace as workspace_  # noqa: E402

PRAZO_PADRAO = 3600
PRAZO_MINIMO = 60
PRAZO_MAXIMO = 7200
# o limite do Flow para a saída da rodada (12 mil letras), com folga para o JSON
LIMITE_DA_SAIDA = 10_000
# 125: o `docker run` não subiu o contêiner; 137: o contêiner foi morto (memória)
CODIGOS_DA_MAQUINA = (125, 137)
_CORES = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


def repos_do_ambiente(env=os.environ) -> list[str]:
    return [r.strip() for r in (env.get("FABRICA_RODADA_REPOS") or "").split(",") if r.strip()]


def rodada_da_config(texto: str | None):
    """`{"comando", "conteiner"}`; None sem `rodadaDaNoite` (repositório fora da rodada); str com o motivo se inválida."""
    if not texto:
        return None  # repositório sem `.fabrica/config.json` no main: fora da rodada
    try:
        dados = json.loads(texto)
    except ValueError:
        return "o .fabrica/config.json do main não é JSON"
    if not isinstance(dados, dict) or "rodadaDaNoite" not in dados:
        return None
    bloco = dados["rodadaDaNoite"]
    comando = bloco.get("comando") if isinstance(bloco, dict) else None
    if not isinstance(comando, str) or not comando.strip():
        return 'rodadaDaNoite inválida em .fabrica/config.json (esperado: {"comando": "..."})'
    prazo = bloco.get("prazo", PRAZO_PADRAO)
    if not isinstance(prazo, int) or isinstance(prazo, bool) or not PRAZO_MINIMO <= prazo <= PRAZO_MAXIMO:
        return f"rodadaDaNoite.prazo inválido em .fabrica/config.json (de {PRAZO_MINIMO} a {PRAZO_MAXIMO} s)"
    if not isinstance(dados.get("verificacao"), dict):
        return "o repositório não tem `verificacao` em .fabrica/config.json"
    return {"comando": comando, "conteiner": {**dados["verificacao"], "prazo": prazo}}


def _fim_da_saida(saida, segredos) -> str | None:
    """O fim da saída, sem caracteres de controle e sem os segredos (o mesmo cuidado da verificação do PR)."""
    if not isinstance(saida, str):
        return None
    # as cores do terminal saem inteiras (tirar só o ESC deixaria "[31m" no texto)
    texto = gates_do_pr._CONTROLE.sub("", _CORES.sub("", saida))
    for segredo in sorted((s for s in segredos if isinstance(s, str) and len(s) >= 8), key=len, reverse=True):
        texto = texto.replace(segredo, "***")
    texto = texto.strip()[-LIMITE_DA_SAIDA:]
    # o Flow conta em UTF-16: um emoji vale 2
    while gates_do_pr._unidades_utf16(texto) > LIMITE_DA_SAIDA:
        # cada letra tirada vale 1 ou 2 unidades: tira a metade do excesso por volta, para não cortar demais
        texto = texto[max(1, (gates_do_pr._unidades_utf16(texto) - LIMITE_DA_SAIDA + 1) // 2):]
    return texto.strip() or None


def rodar_repo(repo: str, ws, github, cliente, url: str, cabecalho, verificador, vaga, segredos=()) -> dict:
    """Roda a suíte de um repositório e manda o resultado. Devolve `{"repo", "situacao", ...}` para o registro."""
    base = github.branch_padrao(repo)
    # a branch não existe: a cópia nasce no head da base
    copia = ws.preparar(url, repo, f"fabrica/rodada-{uuid.uuid4().hex[:8]}", base, str(uuid.uuid4()), cabecalho)
    try:
        sha = ws.head(copia)
        rodada = rodada_da_config(ws.ler_na_base(copia, base, ".fabrica/config.json"))
        if rodada is None:
            return {"repo": repo, "situacao": "fora_da_rodada"}
        if isinstance(rodada, str):
            return {"repo": repo, "situacao": "config_invalida", "motivo": rodada}
        instavel = False
        for tentativa in (1, 2):
            with vaga():
                r = verificador(str(copia.limpa), sha, rodada["comando"], conteiner=rodada["conteiner"])
            if r.get("interno") or r.get("imagemIndisponivel") or int(r["codigo"]) in CODIGOS_DA_MAQUINA:
                # falha do verificador ou do contêiner (docker, imagem, export, memória): não diz nada sobre o
                # código, não vira demanda
                return {
                    "repo": repo, "situacao": "falha_da_maquina",
                    "motivo": f"código {r.get('codigo')}: {str(r.get('saida') or '')[-300:]}",
                }
            if int(r["codigo"]) == 0:
                break
            # vermelha: roda mais uma vez antes de abrir demanda (teste instável, máquina carregada)
            instavel = tentativa == 1
        else:
            instavel = False
        codigo = int(r["codigo"])
        envio = {"repo": repo, "sha": sha, "codigo": codigo, "comando": rodada["comando"][:2000]}
        fim = _fim_da_saida(r.get("saida"), segredos) if codigo != 0 else None
        if fim:
            envio["saida"] = fim
        resposta = cliente.enviar_rodada(envio)
        return {
            "repo": repo, "situacao": "verde" if codigo == 0 else "vermelha", "sha": sha, "codigo": codigo,
            "demandaId": resposta.get("demandaId"),
            # passou só na segunda vez: fica no registro para quem for atrás de teste instável
            **({"instavel": True} if instavel else {}),
        }
    finally:
        ws.limpar(copia)


# entre uma repetição e outra do mesmo repositório: sem isto, um main que anda a cada merge rodaria a suíte inteira
# sem parar, ocupando uma vaga de verificação o dia todo
INTERVALO_DAS_VERMELHAS_S = 2 * 3600


def so_as_vermelhas(repos: list[str], cliente, github, agora: float, registrar=print) -> list[str]:
    """Modo `--vermelhas` (a cada meia hora): dos repositórios da rodada, os que ficaram vermelhos, já receberam
    commit novo no main e não rodaram nas últimas duas horas. Quando o conserto entra, o lote sai sem esperar a
    noite seguinte."""
    vermelhas = {v["repo"].lower(): v for v in cliente.rodadas_vermelhas()}
    escolhidos = []
    for repo in repos:
        v = vermelhas.get(repo.lower())
        if v is None:
            continue
        try:
            rodou_em = datetime.datetime.fromisoformat(str(v.get("em")).replace("Z", "+00:00")).timestamp()
        except ValueError:
            rodou_em = 0.0
        if agora - rodou_em < INTERVALO_DAS_VERMELHAS_S:
            continue
        try:
            cabeca = github.sha_da_branch(repo, github.branch_padrao(repo))
        except Exception as erro:  # noqa: BLE001 - sem ler o main, não roda a suíte à toa: tenta na próxima
            registrar(json.dumps({"repo": repo, "situacao": "sem_ler_o_main", "motivo": type(erro).__name__}))
            continue
        if cabeca != v.get("sha"):
            escolhidos.append(repo)
    return escolhidos


def rodar(repos, ws, github, cliente, config, verificador=None, vaga=None, registrar=print) -> int:
    """Um repositório não derruba os outros. Devolve o código de saída: 1 se algum não pôde ser rodado ou enviado."""
    verificador = verificador or gates_do_pr.verificacao_do_kit.verificar
    vaga = vaga or vaga_.vaga_de_verificacao
    cabecalho = workspace_.cabecalho_do_token(config.token_do_github)
    segredos = (config.token_do_github, cabecalho, cabecalho.split()[-1], config.token_do_worker)
    falhou = False
    for repo in repos:
        try:
            r = rodar_repo(
                repo, ws, github, cliente, config.url_do_repo.format(repo=repo), cabecalho, verificador, vaga, segredos,
            )
        except Exception as erro:  # noqa: BLE001 - um repositório com problema não para a rodada
            r = {"repo": repo, "situacao": "erro", "motivo": f"{type(erro).__name__}: {str(erro)[:300]}"}
        if r["situacao"] in ("erro", "falha_da_maquina", "config_invalida"):
            falhou = True
        registrar(json.dumps(r, ensure_ascii=False))
    return 1 if falhou else 0


def main() -> int:
    config = config_.do_ambiente()
    repos = repos_do_ambiente()
    if not repos:
        print("FABRICA_RODADA_REPOS vazio: nada a rodar")
        return 0
    # pasta própria: não divide espelho nem cópias com o worker que está rodando
    raiz = pathlib.Path(os.environ.get("FABRICA_RODADA_RAIZ") or (config.raiz / "rodada")).expanduser()
    raiz.mkdir(parents=True, exist_ok=True)
    # uma rodada por vez na máquina: a das 22h e a das vermelhas não rodam a mesma suíte juntas
    trava = open(raiz / "rodada.lock", "w")  # noqa: SIM115 - fica aberta até o processo sair
    try:
        fcntl.flock(trava, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("outra rodada em andamento: nada a fazer")
        return 0
    ws = workspace_.Workspace(raiz, workspace_.AgenteLocal(raiz / "agente"))
    cliente = flow_.ClienteFlow(config.flow_url, config.token_do_worker, vaga=config.vaga)
    github = github_.GitHub(config.token_do_github)
    if "--vermelhas" in sys.argv[1:]:
        repos = so_as_vermelhas(repos, cliente, github, time.time())
        if not repos:
            return 0
    return rodar(repos, ws, github, cliente, config)


if __name__ == "__main__":
    sys.exit(main())
