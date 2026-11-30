// "Desfazer conferência": o Paulo marcou "Conferi no ar" sem querer. A parte volta ao que era e a
// demanda que fechou por causa disso reabre. Nada é publicado nem retirado do ar.
import { randomUUID } from 'node:crypto'
import type { Prisma, EstadoDaParte as EstadoNoBanco } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { MOTIVOS } from './partes'
import { travarDemandas } from './partes-no-ar'
import {
  EVENTOS_DA_RESSALVA,
  EVENTO_CONFERENCIA_DESFEITA,
  EVENTO_RESSALVA_REABERTA,
  ressalvaDaDemanda,
} from './ressalva'
import { TRAVA_DOS_EVENTOS_SQL } from './service'

const SEM_CONFERENCIA = 'Não há conferência sua a desfazer nesta parte.'

interface Antes {
  estado: EstadoNoBanco
  motivo: string | null
  naoChegouDesde: string | null
}

/** "Não chegou desde" pelas partes como ficaram: sem nenhuma `nao_chegou`, nulo. */
async function desdeQuandoNaoChega(
  tx: Prisma.TransactionClient,
  demandaId: string,
  antes: Antes,
  agora: Date,
): Promise<Date | null> {
  const paradas = await tx.parteDaDemanda.findMany({
    where: { demandaId, estado: 'NAO_CHEGOU' },
    select: { naoChegouEm: true },
  })
  if (paradas.length === 0) return null
  const datas = [
    ...paradas.map((p) => p.naoChegouEm),
    antes.naoChegouDesde ? new Date(antes.naoChegouDesde) : null,
  ].filter((d) => d !== null)
  return datas.length > 0 ? new Date(Math.min(...datas.map((d) => d.getTime()))) : agora
}

export async function desfazerConferenciaDaParte(
  sujeito: Sujeito,
  demandaId: string,
  chave: string,
): Promise<void> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  const agora = new Date()
  await db.$transaction(async (tx) => {
    await travarDemandas(tx, [demandaId])
    const demanda = await tx.demanda.findUnique({
      where: { id: demandaId },
      select: { encerrada: true, etapas: true, concluidas: true },
    })
    if (!demanda) throw new ErroDeDominio('Demanda não encontrada.')
    if (demanda.encerrada && demanda.encerrada !== 'no_ar') {
      throw new ErroDeDominio('A demanda já está encerrada.')
    }
    const parte = await tx.parteDaDemanda.findUnique({
      where: { demandaId_chave: { demandaId, chave } },
      select: { id: true, estado: true, conferidaPorId: true, chegaAoAr: true },
    })
    if (!parte || parte.estado !== 'NO_AR' || !parte.conferidaPorId) {
      throw new ErroDeDominio(SEM_CONFERENCIA)
    }
    const eventos = await tx.eventoDaDemanda.findMany({
      where: { demandaId, tipo: 'parte_conferida_pelo_paulo' },
      orderBy: { seq: 'desc' },
      select: { dados: true },
    })
    const conferencia = eventos
      .map((e) => e.dados as { chave?: unknown; antes?: Antes })
      .find((d) => d.chave === chave)
    // Conferências gravadas antes deste campo: o estado que elas encontraram é deduzido.
    const antes: Antes =
      conferencia?.antes ??
      (parte.chegaAoAr === 'VERSAO'
        ? { estado: 'PUBLICANDO', motivo: MOTIVOS.esperandoVersao, naoChegouDesde: null }
        : { estado: 'NAO_CHEGOU', motivo: MOTIVOS.publicadaSemConferir, naoChegouDesde: null })
    await tx.parteDaDemanda.update({
      where: { id: parte.id },
      data: {
        estado: antes.estado,
        motivo: antes.motivo,
        conferidaPorId: null,
        noArEm: null,
        commitNoAr: null,
      },
    })
    const etapaDoNoAr = (demanda.etapas as unknown as { chave: string; marco: string | null }[])
      .filter((e) => e.marco === 'no_ar')
      .map((e) => e.chave)
    await tx.demanda.update({
      where: { id: demandaId },
      data: {
        encerrada: null,
        noArEm: null,
        concluidas: demanda.concluidas.filter((c) => !etapaDoNoAr.includes(c)),
        naoChegouDesde: await desdeQuandoNaoChega(tx, demandaId, antes, agora),
      },
    })
    // O `no_ar` tem id fixo: sem renomear o antigo, a demanda nunca mais fecharia.
    await tx.eventoDaDemanda.updateMany({
      where: { idExterno: `flow:no_ar:${demandaId}` },
      data: { idExterno: `flow:no_ar:${demandaId}:desfeito:${randomUUID()}` },
    })
    // O aviso "já está no ar" que ainda não saiu não pode sair.
    await tx.envioDeAndamento.deleteMany({
      where: { estado: 'entregue', situacao: 'PENDENTE', relato: { demandaId } },
    })
    await tx.$executeRaw(TRAVA_DOS_EVENTOS_SQL)
    // A ressalva conferida em cima desta conferência volta a pedir teste.
    const daRessalva = await tx.eventoDaDemanda.findMany({
      where: { demandaId, tipo: { in: EVENTOS_DA_RESSALVA } },
      orderBy: { seq: 'asc' },
      select: { tipo: true, dados: true, em: true },
    })
    if (ressalvaDaDemanda(daRessalva)?.conferidaEm) {
      await tx.eventoDaDemanda.create({
        data: {
          idExterno: randomUUID(),
          demandaId,
          tipo: EVENTO_RESSALVA_REABERTA,
          origem: 'paulo',
          usuarioId: sujeito.usuarioId,
          dados: {},
          em: agora,
        },
      })
    }
    await tx.eventoDaDemanda.create({
      data: {
        idExterno: randomUUID(),
        demandaId,
        tipo: EVENTO_CONFERENCIA_DESFEITA,
        origem: 'paulo',
        usuarioId: sujeito.usuarioId,
        dados: { chave },
        em: agora,
      },
    })
  })
}
