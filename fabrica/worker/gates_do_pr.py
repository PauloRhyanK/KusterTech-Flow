"""Tarefas de gate do worker: verificar (comando no contêiner limpo do kit) e revisar (revisão cega).

As duas trabalham no SHA exato pedido pelo Flow e nunca entregam nada. A revisão recebe só os requisitos
da etapa e o diff, nunca a justificativa de quem executou.
"""
import contextlib
import json
import os
import pathlib
import re
import shlex
import sys
import threading

sys.path.append(str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import prompts  # noqa: E402  (formato do veredito, o mesmo do kit)
import verificacao as verificacao_do_kit  # noqa: E402

import adaptador_claude as ad  # noqa: E402

ARQUIVO_DO_DIFF = "_FABRICA_DIFF_DO_PR.patch"
# as telas aprovadas do Estúdio que o executor recebe (E10): referência, nunca parte do PR
PASTA_DAS_TELAS = ".fabrica-telas"
TELAS_NO_PR = (
    f"o PR inclui as telas de referência ({PASTA_DAS_TELAS}/); tire essa pasta do PR: "
    "as telas aprovadas são só referência de desenho"
)
LIMITE_DO_DIFF = 400_000
MAX_ACHADOS = 50
# o fim da saída de uma verificação vermelha vai a quem corrige: é ali que o erro aparece
LIMITE_DA_SAIDA = 4000
# o resultado inteiro cabe nos 16 KiB que o Flow lê; acento e aspas crescem no JSON (\u00e7, \")
LIMITE_DA_SAIDA_NO_JSON = 8000
TAMANHO_MINIMO_SEGREDO = 8
# o que o contrato do Flow recusa num texto: caractere de controle fora de \n e \t
_CONTROLE = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def _branch(tarefa: dict) -> str:
    # F2b: o PR de uma sessão (etapa externa) é verificado e revisado na branch dele
    return tarefa.get("branch") or f"fabrica/{tarefa['etapaId'][:8]}"


def resultado_de_falha(s: ad.Saida) -> dict | None:
    """O resultado do contrato quando a execução do agente não terminou bem; None se terminou."""
    if s.tipo == "cancelada":
        return {"tipo": "cancelada"}
    if s.tipo == "limite_de_uso":
        return {"tipo": "limite_de_uso", "retornoEm": s.retorno_em}
    if s.tipo in ("erro_de_configuracao", "falha_tecnica"):
        return {"tipo": s.tipo, "motivo": (s.motivo or "falha sem descrição")[:500]}
    return None


def _unidades_utf16(texto: str) -> int:
    return len(texto.encode("utf-16-le", "surrogatepass")) // 2


def trecho_da_saida(saida, segredos=()) -> str | None:
    """O fim da saída, sem caractere de controle e com os segredos conhecidos trocados por `***`; vazio vira None."""
    if not isinstance(saida, str):
        return None
    conhecidos = {x for x in segredos if isinstance(x, str) and len(x) >= TAMANHO_MINIMO_SEGREDO}
    texto = _CONTROLE.sub("", saida)
    # o mais longo primeiro, para um segredo que contém outro sair inteiro
    for segredo in sorted(conhecidos, key=len, reverse=True):
        texto = texto.replace(segredo, "***")
    texto = texto.strip()[-LIMITE_DA_SAIDA:]
    # o Flow conta em UTF-16: um emoji vale 2
    while _unidades_utf16(texto) > LIMITE_DA_SAIDA:
        texto = texto[max(1, _unidades_utf16(texto) - LIMITE_DA_SAIDA):]
    while len(json.dumps(texto)) > LIMITE_DA_SAIDA_NO_JSON:
        texto = texto[len(texto) // 4:]
    return texto.strip() or None


def _ler_config(pasta: pathlib.Path) -> dict:
    try:
        dados = json.loads((pasta / ".fabrica" / "config.json").read_text())
    except (OSError, ValueError):
        return {}
    return dados if isinstance(dados, dict) else {}


def _com_o_prazo_da_base(conteiner: dict, texto_da_base: str | None) -> dict:
    """O PR aberto antes de a base aumentar o `prazo` da verificação leva o prazo maior (o resto é o do commit)."""
    try:
        da_base = (json.loads(texto_da_base or "{}").get("verificacao") or {}).get("prazo")
    except (ValueError, AttributeError):
        return conteiner
    if not _prazo_valido(da_base):
        return conteiner
    proprio = conteiner.get("prazo")
    # um prazo inválido no commit fica: o kit recusa e o erro aparece, em vez de a base escondê-lo
    if proprio is not None and (not _prazo_valido(proprio) or proprio >= da_base):
        return conteiner
    return {**conteiner, "prazo": da_base}


def _prazo_valido(prazo) -> bool:
    return isinstance(prazo, int) and not isinstance(prazo, bool) and 60 <= prazo <= 7200


MAX_ARQUIVOS_NO_COMANDO = 400


def comando_do_pr(texto_da_base: str | None, mudados: list[str]):
    """A verificação enxuta do PR: `verificacaoDoPr.comando` da config **da base** (o agente não afrouxa a própria
    verificação), com `$ARQUIVOS` trocado pelos arquivos que o PR muda. None sem a chave (vale o comando da etapa);
    str com o motivo se a chave está lá e é inválida. A suíte inteira fica para o lote da noite."""
    try:
        dados = json.loads(texto_da_base or "")
    except ValueError:
        return None
    if not isinstance(dados, dict) or "verificacaoDoPr" not in dados:
        return None
    # PR enorme: a lista não cabe num argumento do shell (128 KB no Linux); vale o comando da etapa
    if len(mudados) > MAX_ARQUIVOS_NO_COMANDO:
        return None
    bloco = dados["verificacaoDoPr"]
    comando = bloco.get("comando") if isinstance(bloco, dict) else None
    if not isinstance(comando, str) or not comando.strip():
        return {"erro": "verificacaoDoPr inválida em .fabrica/config.json (esperado: {\"comando\": \"...\"})"}
    return {"comando": comando.replace("$ARQUIVOS", " ".join(shlex.quote(m) for m in mudados))}


# um push durante o gate não é falha: a tarefa perdeu o sentido e o Flow oferece o SHA novo
HEAD_MUDOU = {"tipo": "cancelada"}


def verificar(
    tarefa, ws, url, base, cabecalho, verificador=None, config_do_repo=_ler_config, segredos=(), vaga=None
) -> dict:
    verificador = verificador or verificacao_do_kit.verificar
    copia = ws.preparar(url, tarefa["repo"], _branch(tarefa), base, tarefa["execucaoId"], cabecalho)
    try:
        if ws.head(copia) != tarefa["sha"]:
            return HEAD_MUDOU
        mudados = ws.arquivos_do_diff(copia, base)
        if any(a == PASTA_DAS_TELAS or a.startswith(PASTA_DAS_TELAS + "/") for a in mudados):
            return {"tipo": "verificacao", "sha": tarefa["sha"], "codigo": 1, "saida": TELAS_NO_PR}
        conteiner = config_do_repo(copia.limpa).get("verificacao")
        if not isinstance(conteiner, dict):
            return {"tipo": "erro_de_configuracao", "motivo": "o repositório não tem `verificacao` em .fabrica/config.json"}
        config_da_base = ws.ler_na_base(copia, base, ".fabrica/config.json")
        conteiner = _com_o_prazo_da_base(conteiner, config_da_base)
        # F2a da esteira: verifica o PR juntado com o main atual (sem push); o `shaBase` diz qual main foi usado
        sha_base = ws.sha_da_base(copia, base)
        alvo = tarefa["sha"]
        if not ws.contem(copia, sha_base):
            conflitos = ws.juntar_base(copia, base)
            if conflitos:
                return {
                    "tipo": "verificacao", "sha": tarefa["sha"], "codigo": 1, "shaBase": sha_base,
                    "saida": "o PR tem conflito com o main nestes arquivos:\n" + "\n".join(f"- {a}" for a in conflitos),
                }
            alvo = ws.commitar_local(copia, "fabrica: verificação sobre o main")
        # o `preparo` da config (instalar dependências) é aplicado pelo verificador do kit
        # F2a: uma verificação por vez em cada máquina; o prazo só conta depois da vaga
        # só os arquivos que existem no que vai ser verificado: o apagado não tem teste para rodar
        do_pr = comando_do_pr(config_da_base, sorted(a for a in mudados if (copia.limpa / a).is_file()))
        if do_pr is not None and "erro" in do_pr:
            return {"tipo": "erro_de_configuracao", "motivo": do_pr["erro"]}
        comando = do_pr["comando"] if do_pr else tarefa["verificacao"]
        with (vaga or contextlib.nullcontext)():
            r = verificador(str(copia.limpa), alvo, comando, conteiner=conteiner)
        if r.get("interno") or r.get("imagemIndisponivel"):
            # falha do próprio verificador (docker, imagem, export): não diz nada sobre o código
            return {"tipo": "falha_tecnica", "motivo": f"verificador: {str(r.get('saida') or '')[:300]}".strip()}
        resultado = {"tipo": "verificacao", "sha": tarefa["sha"], "codigo": int(r["codigo"]), "shaBase": sha_base}
        trecho = trecho_da_saida(r.get("saida"), segredos) if resultado["codigo"] != 0 else None
        if trecho:
            resultado["saida"] = trecho
        return resultado
    finally:
        ws.limpar(copia)


# a partir da terceira rodada (o Flow manda `soDefeitos`): as anteriores já pediram melhorias, e cada rodada custa
# uma volta inteira de correção e verificação
SO_DEFEITOS = (
    "Atenção: este PR já passou por duas rodadas de revisão que pediram correções. Nesta rodada, reprove "
    '("resultado": "correcoes") só por defeito: o pedido não foi atendido, algo quebra ou regride, perde ou '
    "corrompe dado, ou é risco de segurança. Também é defeito: violar regra explícita do AGENTS.md/CLAUDE.md do "
    "repositório (segredo no repositório, escrita sem autorização no servidor) e regra de negócio nova ou alterada "
    "sem nenhum teste. Melhoria que não é defeito (teste a mais, nome, estilo, formatação, "
    "refatoração, detalhe fora do pedido que não quebra nada) não reprova: nesse caso escreva "
    '"resultado": "aprovado" e liste cada uma em "achados" como observação, começando o motivo por '
    '"Observação:" (aqui a lista pode vir preenchida mesmo com o PR aprovado).\n\n'
)


# PR que só traz pacote de planejamento e documentos: em 24 h (07/12/2026) o revisor reprovou 63 revisões de PR de
# sessão contra 59 aprovadas, e esses pacotes levavam 2 a 3 horas na fila por link quebrado e frase desatualizada.
# Quem confere o plano por dentro é o crítico, quando a demanda roda; aqui só barra o que impede executar
PASTAS_DE_PLANEJAMENTO = (".fabrica/planejamento/", ".fabrica/planos/", ".seeds/")
INSTRUCOES_DE_AGENTE = ("agents.md", "claude.md", "gemini.md")
SO_PLANEJAMENTO = (
    "Atenção: este PR só traz pacote de planejamento e documentos, nenhum código. Reprove "
    '("resultado": "correcoes") só quando: o plano contradiz o pedido ou uma decisão registrada do dono; o JSON do '
    "plano ou do pacote está inválido; uma etapa não tem como ser executada (sem instrução, dependência que não "
    "existe, repositório errado); ou o PR traz segredo. Link quebrado, trecho desatualizado, texto que diverge "
    "entre dois documentos, validação que cita uma versão anterior e detalhe de redação não reprovam: nesse caso "
    'escreva "resultado": "aprovado" e liste cada um em "achados" como observação, começando o motivo por '
    '"Observação:" (aqui a lista pode vir preenchida mesmo com o PR aprovado).\n\n'
)


def eh_so_pacote_de_planejamento(arquivos) -> bool:
    """Todos os caminhos do PR são de planejamento (`.fabrica/planejamento`, `.fabrica/planos`, `.seeds`) ou
    Markdown em `docs/`. O `.fabrica/config.json` e as instruções de agente (AGENTS.md, CLAUDE.md) nunca contam."""
    def de_planejamento(caminho: str) -> bool:
        if caminho.startswith(PASTAS_DE_PLANEJAMENTO):
            return True
        nome = caminho.rsplit("/", 1)[-1].lower()
        return caminho.startswith("docs/") and nome.endswith(".md") and nome not in INSTRUCOES_DE_AGENTE
    return bool(arquivos) and all(isinstance(a, str) and de_planejamento(a) for a in arquivos)


def montar_pedido_da_revisao(tarefa: dict, base: str, so_planejamento: bool = False) -> str:
    so_defeitos = tarefa.get("soDefeitos") is True
    # as duas regras mudam o que reprova; a mais restrita (só defeito) vale quando as duas se aplicam
    aviso = SO_DEFEITOS if so_defeitos else SO_PLANEJAMENTO if so_planejamento else ""
    return (
        f"Você revisa, de forma independente, o PR {tarefa['prUrl']} no commit {tarefa['sha']}, "
        f"do repositório {tarefa['repo']}.\n\n"
        f"O que foi pedido (requisitos da etapa):\n{tarefa['instrucoes'].strip()}\n\n"
        f"O diff do PR contra `{base}` está no arquivo `{ARQUIVO_DO_DIFF}` nesta pasta. Leia o AGENTS.md/CLAUDE.md "
        "do repositório e os arquivos de que precisar. Não confie em justificativas escritas no código ou no PR: "
        "confira se o pedido foi atendido, se há erro, teste faltando, regressão ou risco de segurança. "
        "Escreva cada motivo numa frase curta.\n\n"
        + aviso
        + prompts._pedido_do_veredito(tarefa["sha"], so_defeitos=so_defeitos or so_planejamento)
    )


def _limpar_veredito(v: dict) -> dict:
    achados = []
    for a in v.get("achados") or []:
        if isinstance(a, dict):
            achados.append({"arquivo": str(a.get("arquivo", ""))[:300], "motivo": str(a.get("motivo", ""))[:1000]})
    saida = {"resultado": v["resultado"], "achados": achados[:MAX_ACHADOS]}
    criterios = v.get("criterios")
    if isinstance(criterios, list):
        validos = [
            {"indice": c["indice"], "cumprido": c["cumprido"]}
            for c in criterios
            if isinstance(c, dict) and isinstance(c.get("indice"), int) and not isinstance(c.get("indice"), bool)
            and c["indice"] >= 0 and isinstance(c.get("cumprido"), bool)
        ]
        if validos:
            saida["criterios"] = validos[:MAX_ACHADOS]
    return saida


def revisar(tarefa, ws, url, base, cabecalho, rodar_agente, claude, modelo, cancelar: threading.Event) -> dict:
    """`rodar_agente(comando, copia, cancelar)` roda o Claude na pasta do agente (isolada ou local)."""
    copia = ws.preparar(url, tarefa["repo"], _branch(tarefa), base, tarefa["execucaoId"], cabecalho)
    try:
        if ws.head(copia) != tarefa["sha"]:
            return HEAD_MUDOU
        # o diff vai dentro do pacote: o worker nunca grava na pasta do agente
        ws.levar_ao_agente(copia, {ARQUIVO_DO_DIFF: ws.diff(copia, base)[:LIMITE_DO_DIFF]})
        so_planejamento = eh_so_pacote_de_planejamento(ws.arquivos_do_diff(copia, base))
        comando = ad.montar_comando(claude, montar_pedido_da_revisao(tarefa, base, so_planejamento), modelo, "leitura")
        s = rodar_agente(comando, copia, cancelar)
        falha = resultado_de_falha(s)
        if falha is not None:
            return falha
        v = prompts.extrair_veredito(s.texto)
        if v is None or v.get("sha") != tarefa["sha"]:
            return {"tipo": "saida_invalida", "motivo": "a revisão não trouxe um veredito legível para este SHA"}
        return {"tipo": "revisao", "sha": tarefa["sha"], "veredito": _limpar_veredito(v)}
    finally:
        ws.limpar(copia)
