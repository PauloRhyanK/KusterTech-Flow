'use client'

import { useActionState, useState } from 'react'
import { removerFonteAction } from '../actions'

/** Remover pede o motivo: o conteúdo e o original saem; a trilha fica. */
export function RemoverFonte({ fonteId }: { fonteId: string }) {
  const [aberto, setAberto] = useState(false)
  const [estado, remover, removendo] = useActionState(removerFonteAction, {})
  if (estado.sucesso)
    return (
      <p role="status" className="text-xs text-text-secondary">
        {estado.sucesso}
      </p>
    )
  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="text-xs text-text-link hover:underline"
      >
        Remover
      </button>
    )
  }
  return (
    <form action={remover} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="fonteId" value={fonteId} />
      <label htmlFor={`motivo-${fonteId}`} className="sr-only">
        Por que a fonte sai
      </label>
      <input
        id={`motivo-${fonteId}`}
        name="motivo"
        required
        maxLength={500}
        placeholder="Por que sai?"
        className="rounded-md border border-border bg-surface-subtle px-2 py-1 text-xs text-text-primary"
      />
      <button type="submit" disabled={removendo} className="text-xs font-semibold text-erro">
        Remover de vez
      </button>
      {estado.erro && (
        <span role="alert" className="text-xs text-erro">
          {estado.erro}
        </span>
      )}
    </form>
  )
}
