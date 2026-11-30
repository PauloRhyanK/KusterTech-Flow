"""Registro executor → adaptador (P3d): todos seguem o contrato `montar_comando` / `classificar` / `tokens`."""
import adaptador_agy
import adaptador_claude
import adaptador_codex

ADAPTADORES = {"claude": adaptador_claude, "codex": adaptador_codex, "agy": adaptador_agy}
