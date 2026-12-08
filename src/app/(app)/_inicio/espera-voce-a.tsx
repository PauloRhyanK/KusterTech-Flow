import Link from 'next/link'
import { Check } from 'lucide-react'
import { BadgeDeEstado, type TomDeEstado } from '@/lib/ui/badge-de-estado'
import { TituloDeSecao } from '@/lib/ui/titulo-de-secao'
import type { InicioA } from '@/modules/inicio/inicio-a-model'
import { cn } from '@/lib/utils'

type Item = InicioA['esperaVoce'][number]

const POR_CLASSE: Record<
  Item['classe'],
  { selo: string; tom: TomDeEstado; borda: string; botao: string }
> = {
  aprovar_plano: {
    selo: 'Aprovar plano',
    tom: 'informacao',
    borda: 'border-l-informacao',
    botao: 'Abrir',
  },
  negocio: {
    selo: 'Decisão de negócio',
    tom: 'atencao',
    borda: 'border-l-atencao',
    botao: 'Abrir',
  },
  conferir_tela: {
    selo: 'Conferir tela',
    tom: 'execucao',
    borda: 'border-l-execucao',
    botao: 'Conferir',
  },
}

export function EsperaVoceA({
  itens,
  falhou = false,
}: {
  itens: InicioA['esperaVoce']
  falhou?: boolean
}) {
  return (
    <section aria-labelledby="titulo-espera-voce-a">
      <TituloDeSecao id="titulo-espera-voce-a">
        {itens.length > 0 ? `Espera você · ${itens.length}` : 'Espera você'}
      </TituloDeSecao>
      {falhou && itens.length === 0 ? (
        <p
          role="alert"
          className="rounded-padrao border border-erro/45 bg-tonal-erro p-4 text-sm text-erro"
        >
          Não consegui ler o que espera você agora.
        </p>
      ) : itens.length === 0 ? (
        <div
          role="status"
          className="flex items-center gap-3 rounded-padrao border border-dashed border-border-strong bg-surface p-4 text-text-secondary"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-tonal-sucesso text-sucesso">
            <Check size={16} strokeWidth={2.5} aria-hidden="true" />
          </span>
          Nada espera você agora.
        </div>
      ) : (
        <ul className="space-y-2">
          {itens.map((i) => {
            const c = POR_CLASSE[i.classe]
            const contexto = [i.projeto, i.contexto].filter(Boolean).join(' · ')
            return (
              <li
                key={i.id}
                className={cn(
                  'flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-padrao border border-l-[3px] border-border bg-surface px-3.5 py-3',
                  c.borda,
                )}
              >
                <div className="min-w-0 flex-1 basis-56">
                  <BadgeDeEstado tom={c.tom}>{c.selo}</BadgeDeEstado>
                  <p className="mt-1.5 break-words text-[15px] font-[600] text-text-primary">
                    {i.titulo}
                  </p>
                  {contexto && <p className="mt-0.5 text-xs text-text-tertiary">{contexto}</p>}
                </div>
                <Link
                  href={i.href}
                  className="rounded-padrao bg-action-primary px-3.5 py-1.5 text-[13px] font-[600] text-action-foreground hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {c.botao}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
