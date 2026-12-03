/**
 * Quanto uma demanda (ou ideia do Estúdio) já gastou na chave de API: a soma de `custoUsd` das execuções e dos
 * turnos que rodaram numa conta de `tipo = 'api'`. Custo não informado (nulo) conta como zero. O teto da fila é
 * comparado com este gasto (estrito: `gasto < teto`).
 */
import type { Prisma } from '@prisma/client'
import type { db } from '@/lib/db'

type Tx = Prisma.TransactionClient | typeof db

/** As contas de chave de API, ligadas ou não: o gasto passado vale mesmo com a conta desligada depois. */
async function contasDaChave(tx: Tx): Promise<string[]> {
  const linhas = await tx.contaDeExecucao.findMany({
    where: { tipo: 'api' },
    select: { chave: true },
  })
  return linhas.map((l) => l.chave)
}

const valor = (soma: Prisma.Decimal | null) => (soma === null ? 0 : soma.toNumber())

export async function gastoNaChaveDaDemanda(tx: Tx, demandaId: string): Promise<number> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return 0
  const [execucoes, turnos] = await Promise.all([
    tx.execucaoOperacional.aggregate({
      _sum: { custoUsd: true },
      where: { conta: { in: contas }, etapa: { revisao: { plano: { demandaId } } } },
    }),
    tx.turnoDePlanejamento.aggregate({
      _sum: { custoUsd: true },
      where: { conta: { in: contas }, demandaId },
    }),
  ])
  return valor(execucoes._sum.custoUsd) + valor(turnos._sum.custoUsd)
}

export async function gastoNaChaveDaIdeia(tx: Tx, ideiaId: string): Promise<number> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return 0
  const turnos = await tx.turnoDePlanejamento.aggregate({
    _sum: { custoUsd: true },
    where: { conta: { in: contas }, ideiaId },
  })
  return valor(turnos._sum.custoUsd)
}

/**
 * A chave já está em uso pela demanda? Uma execução aberta (`encerradaEm` nulo) ou um turno do Estúdio aberto
 * (`encerradoEm` nulo) numa conta de chave de API ocupa a chave: no máximo um por vez.
 */
export async function chaveOcupadaNaDemanda(tx: Tx, demandaId: string): Promise<boolean> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return false
  const [execucoes, turnos] = await Promise.all([
    tx.execucaoOperacional.count({
      where: {
        encerradaEm: null,
        conta: { in: contas },
        etapa: { revisao: { plano: { demandaId } } },
      },
    }),
    tx.turnoDePlanejamento.count({
      where: { encerradoEm: null, conta: { in: contas }, demandaId },
    }),
  ])
  return execucoes + turnos > 0
}

/** A chave já está em uso pela ideia do Estúdio? Um turno aberto dela numa conta de chave de API a ocupa. */
export async function chaveOcupadaNaIdeia(tx: Tx, ideiaId: string): Promise<boolean> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return false
  const turnos = await tx.turnoDePlanejamento.count({
    where: { encerradoEm: null, conta: { in: contas }, ideiaId },
  })
  return turnos > 0
}

/** A conta é uma chave de API? */
export async function ehContaDaChave(tx: Tx, conta: string | null): Promise<boolean> {
  if (conta === null) return false
  return (await tx.contaDeExecucao.count({ where: { chave: conta, tipo: 'api' } })) > 0
}
