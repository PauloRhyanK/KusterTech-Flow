import Link from 'next/link'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { EstadoVazio } from '@/lib/ui/estado-vazio'
import type { DemandaNoPainel } from '@/modules/estudio/painel-queries'

export function EmAndamento({ demandas }: { demandas: DemandaNoPainel[] }) {
  return (
    <section aria-labelledby="estudio-em-andamento" className="mt-[22px]">
      <h2 id="estudio-em-andamento" className="text-base font-semibold text-text-primary">
        Em andamento
      </h2>
      {demandas.length === 0 ? (
        <EstadoVazio
          tipo="nenhum-registro"
          titulo="Nada em andamento."
          descricao="As demandas abertas aparecem aqui."
          className="mt-3"
        />
      ) : (
        <ul className="mt-3 grid gap-2">
          {demandas.map((d) => (
            <li key={d.id}>
              <Link
                href={`/estudio/demandas/${d.id}`}
                className="grid grid-cols-1 items-center gap-x-3.5 gap-y-1 rounded-padrao border border-border bg-surface px-3.5 py-3 transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:grid-cols-[minmax(0,1fr)_auto]"
              >
                <span className="min-w-0 truncate font-semibold text-text-primary">{d.titulo}</span>
                <span className="text-xs text-text-secondary sm:col-start-1">{d.projeto}</span>
                <span className="justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:justify-self-end">
                  <BadgeDeEstado tom={d.situacao.tom}>{d.situacao.texto}</BadgeDeEstado>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
