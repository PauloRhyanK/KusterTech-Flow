"""Transcreve um áudio ou vídeo com faster-whisper e imprime os segmentos em JSON (K2).

Roda no venv do faster-whisper, chamado pelo worker com prioridade baixa:

    nice -n 19 ~/fabrica-2/whisper-venv/bin/python -I transcrever.py [--max-segundos N] <arquivo>

Com `--max-segundos`, mede a duração do áudio decodificado antes de transcrever; acima do limite imprime
`{"duracao": s}` e sai com 3, sem transcrever (o áudio curto do Estúdio é transcrito fora da janela).

Saída: `[{"inicio": 0.0, "fim": 4.2, "texto": "..."}]`. Nada é gravado em disco além do cache do modelo.
Ajustes por ambiente: `WHISPER_MODELO` (padrão `large-v3-turbo`), `WHISPER_THREADS` (padrão 3), `WHISPER_IDIOMA`
(padrão `pt`).
"""
import json
import os
import sys


TAXA = 16000  # o decode_audio do faster-whisper devolve mono a 16 kHz


def main(argv) -> int:
    limite = None
    if len(argv) == 4 and argv[1] == "--max-segundos":
        limite, argv = float(argv[2]), [argv[0], argv[3]]
    if len(argv) != 2:
        print("uso: transcrever.py [--max-segundos N] <arquivo>", file=sys.stderr)
        return 2
    from faster_whisper import WhisperModel, decode_audio  # só existem no venv da transcrição

    audio = argv[1]
    if limite is not None:
        audio = decode_audio(argv[1], sampling_rate=TAXA)
        duracao = len(audio) / TAXA
        if duracao > limite:
            json.dump({"duracao": round(duracao, 2)}, sys.stdout)
            return 3

    modelo = WhisperModel(
        os.environ.get("WHISPER_MODELO", "large-v3-turbo"),
        device="cpu",
        compute_type="int8",
        cpu_threads=int(os.environ.get("WHISPER_THREADS", "3")),
    )
    segmentos, _ = modelo.transcribe(audio, language=os.environ.get("WHISPER_IDIOMA", "pt"), vad_filter=True)
    saida = [{"inicio": round(s.start, 2), "fim": round(s.end, 2), "texto": s.text} for s in segmentos]
    json.dump(saida, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
