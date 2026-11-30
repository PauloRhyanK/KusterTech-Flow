'use client'

import { cn } from '@/lib/utils'
import type { CanvasNaTela, TelaNoCanvas } from '@/modules/estudio/canvas-queries'

const BOLA: Record<TelaNoCanvas['situacao']['bola'], string> = {
  ok: 'bg-sucesso',
  warn: 'bg-atencao',
  neutra: 'bg-neutro',
}

export function Bola({ bola }: { bola: TelaNoCanvas['situacao']['bola'] }) {
  return (
    <span
      aria-hidden="true"
      data-bola={bola}
      className={cn('inline-block size-2 shrink-0 rounded-full', BOLA[bola])}
    />
  )
}

/** Coluna "Mapa de telas" por trilha; no celular, uma linha rolável de chips. */
export function MapaDeTelas({
  mapa,
  telas,
  escolhida,
  aoEscolher,
}: {
  mapa: CanvasNaTela['mapa']
  telas: TelaNoCanvas[]
  escolhida: string | null
  aoEscolher: (telaId: string) => void
}) {
  const porId = new Map(telas.map((t) => [t.id, t]))
  return (
    <nav
      aria-label="Mapa de telas"
      className="flex gap-1 overflow-x-auto border-b border-border bg-surface px-2.5 py-2 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:border-b-0 lg:border-r lg:p-3.5"
    >
      <span className="hidden text-[11px] font-semibold uppercase tracking-wide text-text-tertiary lg:block">
        Mapa de telas
      </span>
      {mapa.map((g) => (
        <div key={g.trilha} className="contents">
          <span className="mt-2 hidden text-xs font-semibold text-text-secondary lg:block">
            {g.trilha}
          </span>
          {g.telas.map((t) => {
            const tela = porId.get(t.id)
            const situacao = tela?.situacao
            return (
              <button
                key={t.id}
                type="button"
                aria-current={escolhida === t.id ? 'true' : undefined}
                aria-label={`${t.n} ${t.nome} · ${situacao?.rotulo ?? 'Rascunho'}${tela?.removida ? ' · removida no Doop' : ''}`}
                onClick={() => aoEscolher(t.id)}
                className={cn(
                  'flex flex-none items-center gap-2 whitespace-nowrap rounded-compacto px-2 py-1.5 text-left text-[13px] text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring lg:w-full lg:whitespace-normal',
                  escolhida === t.id && 'bg-surface-subtle',
                  tela?.removida && 'line-through opacity-70',
                )}
              >
                <span className="w-4 font-mono text-[11px] text-text-tertiary">{t.n}</span>
                {t.nome}
                <span className="ml-auto pl-1">
                  <Bola bola={situacao?.bola ?? 'neutra'} />
                </span>
              </button>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
