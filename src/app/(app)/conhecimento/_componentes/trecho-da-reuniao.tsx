'use client'

import { cn } from '@/lib/utils'
import { TocadorDoTrecho, type TrechoNaTela } from '@/lib/ui/tocador-do-trecho'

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
