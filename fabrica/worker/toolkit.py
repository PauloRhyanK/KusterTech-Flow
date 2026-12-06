"""Toolkit por perfil (M4e): o worker confere as ferramentas de cada perfil antes de trabalhar.

O manifesto (`fabrica/toolkit/manifesto.json`) diz versão, origem, perfis, permissões, requisitos e o
comando que prova que a ferramenta está instalada. Ferramenta opcional (ou sem comando) nunca deixa o
perfil incompleto: fica só registrada. O resultado vai ao Flow em cada pedido de tarefa
(`X-Fabrica-Toolkit`), e o Flow não manda tarefa de perfil incompleto a este worker.
"""
import json
import os
import pathlib
import re
import subprocess
import time

MANIFESTO = pathlib.Path(__file__).resolve().parent.parent / "toolkit" / "manifesto.json"
INTERVALO_S = 3600
PRAZO_DO_COMANDO_S = 15
_NOME = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")


def carregar(caminho: pathlib.Path = MANIFESTO) -> dict:
    dados = json.loads(caminho.read_text(encoding="utf-8"))
    perfis = dados.get("perfis")
    ferramentas = dados.get("ferramentas")
    if not isinstance(perfis, dict) or not isinstance(ferramentas, list):
        raise ValueError("manifesto do toolkit sem perfis ou ferramentas")
    for f in ferramentas:
        if not _NOME.match(str(f.get("nome", ""))):
            raise ValueError(f"nome de ferramenta inválido: {f.get('nome')!r}")
        verificar = f.get("verificar")
        if verificar is not None and (
            not isinstance(verificar, list) or not verificar or not all(isinstance(x, str) for x in verificar)
        ):
            raise ValueError(f"comando de verificação inválido em {f['nome']}")
        if verificar is None and not f.get("opcional"):
            raise ValueError(f"ferramenta obrigatória sem comando de verificação: {f['nome']}")
    return dados


def _instalada(comando: list[str], claude, rodar) -> bool:
    # `claude`: o binário, ou a lista que o roda (na caixa, o `docker run` da imagem do agente)
    onde = [claude] if isinstance(claude, str) else list(claude)
    argv = [parte for x in comando for parte in (onde if x == "{claude}" else [x])]
    try:
        # ambiente do próprio worker (HOME, DOCKER_*): o mesmo em que a tarefa vai rodar; o comando vem do
        # manifesto versionado, nunca de fora
        r = rodar(argv, capture_output=True, timeout=PRAZO_DO_COMANDO_S, check=False, env=dict(os.environ))
    except (OSError, subprocess.SubprocessError):
        return False
    return r.returncode == 0


def conferir(manifesto: dict, claude, rodar=subprocess.run) -> dict[str, list[str]]:
    """Perfis com ferramenta obrigatória faltando → nomes das que faltam (só os perfis do manifesto)."""
    faltando: dict[str, list[str]] = {}
    cache: dict[str, bool] = {}
    for f in manifesto["ferramentas"]:
        if f.get("opcional") or f.get("verificar") is None:
            continue
        if f["nome"] not in cache:
            cache[f["nome"]] = _instalada(f["verificar"], claude, rodar)
        if cache[f["nome"]]:
            continue
        for perfil in f.get("perfis", []):
            if perfil in manifesto["perfis"]:
                faltando.setdefault(perfil, []).append(f["nome"])
    return faltando


def cabecalho(faltando: dict[str, list[str]]) -> str:
    """`ok` ou `engenheiro:claude+git,revisor:claude` (curto, sem espaço, só nomes do manifesto)."""
    if not faltando:
        return "ok"
    partes, tamanho = [], 0
    for p, fs in sorted(faltando.items()):
        item = f"{p}:{'+'.join(sorted(fs))}"
        if tamanho + len(item) + 1 > 500:  # corta entre itens, nunca no meio de um
            break
        partes.append(item)
        tamanho += len(item) + 1
    return ",".join(partes)


class Conferencia:
    """Confere ao iniciar e de hora em hora; manifesto ilegível deixa todos os perfis incompletos."""

    def __init__(self, claude, caminho: pathlib.Path = MANIFESTO, rodar=subprocess.run, relogio=time.monotonic):
        self.claude = claude
        self.caminho = caminho
        self.rodar = rodar
        self.relogio = relogio
        self._quando: float | None = None
        self._valor = "ok"

    def valor(self) -> str:
        agora = self.relogio()
        if self._quando is None or agora - self._quando >= INTERVALO_S:
            try:
                self._valor = cabecalho(conferir(carregar(self.caminho), self.claude, self.rodar))
            except Exception as erro:  # noqa: BLE001 - manifesto de forma inesperada fecha tudo, sem derrubar o worker
                print(f"toolkit: manifesto ilegível ({type(erro).__name__}); nenhum perfil liberado", flush=True)
                self._valor = "manifesto:ilegivel"
            self._quando = agora
        return self._valor
