'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import {
  mensagemDoVisualizadorSchema,
  type MensagemDoVisualizador,
} from '@/modules/estudio/visualizador-mensagem'

/** A mensagem já conferida, sem o token do quadro. */
export type MensagemDoQuadro =
  | Omit<Extract<MensagemDoVisualizador, { tipo: 'selecionado' }>, 'token'>
  | Omit<Extract<MensagemDoVisualizador, { tipo: 'navegar' }>, 'token'>

export interface QuadroDaTelaProps {
  /** Rota do Flow que serve o HTML com CSP sandbox. Nunca `srcdoc`. */
  src: string
  titulo: string
  /** Tamanho da tela desenhada; o quadro escala para caber na largura do contêiner. */
  largura: number
  altura: number
  /** Modos selecionar e navegar: o script do Flow (nonce) roda; o do desenho não. */
  scripts: boolean
  /** Só mensagens do próprio iframe, com o token dele, e no esquema do visualizador. */
  aoMensagem?: (m: MensagemDoQuadro) => void
  className?: string
}

/** Um quadro que navegou (segundo `load`) é recarregado; depois de tantas vezes, desiste. */
const MAX_RECARGAS = 3

const nada = () => () => {}

function novoToken(): string {
  const b = new Uint8Array(18)
  crypto.getRandomValues(b)
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

/**
 * Uma tela desenhada num iframe isolado (sem `allow-same-origin`), comum ao Canvas, à comparação e à demanda.
 * Cada carga do quadro tem um token aleatório (na `src`; o script do Flow o devolve em toda mensagem): o que
 * vier sem ele, de outra origem que não a opaca do quadro, ou depois de o quadro navegar, é ignorado.
 */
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
  const [carga, setCarga] = useState<{ src: string; token: string; n: number } | null>(null)
  const cargas = useRef(0)
  const token = useRef<string | null>(null)
  const ouvinte = useRef(aoMensagem)
  useEffect(() => {
    ouvinte.current = aoMensagem
  }, [aoMensagem])

  // token novo a cada src, só no cliente (o servidor não gera a src do quadro): estado ajustado no render
  const noCliente = useSyncExternalStore(
    nada,
    () => true,
    () => false,
  )
  if (noCliente && carga?.src !== src) setCarga({ src, token: novoToken(), n: 0 })
  const tokenAtual = carga?.src === src ? carga.token : null
  useEffect(() => {
    token.current = tokenAtual
    cargas.current = 0
  }, [tokenAtual])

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
      // o quadro é sandbox sem allow-same-origin: a origem dele é sempre "null"
      if (e.origin !== 'null' || cargas.current > 1) return
      const lida = mensagemDoVisualizadorSchema.safeParse(e.data)
      if (!lida.success) return
      const { token: recebido, ...m } = lida.data
      if (recebido !== token.current) return
      f(m)
    }
    window.addEventListener('message', receber)
    return () => window.removeEventListener('message', receber)
  }, [])

  const carregou = () => {
    cargas.current += 1
    if (cargas.current < 2) return
    // segundo load: o quadro saiu da página do Flow (refresh, link…). Recarrega com token novo.
    token.current = null
    if (!carga) return
    if (carga.n >= MAX_RECARGAS) {
      setCarga({ ...carga, n: MAX_RECARGAS + 1 })
      return
    }
    setCarga({ ...carga, token: novoToken(), n: carga.n + 1 })
  }

  const desistiu = carga !== null && carga.n > MAX_RECARGAS
  const atual = carga !== null && carga.src === src ? carga : null
  const srcDoQuadro =
    atual && scripts ? `${src}${src.includes('?') ? '&' : '?'}t=${atual.token}` : src

  return (
    <div ref={caixa} className={cn('w-full', className)}>
      {/* sem overflow-hidden: o recorte arredondado impede o Chromium de levar o clique ao iframe isolado
          (outro processo); o iframe escalado já cabe na caixa */}
      <div
        className="relative border border-border-strong bg-surface shadow-sm"
        style={{ height: Math.round(altura * escala) }}
      >
        {desistiu ? (
          <p className="grid h-full place-items-center p-4 text-center text-xs text-text-secondary">
            Não consegui mostrar esta tela.
          </p>
        ) : atual ? (
          <iframe
            key={`${atual.n}:${atual.token}`}
            ref={iframe}
            src={srcDoQuadro}
            title={titulo}
            sandbox={scripts ? 'allow-scripts' : ''}
            referrerPolicy="no-referrer"
            loading="lazy"
            onLoad={carregou}
            className="absolute left-0 top-0 origin-top-left border-0 bg-surface"
            style={{ width: largura, height: altura, transform: `scale(${escala})` }}
          />
        ) : null}
      </div>
    </div>
  )
}
