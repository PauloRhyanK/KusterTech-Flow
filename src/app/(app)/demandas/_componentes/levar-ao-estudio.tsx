'use client'

import { useActionState } from 'react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import { levarAoEstudioAction } from '../[id]/actions'

// "Levar ao Estúdio": a demanda aberta volta à conversa de planejamento. Se já existe uma ideia aberta
// ligada a ela, o Estúdio a reabre em vez de criar outra.
export function LevarAoEstudio({ demandaId }: { demandaId: string }) {
  const [estado, enviar, pendente] = useActionState(levarAoEstudioAction, {})
  return (
    <section aria-label="Levar ao Estúdio" className="space-y-2">
      <MensagensDeEstado estado={{ erro: estado.erro }} />
      <form action={enviar}>
        <input type="hidden" name="demandaId" value={demandaId} />
        <Button type="submit" variant="outline" disabled={pendente} aria-busy={pendente}>
          Levar ao Estúdio
        </Button>
      </form>
    </section>
  )
}
