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
  achadosDaRevisao,
  estadoDepoisDaCritica,
  type AcaoNoAchado,
  type AchadoNaTela,
} from './plano-mestre'
import {
  etapaNoAr,
  etapasProntas,
  type DemandaDaEtapa,
  type EstadoDaEtapa,
  type EtapaGuardada,
  type MotivoDaParada,
} from './roteiro'

type Tx = Prisma.TransactionClient
type Leitor = Pick<Prisma.TransactionClient, 'revisaoDoPlanoMestre'>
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
      retomadaEm: l.retomadaEm,
    }))
}

/**
 * Relê as etapas do roteiro aprovado e as demandas dos planos delas: a etapa cujas demandas foram todas ao ar fica
 * `no_ar`; as que aguardam e já podem começar passam a `detalhando` (a vez do turno `detalhar_etapa` é do
 * agendador, `detalhandoDesde = agora`); a que tem demanda própria encerrada sem ir ao ar para (a dependente
 * espera: o cartão é da base), sem contar as que o dono deixou para trás ao retomar (`retomadaEm`). Com todas as etapas no ar, o roteiro fica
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
  const demandas = await demandasDoRoteiro(tx, roteiroId)
  const guardadas = new Map(comoGuardadas(linhas).map((g) => [g.chave, g]))
  // a etapa que já tem demandas, todas no ar (sem as que o dono deixou para trás), fica no ar
  for (const l of linhas) {
    if (
      (l.estado === 'detalhando' || l.estado === 'em_execucao') &&
      etapaNoAr(guardadas.get(l.chave)!, demandas)
    ) {
      await tx.etapaDoRoteiro.update({ where: { id: l.id }, data: { estado: 'no_ar' } })
      l.estado = 'no_ar'
    }
  }
  // relidas depois das que ficaram no ar (a linha mudou acima)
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
 * As demandas dos planos das etapas do roteiro, com o instante do encerramento das encerradas sem ir ao ar (o último
 * evento da demanda: um evento depois do encerramento só a faz contar de novo, nunca a esconde).
 */
async function demandasDoRoteiro(tx: Tx, roteiroId: string): Promise<DemandaDaEtapa[]> {
  const lidas = await tx.demanda.findMany({
    where: { planoMestre: { etapa: { roteiroId } } },
    select: {
      id: true,
      encerrada: true,
      planoMestre: { select: { etapa: { select: { chave: true } } } },
    },
  })
  const encerradaEm = await quandoEncerraram(
    tx,
    lidas.filter((d) => d.encerrada !== null && d.encerrada !== 'no_ar').map((d) => d.id),
  )
  return lidas.flatMap((d) =>
    d.planoMestre?.etapa
      ? [
          {
            etapaChave: d.planoMestre.etapa.chave,
            encerrada: d.encerrada,
            encerradaEm: encerradaEm.get(d.id) ?? null,
          },
        ]
      : [],
  )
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
  etapa: Pick<LinhaDaEtapa, 'id' | 'detalhandoDesde' | 'motivoDaParada'> & {
    planoMestre: { id: string; estado: string } | null
  },
  agora: Date,
): Promise<void> {
  const plano = etapa.planoMestre
  const semBase = etapa.motivoDaParada === 'base_nao_foi_ao_ar'
  // sem nenhuma demanda que ainda conte (todas encerradas sem ir ao ar, deixadas para trás agora), a etapa em
  // execução nunca chegaria ao ar: o plano aprovado sai de cena e a etapa é replanejada (Ruling 24a)
  const replanejar =
    semBase &&
    plano?.estado === 'aprovado' &&
    (await tx.demanda.count({
      where: { planoMestreId: plano.id, OR: [{ encerrada: null }, { encerrada: 'no_ar' }] },
    })) === 0
  const emExecucao = plano?.estado === 'aprovado' && !replanejar
  if (plano && !emExecucao && plano.estado !== 'cancelado') {
    await tx.revisaoDoPlanoMestre.updateMany({
      where: { planoMestreId: plano.id, estado: { in: ['invalida', 'validada', 'criticada'] } },
      data: { estado: 'substituida' },
    })
    // a linha do plano é a mesma (um plano por etapa): a aprovação anterior fica na revisão `aprovada`
    await tx.planoMestre.update({
      where: { id: plano.id },
      data: {
        estado: 'consolidando',
        rodadasSemODono: 0,
        pedidoDoDono: null,
        ultimoAvisoEm: agora,
        aprovadoPorId: null,
        aprovadoEm: null,
        revisaoAprovadaId: null,
        aprovadoAutomaticamente: false,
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
      // o dono seguiu sem a demanda encerrada (Ruling 21): as encerradas até agora deixam de contar
      ...(semBase ? { retomadaEm: agora } : {}),
    },
  })
}

/**
 * Quando cada demanda encerrada sem ir ao ar se encerrou (o último evento dela: um evento depois do encerramento só
 * a faz contar de novo, nunca a esconde).
 */
export async function quandoEncerraram(
  tx: Pick<Tx, 'eventoDaDemanda'>,
  ids: readonly string[],
): Promise<Map<string, Date | null>> {
  if (ids.length === 0) return new Map()
  const ultimos = await tx.eventoDaDemanda.groupBy({
    by: ['demandaId'],
    where: { demandaId: { in: [...ids] } },
    _max: { em: true },
  })
  return new Map(ultimos.map((u) => [u.demandaId, u._max.em]))
}

/**
 * As filhas de um plano de etapa que o dono deixou para trás ao retomá-la (Ruling 21/24): encerradas sem ir ao ar
 * até `retomadaEm`. Fora de plano de etapa, ou sem retomada: nenhuma.
 */
export async function filhasDescontadas(
  tx: Pick<Tx, 'eventoDaDemanda' | 'planoMestre'>,
  planoMestreId: string,
  filhas: readonly { id: string; encerrada: string | null }[],
): Promise<Set<string>> {
  const plano = await tx.planoMestre.findUnique({
    where: { id: planoMestreId },
    select: { etapa: { select: { retomadaEm: true } } },
  })
  const retomadaEm = plano?.etapa?.retomadaEm
  if (!retomadaEm) return new Set()
  const mortas = filhas.filter((f) => f.encerrada !== null && f.encerrada !== 'no_ar')
  const quando = await quandoEncerraram(
    tx,
    mortas.map((f) => f.id),
  )
  return new Set(
    mortas.filter((f) => (quando.get(f.id) ?? retomadaEm) <= retomadaEm).map((f) => f.id),
  )
}

/** A última revisão do plano (da etapa) com os achados do crítico e as decisões já gravadas. */
async function achadosDaUltima(tx: Leitor, planoMestreId: string) {
  const revisao = await tx.revisaoDoPlanoMestre.findFirst({
    where: { planoMestreId },
    orderBy: { numero: 'desc' },
    include: { decisoes: true },
  })
  if (!revisao) return null
  const achados = achadosDaRevisao(
    revisao.critica,
    revisao.decisoes.map((d) => ({
      indice: d.indice,
      acao: d.acao as AcaoNoAchado,
      nota: d.nota,
      por: d.decididoPorId ?? '',
      em: d.decididoEm,
    })),
  )
  return { revisao, achados }
}

/** Os achados importantes ainda sem decisão do dono na última revisão do plano (o que o Retomar aceita). */
export async function importantesAbertos(
  tx: Leitor,
  planoMestreId: string,
): Promise<AchadoNaTela[]> {
  const lida = await achadosDaUltima(tx, planoMestreId)
  return (lida?.achados ?? []).filter((a) => a.classe === 'importante' && a.decisao === null)
}

export const mensagemDoRiscoAceito = (chave: string, n: number) =>
  `Você retomou a etapa ${chave} e aceitou ${n === 1 ? '1 ponto importante' : `${n} pontos importantes`} como risco.`

/**
 * Retomar depois de `importantes_sem_decisao` (Ruling 22): o dono aceita o risco. Grava `aceitar_risco` (por ele)
 * em cada importante sem decisão da última revisão do plano da etapa, como a decisão na tela da crítica, e o plano
 * fica `pronto`: a tarefa da liberação abre as filhas (`abrirEtapasAprovadas`), com a etapa de volta a `detalhando`.
 * Devolve quantos aceitou, ou `null` se o plano não está nesse ponto (então quem chama retoma do zero). Quem chama
 * já travou ideia → planos → roteiro.
 */
export async function aceitarRiscoDaEtapa(
  tx: Tx,
  etapa: Pick<LinhaDaEtapa, 'id'> & { planoMestre: { id: string; estado: string } | null },
  donoId: string,
  agora: Date,
): Promise<number | null> {
  const plano = etapa.planoMestre
  if (plano?.estado !== 'espera_o_dono') return null
  const lida = await achadosDaUltima(tx, plano.id)
  if (!lida || lida.revisao.estado !== 'criticada') return null
  const abertos = lida.achados.filter((a) => a.classe === 'importante' && a.decisao === null)
  const depois = estadoDepoisDaCritica({
    achados: lida.achados.map((a) =>
      abertos.includes(a)
        ? { ...a, decisao: { acao: 'aceitar_risco' as const, nota: null, por: donoId, em: agora } }
        : a,
    ),
    rodadasSemODono: 1,
  })
  if (depois.estado !== 'pronto') return null
  for (const a of abertos) {
    await tx.decisaoSobreAchado.create({
      data: {
        revisaoId: lida.revisao.id,
        indice: a.indice,
        gravidade: a.gravidade,
        texto: a.texto,
        acao: 'aceitar_risco',
        nota: null,
        decididoPorId: donoId,
        decididoEm: agora,
      },
    })
  }
  await tx.planoMestre.update({ where: { id: plano.id }, data: { estado: 'pronto' } })
  await tx.etapaDoRoteiro.update({
    where: { id: etapa.id },
    data: {
      estado: 'detalhando',
      detalhandoDesde: agora,
      paradaEm: null,
      motivoDaParada: null,
      tentativasDeAbrir: 0,
    },
  })
  return abertos.length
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
