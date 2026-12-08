"""Configuração do worker, lida do ambiente. Tokens ficam em arquivos (0600), nunca em variáveis do agente."""
import dataclasses
import json
import os
import pathlib
import re

from fabrica_agente import MAX_VAGAS

MODELOS_PADRAO = {
    "engenheiro": "sonnet",
    "revisor": "opus",
    "qa": "sonnet",
    "planejador": "opus",
    "critico": "sonnet",
    "buscador": "haiku",
    "extrator": "sonnet",
    "parceiro": "opus",
    "_": "sonnet",
}


MODELOS_DO_CLAUDE = ("opus", "sonnet", "haiku")
EXECUTORES = ("claude", "codex", "agy")
_CHAVE = re.compile(r"^[a-z][a-z0-9-]{0,31}$")


@dataclasses.dataclass(frozen=True)
class Conta:
    """Conta de execução (P3): um usuário Unix com o login de uma assinatura, o binário e os modelos dela."""

    chave: str
    executor: str
    binario: str
    modelos: tuple[str, ...]
    # `api`: a chave de API da Anthropic (só Claude, F2); vale só aqui, o Flow lê o tipo do banco
    tipo: str = "assinatura"


def contas_do_ambiente(env, claude: str) -> dict[str, "Conta"]:
    """`FABRICA_CONTAS` (JSON `{chave: {executor, binario, modelos[, tipo]}}`); sem ela, a conta é o usuário do agente
    (ou `fabrica`), com o Claude da config. Cada conta é de um worker só: o auxiliar mata os processos dela."""
    if not env.get("FABRICA_CONTAS"):
        chave = env.get("FABRICA_USUARIO_DO_AGENTE") or "fabrica"
        return {chave: Conta(chave, "claude", claude, MODELOS_DO_CLAUDE)}
    try:
        lidas = json.loads(env["FABRICA_CONTAS"])
    except ValueError:
        raise ValueError("FABRICA_CONTAS não é JSON (use aspas simples em volta no .env)") from None
    contas = {}
    for chave, c in lidas.items():
        if not _CHAVE.fullmatch(chave) or chave == "root" or not isinstance(c, dict):
            raise ValueError(f"conta inválida em FABRICA_CONTAS: {chave!r}")
        if c.get("executor") not in EXECUTORES or not c.get("binario") or not c.get("modelos"):
            raise ValueError(f"a conta {chave} precisa de executor (claude, codex ou agy), binario e modelos")
        tipo = c.get("tipo", "assinatura")
        if tipo not in ("assinatura", "api"):
            raise ValueError(f"a conta {chave} tem tipo inválido (assinatura ou api)")
        if tipo == "api" and c["executor"] != "claude":
            raise ValueError(f"a conta {chave} é de chave de API: só o executor claude aceita (F2)")
        contas[chave] = Conta(chave, c["executor"], str(c["binario"]), tuple(str(m) for m in c["modelos"]), tipo)
    conta_padrao(contas)
    return contas


def conta_padrao(contas: dict) -> str:
    """A primeira conta de assinatura do Claude: é dela a busca com IA, a extração e o conserto (só rodam no Claude).
    Nunca a conta `api`: a chave paga só roda tarefa de demanda com orçamento."""
    for chave, conta in contas.items():
        if conta.executor == "claude" and conta.tipo != "api":
            return chave
    raise ValueError("o worker precisa de ao menos uma conta de assinatura do Claude")


@dataclasses.dataclass
class Config:
    flow_url: str
    token_do_worker: str
    token_do_github: str
    raiz: pathlib.Path
    claude: str = "claude"
    modelos: dict = dataclasses.field(default_factory=lambda: dict(MODELOS_PADRAO))
    prazo_s: int = 3600
    # o dono espera a resposta na conversa do Estúdio: prazo curto
    prazo_da_conversa_s: int = 600
    # MCP do navegador do parceiro do Estúdio (JSON `{"mcpServers": {...}}`), da config do worker, nunca do
    # repositório; só entra depois de o dono liberar a pesquisa e o navegador na ideia
    mcp_do_navegador: str | None = None
    # Archify (E9): pasta da skill instalada por root, só leitura; o worker renderiza, o agente nunca roda
    archify: str | None = None
    busca_max_usd: float = 0.5  # teto por chamada da busca com IA
    intervalo_s: float = 30
    intervalo_do_sinal_s: float = 30
    url_do_repo: str = "https://github.com/{repo}.git"
    # isolamento (M2c): o agente roda como este usuário, via sudo, numa pasta fora da home do worker
    usuario_do_agente: str | None = None
    pasta_do_agente: pathlib.Path | None = None
    # teste no navegador (M5b): repositório → endereço do site, credenciais 0600, pasta com o Playwright
    qa_sites: dict | None = None
    qa_credenciais: str | None = None
    qa_dir: str = str(pathlib.Path("~/fabrica-2/qa").expanduser())
    # teste em ambiente temporário: só num worker por máquina (a limpeza na partida é da máquina toda)
    qa_temporario: bool = True
    qa_imagem: str = "mcr.microsoft.com/playwright:v1.64.1-noble"
    # conhecimento (K2): Python do venv com faster-whisper (sem ele, não transcreve), janela noturna (hora local)
    whisper_python: str | None = None
    janela_da_transcricao: str = "22-6"
    extracao_max_usd: float = 2.0
    # contas de execução (P3c); vazio: a do usuário do agente (ou `fabrica`) com o Claude acima
    contas: dict = dataclasses.field(default_factory=dict)
    # aparelhos fora da oficina: `caixa` roda o agente num contêiner (o login das contas é do aparelho e serve a
    # todos os workers dele); `usuario` é a oficina (usuário Unix por conta, via sudo)
    isolamento: str = "usuario"
    # a vaga deste worker no aparelho (1 a 12): com ela, o token é o do aparelho e o Flow registra `<aparelho>-<vaga>`
    vaga: int | None = None
    pasta_das_contas: pathlib.Path = pathlib.Path("~/.fabrica/contas")
    imagem_do_agente: str = "fabrica-agente"
    # reservado para a conversa do Estúdio: não pega etapa, conserto, busca nem conhecimento
    so_estudio: bool = False
    # atendente do Estúdio (sessão ao vivo): sessões abertas ao mesmo tempo e ociosidade até fechar a sessão
    atendente_sessoes: int = 3
    atendente_ociosidade_s: int = 1200

    def contas_efetivas(self) -> dict[str, "Conta"]:
        if self.contas:
            return self.contas
        chave = self.usuario_do_agente or "fabrica"
        return {chave: Conta(chave, "claude", self.claude, MODELOS_DO_CLAUDE)}

    def modelo(self, papel: str) -> str:
        return self.modelos.get(papel) or self.modelos["_"]


ISOLAMENTOS = ("usuario", "caixa")


def _isolamento(env) -> str:
    valor = env.get("FABRICA_ISOLAMENTO") or "usuario"
    if valor not in ISOLAMENTOS:
        raise ValueError("FABRICA_ISOLAMENTO precisa ser usuario ou caixa")
    return valor


def _vaga(env) -> int | None:
    if not env.get("FABRICA_VAGA"):
        return None
    try:
        vaga = int(env["FABRICA_VAGA"])
    except ValueError:
        vaga = 0
    if not 1 <= vaga <= MAX_VAGAS:
        raise ValueError(f"FABRICA_VAGA precisa ser um número de 1 a {MAX_VAGAS}")
    return vaga


def _ler(arquivo: str) -> str:
    return pathlib.Path(arquivo).expanduser().read_text().strip()


def do_ambiente(env=os.environ) -> Config:
    modelos = dict(MODELOS_PADRAO)
    if env.get("FABRICA_MODELOS"):
        modelos.update(json.loads(env["FABRICA_MODELOS"]))
    return Config(
        flow_url=env["FABRICA_FLOW_URL"],
        token_do_worker=_ler(env["FABRICA_WORKER_TOKEN_ARQUIVO"]),
        token_do_github=_ler(env["FABRICA_GITHUB_TOKEN_ARQUIVO"]),
        raiz=pathlib.Path(env.get("FABRICA_RAIZ", "~/fabrica-2")).expanduser(),
        claude=env.get("FABRICA_CLAUDE", "claude"),
        modelos=modelos,
        prazo_s=int(env.get("FABRICA_PRAZO_S", "3600")),
        prazo_da_conversa_s=int(env.get("FABRICA_PRAZO_DA_CONVERSA_S", "600")),
        mcp_do_navegador=_ler(env["FABRICA_MCP_DO_NAVEGADOR_ARQUIVO"]) if env.get("FABRICA_MCP_DO_NAVEGADOR_ARQUIVO") else None,
        archify=env.get("FABRICA_ARCHIFY") or None,
        busca_max_usd=float(env.get("FABRICA_BUSCA_MAX_USD", "0.5")),
        usuario_do_agente=env.get("FABRICA_USUARIO_DO_AGENTE") or None,
        pasta_do_agente=pathlib.Path(env["FABRICA_PASTA_DO_AGENTE"]) if env.get("FABRICA_PASTA_DO_AGENTE") else None,
        qa_sites=json.loads(env["FABRICA_QA_SITES"]) if env.get("FABRICA_QA_SITES") else None,
        qa_credenciais=env.get("FABRICA_QA_CREDENCIAIS_ARQUIVO") or None,
        qa_dir=str(pathlib.Path(env.get("FABRICA_QA_DIR", "~/fabrica-2/qa")).expanduser()),
        qa_temporario=env.get("FABRICA_QA_TEMPORARIO", "1") != "0",
        whisper_python=str(pathlib.Path(env["FABRICA_WHISPER_PYTHON"]).expanduser())
        if env.get("FABRICA_WHISPER_PYTHON") else None,
        janela_da_transcricao=env.get("FABRICA_JANELA_DA_TRANSCRICAO", "22-6"),
        extracao_max_usd=float(env.get("FABRICA_EXTRACAO_MAX_USD", "2.0")),
        contas=contas_do_ambiente(env, env.get("FABRICA_CLAUDE", "claude")),
        isolamento=_isolamento(env),
        vaga=_vaga(env),
        pasta_das_contas=pathlib.Path(env.get("FABRICA_PASTA_DAS_CONTAS", "~/.fabrica/contas")).expanduser(),
        imagem_do_agente=env.get("FABRICA_IMAGEM_DO_AGENTE") or "fabrica-agente",
        so_estudio=env.get("FABRICA_SO_ESTUDIO") == "1",
        atendente_sessoes=int(env.get("FABRICA_ATENDENTE_SESSOES", "3")),
        atendente_ociosidade_s=int(env.get("FABRICA_ATENDENTE_OCIOSIDADE_S", "1200")),
    )
