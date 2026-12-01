/** Confere, dentro da transação, a fila de contas que o dono quer salvar (demanda ou ideia). */
import type { Prisma } from '@prisma/client'
import { ErroDeDominio } from '@/lib/erros'
import { lerModeloEscolhido } from './contas'
import { contasLigadas } from './contas-do-banco'
import { filaTemChave, validarFila } from './fila'

export const FILA_SEM_MODELO = 'Escolha o modelo antes da fila de contas.'

/**
 * Valida a fila contra o executor e o modelo de `modeloEscolhido` e as contas ligadas agora. Devolve o teto a
 * gravar: `null` quando a fila não tem a chave de API (teto sem chave não vale nada). Fila vazia: sem teto.
 */
export async function conferirFilaParaSalvar(
  tx: Prisma.TransactionClient,
  e: { contas: readonly string[]; tetoApiUsd: number | null; modeloEscolhido: string | null },
): Promise<number | null> {
  if (e.contas.length === 0) return null
  if (!e.modeloEscolhido) throw new ErroDeDominio(FILA_SEM_MODELO)
  const ligadas = await contasLigadas(tx)
  const escolha = lerModeloEscolhido(e.modeloEscolhido, ligadas)
  if (escolha === null || escolha.modelo === null) {
    throw new ErroDeDominio(
      'Esse modelo não está disponível. Escolha outro ou deixe a Fábrica escolher.',
    )
  }
  const fila = { contas: e.contas, tetoApiUsd: e.tetoApiUsd }
  const r = validarFila(
    fila,
    escolha.executor as 'claude' | 'codex' | 'agy',
    escolha.modelo,
    ligadas,
  )
  if (!r.ok) throw new ErroDeDominio(r.erro)
  return filaTemChave(fila, ligadas) ? e.tetoApiUsd : null
}
