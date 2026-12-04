/**
 * Quanto uma demanda (ou ideia do Estúdio) já gastou em cada chave de API: a soma por conta de `custoUsd` das execuções e dos
 * turnos que rodaram numa conta de `tipo = 'api'`. Custo não informado (nulo) conta como zero. O teto de cada chave é
 * comparado com o gasto dela (estrito: `gasto < teto`).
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

/** Soma o custo por conta, juntando execuções e turnos. */
function somarPorConta(
  ...grupos: { conta: string | null; _sum: { custoUsd: Prisma.Decimal | null } }[][]
): Map<string, number> {
  const gastos = new Map<string, number>()
  for (const g of grupos.flat()) {
    if (g.conta === null) continue
    gastos.set(g.conta, (gastos.get(g.conta) ?? 0) + valor(g._sum.custoUsd))
  }
  return gastos
}

export async function gastoPorContaDaDemanda(
  tx: Tx,
  demandaId: string,
): Promise<Map<string, number>> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return new Map()
  const [execucoes, turnos] = await Promise.all([
    tx.execucaoOperacional.groupBy({
      by: ['conta'],
      _sum: { custoUsd: true },
      where: { conta: { in: contas }, etapa: { revisao: { plano: { demandaId } } } },
    }),
    tx.turnoDePlanejamento.groupBy({
      by: ['conta'],
      _sum: { custoUsd: true },
      where: { conta: { in: contas }, demandaId },
    }),
  ])
  return somarPorConta(execucoes, turnos)
}

export async function gastoPorContaDaIdeia(tx: Tx, ideiaId: string): Promise<Map<string, number>> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return new Map()
  const turnos = await tx.turnoDePlanejamento.groupBy({
    by: ['conta'],
    _sum: { custoUsd: true },
    where: { conta: { in: contas }, ideiaId },
  })
  return somarPorConta(turnos)
}

/**
 * Quais chaves de API a demanda já está usando? Uma execução aberta (`encerradaEm` nulo) ou um turno do Estúdio
 * aberto (`encerradoEm` nulo) numa conta de chave de API ocupa aquela chave: no máximo um por vez, por chave.
 */
export async function contasOcupadasNaDemanda(tx: Tx, demandaId: string): Promise<Set<string>> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return new Set()
  const [execucoes, turnos] = await Promise.all([
    tx.execucaoOperacional.findMany({
      where: {
        encerradaEm: null,
        conta: { in: contas },
        etapa: { revisao: { plano: { demandaId } } },
      },
      select: { conta: true },
    }),
    tx.turnoDePlanejamento.findMany({
      where: { encerradoEm: null, conta: { in: contas }, demandaId },
      select: { conta: true },
    }),
  ])
  return new Set([...execucoes, ...turnos].flatMap((l) => (l.conta === null ? [] : [l.conta])))
}

/** Quais chaves de API a ideia do Estúdio está usando? Um turno aberto dela numa chave a ocupa. */
export async function contasOcupadasNaIdeia(tx: Tx, ideiaId: string): Promise<Set<string>> {
  const contas = await contasDaChave(tx)
  if (contas.length === 0) return new Set()
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: { encerradoEm: null, conta: { in: contas }, ideiaId },
    select: { conta: true },
  })
  return new Set(turnos.flatMap((l) => (l.conta === null ? [] : [l.conta])))
}

/** Alguma execução ou turno do Estúdio ainda aberto (mesma definição das ocupadas acima) roda nesta conta? */
export async function contaTemTarefaAberta(tx: Tx, conta: string): Promise<boolean> {
  const [execucoes, turnos] = await Promise.all([
    tx.execucaoOperacional.count({ where: { encerradaEm: null, conta } }),
    tx.turnoDePlanejamento.count({ where: { encerradoEm: null, conta } }),
  ])
  return execucoes + turnos > 0
}

/** A conta é uma chave de API? */
export async function ehContaDaChave(tx: Tx, conta: string | null): Promise<boolean> {
  if (conta === null) return false
  return (await tx.contaDeExecucao.count({ where: { chave: conta, tipo: 'api' } })) > 0
}
