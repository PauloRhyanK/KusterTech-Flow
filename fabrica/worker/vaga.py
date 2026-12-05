"""Vaga de verificação por máquina (F2a da esteira): os workers da mesma máquina dividem N vagas.

Cada vaga é um arquivo `vaga-<n>.lock` com `flock` exclusivo; o sistema solta a trava quando o processo morre.
O prazo do verificador só começa depois que a vaga é pega, então uma verificação na fila não estoura o tempo.
"""
import contextlib
import fcntl
import os
import pathlib
import time

PASTA_PADRAO = "~/.fabrica-verificacao"
ESPERA_S = 5.0


class VagaCancelada(Exception):
    """A tarefa foi cancelada enquanto esperava a vaga."""


def configuracao() -> tuple[str, int]:
    pasta = os.path.expanduser(os.environ.get("FABRICA_TRAVA_DA_VERIFICACAO") or PASTA_PADRAO)
    try:
        vagas = int(os.environ.get("FABRICA_VERIFICACOES_POR_MAQUINA") or 1)
    except ValueError:
        vagas = 1
    return pasta, max(vagas, 1)


@contextlib.contextmanager
def vaga_de_verificacao(cancelar=None, pasta: str | None = None, vagas: int | None = None, espera_s: float = ESPERA_S):
    padrao_pasta, padrao_vagas = configuracao()
    pasta = pasta or padrao_pasta
    vagas = vagas or padrao_vagas
    pathlib.Path(pasta).mkdir(parents=True, exist_ok=True)
    while True:
        for n in range(vagas):
            fd = os.open(os.path.join(pasta, f"vaga-{n}.lock"), os.O_RDWR | os.O_CREAT, 0o600)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                os.close(fd)
                continue
            try:
                yield n
            finally:
                fcntl.flock(fd, fcntl.LOCK_UN)
                os.close(fd)
            return
        if cancelar is not None and cancelar.wait(espera_s):
            raise VagaCancelada()
        if cancelar is None:
            time.sleep(espera_s)
