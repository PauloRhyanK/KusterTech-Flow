import Link from 'next/link'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { TituloDeSecao } from '@/lib/ui/titulo-de-secao'
import type { InicioA, SegmentoDoPlano } from '@/modules/inicio/inicio-a-model'
import { cn } from '@/lib/utils'

const COR_DO_SEGMENTO: Record<SegmentoDoPlano, string> = {
  feito: 'bg-sucesso',
  andando: 'bg-informacao',
  pendente: 'bg-tonal-neutro',
}

// Uma fatia por demanda do plano: no ar, em andamento ou ainda por vir.
function BarraDoPlano({
  noAr,
  total,
  segmentos,
}: {
  noAr: number
  total: number
  segmentos: SegmentoDoPlano[]
}) {
  return (
    <div
      role="progressbar"
      aria-valuenow={noAr}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-label={`${noAr} de ${total} no ar`}
      className="my-2 flex h-2 gap-[3px]"
    >
      {segmentos.map((s, i) => (
        <i key={i} className={cn('block flex-1 rounded-[3px]', COR_DO_SEGMENTO[s])} />
      ))}
    </div>
  )
}

export function PlanosAndando({
  planos,
  conversando,
  falhou = false,
}: {
  planos: InicioA['planos']
  conversando: InicioA['conversando']
  falhou?: boolean
}) {
  const vazio = planos.length === 0 && conversando.length === 0
  return (
    <section aria-labelledby="titulo-andando-agora">
      <TituloDeSecao id="titulo-andando-agora">Andando agora</TituloDeSecao>
      {vazio && falhou ? (
        <p
          role="alert"
          className="rounded-padrao border border-erro/45 bg-tonal-erro p-3 text-sm text-erro"
        >
          Não consegui ler os planos agora.
        </p>
      ) : vazio ? (
        <p className="rounded-padrao border border-border bg-surface-subtle p-3 text-sm text-text-secondary">
          Nenhum plano em andamento. Abra uma conversa para começar.
        </p>
      ) : (
        <ul className="space-y-2">
          {planos.map((p) => (
            <li key={p.id} className="rounded-padrao border border-border bg-surface px-3.5 py-3">
              <div className="flex items-baseline gap-2.5">
                <span className="min-w-0 flex-1 break-words text-[14.5px] font-[600] text-text-primary">
                  {p.titulo}
                </span>
                <span className="whitespace-nowrap text-sm tabular-nums text-text-secondary">
                  <b className="font-bold text-text-primary">{p.noAr}</b> de {p.total} no ar
                </span>
              </div>
              <BarraDoPlano noAr={p.noAr} total={p.total} segmentos={p.segmentos} />
              <p className="text-[12.5px] text-text-secondary">
                {p.projeto}
                {p.emCurso && (
                  <>
                    {' · '}
                    <b className="font-[600] text-informacao">{p.fase}</b> {p.emCurso}
                  </>
                )}
              </p>
            </li>
          ))}
          {conversando.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center gap-2.5 rounded-padrao border border-border bg-surface-subtle px-3 py-2 text-text-secondary"
            >
              <BadgeDeEstado tom="neutro">conversando</BadgeDeEstado>
              <Link
                href={`/estudio/${c.id}`}
                className="min-w-0 break-words hover:text-text-primary hover:underline"
              >
                {c.titulo}
              </Link>
              {c.projeto && <span className="text-xs text-text-tertiary">· {c.projeto}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
