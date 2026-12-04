/** Confere, dentro da transação, a fila de contas que o dono quer salvar (demanda ou ideia). */
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { lerModeloEscolhido } from './contas'
import { contasLigadas } from './contas-do-banco'
import { filaHerdada, lerTetosDoBanco, validarFila } from './fila'

export const FILA_SEM_MODELO = 'Escolha o modelo antes da fila de contas.'

/**
 * Valida a fila contra o executor e o modelo de `modeloEscolhido` e as contas ligadas agora. Devolve os tetos a
 * gravar (um por chave de API da fila). Fila vazia: sem tetos.
 */
export async function conferirFilaParaSalvar(
  tx: Prisma.TransactionClient,
  e: {
    contas: readonly string[]
    tetos: Readonly<Record<string, number>>
    modeloEscolhido: string | null
  },
): Promise<Record<string, number>> {
  if (e.contas.length === 0) return {}
  if (!e.modeloEscolhido) throw new ErroDeDominio(FILA_SEM_MODELO)
  const ligadas = await contasLigadas(tx)
  const escolha = lerModeloEscolhido(e.modeloEscolhido, ligadas)
  if (escolha === null || escolha.modelo === null) {
    throw new ErroDeDominio(
      'Esse modelo não está disponível. Escolha outro ou deixe a Fábrica escolher.',
    )
  }
  const linhas = await tx.contaDeExecucao.findMany({
    where: { chave: { in: [...e.contas] } },
    select: { chave: true, rotulo: true },
  })
  const rotulos = Object.fromEntries(linhas.map((l) => [l.chave, l.rotulo]))
  const r = validarFila(
    { contas: e.contas, tetos: e.tetos },
    escolha.executor as 'claude' | 'codex' | 'agy',
    escolha.modelo,
    ligadas,
    rotulos,
  )
  if (!r.ok) throw new ErroDeDominio(r.erro)
  return { ...e.tetos }
}

/**
 * A fila e os tetos da ideia como a demanda os herda (os três caminhos do Estúdio usam esta): sem as contas que
 * não estão mais ligadas agora e, com elas, sem os tetos delas.
 */
export async function herdarFilaDaIdeia(
  tx: Prisma.TransactionClient | typeof db,
  ideia: { filaDeContas: readonly string[]; tetosApiUsd: unknown },
): Promise<{ filaDeContas: string[]; tetosApiUsd: Record<string, number> }> {
  if (ideia.filaDeContas.length === 0) return { filaDeContas: [], tetosApiUsd: {} }
  const f = filaHerdada(
    { contas: ideia.filaDeContas, tetos: lerTetosDoBanco(ideia.tetosApiUsd) },
    await contasLigadas(tx),
  )
  return { filaDeContas: [...f.contas], tetosApiUsd: { ...f.tetos } }
}
