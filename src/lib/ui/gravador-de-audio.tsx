'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Mic, Square } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface AudioGravado {
  blob: Blob
  duracaoSeg: number
  mime: string
}

export interface GravadorDeAudioProps {
  aoTerminar: (a: AudioGravado) => void
  /** Limite da gravação (decisão 5: áudio de até 3 minutos é transcrito na hora). */
  maximoSeg?: number
  desabilitado?: boolean
  /** Quem usa mostra o erro (microfone negado) e o aviso do limite; sem ele, aparecem ao lado do botão. */
  aoMensagem?: (m: { tipo: 'erro' | 'aviso'; texto: string }) => void
  className?: string
}

const SEM_MICROFONE = 'Sem acesso ao microfone. Libere o microfone para este site no navegador.'
const NAO_GRAVOU = 'Não foi possível gravar agora. Tente de novo.'

const nada = () => () => {}
const temGravador = () =>
  typeof window !== 'undefined' &&
  typeof window.MediaRecorder === 'function' &&
  typeof navigator.mediaDevices?.getUserMedia === 'function'

export const minutos = (seg: number) =>
  `${Math.floor(seg / 60)}:${String(Math.floor(seg % 60)).padStart(2, '0')}`

/**
 * Botão de microfone que grava com `MediaRecorder`, mostra o tempo e para sozinho no limite. Sem gravador no
 * navegador, o botão não aparece. O áudio sai inteiro em `aoTerminar` (o envio é de quem usa).
 */
export function GravadorDeAudio({
  aoTerminar,
  maximoSeg = 180,
  desabilitado = false,
  aoMensagem,
  className,
}: GravadorDeAudioProps) {
  const suportado = useSyncExternalStore(nada, temGravador, () => false)
  const [gravando, setGravando] = useState(false)
  const [segundos, setSegundos] = useState(0)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const gravador = useRef<MediaRecorder | null>(null)
  const inicio = useRef(0)
  const relogio = useRef<ReturnType<typeof setInterval> | null>(null)
  const montado = useRef(true)
  const terminar = useRef(aoTerminar)
  const avisar = useRef(aoMensagem)
  useEffect(() => {
    terminar.current = aoTerminar
    avisar.current = aoMensagem
  }, [aoTerminar, aoMensagem])
  const mostrarErro = (texto: string) =>
    avisar.current ? avisar.current({ tipo: 'erro', texto }) : setErro(texto)
  const mostrarAviso = (texto: string) =>
    avisar.current ? avisar.current({ tipo: 'aviso', texto }) : setAviso(texto)

  // saiu da tela gravando: solta o microfone e descarta o áudio (ninguém mais vai recebê-lo)
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
      if (relogio.current) clearInterval(relogio.current)
      if (gravador.current?.state === 'recording') gravador.current.stop()
    }
  }, [])

  if (!suportado) return null

  const parar = () => {
    if (relogio.current) clearInterval(relogio.current)
    relogio.current = null
    if (gravador.current?.state === 'recording') gravador.current.stop()
  }

  const comecar = async () => {
    setErro(null)
    setAviso(null)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (e) {
      const nome = (e as { name?: string }).name
      mostrarErro(
        nome === 'NotAllowedError' || nome === 'SecurityError' ? SEM_MICROFONE : NAO_GRAVOU,
      )
      return
    }
    // saiu da tela enquanto o navegador pedia o microfone
    if (!montado.current) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    const partes: Blob[] = []
    let g: MediaRecorder
    try {
      g = new MediaRecorder(stream)
    } catch {
      stream.getTracks().forEach((t) => t.stop())
      mostrarErro(NAO_GRAVOU)
      return
    }
    gravador.current = g
    g.ondataavailable = (e) => {
      if (e.data.size > 0) partes.push(e.data)
    }
    g.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      if (!montado.current) return
      setGravando(false)
      const duracaoSeg = Math.min(maximoSeg, Math.round((Date.now() - inicio.current) / 1000))
      const mime = g.mimeType || partes[0]?.type || 'audio/webm'
      terminar.current({ blob: new Blob(partes, { type: mime }), duracaoSeg, mime })
    }
    inicio.current = Date.now()
    setSegundos(0)
    g.start()
    setGravando(true)
    relogio.current = setInterval(() => {
      const s = Math.floor((Date.now() - inicio.current) / 1000)
      setSegundos(Math.min(s, maximoSeg))
      if (s >= maximoSeg) {
        mostrarAviso('Áudio de até 3 minutos.')
        parar()
      }
    }, 250)
  }

  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      {gravando ? (
        <>
          <button
            type="button"
            onClick={parar}
            aria-label="Parar gravação"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-compacto border border-erro bg-surface text-erro transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Square aria-hidden="true" className="size-3.5 fill-current" />
          </button>
          <span role="timer" className="text-xs tabular-nums text-text-secondary">
            {minutos(segundos)} / {minutos(maximoSeg)}
          </span>
        </>
      ) : (
        <button
          type="button"
          onClick={comecar}
          disabled={desabilitado}
          aria-label="Gravar áudio"
          title="Gravar áudio (até 3 minutos)"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-compacto border border-context-active/35 bg-context-active/10 text-context-active transition-colors hover:bg-context-active/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Mic aria-hidden="true" className="size-4" />
        </button>
      )}
      {erro ? (
        <span role="alert" className="text-xs text-erro">
          {erro}
        </span>
      ) : null}
      {aviso && !gravando ? (
        <span role="status" className="text-xs text-text-secondary">
          {aviso}
        </span>
      ) : null}
    </span>
  )
}
