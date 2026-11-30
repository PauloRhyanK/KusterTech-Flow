'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { responderAction } from '@/app/(app)/fabrica/planejar/[demandaId]/actions'

/** Página da demanda: o dono acrescenta ou muda algo com a demanda em andamento. */
export function AcrescentarOuMudar({ demandaId }: { demandaId: string }) {
  const [estado, enviar, enviando] = useActionState(responderAction, {})
  return (
    <section
      aria-label="Acrescentar ou mudar"
      className="space-y-2.5 rounded-padrao border border-border bg-surface p-4"
    >
      <h2 className="text-[15px] font-semibold text-text-primary">Acrescentar ou mudar</h2>
      {estado.sucesso ? (
        <p role="status" className="text-sm text-text-secondary">
          A Fábrica está vendo onde isso entra. O que já começou continua; nada novo começa até você
          ver a resposta.
        </p>
      ) : (
        <form action={enviar} className="space-y-2.5">
          <input type="hidden" name="demandaId" value={demandaId} />
          <label htmlFor="acrescentar-texto" className="sr-only">
            O que acrescentar ou mudar
          </label>
          <textarea
            id="acrescentar-texto"
            name="texto"
            required
            maxLength={4000}
            rows={3}
            placeholder="Ex.: o relatório também precisa sair em PDF, com o logo do cliente."
            className="w-full rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm text-text-primary"
          />
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-xs text-text-tertiary">
              A Fábrica lê o plano e o que já foi feito e diz onde isso entra.
            </p>
            {estado.erro && (
              <p role="alert" className="text-sm text-erro">
                {estado.erro}
              </p>
            )}
            <Button type="submit" disabled={enviando}>
              Enviar à Fábrica
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}
