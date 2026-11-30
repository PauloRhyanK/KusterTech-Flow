"""Configuração do worker, lida do ambiente. Tokens ficam em arquivos (0600), nunca em variáveis do agente."""
import dataclasses
import json
import os
import pathlib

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

    def modelo(self, papel: str) -> str:
        return self.modelos.get(papel) or self.modelos["_"]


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
    )
