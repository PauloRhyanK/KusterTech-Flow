/**
 * Leitura do plano mestre por dono: o da ideia sem roteiro (`etapaId` nulo) ou o de uma etapa do roteiro.
 * `PlanoMestre.ideiaId` deixou de ser único (3.6); todo lugar que lê "o plano da ideia" passa por aqui.
 */
import type { Prisma } from '@prisma/client'

type ComPlanoMestre = Pick<Prisma.TransactionClient, 'planoMestre'>
type ArgsSemOnde = Omit<Prisma.PlanoMestreFindFirstArgs, 'where'>

/** O plano mestre da ideia sem roteiro: o índice parcial `PlanoMestre_ideiaId_sem_etapa` garante no máximo um. */
export function planoMestreDaIdeia<T extends ArgsSemOnde = Record<string, never>>(
  tx: ComPlanoMestre,
  ideiaId: string,
  args?: Prisma.SelectSubset<T, ArgsSemOnde>,
) {
  return tx.planoMestre.findFirst({
    ...(args as object),
    where: { ideiaId, etapaId: null },
  } as unknown as Prisma.SelectSubset<T, Prisma.PlanoMestreFindFirstArgs>)
}

/** O plano mestre de uma etapa do roteiro (`etapaId` é único). */
export function planoMestreDaEtapa<T extends ArgsSemOnde = Record<string, never>>(
  tx: ComPlanoMestre,
  etapaId: string,
  args?: Prisma.SelectSubset<T, ArgsSemOnde>,
) {
  return tx.planoMestre.findUnique({
    ...(args as object),
    where: { etapaId },
  } as unknown as Prisma.SelectSubset<T, Prisma.PlanoMestreFindUniqueArgs> & {
    where: Prisma.PlanoMestreWhereUniqueInput
  })
}
