"""Transcreve um áudio ou vídeo com faster-whisper e imprime os segmentos em JSON (K2).

Roda no venv do faster-whisper, chamado pelo worker com prioridade baixa:

    nice -n 19 ~/fabrica-2/whisper-venv/bin/python -I transcrever.py <arquivo>

Saída: `[{"inicio": 0.0, "fim": 4.2, "texto": "..."}]`. Nada é gravado em disco além do cache do modelo.
Ajustes por ambiente: `WHISPER_MODELO` (padrão `large-v3-turbo`), `WHISPER_THREADS` (padrão 3), `WHISPER_IDIOMA`
(padrão `pt`).
"""
import json
import os
import sys


def main(argv) -> int:
    if len(argv) != 2:
        print("uso: transcrever.py <arquivo>", file=sys.stderr)
        return 2
    from faster_whisper import WhisperModel  # só existe no venv da transcrição

    modelo = WhisperModel(
        os.environ.get("WHISPER_MODELO", "large-v3-turbo"),
        device="cpu",
        compute_type="int8",
        cpu_threads=int(os.environ.get("WHISPER_THREADS", "3")),
    )
    segmentos, _ = modelo.transcribe(argv[1], language=os.environ.get("WHISPER_IDIOMA", "pt"), vad_filter=True)
    saida = [{"inicio": round(s.start, 2), "fim": round(s.end, 2), "texto": s.text} for s in segmentos]
    json.dump(saida, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
