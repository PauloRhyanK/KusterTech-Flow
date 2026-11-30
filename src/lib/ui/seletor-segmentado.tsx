'use client'

import { useRef, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export interface SeletorSegmentadoProps {
  /** Nome do campo no formulário (vai num `input` escondido). */
  nome: string
  /** Nome acessível do grupo. */
  rotulo: string
  opcoes: readonly { valor: string; rotulo: string }[]
  valor: string
  aoMudar: (valor: string) => void
  className?: string
}

const PROXIMA: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/** Botões colados (Auto · Manual · Não) com a semântica de um grupo de rádio e setas do teclado. */
export function SeletorSegmentado({
  nome,
  rotulo,
  opcoes,
  valor,
  aoMudar,
  className,
}: SeletorSegmentadoProps) {
  const botoes = useRef<(HTMLButtonElement | null)[]>([])
  const atual = Math.max(
    0,
    opcoes.findIndex((o) => o.valor === valor),
  )

  const teclar = (e: KeyboardEvent<HTMLDivElement>) => {
    const passo = PROXIMA[e.key]
    if (passo === undefined) return
    e.preventDefault()
    const i = (atual + passo + opcoes.length) % opcoes.length
    aoMudar(opcoes[i]!.valor)
    botoes.current[i]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={rotulo}
      onKeyDown={teclar}
      className={cn(
        'inline-flex overflow-hidden rounded-compacto border border-border bg-surface',
        className,
      )}
    >
      <input type="hidden" name={nome} value={valor} />
      {opcoes.map((o, i) => {
        const marcado = i === atual
        return (
          <button
            key={o.valor}
            ref={(el) => {
              botoes.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={marcado}
            tabIndex={marcado ? 0 : -1}
            onClick={() => aoMudar(o.valor)}
            className={cn(
              'px-2.5 py-1 text-xs text-text-secondary transition-colors focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring',
              i > 0 && 'border-l border-border',
              marcado && 'bg-surface-subtle font-semibold text-text-primary',
            )}
          >
            {o.rotulo}
          </button>
        )
      })}
    </div>
  )
}
