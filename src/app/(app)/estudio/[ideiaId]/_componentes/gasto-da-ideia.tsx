import { Clock } from 'lucide-react'
import { textoDoGasto, type GastoDaIdeia as Gasto } from '@/modules/estudio/gasto'

/** "Gasto até agora: 1,2 mi tokens · 48 min" no painel da ideia (E21); nada quando não há leitura. */
export function GastoDaIdeia({ gasto }: { gasto: Gasto | null | undefined }) {
  if (!gasto) return null
  return (
    <p className="mb-2 flex flex-wrap items-center gap-2 rounded-padrao border border-border bg-surface px-3 py-2.5 text-[13px] text-text-secondary">
      <Clock aria-hidden="true" className="size-4 shrink-0" />
      <span>Gasto até agora:</span>
      <strong className="font-semibold text-text-primary">{textoDoGasto(gasto)}</strong>
    </p>
  )
}
