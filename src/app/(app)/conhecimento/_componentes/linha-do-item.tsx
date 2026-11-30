import type { ItemNaVisao } from '@/modules/conhecimento/queries'
import { Selo } from './selo'

export function LinhaDoItem({ item, detalhe }: { item: ItemNaVisao; detalhe?: string }) {
  return (
    <li className="space-y-1 border-t border-border py-2.5 first:border-t-0">
      <strong className="block text-sm font-semibold text-text-primary">{item.titulo}</strong>
      <span className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
        <Selo situacao={item.situacao} />
        {detalhe ?? item.resumo.slice(0, 140)}
      </span>
    </li>
  )
}

export function Coluna({
  titulo,
  itens,
  vazio,
}: {
  titulo: string
  itens: readonly ItemNaVisao[]
  vazio: string
}) {
  return (
    <section aria-label={titulo} className="rounded-padrao border border-border bg-surface p-3.5">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-text-primary">
        {titulo}
        <span className="rounded-full bg-surface-elevated px-2 text-xs font-normal text-text-secondary">
          {itens.length}
        </span>
      </h2>
      {itens.length === 0 ? (
        <p className="text-xs text-text-tertiary">{vazio}</p>
      ) : (
        <ul>
          {itens.map((i) => (
            <LinhaDoItem key={i.id} item={i} />
          ))}
        </ul>
      )}
    </section>
  )
}
