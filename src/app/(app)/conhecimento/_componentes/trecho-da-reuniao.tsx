'use client'

import { useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { minuto } from '@/modules/conhecimento/model'

export interface TrechoNaTela {
  revisaoId: string
  inicioSeg: number | null
  fimSeg: number | null
  texto: string
  audio: boolean
}

/** "12:40 – 13:05"; sem fim, só o início. */
export function tempoDoTrecho(t: Pick<TrechoNaTela, 'inicioSeg' | 'fimSeg'>): string | null {
  if (t.inicioSeg === null) return null
  return t.fimSeg !== null && t.fimSeg > t.inicioSeg
    ? `${minuto(t.inicioSeg)} – ${minuto(t.fimSeg)}`
    : minuto(t.inicioSeg)
}

/**
 * O botão ▶ toca só o trecho (do início ao fim do fragmento); tocar de novo continua a reunião dali. O áudio só
 * carrega no primeiro toque. Sem o original guardado, fica o texto e o minuto.
 */
export function TocadorDoTrecho({
  trecho,
  rotulo = 'Ouvir o trecho',
}: {
  trecho: TrechoNaTela
  rotulo?: string
}) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [tocando, setTocando] = useState(false)
  const [continuar, setContinuar] = useState(false)
  const [erro, setErro] = useState(false)
  const tempo = tempoDoTrecho(trecho)
  const podeOuvir = trecho.audio && trecho.inicioSeg !== null

  const tocar = () => {
    const a = audio.current
    if (!a) return
    if (tocando) {
      a.pause()
      return
    }
    if (!continuar) a.currentTime = trecho.inicioSeg ?? 0
    void a.play().catch(() => setErro(true))
  }

  const aoAndar = () => {
    const a = audio.current
    if (!a || continuar || trecho.fimSeg === null) return
    if (a.currentTime >= trecho.fimSeg) {
      a.pause()
      setContinuar(true)
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {podeOuvir && (
        <>
          <button
            type="button"
            onClick={tocar}
            aria-label={tocando ? 'Pausar' : continuar ? 'Continuar a reunião' : rotulo}
            title={continuar && !tocando ? 'Continuar a reunião' : undefined}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-action-primary text-sm text-action-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <span aria-hidden="true">{tocando ? '❚❚' : '▶'}</span>
          </button>
          <audio
            ref={audio}
            preload="none"
            src={`/api/conhecimento/revisoes/${trecho.revisaoId}/audio`}
            onPlay={() => setTocando(true)}
            onPause={() => setTocando(false)}
            onEnded={() => setTocando(false)}
            onTimeUpdate={aoAndar}
            onError={() => setErro(true)}
          />
        </>
      )}
      {tempo && (
        <span className="font-mono text-[12.5px] tabular-nums text-text-secondary">{tempo}</span>
      )}
      {!trecho.audio && (
        <span className="text-[12px] text-text-tertiary">o áudio original já foi apagado</span>
      )}
      {erro && (
        <span role="alert" className="text-[12px] text-erro">
          Não consegui tocar o áudio.
        </span>
      )}
    </div>
  )
}

/** O trecho com o minuto e a fala destacada. */
export function TrechoDaReuniao({
  trecho,
  className,
}: {
  trecho: TrechoNaTela
  className?: string
}) {
  return (
    <div
      className={cn(
        'space-y-2.5 rounded-padrao border border-border bg-surface px-4 py-3.5',
        className,
      )}
    >
      <TocadorDoTrecho trecho={trecho} />
      <p className="break-words text-sm leading-relaxed text-text-primary">
        <mark className="rounded-[3px] bg-tonal-atencao px-0.5 text-text-primary">
          {trecho.texto}
        </mark>
      </p>
    </div>
  )
}
