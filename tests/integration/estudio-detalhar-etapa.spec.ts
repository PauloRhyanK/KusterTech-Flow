import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import type { EtapaDoRoteiro, RoteiroProposto } from '@/modules/estudio/contrato'
import { pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { aprovarRoteiro, etapasParaDetalhar } from '@/modules/estudio/roteiro-service'
import { candidatasAoTurno } from '@/modules/estudio/turno'
import { fecharDemandaSeNoAr } from '@/modules/demandas/partes-no-ar'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' || id === 'fabrica-operacao' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-detalhar@local.test')
  await db.usuarioPapel.create({ data: { usuarioId: a.admin.usuarioId, papel: 'ADMIN' } })
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio')
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const responder = (t: TarefaParaWorker, saida: unknown, agora: Date) =>
  receberResultadoDoTurno(
    a.workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'opus', saida },
    },
    agora,
  )

const ARQUIVOS = ['README.md', 'marcos/m1-agenda.md', 'marcos/m2-recepcao.md']

async function anexarPacote(ideiaId: string): Promise<void> {
  const pacote = await db.pacoteDaIdeia.create({
    data: {
      ideiaId,
      titulo: 'agenda.zip',
      criadoPorId: a.admin.usuarioId,
      naoEntraram: [],
      estado: 'ativo',
    },
  })
  for (const [i, caminho] of ARQUIVOS.entries()) {
    await db.fonteDeConhecimento.create({
      data: {
        titulo: caminho,
        tipo: 'documento',
        ideiaId,
        pacoteId: pacote.id,
        caminho,
        estado: 'disponivel',
        criadaEm: min(-30 + i),
        criadaPorId: a.admin.usuarioId,
        revisoes: {
          create: {
            numero: 1,
            hash: `h-${randomUUID()}`,
            tamanho: 20,
            mime: 'text/markdown',
            caminho: null,
            fragmentos: { create: [{ ordem: 0, texto: `# ${caminho}\ntexto` }] },
          },
        },
      },
    })
  }
}

const etapa = (
  chave: string,
  titulo: string,
  materiais: string[],
  dependeDe: string[] = [],
): EtapaDoRoteiro => ({
  chave,
  titulo,
  objetivo: `Entregar ${titulo.toLowerCase()}.`,
  materiais,
  telas: [],
  dependeDe,
  criteriosDeSaida: [`${titulo} no ar com os testes verdes.`],
  aguarda: [],
  foraDoEscopo: [],
})

const ROTEIRO: RoteiroProposto = {
  tipo: 'roteiro',
  resumo: 'O material já vem em dois marcos.',
  etapas: [
    etapa('e1', 'Base da agenda', ['README.md', 'marcos/m1-agenda.md']),
    etapa('e2', 'Painel da recepção', ['marcos/m2-recepcao.md'], ['e1']),
  ],
  arquivosFora: [],
}

/** Duas etapas independentes: as duas detalham desde a aprovação. */
const INDEPENDENTES: RoteiroProposto = {
  ...ROTEIRO,
  etapas: [
    etapa('e1', 'Base da agenda', ['README.md', 'marcos/m1-agenda.md']),
    etapa('e2', 'Painel da recepção', ['marcos/m2-recepcao.md']),
  ],
}

const APROVADO = {
  veredito: 'aprovado',
  resumo: 'Divisão boa.',
  achados: [{ gravidade: 'baixa', texto: 'Novo: Nomear melhor.' }],
}

const plano = (repositorioId: string) => ({
  tipo: 'plano_mestre',
  resumo: 'A base em duas entregas.',
  demandas: [
    {
      chave: 'd1',
      titulo: 'Horários livres',
      objetivo: 'Mostrar os horários livres.',
      criterios: ['O horário marcado some da lista na hora.'],
      dependeDe: [],
      telas: [],
      repositorioId,
      aguarda: [],
      toca: { dados: 'migracao', autorizacao: false, dependencias: false, infra: false },
      foraDoEscopo: [],
    },
    {
      chave: 'd2',
      titulo: 'Marcar horário',
      objetivo: 'Paciente marca.',
      criterios: ['Paciente marca um horário pelo celular.'],
      dependeDe: ['d1'],
      telas: [],
      repositorioId,
      aguarda: [],
      toca: { dados: 'escrita', autorizacao: false, dependencias: false, infra: false },
      foraDoEscopo: [],
    },
  ],
})

const DIVIDIR = {
  tipo: 'dividir',
  motivo: 'A base tem duas partes independentes.',
  etapas: [
    etapa('e1', 'Agenda no servidor', ['marcos/m1-agenda.md']),
    etapa('e2', 'Agenda no celular', ['README.md']),
  ],
}

/** Ideia com o roteiro de 2 etapas aprovado pelo dono (e1 livre, e2 depende de e1). */
async function roteiroAprovado(saida: RoteiroProposto = ROTEIRO) {
  const ideiaId = await ideiaEmConversa(a)
  await anexarPacote(ideiaId)
  await pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: a.repositorioId, temTela: false, telas: [] },
    min(-1),
  )
  const c = await pedir(AGORA)
  expect(c?.finalidade).toBe('consolidar')
  expect(await responder(c!, saida, AGORA)).toBe('aplicado')
  const k = await pedir(min(1))
  expect(k?.finalidade).toBe('criticar_plano')
  expect(await responder(k!, APROVADO, min(1))).toBe('aplicado')
  const roteiro = await db.roteiro.findUniqueOrThrow({
    where: { ideiaId },
    include: { revisoes: { orderBy: { numero: 'desc' }, take: 1 } },
  })
  await aprovarRoteiro(a.admin.usuarioId, roteiro.id, roteiro.revisoes[0]!.id, min(2))
  return { ideiaId, roteiroId: roteiro.id }
}

const etapasDo = async (roteiroId: string) =>
  Object.fromEntries(
    (await db.etapaDoRoteiro.findMany({ where: { roteiroId } })).map((e) => [e.chave, e]),
  )

/** Os turnos do roteiro: sem eles, a ideia só conversa (a fala do dono ainda não lida). */
const DO_ROTEIRO = ['consolidar', 'criticar_plano', 'detalhar_etapa']

const mensagensDoSistema = async (ideiaId: string) =>
  (
    await db.mensagemDaIdeia.findMany({
      where: { ideiaId, autor: 'sistema' },
      orderBy: { seq: 'asc' },
    })
  ).map((m) => m.texto)

const ETAPA_NO_AR = [
  {
    chave: 'no_ar',
    nome: 'No ar',
    rotulo: 'No ar',
    marco: 'no_ar',
    quemConclui: 'flow',
    puladaSemTela: false,
    esperaEm: [],
  },
]

/** Uma demanda filha do plano da etapa, na etapa "No ar" com a parte já no ar (ou já encerrada). */
async function filha(
  planoMestreId: string,
  titulo: string,
  o: { encerrada?: string; noArEm?: Date } = {},
): Promise<string> {
  const d = await db.demanda.create({
    data: {
      projetoId: a.portal,
      repositorioId: a.repositorioId,
      titulo,
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: ETAPA_NO_AR,
      etapaAtual: 'no_ar',
      planoMestreId,
      criteriosDoPlano: [`${titulo} funciona.`],
      encerrada: o.encerrada ?? null,
      noArEm: o.noArEm ?? null,
    },
  })
  await db.parteDaDemanda.create({
    data: {
      demandaId: d.id,
      chave: 'p1',
      repositorioId: a.repositorioId,
      ordem: 1,
      dependeDe: [],
      estado: 'NO_AR',
      noArEm: min(10),
    },
  })
  return d.id
}

/** Detalha a etapa da vez com um plano mestre e o crítico aprova (o plano da etapa fica `pronto`). */
async function detalharComPlano(agora: number) {
  const t = await pedir(min(agora))
  expect(t?.finalidade).toBe('detalhar_etapa')
  expect(await responder(t!, plano(a.repositorioId), min(agora))).toBe('aplicado')
  const k = await pedir(min(agora + 1))
  expect(k?.finalidade).toBe('criticar_plano')
  expect(await responder(k!, APROVADO, min(agora + 1))).toBe('aplicado')
  return t!
}

describe('detalhar_etapa', () => {
  test('aprovar roteiro cria turno detalhar_etapa para e1', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const etapas = await etapasDo(roteiroId)
    expect(etapas.e1!.estado).toBe('detalhando')
    expect(etapas.e2!.estado).toBe('aguardando')
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).toContain(ideiaId)

    const t = await pedir(min(3))
    expect(t?.finalidade).toBe('detalhar_etapa')
    const p = t!.detalhamento!
    expect(p.etapa).toMatchObject({ chave: 'e1', titulo: 'Base da agenda' })
    expect(p.roteiro.etapas.map((e) => [e.chave, e.estado])).toEqual([
      ['e1', 'detalhando'],
      ['e2', 'aguardando'],
    ])
    expect(p.feito).toEqual([])
    expect(p.motivo).toBe('inicio')
    // os materiais da etapa vêm marcados no índice
    const indice = p.pacotes[0]!.indice!
    expect(indice.filter((e) => e.daEtapa).map((e) => e.caminho)).toEqual([
      'README.md',
      'marcos/m1-agenda.md',
    ])
    expect(p.ferramentas.liberadas).toContain('ler_material')
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.finalidade).toBe('detalhar_etapa')
    // um turno por ideia: com o detalhar em curso, nada mais da ideia
    expect(await pedir(min(3))).toBeNull()

    // plano_mestre: o plano da etapa nasce com a revisão e vai ao crítico de sempre
    expect(await responder(t!, plano(a.repositorioId), min(4))).toBe('aplicado')
    const doPlano = await db.planoMestre.findUniqueOrThrow({
      where: { etapaId: etapas.e1!.id },
      include: { revisoes: true },
    })
    expect(doPlano).toMatchObject({ estado: 'em_critica', ideiaId, titulo: 'Base da agenda' })
    expect(doPlano.revisoes.map((r) => [r.numero, r.estado])).toEqual([[1, 'validada']])
    const k = await pedir(min(5))
    expect(k?.finalidade).toBe('criticar_plano')
    expect(k!.criticaDoPlano!.plano).toMatchObject({ numero: 1 })
    expect(await responder(k!, APROVADO, min(5))).toBe('aplicado')
    // o crítico aprovou: o plano da etapa fica pronto (a aprovação sozinha é da Task 13)
    expect(
      (await db.planoMestre.findUniqueOrThrow({ where: { etapaId: etapas.e1!.id } })).estado,
    ).toBe('pronto')
    expect(DO_ROTEIRO).not.toContain((await pedir(min(6)))?.finalidade)
  })

  test('uma: o plano da etapa vira uma_demanda', async () => {
    const { roteiroId } = await roteiroAprovado()
    const t = await pedir(min(3))
    const uma = { tipo: 'uma', resumo: 'É pequena.', criterios: ['A agenda abre.'] }
    expect(await responder(t!, uma, min(3))).toBe('aplicado')
    const etapas = await etapasDo(roteiroId)
    expect(
      (await db.planoMestre.findUniqueOrThrow({ where: { etapaId: etapas.e1!.id } })).estado,
    ).toBe('uma_demanda')
  })

  test('pacote leva feito das etapas anteriores', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharComPlano(3)
    const etapas = await etapasDo(roteiroId)
    const doE1 = await db.planoMestre.findUniqueOrThrow({ where: { etapaId: etapas.e1!.id } })
    await db.planoMestre.update({ where: { id: doE1.id }, data: { estado: 'aprovado' } })
    await db.etapaDoRoteiro.update({
      where: { id: etapas.e1!.id },
      data: { estado: 'em_execucao' },
    })
    await filha(doE1.id, 'Horários livres', { encerrada: 'no_ar', noArEm: min(8) })
    const ultima = await filha(doE1.id, 'Marcar horário')
    // a última filha da e1 vai ao ar: a e1 fica no ar e a e2 passa a detalhar, na mesma transação
    expect(await db.$transaction((tx) => fecharDemandaSeNoAr(tx, ultima, min(10)))).toBe(true)
    const depois = await etapasDo(roteiroId)
    expect(depois.e1!.estado).toBe('no_ar')
    expect(depois.e2!.estado).toBe('detalhando')
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).toContain(ideiaId)

    const t = await pedir(min(11))
    expect(t?.finalidade).toBe('detalhar_etapa')
    const p = t!.detalhamento!
    expect(p.etapa.chave).toBe('e2')
    expect(p.feito).toHaveLength(1)
    expect(p.feito[0]!.etapa).toMatchObject({ chave: 'e1', titulo: 'Base da agenda' })
    expect(
      p.feito[0]!.demandas.map((d) => [d.titulo, d.criterios, d.noArEm !== null]).sort(),
    ).toEqual([
      ['Horários livres', ['Horários livres funciona.'], true],
      ['Marcar horário', ['Marcar horário funciona.'], true],
    ])
    expect(p.revisao).toBeNull()
  })

  test('demanda da etapa anterior encerrada sem ir ao ar: a anterior para, a dependente espera', async () => {
    const { roteiroId } = await roteiroAprovado()
    await detalharComPlano(3)
    const etapas = await etapasDo(roteiroId)
    const doE1 = await db.planoMestre.findUniqueOrThrow({ where: { etapaId: etapas.e1!.id } })
    await filha(doE1.id, 'Horários livres', { encerrada: 'cancelada' })
    const ultima = await filha(doE1.id, 'Marcar horário')
    await db.$transaction((tx) => fecharDemandaSeNoAr(tx, ultima, min(10)))
    const depois = await etapasDo(roteiroId)
    // a e2 espera a base: o cartão é da e1, que nunca ficaria no ar (Ruling 21, um sinal só)
    expect(depois.e2).toMatchObject({ estado: 'aguardando', motivoDaParada: null })
    expect(depois.e1).toMatchObject({ estado: 'parada', motivoDaParada: 'base_nao_foi_ao_ar' })
    expect(DO_ROTEIRO).not.toContain((await pedir(min(11)))?.finalidade)
  })

  test('dividir substitui e1 por e3/e4 e religa', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const t = await pedir(min(3))
    expect(await responder(t!, DIVIDIR, min(3))).toBe('aplicado')
    const e = await etapasDo(roteiroId)
    expect(e.e1).toMatchObject({ estado: 'substituida', divisoes: 1 })
    expect(e.e3).toMatchObject({
      estado: 'detalhando',
      titulo: 'Agenda no servidor',
      dependeDe: [],
      origemId: e.e1!.id,
    })
    expect(e.e4).toMatchObject({ estado: 'aguardando', dependeDe: ['e3'], origemId: e.e1!.id })
    expect(e.e2!.dependeDe).toEqual(['e4'])
    // aviso informativo: nada para
    const avisos = await mensagensDoSistema(ideiaId)
    expect(avisos.some((m) => m.includes('e1') && m.includes(DIVIDIR.motivo))).toBe(true)
    expect(await db.planoMestre.count({ where: { etapaId: { not: null } } })).toBe(0)

    const proximo = await pedir(min(4))
    expect(proximo?.finalidade).toBe('detalhar_etapa')
    expect(proximo!.detalhamento!.etapa.chave).toBe('e3')
  })

  test('terceira divisão para a etapa', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const t1 = await pedir(min(3))
    expect(await responder(t1!, DIVIDIR, min(3))).toBe('aplicado')
    const t2 = await pedir(min(4))
    expect(t2!.detalhamento!.etapa.chave).toBe('e3')
    expect(await responder(t2!, DIVIDIR, min(4))).toBe('aplicado')
    const t3 = await pedir(min(5))
    expect(t3!.detalhamento!.etapa.chave).toBe('e5')
    expect(await responder(t3!, DIVIDIR, min(5))).toBe('aplicado')

    const e = await etapasDo(roteiroId)
    expect(e.e1!.divisoes).toBe(2)
    expect(e.e5).toMatchObject({ estado: 'parada', motivoDaParada: 'divisoes_esgotadas' })
    expect(Object.keys(e).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6'])
    expect((await mensagensDoSistema(ideiaId)).at(-1)).toMatch(/dividi|divis/i)
    expect(DO_ROTEIRO).not.toContain((await pedir(min(6)))?.finalidade)
  })

  test('falhas contam por etapa: e1 falha 3 vezes e para, e2 ainda tem a vez', async () => {
    const { roteiroId } = await roteiroAprovado(INDEPENDENTES)
    expect(Object.values(await etapasDo(roteiroId)).map((e) => e.estado)).toEqual([
      'detalhando',
      'detalhando',
    ])
    const DIA = 24 * 60
    for (const n of [1, 2, 3]) {
      const t = await pedir(min(n * DIA))
      expect(t?.finalidade).toBe('detalhar_etapa')
      expect(t!.detalhamento!.etapa.chave).toBe('e1')
      expect(await responder(t!, { tipo: 'nada' }, min(n * DIA))).toBe('aplicado')
    }
    // a vez seguinte avisa e para a e1; a e2 segue sem herdar as falhas dela
    expect(DO_ROTEIRO).not.toContain((await pedir(min(4 * DIA)))?.finalidade)
    expect((await etapasDo(roteiroId)).e1).toMatchObject({
      estado: 'parada',
      motivoDaParada: 'falhas_seguidas',
    })
    const e2 = await pedir(min(4 * DIA + 1))
    expect(e2?.finalidade).toBe('detalhar_etapa')
    expect(e2!.detalhamento!.etapa.chave).toBe('e2')
  })

  test('feito leva só as etapas de que a etapa depende', async () => {
    const { roteiroId } = await roteiroAprovado(INDEPENDENTES)
    const etapas = await etapasDo(roteiroId)
    const doE1 = await db.planoMestre.create({
      data: {
        ideiaId: (await db.roteiro.findUniqueOrThrow({ where: { id: roteiroId } })).ideiaId,
        etapaId: etapas.e1!.id,
        estado: 'aprovado',
        projetoId: a.portal,
        titulo: 'Base da agenda',
      },
    })
    await filha(doE1.id, 'Horários livres', { encerrada: 'no_ar', noArEm: min(8) })
    await db.etapaDoRoteiro.update({ where: { id: etapas.e1!.id }, data: { estado: 'no_ar' } })
    const t = await pedir(min(9))
    expect(t!.detalhamento!.etapa.chave).toBe('e2')
    // a e1 já está no ar, mas a e2 não depende dela
    expect(t!.detalhamento!.feito).toEqual([])
  })

  test('etapasParaDetalhar fora de roteiro aprovado não faz nada', async () => {
    const { roteiroId } = await roteiroAprovado()
    await db.roteiro.update({ where: { id: roteiroId }, data: { estado: 'cancelado' } })
    await db.etapaDoRoteiro.updateMany({ where: { roteiroId }, data: { estado: 'aguardando' } })
    await db.$transaction((tx) => etapasParaDetalhar(tx, roteiroId))
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('aguardando')
  })
})
