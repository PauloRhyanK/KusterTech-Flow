/**
 * O andamento das etapas de um roteiro aprovado (pacotes grandes, spec 3.4–3.5), sem turno nem pacote: quais
 * etapas passam a detalhar, quais ficam no ar e quais param. Chamado ao aprovar o roteiro, depois de um `dividir`
 * e quando uma demanda filha de uma etapa se encerra (`registrarEventoNa`), sempre dentro da transação de quem
 * chama. Módulo leve de propósito: o caminho das demandas o importa sem puxar os turnos do Estúdio.
 */
import type { Prisma } from '@prisma/client'
import { telasParaConsolidar } from './canvas-consolidacao'
import { respostaDaConsolidacaoSchema, type EtapaDoRoteiro } from './contrato'
import {
  etapasProntas,
  type EstadoDaEtapa,
  type EtapaGuardada,
  type MotivoDaParada,
} from './roteiro'

type Tx = Prisma.TransactionClient
type LinhaDaEtapa = Prisma.EtapaDoRoteiroGetPayload<object>

export type { MotivoDaParada } from './roteiro'

/**
 * A etapa para e espera o dono: sai da vez do detalhamento até ser retomada (`retomarEtapa`), e o Decidir mostra
 * um cartão por etapa parada (`etapasParadasEsperandoODono`), com a chave no instante da parada.
 */
export async function pararEtapa(
  tx: Tx,
  etapaId: string,
  motivo: MotivoDaParada,
  agora: Date = new Date(),
): Promise<void> {
  await tx.etapaDoRoteiro.update({
    where: { id: etapaId },
    data: { estado: 'parada', motivoDaParada: motivo, paradaEm: agora },
  })
}

const numero = (chave: string) => Number(chave.slice(1))

/** As etapas guardadas como a regra pura as lê (a origem vira a chave da raiz). */
export function comoGuardadas(linhas: readonly LinhaDaEtapa[]): EtapaGuardada[] {
  const chaveDe = new Map(linhas.map((l) => [l.id, l.chave]))
  return [...linhas]
    .sort((x, y) => numero(x.chave) - numero(y.chave))
    .map((l) => ({
      chave: l.chave,
      titulo: l.titulo,
      objetivo: l.objetivo,
      materiais: l.materiais,
      telas: l.telas,
      dependeDe: l.dependeDe,
      criteriosDeSaida: l.criteriosDeSaida as EtapaDoRoteiro['criteriosDeSaida'],
      aguarda: l.aguarda,
      foraDoEscopo: l.foraDoEscopo as EtapaDoRoteiro['foraDoEscopo'],
      estado: l.estado as EstadoDaEtapa,
      origem: l.origemId === null ? null : (chaveDe.get(l.origemId) ?? null),
      divisoes: l.divisoes,
    }))
}

/**
 * Relê as etapas do roteiro aprovado e as demandas dos planos delas: a etapa cujas demandas foram todas ao ar fica
 * `no_ar`; as que aguardam e já podem começar passam a `detalhando` (a vez do turno `detalhar_etapa` é do
 * agendador, `detalhandoDesde = agora`); as que dependem de uma base encerrada sem ir ao ar, e as que têm demanda
 * própria encerrada sem ir ao ar, param. Com todas as etapas no ar, o roteiro fica
 * `concluido`. Roteiro fora de `aprovado`: nada muda.
 */
export async function etapasParaDetalhar(
  tx: Tx,
  roteiroId: string,
  agora: Date = new Date(),
): Promise<void> {
  // a linha do roteiro antes de qualquer etapa (a mesma ordem do Estúdio: ideia → plano → roteiro → etapas, e do
  // gancho das demandas: demanda → roteiro → etapas); travar de novo na mesma transação não espera
  await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "id" = ${roteiroId} FOR UPDATE`
  const roteiro = await tx.roteiro.findUnique({
    where: { id: roteiroId },
    select: { estado: true },
  })
  if (roteiro?.estado !== 'aprovado') return
  const linhas = await tx.etapaDoRoteiro.findMany({ where: { roteiroId } })
  const lidas = await tx.demanda.findMany({
    where: { planoMestre: { etapa: { roteiroId } } },
    select: { encerrada: true, planoMestre: { select: { etapa: { select: { chave: true } } } } },
  })
  const demandas = lidas.flatMap((d) =>
    d.planoMestre?.etapa ? [{ etapaChave: d.planoMestre.etapa.chave, encerrada: d.encerrada }] : [],
  )
  // a etapa que já tem demandas, todas no ar, fica no ar (a que ainda detalha ou já executa)
  for (const l of linhas) {
    const ds = demandas.filter((d) => d.etapaChave === l.chave)
    if (
      (l.estado === 'detalhando' || l.estado === 'em_execucao') &&
      ds.length > 0 &&
      ds.every((d) => d.encerrada === 'no_ar')
    ) {
      await tx.etapaDoRoteiro.update({ where: { id: l.id }, data: { estado: 'no_ar' } })
      l.estado = 'no_ar'
    }
  }
  const { prontas, paradas } = etapasProntas(comoGuardadas(linhas), demandas)
  const idDe = new Map(linhas.map((l) => [l.chave, l.id]))
  if (prontas.length > 0) {
    await tx.etapaDoRoteiro.updateMany({
      where: { roteiroId, chave: { in: prontas }, estado: 'aguardando' },
      // as falhas do detalhamento contam a partir de agora (`turnosDaEtapa`)
      data: { estado: 'detalhando', detalhandoDesde: agora },
    })
  }
  for (const p of paradas) await pararEtapa(tx, idDe.get(p.chave)!, p.motivo, agora)
  const vivas = linhas.filter((l) => l.estado !== 'substituida')
  if (vivas.length > 0 && vivas.every((l) => l.estado === 'no_ar')) {
    await tx.roteiro.update({ where: { id: roteiroId }, data: { estado: 'concluido' } })
  }
}

/**
 * Gancho do caminho das demandas: a demanda que acabou de se encerrar (no ar, cancelada, recusada) é filha do
 * plano de uma etapa? Então o roteiro dela anda (`etapasParaDetalhar`), na mesma transação.
 */
export async function demandaDaEtapaEncerrada(
  tx: Tx,
  demandaId: string,
  agora: Date,
): Promise<void> {
  const d = await tx.demanda.findUnique({
    where: { id: demandaId },
    select: { planoMestre: { select: { etapa: { select: { roteiroId: true } } } } },
  })
  const roteiroId = d?.planoMestre?.etapa?.roteiroId
  if (roteiroId) await etapasParaDetalhar(tx, roteiroId, agora)
}

/**
 * A etapa parada volta a andar (retomada pelo dono, `retomarEtapa`, ou sozinha quando as telas que esperava foram
 * aprovadas): o plano dela que não chegou a ser aprovado recomeça (`consolidando`, rodadas do crítico do zero, as
 * revisões em aberto `substituida`, o aviso de agora zera as inválidas seguidas) e a etapa volta a `detalhando` com
 * `detalhandoDesde = agora` (as falhas contam do zero); com o plano já aprovado, volta a `em_execucao`. O cartão do
 * Decidir sai com a parada. Quem chama já travou ideia → planos → roteiro e conferiu que a etapa está `parada`.
 */
export async function retomarNaTransacao(
  tx: Tx,
  etapa: Pick<LinhaDaEtapa, 'id' | 'detalhandoDesde'> & {
    planoMestre: { id: string; estado: string } | null
  },
  agora: Date,
): Promise<void> {
  const plano = etapa.planoMestre
  const emExecucao = plano?.estado === 'aprovado'
  if (plano && !emExecucao && plano.estado !== 'cancelado') {
    await tx.revisaoDoPlanoMestre.updateMany({
      where: { planoMestreId: plano.id, estado: { in: ['invalida', 'validada', 'criticada'] } },
      data: { estado: 'substituida' },
    })
    await tx.planoMestre.update({
      where: { id: plano.id },
      data: {
        estado: 'consolidando',
        rodadasSemODono: 0,
        pedidoDoDono: null,
        ultimoAvisoEm: agora,
      },
    })
  }
  await tx.etapaDoRoteiro.update({
    where: { id: etapa.id },
    data: {
      estado: emExecucao ? 'em_execucao' : 'detalhando',
      detalhandoDesde: emExecucao ? etapa.detalhandoDesde : agora,
      paradaEm: null,
      motivoDaParada: null,
      tentativasDeAbrir: 0,
    },
  })
}

export const mensagemDasTelasAprovadas = (chave: string) =>
  `As telas da etapa ${chave} foram aprovadas: ela voltou a detalhar.`

/**
 * Desenho antes (D74, spec 3.5 item 3): aprovada uma tela da ideia, cada etapa do roteiro parada por `tela_nova`
 * cujas telas (as da etapa e as que o último plano dela usou) estão todas aprovadas, sem versão nova esperando,
 * volta a detalhar sozinha (`retomarNaTransacao`); o plano dela passa a levar essas telas. Chamado dentro da
 * transação da aprovação, que já segura a trava da ideia, a linha da ideia e as telas: a trava da ideia vem antes de
 * tudo em todos os caminhos (turnos, aprovação do plano, retomada), então os planos e o roteiro presos aqui, depois
 * das telas, não invertem a ordem de ninguém. Devolve as chaves das etapas retomadas.
 */
export async function retomarEtapasComTelasAprovadas(
  tx: Tx,
  ideiaId: string,
  agora: Date,
): Promise<string[]> {
  const roteiro = await tx.roteiro.findUnique({
    where: { ideiaId },
    select: { id: true, estado: true },
  })
  if (roteiro?.estado !== 'aprovado') return []
  await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
  await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "id" = ${roteiro.id} FOR UPDATE`
  const paradas = await tx.etapaDoRoteiro.findMany({
    where: { roteiroId: roteiro.id, estado: 'parada', motivoDaParada: 'tela_nova' },
    include: { planoMestre: true },
  })
  if (paradas.length === 0) return []
  const lidas = await telasParaConsolidar(tx, ideiaId)
  const aprovadas = new Set((lidas?.telas ?? []).filter((t) => t.resultado.ok).map((t) => t.id))
  const retomadas: string[] = []
  for (const etapa of [...paradas].sort((x, y) => numero(x.chave) - numero(y.chave))) {
    const doPlano = etapa.planoMestre
      ? await tx.revisaoDoPlanoMestre.findFirst({
          where: { planoMestreId: etapa.planoMestre.id },
          orderBy: { numero: 'desc' },
          select: { conteudo: true },
        })
      : null
    const lido = respostaDaConsolidacaoSchema.safeParse(doPlano?.conteudo)
    const usadas =
      lido.success && lido.data.tipo === 'plano_mestre'
        ? lido.data.demandas.flatMap((d) => d.telas)
        : []
    const precisa = [...new Set([...etapa.telas, ...usadas])]
    if (precisa.some((t) => !aprovadas.has(t))) continue
    if (etapa.planoMestre && etapa.planoMestre.estado !== 'aprovado') {
      // o próximo plano da etapa pode usar as telas que o anterior pediu
      await tx.planoMestre.update({
        where: { id: etapa.planoMestre.id },
        data: { telas: precisa, temTela: etapa.planoMestre.temTela || precisa.length > 0 },
      })
    }
    await retomarNaTransacao(tx, etapa, agora)
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'sistema',
        texto: mensagemDasTelasAprovadas(etapa.chave),
        criadaEm: agora,
      },
    })
    retomadas.push(etapa.chave)
  }
  return retomadas
}
