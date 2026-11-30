// "Conferi, funciona": o Paulo confirma que a demanda publicada com ressalva funciona no site.
import { randomUUID } from 'node:crypto'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { travarDemandas } from './partes-no-ar'
import {
  EVENTOS_DA_RESSALVA,
  EVENTO_RESSALVA_CONFERIDA,
  EVENTO_RESSALVA_REABERTA,
  ressalvaDaDemanda,
} from './ressalva'
import { TRAVA_DOS_EVENTOS_SQL } from './service'

export async function conferirRessalvaPeloPaulo(
  sujeito: Sujeito,
  demandaId: string,
): Promise<void> {
  await marcar(sujeito, demandaId, EVENTO_RESSALVA_CONFERIDA)
}

/** Marcou sem querer: a ressalva volta a pedir conferência. */
export async function reabrirRessalvaPeloPaulo(sujeito: Sujeito, demandaId: string): Promise<void> {
  await marcar(sujeito, demandaId, EVENTO_RESSALVA_REABERTA)
}

async function marcar(sujeito: Sujeito, demandaId: string, tipo: string): Promise<void> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  const conferindo = tipo === EVENTO_RESSALVA_CONFERIDA
  const agora = new Date()
  await db.$transaction(async (tx) => {
    await travarDemandas(tx, [demandaId])
    const demanda = await tx.demanda.findUnique({
      where: { id: demandaId },
      select: {
        encerrada: true,
        eventos: {
          where: { tipo: { in: EVENTOS_DA_RESSALVA } },
          orderBy: { seq: 'asc' },
          select: { tipo: true, dados: true, em: true },
        },
      },
    })
    if (!demanda) throw new ErroDeDominio('Demanda não encontrada.')
    const ressalva = ressalvaDaDemanda(demanda.eventos)
    // Conferir pede ressalva aberta; desfazer pede ressalva já conferida.
    if (
      demanda.encerrada !== 'no_ar' ||
      !ressalva ||
      Boolean(ressalva.conferidaEm) === conferindo
    ) {
      throw new ErroDeDominio(
        conferindo
          ? 'Esta demanda não tem ressalva a conferir.'
          : 'Esta demanda não tem conferência a desfazer.',
      )
    }
    await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
    await tx.eventoDaDemanda.create({
      data: {
        idExterno: randomUUID(),
        demandaId,
        tipo,
        origem: 'paulo',
        usuarioId: sujeito.usuarioId,
        dados: {},
        em: agora,
      },
    })
  })
}
