'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { aprovarVersaoAction } from '@/app/(app)/fabrica/planejar/[demandaId]/actions'
import type { MarcaNaTela, MudancaNaTela } from '@/modules/fabrica-operacao/mudanca'

const MARCA: Record<MarcaNaTela, { sinal: string; texto: string; cor: string }> = {
  pronta: { sinal: '✓', texto: 'pronta · não muda', cor: 'bg-tonal-sucesso text-sucesso' },
  sem_mudanca: { sinal: '·', texto: 'sem mudança', cor: 'bg-tonal-neutro text-text-secondary' },
  muda: { sinal: '✎', texto: 'muda', cor: 'bg-tonal-atencao text-atencao' },
  nova: { sinal: '+', texto: 'nova', cor: 'bg-tonal-informacao text-informacao' },
  refaz: { sinal: '↺', texto: 'refaz o que já foi feito', cor: 'bg-tonal-execucao text-execucao' },
  segurada: {
    sinal: '‖',
    texto: 'o trabalho dela espera a sua aprovação',
    cor: 'bg-tonal-erro text-erro',
  },
  sai: { sinal: '−', texto: 'sai do plano', cor: 'bg-tonal-neutro text-text-tertiary' },
}

/** "Onde entra a mudança": o que o planejador disse, conferido com o andamento das etapas. */
export function OndeEntraAMudanca({
  demandaId,
  mudanca,
  podeAgir,
}: {
  demandaId: string
  mudanca: MudancaNaTela
  podeAgir: boolean
}) {
  const [estado, aprovar, aprovando] = useActionState(aprovarVersaoAction, {})
  return (
    <section
      aria-label="Onde entra a mudança"
      className="space-y-3 rounded-padrao border border-border bg-surface p-4"
    >
      <div className="rounded-padrao border border-informacao/40 bg-tonal-informacao px-4 py-3">
        <p className="text-sm font-semibold text-text-primary">{mudanca.quadro.resumo}</p>
        <p className="text-xs text-text-tertiary">
          {mudanca.pendente
            ? `Versão ${mudanca.numero} do plano · esperando a sua aprovação`
            : `Versão ${mudanca.numero} do plano · aprovada`}
        </p>
      </div>
      <ul className="divide-y divide-border">
        {mudanca.quadro.etapas.map((e) => {
          const m = MARCA[e.marca]
          return (
            <li key={e.chave} className="flex items-center gap-3 py-2.5">
              <span
                aria-hidden="true"
                className={`grid size-7 flex-none place-items-center rounded-md font-bold ${m.cor}`}
              >
                {m.sinal}
              </span>
              <span className="min-w-0">
                <strong className="block text-sm font-semibold text-text-primary">{e.nome}</strong>
                <span className="text-xs text-text-tertiary">{m.texto}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {podeAgir && mudanca.aprovar && (
        <form action={aprovar} className="flex flex-wrap items-center justify-end gap-2">
          <input type="hidden" name="demandaId" value={demandaId} />
          <input type="hidden" name="revisaoId" value={mudanca.aprovar.revisaoId} />
          <input type="hidden" name="hash" value={mudanca.aprovar.hash} />
          {estado.erro && (
            <p role="alert" className="mr-auto text-sm text-erro">
              {estado.erro}
            </p>
          )}
          <Button type="submit" disabled={aprovando}>
            {`Aprovar a versão ${mudanca.aprovar.numero} e continuar`}
          </Button>
        </form>
      )}
    </section>
  )
}
