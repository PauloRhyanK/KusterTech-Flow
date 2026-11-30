'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import {
  mensagemDoVisualizadorSchema,
  type MensagemDoVisualizador,
} from '@/modules/estudio/visualizador-mensagem'

export interface QuadroDaTelaProps {
  /** Rota do Flow que serve o HTML com CSP sandbox. Nunca `srcdoc`. */
  src: string
  titulo: string
  /** Tamanho da tela desenhada; o quadro escala para caber na largura do contêiner. */
  largura: number
  altura: number
  /** Modos selecionar e navegar: o script do Flow (nonce) roda; o do desenho não. */
  scripts: boolean
  /** Só mensagens do próprio iframe e no esquema do visualizador. */
  aoMensagem?: (m: MensagemDoVisualizador) => void
  className?: string
}

/** Uma tela desenhada num iframe isolado (sem `allow-same-origin`), comum ao Canvas, à comparação e à demanda. */
export function QuadroDaTela({
  src,
  titulo,
  largura,
  altura,
  scripts,
  aoMensagem,
  className,
}: QuadroDaTelaProps) {
  const caixa = useRef<HTMLDivElement>(null)
  const iframe = useRef<HTMLIFrameElement>(null)
  const [escala, setEscala] = useState(1)
  const ouvinte = useRef(aoMensagem)
  useEffect(() => {
    ouvinte.current = aoMensagem
  }, [aoMensagem])

  useEffect(() => {
    const el = caixa.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const medir = () => {
      const w = el.clientWidth
      if (w > 0) setEscala(Math.min(1, w / largura))
    }
    medir()
    const o = new ResizeObserver(medir)
    o.observe(el)
    return () => o.disconnect()
  }, [largura])

  useEffect(() => {
    const receber = (e: MessageEvent) => {
      const f = ouvinte.current
      if (!f || !iframe.current || e.source !== iframe.current.contentWindow) return
      const lida = mensagemDoVisualizadorSchema.safeParse(e.data)
      if (lida.success) f(lida.data)
    }
    window.addEventListener('message', receber)
    return () => window.removeEventListener('message', receber)
  }, [])

  return (
    <div ref={caixa} className={cn('w-full', className)}>
      {/* sem overflow-hidden: o recorte arredondado impede o Chromium de levar o clique ao iframe isolado
          (outro processo); o iframe escalado já cabe na caixa */}
      <div
        className="relative border border-border-strong bg-surface shadow-sm"
        style={{ height: Math.round(altura * escala) }}
      >
        <iframe
          ref={iframe}
          src={src}
          title={titulo}
          sandbox={scripts ? 'allow-scripts' : ''}
          referrerPolicy="no-referrer"
          loading="lazy"
          className="absolute left-0 top-0 origin-top-left border-0 bg-surface"
          style={{ width: largura, height: altura, transform: `scale(${escala})` }}
        />
      </div>
    </div>
  )
}
