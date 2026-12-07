/** Leitura das contas de execução ligadas no Flow (P3), sem depender do serviço da operação. */
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import type { ContaLigada } from './roteamento'

const EXECUTORES_DE_CONTA = new Set(['claude', 'codex', 'agy'])

export async function contasLigadas(
  tx: Prisma.TransactionClient | typeof db = db,
): Promise<ContaLigada[]> {
  const linhas = await tx.contaDeExecucao.findMany({ where: { ligada: true } })
  return linhas
    .filter((l) => EXECUTORES_DE_CONTA.has(l.executor))
    .map((l) => ({
      chave: l.chave,
      executor: l.executor as ContaLigada['executor'],
      tipo: l.tipo === 'api' ? 'api' : 'assinatura',
      temChave: l.chaveApiCifrada !== null,
      ordem: l.ordem,
      modeloPadrao: l.modeloPadrao,
      modelos: Array.isArray(l.modelos)
        ? l.modelos.filter((m): m is string => typeof m === 'string')
        : [],
    }))
}
