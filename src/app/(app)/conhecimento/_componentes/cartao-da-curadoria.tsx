'use client'

import { useActionState } from 'react'
import type { ItemNaCuradoria } from '@/modules/conhecimento/queries'
import { decidirItemAction } from '../actions'
import { Selo } from './selo'

const BOTAO = 'rounded-md px-3 py-1.5 text-sm'

export function CartaoDaCuradoria({
  item,
  podeCurar,
}: {
  item: ItemNaCuradoria
  podeCurar: boolean
}) {
  const [estado, decidir, decidindo] = useActionState(decidirItemAction, {})
  const contestado = item.situacao === 'contestado'
  return (
    <article
      aria-label={item.titulo}
      className="space-y-2 rounded-padrao border border-border bg-surface p-4"
    >
      <span className="flex items-center gap-2 text-xs text-text-tertiary">
        <Selo situacao={item.situacao} />
        {item.evidencias > 0 ? `${item.evidencias} fonte(s)` : 'sem fonte'}
      </span>
      <strong className="block text-sm text-text-primary">{item.titulo}</strong>
      <p className="text-xs text-text-secondary">
        {contestado && item.evidencias === 0
          ? 'A evidência dele saiu. Confirme com outra fonte ou arquive.'
          : item.resumo.slice(0, 240)}
      </p>
      {estado.sucesso ? (
        <p role="status" className="text-xs text-text-secondary">
          {estado.sucesso}
        </p>
      ) : (
        podeCurar && (
          <form action={decidir} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="itemId" value={item.id} />
            <button
              type="submit"
              name="para"
              value="confirmado"
              disabled={decidindo}
              className={`${BOTAO} bg-surface-elevated font-semibold text-text-primary`}
            >
              Confirmar
            </button>
            <button
              type="submit"
              name="para"
              value={contestado ? 'arquivado' : 'rejeitado'}
              disabled={decidindo}
              className={`${BOTAO} border border-border text-text-primary`}
            >
              {contestado ? 'Arquivar' : 'Rejeitar'}
            </button>
            {estado.erro && (
              <span role="alert" className="text-xs text-erro">
                {estado.erro}
              </span>
            )}
          </form>
        )
      )}
    </article>
  )
}
