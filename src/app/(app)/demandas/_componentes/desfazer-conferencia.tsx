'use client'

import { useState, useTransition } from 'react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import type { PaginaDaDemanda } from '@/modules/demandas/apresentacao'
import { desfazerConferenciaAction, type EstadoDaDecisao } from '../[id]/actions'

/** Marcou sem querer: um botão por conferência sua (a da ressalva e a de cada parte). */
export function DesfazerConferencia({
  demandaId,
  desfazer,
}: {
  demandaId: string
  desfazer: PaginaDaDemanda['desfazer']
}) {
  const [estado, setEstado] = useState<EstadoDaDecisao>({})
  const [enviando, iniciar] = useTransition()
  const botoes = [
    ...(desfazer.ressalva ? [{ chave: null, rotulo: 'Desfazer conferência' }] : []),
    ...desfazer.partes.map((chave) => ({ chave, rotulo: `Desfazer conferência (${chave})` })),
  ]
  if (botoes.length === 0) return null

  return (
    <section aria-label="Desfazer conferência" className="space-y-2">
      <MensagensDeEstado estado={estado} />
      <div className="flex flex-wrap items-center gap-2">
        {botoes.map((b) => (
          <Button
            key={b.rotulo}
            type="button"
            variant="outline"
            disabled={enviando}
            onClick={() =>
              iniciar(async () => {
                // Só o erro fica: o sucesso reapareceria na conferência seguinte.
                const { erro } = await desfazerConferenciaAction(demandaId, b.chave)
                setEstado({ erro })
              })
            }
          >
            {b.rotulo}
          </Button>
        ))}
        <span className="text-xs text-text-secondary">
          Volta ao estado de antes. Nada é publicado nem retirado do ar; aviso já enviado a quem
          pediu não volta.
        </span>
      </div>
    </section>
  )
}
