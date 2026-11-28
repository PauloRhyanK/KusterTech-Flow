// "Conferi, funciona": o Paulo confirma que a demanda publicada com ressalva funciona no site.
import { randomUUID } from 'node:crypto'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { travarDemandas } from './partes-no-ar'
import { EVENTOS_DA_RESSALVA, EVENTO_RESSALVA_CONFERIDA, ressalvaDaDemanda } from './ressalva'
import { TRAVA_DOS_EVENTOS_SQL } from './service'

export async function conferirRessalvaPeloPaulo(
  sujeito: Sujeito,
  demandaId: string,
): Promise<void> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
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
    if (demanda.encerrada !== 'no_ar' || !ressalva || ressalva.conferidaEm) {
      throw new ErroDeDominio('Esta demanda não tem ressalva a conferir.')
    }
    await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
    await tx.eventoDaDemanda.create({
      data: {
        idExterno: randomUUID(),
        demandaId,
        tipo: EVENTO_RESSALVA_CONFERIDA,
        origem: 'paulo',
        usuarioId: sujeito.usuarioId,
        dados: {},
        em: agora,
      },
    })
  })
}
