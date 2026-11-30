/**
 * Reserva dos turnos de conversa (planejamento da Fábrica e Estúdio): a trava que serializa quem pega
 * turno, a expiração da reserva e o encerramento das reservas vencidas. Arquivo-folha: não importa
 * `planejamento.ts`, para o Estúdio usar a mesma reserva sem ciclo.
 */
import { Prisma } from '@prisma/client'
import { DURACAO_DA_RESERVA_MS } from './reserva'

export const TRAVA_DO_PLANEJAMENTO = Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('fabrica-planejamento'))`

export const expiracao = (agora: Date) => new Date(agora.getTime() + DURACAO_DA_RESERVA_MS)

/** Reserva vencida: o turno conta como falha e o próximo pode começar já (turno não tem efeito externo). */
export async function encerrarVencidos(tx: Prisma.TransactionClient, agora: Date): Promise<void> {
  await tx.turnoDePlanejamento.updateMany({
    where: { encerradoEm: null, reservaExpiraEm: { lte: agora } },
    data: {
      encerradoEm: agora,
      reservaExpiraEm: null,
      falhou: true,
      tentarDepoisDe: agora,
      resultado: { tipo: 'reserva_vencida' },
    },
  })
}
