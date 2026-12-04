'use client'

import { useActionState } from 'react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { alternarContaAction } from './actions'

/** Chave liga/desliga de uma conta (P3f). Envia o estado que o dono quer. */
export function ChaveDaConta({
  chave,
  rotulo,
  ligada,
  podeAlterar,
  semChave = false,
}: {
  chave: string
  rotulo: string
  ligada: boolean
  podeAlterar: boolean
  /** Conta de API sem chave: não liga até a chave ser salva (o serviço também recusa). */
  semChave?: boolean
}) {
  const [estado, alternar, pendente] = useActionState(alternarContaAction, {})
  return (
    <div className="flex flex-col items-end gap-1">
      <form action={alternar}>
        <input type="hidden" name="chave" value={chave} />
        <input type="hidden" name="ligada" value={ligada ? 'false' : 'true'} />
        <button
          type="submit"
          role="switch"
          aria-checked={ligada}
          aria-label={rotulo}
          aria-busy={pendente}
          disabled={!podeAlterar || semChave || pendente}
          title={
            !podeAlterar
              ? 'Só quem gerencia as configurações liga e desliga contas'
              : semChave
                ? 'Salve a chave para ligar esta conta'
                : undefined
          }
          className="cota-chave"
        />
      </form>
      <div className="max-w-56 text-right">
        <MensagensDeEstado estado={{ erro: estado.erro }} />
      </div>
    </div>
  )
}
