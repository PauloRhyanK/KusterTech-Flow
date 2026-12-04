/**
 * A chave de API de teste e a cifra dela para a conta: a chave dos segredos de teste entra no ambiente ao importar,
 * para o worker conseguir abrir a chave guardada (Tarefa 4). Nunca uma chave real.
 */
import { cifrarSegredo } from '@/lib/segredos'
import { contextoDaChave } from '@/modules/fabrica-operacao/edicao-da-conta'

export const CHAVE_API_DE_TESTE = 'sk-ant-teste-' + 'a'.repeat(24)
const CHAVE_DOS_SEGREDOS_DE_TESTE = Buffer.alloc(32, 7)

if (!process.env.FLOW_CHAVE_DOS_SEGREDOS) {
  process.env.FLOW_CHAVE_DOS_SEGREDOS = CHAVE_DOS_SEGREDOS_DE_TESTE.toString('base64')
}

/** A chave de teste cifrada com o contexto da conta, como `salvarChaveDaApi` grava. */
export function cifraDeTeste(conta: string = 'fabrica-api'): string {
  return cifrarSegredo(
    CHAVE_API_DE_TESTE,
    contextoDaChave(conta),
    Buffer.from(process.env.FLOW_CHAVE_DOS_SEGREDOS!, 'base64'),
  )
}
