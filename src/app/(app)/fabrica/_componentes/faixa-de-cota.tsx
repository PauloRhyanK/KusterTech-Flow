import type { FaixaDeAviso } from '@/modules/fabrica-operacao/cotas'

/** Faixa de cota (P3f) no topo da Operação e da aba Cotas. */
export function FaixaDeCota({ faixa }: { faixa: FaixaDeAviso | null }) {
  if (!faixa) return null
  return (
    <p
      role="status"
      className={
        faixa.tipo === 'erro'
          ? 'rounded-xl border border-erro/40 bg-tonal-erro px-4 py-3 font-semibold text-text-primary'
          : 'rounded-xl border border-atencao/40 bg-tonal-atencao px-4 py-3 font-semibold text-text-primary'
      }
    >
      {faixa.texto}
    </p>
  )
}
