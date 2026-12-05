"""Escopo da etapa: o que o agente pode mudar antes de o worker fazer o push (F1 da esteira).

Um caminho passa quando casa um glob de `arquivos` (ou acompanha um que casa: o teste ao lado, o lockfile do
`package.json`) e não casa nenhum protegido nem nenhum caminho de `nunca`.
"""
import json
import pathlib
import sys

sys.path.append(str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
from globs import casa_glob  # noqa: E402

# a mesma lista de `gates-da-etapa.ts:PROTEGIDOS_DA_ETAPA`
PROTEGIDOS_FIXOS = (".fabrica/**", ".claude/**", ".warren/**", ".env*", "**/.env*")

_SUFIXOS_DE_TESTE = (".spec", ".test")
_EXTENSOES_TS = (".ts", ".tsx")


def protegidos_da_config(texto: str | None) -> list[str]:
    """A lista `protegidos` do `.fabrica/config.json`; inválida ou ausente vira lista vazia."""
    try:
        dados = json.loads(texto or "")
    except ValueError:
        return []
    lista = dados.get("protegidos") if isinstance(dados, dict) else None
    return [g for g in lista if isinstance(g, str) and g] if isinstance(lista, list) else []


def versionamento_da_config(texto: str | None) -> tuple[list[str], bool]:
    """`(arquivos, campoDoPackage)` de `versionamento` no `.fabrica/config.json` (F2a): são da publicação."""
    try:
        dados = json.loads(texto or "")
    except ValueError:
        return [], False
    bloco = dados.get("versionamento") if isinstance(dados, dict) else None
    if not isinstance(bloco, dict):
        return [], False
    lista = bloco.get("arquivos")
    arquivos = [g for g in lista if isinstance(g, str) and g] if isinstance(lista, list) else []
    return arquivos, bloco.get("campoDoPackage") is True


def versao_do_package(texto: str | None) -> str | None:
    try:
        dados = json.loads(texto or "")
    except ValueError:
        return None
    versao = dados.get("version") if isinstance(dados, dict) else None
    return versao if isinstance(versao, str) else None


def _casa_algum(caminho: str, globs) -> bool:
    return any(casa_glob(caminho, g) for g in globs)


def _origens(caminho: str) -> list[str]:
    """Os caminhos de que `caminho` é acompanhante (o código que o teste cobre, o package do lockfile)."""
    pasta, _, nome = caminho.rpartition("/")
    prefixo = f"{pasta}/" if pasta else ""
    if nome == "pnpm-lock.yaml":
        return [prefixo + "package.json"]
    if nome.startswith("testes_") and nome.endswith(".py"):
        return [prefixo + nome[len("testes_"):]]
    for ext in _EXTENSOES_TS:
        for sufixo in _SUFIXOS_DE_TESTE:
            if nome.endswith(sufixo + ext):
                base = nome[: -len(sufixo + ext)]
                return [prefixo + base + e for e in _EXTENSOES_TS]
    return []


def fora_do_escopo(mudados: list[str], arquivos: list[str], protegidos: list[str], nunca=()) -> list[str]:
    """Os caminhos recusados, na ordem em que vieram e sem repetir. Sem `arquivos`, só valem protegidos e `nunca`."""
    recusados: list[str] = []
    for caminho in mudados:
        if caminho in recusados:
            continue
        if _casa_algum(caminho, protegidos) or _casa_algum(caminho, nunca):
            recusados.append(caminho)
            continue
        if not arquivos:
            continue
        if _casa_algum(caminho, arquivos) or any(_casa_algum(o, arquivos) for o in _origens(caminho)):
            continue
        recusados.append(caminho)
    return recusados
