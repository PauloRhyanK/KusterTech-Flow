/**
 * Aprovação sozinha do plano da etapa e as paradas (pacotes grandes, spec 3.4–3.5, Task 13): o crítico aprovou o
 * plano da etapa, o Flow abre as filhas sem o dono (pela tarefa da liberação, fora da trava do planejamento);
 * cada motivo de parada deixa a etapa `parada` com um cartão no Decidir; o dono retoma. Dados fictícios.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import type { EtapaDoRoteiro, RoteiroProposto } from '@/modules/estudio/contrato'
import { obterPilha } from '@/modules/decidir/queries'
import { fecharDemandaSeNoAr } from '@/modules/demandas/partes-no-ar'
import { registrarEvento } from '@/modules/demandas/service'
import { abrirEtapasAprovadas } from '@/modules/estudio/etapa-automatica'
import { liberarDemandasDosPlanos } from '@/modules/estudio/liberacao'
import { aprovarPlanoMestre, pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { aprovarVersaoDaTela } from '@/modules/estudio/canvas-service'
import { aprovarRoteiro, retomarEtapa } from '@/modules/estudio/roteiro-service'
import { pegarTurno, receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { planoPronto } from './estudio-aprovacao-cenario'
import {
  AGORA,
  canvasCom,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  registro,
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

// um erro passageiro (não de domínio) ao abrir a demanda, nas próximas `falhas.n` chamadas
const { falhas } = vi.hoisted(() => ({ falhas: { n: 0 } }))
vi.mock('@/modules/demandas/service', async (original) => {
  const real = await original<typeof import('@/modules/demandas/service')>()
  return {
    ...real,
    abrirDemanda: (async (...args: Parameters<typeof real.abrirDemanda>) => {
      if (falhas.n > 0) {
        falhas.n--
        throw new Error('could not serialize access due to concurrent update')
      }
      return real.abrirDemanda(...args)
    }) as typeof real.abrirDemanda,
  }
})

let a: Ambiente

beforeEach(async () => {
  falhas.n = 0
  a = await prepararAmbiente('admin-etapa-automatica@local.test')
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

const responder = (
  t: { execucaoId: string; modelo?: string | null },
  saida: unknown,
  agora: Date,
) =>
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
  aguarda: string[] = [],
): EtapaDoRoteiro => ({
  chave,
  titulo,
  objetivo: `Entregar ${titulo.toLowerCase()}.`,
  materiais,
  telas: [],
  dependeDe,
  criteriosDeSaida: [`${titulo} no ar com os testes verdes.`],
  aguarda,
  foraDoEscopo: [],
})

const roteiro = (aguarda: string[] = []): RoteiroProposto => ({
  tipo: 'roteiro',
  resumo: 'O material já vem em dois marcos.',
  etapas: [
    etapa('e1', 'Base da agenda', ['README.md', 'marcos/m1-agenda.md'], [], aguarda),
    etapa('e2', 'Painel da recepção', ['marcos/m2-recepcao.md'], ['e1']),
  ],
  arquivosFora: [],
})

const APROVADO = {
  veredito: 'aprovado',
  resumo: 'Divisão boa.',
  achados: [{ gravidade: 'baixa', texto: 'Novo: Nomear melhor.' }],
}
const ALTO = {
  veredito: 'ajustar',
  resumo: '',
  achados: [{ gravidade: 'alta', texto: 'A d2 não tem como ser testada.' }],
}

type Toca = { dados: string; autorizacao: boolean; dependencias: boolean; infra: boolean }

const plano = (o: { telas?: string[]; toca?: Partial<Toca> } = {}) => ({
  tipo: 'plano_mestre',
  resumo: 'A base em duas entregas.',
  demandas: [
    {
      chave: 'd1',
      titulo: 'Horários livres',
      objetivo: 'Mostrar os horários livres.',
      criterios: ['O horário marcado some da lista na hora.'],
      dependeDe: [],
      telas: o.telas ?? [],
      repositorioId: a.repositorioId,
      aguarda: [],
      toca: {
        dados: 'migracao',
        autorizacao: false,
        dependencias: false,
        infra: false,
        ...o.toca,
      },
      foraDoEscopo: [],
    },
    {
      chave: 'd2',
      titulo: 'Marcar horário',
      objetivo: 'Paciente marca.',
      criterios: ['Paciente marca um horário pelo celular.'],
      dependeDe: ['d1'],
      telas: [],
      repositorioId: a.repositorioId,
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

const DO_ROTEIRO = ['consolidar', 'criticar_plano', 'detalhar_etapa']

/** Ideia com o roteiro de 2 etapas aprovado pelo dono (e1 livre, e2 depende de e1). */
async function roteiroAprovado(saida: RoteiroProposto = roteiro()) {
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
  const r = await db.roteiro.findUniqueOrThrow({
    where: { ideiaId },
    include: { revisoes: { orderBy: { numero: 'desc' }, take: 1 } },
  })
  await aprovarRoteiro(a.admin.usuarioId, r.id, r.revisoes[0]!.id, min(2))
  return { ideiaId, roteiroId: r.id }
}

const etapasDo = async (roteiroId: string) =>
  Object.fromEntries(
    (await db.etapaDoRoteiro.findMany({ where: { roteiroId } })).map((e) => [e.chave, e]),
  )

/** Detalha a etapa da vez com o plano e passa pelo crítico com `critica`. */
async function detalharECriticar(agora: number, critica: unknown = APROVADO, saida = plano()) {
  const t = await pedir(min(agora))
  expect(t?.finalidade).toBe('detalhar_etapa')
  expect(await responder(t!, saida, min(agora))).toBe('aplicado')
  const k = await pedir(min(agora + 1))
  expect(k?.finalidade).toBe('criticar_plano')
  expect(await responder(k!, critica, min(agora + 1))).toBe('aplicado')
}

/** Os cartões de etapa parada no Decidir. */
const cartoesDeEtapa = async (agora: Date) => {
  const pilha = await obterPilha(a.admin, agora)
  // as paradas técnicas vão ao plantão (D93), mas o cartão da etapa é o mesmo
  return [...pilha.itens, ...pilha.doPlantao].filter((i) => i.ref.tipo === 'etapa')
}

/** A etapa parou pelo motivo, com um cartão no Decidir, e nada foi aberto (nem pela tarefa da liberação). */
async function paradaComCartao(
  ideiaId: string,
  etapaId: string,
  motivo: string,
  agora: Date,
): Promise<void> {
  await abrirEtapasAprovadas(agora)
  await liberarDemandasDosPlanos(agora)
  const e = await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: etapaId } })
  expect(e).toMatchObject({ estado: 'parada', motivoDaParada: motivo })
  expect(e.paradaEm).not.toBeNull()
  const cartoes = await cartoesDeEtapa(agora)
  expect(cartoes).toHaveLength(1)
  expect(cartoes[0]!.ref).toMatchObject({
    tipo: 'etapa',
    etapaId,
    href: `/estudio/${ideiaId}`,
    motivo,
  })
  expect(cartoes[0]!.planejamento?.contexto).toBeTruthy()
  expect(await db.demanda.count({ where: { ideiaId } })).toBe(0)
}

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

/** A filha aberta chega à etapa "No ar" com a parte no ar (o resto da esteira não importa aqui). */
async function prontaParaIrAoAr(demandaId: string): Promise<void> {
  await db.demanda.update({
    where: { id: demandaId },
    data: { etapas: ETAPA_NO_AR, etapaAtual: 'no_ar' },
  })
  await db.parteDaDemanda.deleteMany({ where: { demandaId } })
  await db.parteDaDemanda.create({
    data: {
      demandaId,
      chave: 'p1',
      repositorioId: a.repositorioId,
      ordem: 1,
      dependeDe: [],
      estado: 'NO_AR',
      noArEm: min(10),
    },
  })
}

describe('aprovação sozinha do plano da etapa', () => {
  test('crítico aprova plano da etapa → filhas abertas, aprovadoPor null, aprovadoAutomaticamente true, etapa em_execucao', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await db.ideia.update({
      where: { id: ideiaId },
      data: { modeloEscolhido: 'claude:opus' },
    })
    await detalharECriticar(3)
    const { e1 } = await etapasDo(roteiroId)
    const doPlano = await db.planoMestre.findUniqueOrThrow({ where: { etapaId: e1!.id } })
    expect(doPlano.estado).toBe('pronto')

    // a tarefa da liberação (fora da trava do planejamento) abre as filhas pelo caminho da aprovação do dono
    expect(await abrirEtapasAprovadas(min(5))).toBe(1)
    const depois = await db.planoMestre.findUniqueOrThrow({
      where: { id: doPlano.id },
      include: { demandas: { orderBy: { ordemNoPlano: 'asc' } } },
    })
    expect(depois).toMatchObject({
      estado: 'aprovado',
      aprovadoPorId: null,
      aprovadoAutomaticamente: true,
      aprovadoEm: min(5),
    })
    expect(depois.revisaoAprovadaId).not.toBeNull()
    expect(depois.demandas.map((d) => [d.titulo, d.ordemNoPlano, d.liberadaEm !== null])).toEqual([
      ['Horários livres', 1, true],
      ['Marcar horário', 2, false],
    ])
    expect(depois.demandas[1]!.dependeDe).toEqual([depois.demandas[0]!.id])
    // herdam a escolha da ideia como na aprovação do dono
    expect(depois.demandas.every((d) => d.modeloEscolhido === 'claude:opus')).toBe(true)
    expect(depois.demandas.every((d) => d.ideiaId === ideiaId)).toBe(true)
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('em_execucao')
    // a ideia segue em conversa: as próximas etapas ainda detalham
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
    // o ciclo seguinte não abre de novo
    expect(await abrirEtapasAprovadas(min(6))).toBe(0)
    expect(await db.demanda.count({ where: { ideiaId } })).toBe(2)
  })

  test('uma: a etapa pequena abre uma demanda sozinha, ligada ao plano da etapa, e a ideia segue em conversa', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await canvasCom(ideiaId, [['aprovada']])
    const t = await pedir(min(3))
    const uma = { tipo: 'uma', resumo: 'É pequena.', criterios: ['A agenda abre.'] }
    expect(await responder(t!, uma, min(3))).toBe('aplicado')
    const { e1 } = await etapasDo(roteiroId)
    // a `uma` da ideia nunca a pega (consolidaria a ideia no meio do roteiro)
    expect(await liberarDemandasDosPlanos(min(4))).toMatchObject({ umas: 0 })
    expect(await abrirEtapasAprovadas(min(4))).toBe(1)
    const doPlano = await db.planoMestre.findUniqueOrThrow({
      where: { etapaId: e1!.id },
      include: { demandas: true },
    })
    expect(doPlano).toMatchObject({
      estado: 'aprovado',
      aprovadoPorId: null,
      aprovadoAutomaticamente: true,
    })
    expect(doPlano.demandas.map((d) => [d.titulo, d.ordemNoPlano, d.criteriosDoPlano])).toEqual([
      ['Base da agenda', 1, ['A agenda abre.']],
    ])
    expect(doPlano.demandas[0]!.liberadaEm).toEqual(min(4))
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('em_execucao')
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
    expect((await db.canvas.findUniqueOrThrow({ where: { ideiaId } })).projetoId).toBe(a.portal)
  })

  test('erro passageiro ao abrir: o próximo ciclo tenta de novo e zera a conta', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    const { e1 } = await etapasDo(roteiroId)
    falhas.n = 1
    expect(await abrirEtapasAprovadas(min(5))).toBe(0)
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'detalhando',
      tentativasDeAbrir: 1,
    })
    expect(await db.demanda.count({ where: { ideiaId } })).toBe(0)
    expect(await abrirEtapasAprovadas(min(6))).toBe(1)
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'em_execucao',
      tentativasDeAbrir: 0,
    })
  })

  test('três erros passageiros seguidos param a etapa', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    const { e1 } = await etapasDo(roteiroId)
    falhas.n = 3
    for (const n of [5, 6]) {
      await abrirEtapasAprovadas(min(n))
      expect((await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).estado).toBe(
        'detalhando',
      )
    }
    await abrirEtapasAprovadas(min(7))
    await paradaComCartao(ideiaId, e1!.id, 'falhas_seguidas', min(8))
  })

  test('painel mudou entre o crítico e a abertura: o plano da etapa é refeito, sem parar', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    const { e1 } = await etapasDo(roteiroId)
    await registro(ideiaId, 'Lembrete por e-mail.', 'decisao', 'aprovada')
    expect(await abrirEtapasAprovadas(min(5))).toBe(0)
    expect(await db.demanda.count({ where: { ideiaId } })).toBe(0)
    expect(await db.planoMestre.findUniqueOrThrow({ where: { etapaId: e1!.id } })).toMatchObject({
      estado: 'consolidando',
      rodadasSemODono: 0,
    })
    expect((await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).estado).toBe(
      'detalhando',
    )
    expect(await cartoesDeEtapa(min(5))).toEqual([])
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.some((m) => m.texto.includes('painel mudou'))).toBe(true)
    const t = await pedir(min(6))
    expect(t?.finalidade).toBe('detalhar_etapa')
    expect(t!.detalhamento!.etapa.chave).toBe('e1')
  })

  test('repositório que saiu para a etapa com o motivo próprio', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    const { e1 } = await etapasDo(roteiroId)
    await db.repositorioGitHub.update({
      where: { id: a.repositorioId },
      data: { removidoDaInstalacaoEm: min(4) },
    })
    expect(await abrirEtapasAprovadas(min(5))).toBe(0)
    await paradaComCartao(ideiaId, e1!.id, 'repositorio_saiu', min(5))
    expect((await cartoesDeEtapa(min(5)))[0]!.planejamento?.contexto).toBe(
      'O repositório de uma demanda da etapa não está mais disponível.',
    )
  })

  test('projeto arquivado para a etapa com o motivo próprio', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    const { e1 } = await etapasDo(roteiroId)
    await db.projeto.update({ where: { id: a.portal }, data: { arquivadoEm: min(4) } })
    expect(await abrirEtapasAprovadas(min(5))).toBe(0)
    await paradaComCartao(ideiaId, e1!.id, 'projeto_arquivado', min(5))
  })

  test('política das filhas continua parando demanda com migração/autorização/infra (revisão #381)', async () => {
    const { ideiaId } = await roteiroAprovado()
    // o plano da etapa não declarou migração na d1
    await detalharECriticar(3, APROVADO, plano({ toca: { dados: 'nenhum' } }))
    expect(await abrirEtapasAprovadas(min(5))).toBe(1)
    const d1 = await db.demanda.findFirstOrThrow({ where: { ideiaId, ordemNoPlano: 1 } })
    const t1 = await pegarTurno(a.workerId, min(6))
    expect(t1).toMatchObject({ finalidade: 'planejar' })
    expect(
      await responder(
        { execucaoId: t1!.execucaoId, modelo: 'opus' },
        {
          tipo: 'plano',
          resumo: 'Plano da agenda.',
          conteudo: {
            objetivo: 'Mostrar os horários livres.',
            entregas: ['Agenda'],
            foraDoEscopo: [],
            riscos: [],
            criterios: ['O horário marcado some da lista na hora.'],
            suposicoes: [],
            estimativa: { etapas: 1, horas: 2, cota: 'baixa' },
            triagem: { risco: 'medio' },
            reutilizacao: [],
            decisoes: [],
          },
          etapas: [
            {
              chave: 'agenda',
              tipo: 'implementacao',
              papel: 'engenheiro',
              instrucoes: 'Crie a agenda.',
              verificacao: 'pnpm test',
              repositorioId: a.repositorioId,
              arquivos: ['prisma/schema.prisma', 'prisma/migrations/**', 'src/agenda/**'],
              dependeDe: [],
              prioridade: 0,
            },
          ],
        },
        min(7),
      ),
    ).toBe('aplicado')
    const t2 = await pegarTurno(a.workerId, min(8))
    expect(t2).toMatchObject({ finalidade: 'criticar' })
    expect(
      await responder(
        { execucaoId: t2!.execucaoId, modelo: 'sonnet' },
        { veredito: 'aprovado', resumo: '', achados: [] },
        min(9),
      ),
    ).toBe('aplicado')
    const r = await db.revisaoDoPlano.findFirstOrThrow({
      where: { plano: { demandaId: d1.id } },
      orderBy: { numero: 'desc' },
    })
    // migração fora do escopo aprovado: vai ao dono, nunca pela política
    expect(r).toMatchObject({ estado: 'criticada', aprovadaPelaPolitica: false })
  })

  test('plano sem etapa continua exigindo o dono', async () => {
    const p = await planoPronto(a)
    expect(await abrirEtapasAprovadas(min(0))).toBe(0)
    await liberarDemandasDosPlanos(min(0))
    expect(await db.demanda.count({ where: { ideiaId: p.ideiaId } })).toBe(0)
    expect(
      (await db.planoMestre.findUniqueOrThrow({ where: { id: p.planoMestreId } })).estado,
    ).toBe('pronto')
    const { demandas } = await aprovarPlanoMestre(
      a.admin,
      p.ideiaId,
      { revisaoId: p.revisaoId, hash: p.hash },
      min(1),
    )
    expect(demandas).toHaveLength(4)
    expect(
      await db.planoMestre.findUniqueOrThrow({ where: { id: p.planoMestreId } }),
    ).toMatchObject({
      estado: 'aprovado',
      aprovadoPorId: a.admin.usuarioId,
      aprovadoAutomaticamente: false,
    })
    expect((await db.ideia.findUniqueOrThrow({ where: { id: p.ideiaId } })).estado).toBe(
      'consolidada',
    )
  })

  test('última demanda da etapa no_ar → etapa no_ar e próxima detalha', async () => {
    const { roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    await abrirEtapasAprovadas(min(5))
    const { e1 } = await etapasDo(roteiroId)
    const filhas = await db.demanda.findMany({
      where: { planoMestre: { etapaId: e1!.id } },
      orderBy: { ordemNoPlano: 'asc' },
    })
    expect(filhas).toHaveLength(2)
    for (const f of filhas) await prontaParaIrAoAr(f.id)
    expect(await db.$transaction((tx) => fecharDemandaSeNoAr(tx, filhas[0]!.id, min(10)))).toBe(
      true,
    )
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('em_execucao')
    expect(await db.$transaction((tx) => fecharDemandaSeNoAr(tx, filhas[1]!.id, min(11)))).toBe(
      true,
    )
    const depois = await etapasDo(roteiroId)
    expect(depois.e1!.estado).toBe('no_ar')
    expect(depois.e2!.estado).toBe('detalhando')
    const t = await pedir(min(12))
    expect(t?.finalidade).toBe('detalhar_etapa')
    expect(t!.detalhamento!.etapa.chave).toBe('e2')
  })
})

describe('paradas da etapa (spec 3.5)', () => {
  test('critico_esgotado: o crítico não aprovou em 3 rodadas', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3, ALTO)
    await detalharECriticar(5, ALTO)
    await detalharECriticar(7, ALTO)
    const { e1 } = await etapasDo(roteiroId)
    await paradaComCartao(ideiaId, e1!.id, 'critico_esgotado', min(9))
    expect((await db.planoMestre.findUniqueOrThrow({ where: { etapaId: e1!.id } })).estado).toBe(
      'espera_o_dono',
    )
    expect(DO_ROTEIRO).not.toContain((await pedir(min(10)))?.finalidade)
  })

  test('importantes_sem_decisao: o crítico deixou um importante na 1ª rodada', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3, {
      veredito: 'aprovado',
      resumo: '',
      achados: [{ gravidade: 'media', texto: 'Sem índice por data; pode ficar lento.' }],
    })
    const { e1 } = await etapasDo(roteiroId)
    await paradaComCartao(ideiaId, e1!.id, 'importantes_sem_decisao', min(5))
    expect((await cartoesDeEtapa(min(5)))[0]!.planejamento?.contexto).not.toMatch(/três rodadas/)
  })

  test('pendencia_bloqueante: pendência que bloqueia no aguarda da etapa', async () => {
    const { ideiaId, roteiroId } = await roteiroComPendencia()
    const { e1 } = await etapasDo(roteiroId)
    expect(DO_ROTEIRO).not.toContain((await pedir(min(3)))?.finalidade)
    await paradaComCartao(ideiaId, e1!.id, 'pendencia_bloqueante', min(4))
  })

  test('tela_nova: o plano da etapa usa uma tela ainda não aprovada', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const [tela] = await canvasCom(ideiaId, [['proposta']])
    const t = await pedir(min(3))
    expect(t?.finalidade).toBe('detalhar_etapa')
    expect(await responder(t!, plano({ telas: [tela!.telaId] }), min(3))).toBe('aplicado')
    const { e1 } = await etapasDo(roteiroId)
    await paradaComCartao(ideiaId, e1!.id, 'tela_nova', min(4))
    expect(DO_ROTEIRO).not.toContain((await pedir(min(5)))?.finalidade)
  })

  test('tela_nova: aprovada a tela, a etapa volta a detalhar sozinha e o plano já pode usá-la', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const [tela] = await canvasCom(ideiaId, [['proposta']])
    const t = await pedir(min(3))
    expect(await responder(t!, plano({ telas: [tela!.telaId] }), min(3))).toBe('aplicado')
    const { e1 } = await etapasDo(roteiroId)
    await paradaComCartao(ideiaId, e1!.id, 'tela_nova', min(4))

    await aprovarVersaoDaTela(a.admin, tela!.versoes[0]!, min(5))
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'detalhando',
      motivoDaParada: null,
      paradaEm: null,
      detalhandoDesde: min(5),
      tentativasDeAbrir: 0,
    })
    expect(await cartoesDeEtapa(min(5))).toEqual([])
    expect(await db.planoMestre.findUniqueOrThrow({ where: { etapaId: e1!.id } })).toMatchObject({
      estado: 'consolidando',
      rodadasSemODono: 0,
      telas: [tela!.telaId],
    })
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.some((m) => m.texto.includes('voltou a detalhar'))).toBe(true)
    // o detalhamento segue: o mesmo plano agora é válido e vai ao crítico
    const t2 = await pedir(min(6))
    expect(t2?.finalidade).toBe('detalhar_etapa')
    expect(await responder(t2!, plano({ telas: [tela!.telaId] }), min(6))).toBe('aplicado')
    expect((await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).estado).toBe(
      'detalhando',
    )
    expect((await pedir(min(7)))?.finalidade).toBe('criticar_plano')
  })

  test('aprovar uma tela não retoma a etapa parada por outro motivo', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const [tela] = await canvasCom(ideiaId, [['proposta']])
    const { e1 } = await etapasDo(roteiroId)
    await db.etapaDoRoteiro.update({
      where: { id: e1!.id },
      data: { estado: 'parada', motivoDaParada: 'critico_esgotado', paradaEm: min(3) },
    })
    await aprovarVersaoDaTela(a.admin, tela!.versoes[0]!, min(4))
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'parada',
      motivoDaParada: 'critico_esgotado',
    })
    expect(await cartoesDeEtapa(min(4))).toHaveLength(1)
  })

  test('divisoes_esgotadas: retomada detalha de novo; dividir outra vez para de novo', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    for (const n of [3, 4, 5]) {
      const t = await pedir(min(n))
      expect(await responder(t!, DIVIDIR, min(n))).toBe('aplicado')
    }
    const { e5 } = await etapasDo(roteiroId)
    await paradaComCartao(ideiaId, e5!.id, 'divisoes_esgotadas', min(6))

    await retomarEtapa(a.admin.usuarioId, e5!.id, min(7))
    // a linha viva não guarda o motivo: o "não divide mais" vem da raiz (divisoes = MAX_DIVISOES)
    expect(await etapasDo(roteiroId)).toMatchObject({
      e1: { divisoes: 2 },
      e5: { estado: 'detalhando', detalhandoDesde: min(7), motivoDaParada: null, paradaEm: null },
    })
    expect(await cartoesDeEtapa(min(7))).toEqual([])
    const t = await pedir(min(8))
    expect(t!.detalhamento!.etapa).toMatchObject({ chave: 'e5', divisoesRestantes: 0 })
    expect(await responder(t!, DIVIDIR, min(8))).toBe('aplicado')
    const depois = await etapasDo(roteiroId)
    expect(Object.keys(depois).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6'])
    expect(depois.e5).toMatchObject({ estado: 'parada', motivoDaParada: 'divisoes_esgotadas' })
    expect(
      (await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })).falhou,
    ).toBe(false)
    // retomada de novo, o plano segue normalmente
    await retomarEtapa(a.admin.usuarioId, e5!.id, min(9))
    const t2 = await pedir(min(10))
    expect(t2!.detalhamento!.etapa.chave).toBe('e5')
    expect(await responder(t2!, plano(), min(10))).toBe('aplicado')
    expect((await db.planoMestre.findUniqueOrThrow({ where: { etapaId: e5!.id } })).estado).toBe(
      'em_critica',
    )
  })

  test('base_nao_foi_ao_ar: demanda da etapa encerrada sem ir ao ar para a etapa, com um cartão só', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    await abrirEtapasAprovadas(min(5))
    const { e1, e2 } = await etapasDo(roteiroId)
    const filhas = await db.demanda.findMany({
      where: { planoMestre: { etapaId: e1!.id } },
      orderBy: { ordemNoPlano: 'asc' },
    })
    // encerrada de verdade, pelo evento do domínio (descartada)
    expect((await encerrar(filhas[0]!.id, min(9))).resultado).toBe('aplicado')
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'parada',
      motivoDaParada: 'base_nao_foi_ao_ar',
    })
    // a e2 espera a base: o cartão é da e1
    expect((await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e2!.id } })).estado).toBe(
      'aguardando',
    )
    const todas = await obterPilha(a.admin, min(10))
    const pilha = [...todas.itens, ...todas.doPlantao]
    expect(pilha.filter((i) => i.ref.tipo === 'etapa').map((i) => i.ref)).toMatchObject([
      { tipo: 'etapa', etapaId: e1!.id, href: `/estudio/${ideiaId}` },
    ])
    // sem o cartão da filha segura do plano da etapa (Ruling 21: um sinal só)
    expect(pilha.filter((i) => JSON.stringify(i).includes(filhas[0]!.id))).toEqual([])
  })
})

/** Ideia com uma pendência que bloqueia, aguardada pela e1 do roteiro aprovado. */
async function roteiroComPendencia() {
  const ideiaId = await ideiaEmConversa(a)
  const pendencia = await registro(ideiaId, 'WhatsApp ou e-mail?', 'pendencia', 'aberta', true)
  await anexarPacote(ideiaId)
  await pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: a.repositorioId, temTela: false, telas: [] },
    min(-1),
  )
  const c = await pedir(AGORA)
  expect(c?.finalidade).toBe('consolidar')
  expect(await responder(c!, roteiro([pendencia]), AGORA)).toBe('aplicado')
  const k = await pedir(min(1))
  expect(k?.finalidade).toBe('criticar_plano')
  expect(await responder(k!, APROVADO, min(1))).toBe('aplicado')
  const r = await db.roteiro.findUniqueOrThrow({
    where: { ideiaId },
    include: { revisoes: { orderBy: { numero: 'desc' }, take: 1 } },
  })
  await aprovarRoteiro(a.admin.usuarioId, r.id, r.revisoes[0]!.id, min(2))
  return { ideiaId, roteiroId: r.id }
}

async function encerrar(demandaId: string, em: Date) {
  return registrarEvento({
    demandaId,
    idExterno: `teste:encerrar:${demandaId}:${em.toISOString()}`,
    evento: { tipo: 'encerrada_pelo_paulo', dados: {}, ator: 'paulo' },
    origem: 'paulo',
    em,
  })
}

describe('retomarEtapa', () => {
  test('base_nao_foi_ao_ar: Retomar segue sem a encerrada; as outras no ar → etapa no ar e a próxima detalha (Ruling 21)', async () => {
    const { roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    await abrirEtapasAprovadas(min(5))
    const { e1 } = await etapasDo(roteiroId)
    const filhas = await db.demanda.findMany({
      where: { planoMestre: { etapaId: e1!.id } },
      orderBy: { ordemNoPlano: 'asc' },
    })
    await encerrar(filhas[0]!.id, min(9))
    expect(await cartoesDeEtapa(min(9))).toHaveLength(1)

    await retomarEtapa(a.admin.usuarioId, e1!.id, min(10))
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'em_execucao',
      retomadaEm: min(10),
      motivoDaParada: null,
    })
    expect(await cartoesDeEtapa(min(10))).toEqual([])

    await prontaParaIrAoAr(filhas[1]!.id)
    expect(await db.$transaction((tx) => fecharDemandaSeNoAr(tx, filhas[1]!.id, min(11)))).toBe(
      true,
    )
    const depois = await etapasDo(roteiroId)
    expect(depois.e1!.estado).toBe('no_ar')
    expect(depois.e2!.estado).toBe('detalhando')
    expect(await cartoesDeEtapa(min(11))).toEqual([])
    const t = await pedir(min(12))
    expect(t?.finalidade).toBe('detalhar_etapa')
    expect(t!.detalhamento!.etapa.chave).toBe('e2')
  })

  test('base_nao_foi_ao_ar sem nenhuma demanda que conte: Retomar replaneja a etapa (Ruling 24a)', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    const t = await pedir(min(3))
    const uma = { tipo: 'uma', resumo: 'É pequena.', criterios: ['A agenda abre.'] }
    expect(await responder(t!, uma, min(3))).toBe('aplicado')
    expect(await abrirEtapasAprovadas(min(4))).toBe(1)
    const { e1 } = await etapasDo(roteiroId)
    const [unica] = await db.demanda.findMany({ where: { planoMestre: { etapaId: e1!.id } } })
    await encerrar(unica!.id, min(5))
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'parada',
      motivoDaParada: 'base_nao_foi_ao_ar',
    })
    expect(await cartoesDeEtapa(min(5))).toHaveLength(1)

    await retomarEtapa(a.admin.usuarioId, e1!.id, min(6))
    // nada da etapa conta mais: em vez de em_execucao (que nunca chegaria ao ar), ela é replanejada
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'detalhando',
      detalhandoDesde: min(6),
      tentativasDeAbrir: 0,
      retomadaEm: min(6),
      motivoDaParada: null,
    })
    expect(await db.planoMestre.findUniqueOrThrow({ where: { etapaId: e1!.id } })).toMatchObject({
      estado: 'consolidando',
      rodadasSemODono: 0,
      aprovadoEm: null,
      revisaoAprovadaId: null,
      aprovadoAutomaticamente: false,
    })
    expect(await cartoesDeEtapa(min(6))).toEqual([])
    const t2 = await pedir(min(7))
    expect(t2?.finalidade).toBe('detalhar_etapa')
    expect(t2!.detalhamento!.etapa.chave).toBe('e1')
    // o plano novo segue o caminho de sempre e abre demandas novas; a perdida não conta
    expect(await responder(t2!, plano(), min(7))).toBe('aplicado')
    const k = await pedir(min(8))
    expect(k?.finalidade).toBe('criticar_plano')
    expect(await responder(k!, APROVADO, min(8))).toBe('aplicado')
    expect(await abrirEtapasAprovadas(min(9))).toBe(1)
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('em_execucao')
    expect(await db.demanda.count({ where: { ideiaId, encerrada: null } })).toBe(2)
  })

  test('base_nao_foi_ao_ar com a filha 2 segura pela 1: Retomar a libera e a etapa vai ao ar com ela (Ruling 24b)', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    await abrirEtapasAprovadas(min(5))
    const { e1 } = await etapasDo(roteiroId)
    const filhas = await db.demanda.findMany({
      where: { planoMestre: { etapaId: e1!.id } },
      orderBy: { ordemNoPlano: 'asc' },
    })
    expect(filhas[1]!.liberadaEm).toBeNull()
    await encerrar(filhas[0]!.id, min(9))
    // parada, a 2 continua segura (nada libera sozinho antes do dono)
    await liberarDemandasDosPlanos(min(9))
    expect(
      (await db.demanda.findUniqueOrThrow({ where: { id: filhas[1]!.id } })).liberadaEm,
    ).toBeNull()

    await retomarEtapa(a.admin.usuarioId, e1!.id, min(10))
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('em_execucao')
    // o mesmo caminho da liberação, no ciclo seguinte: a dependência deixada para trás conta cumprida
    expect(await liberarDemandasDosPlanos(min(11))).toMatchObject({ liberadas: 1 })
    const liberada = await db.demanda.findUniqueOrThrow({ where: { id: filhas[1]!.id } })
    expect(liberada.liberadaEm).toEqual(min(11))
    expect(liberada.liberacao).toMatchObject({ seguiuSem: [filhas[0]!.id] })
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.some((m) => m.texto === 'A demanda 2 foi liberada: você seguiu sem a 1.')).toBe(
      true,
    )

    await prontaParaIrAoAr(filhas[1]!.id)
    expect(await db.$transaction((tx) => fecharDemandaSeNoAr(tx, filhas[1]!.id, min(12)))).toBe(
      true,
    )
    const depois = await etapasDo(roteiroId)
    expect(depois.e1!.estado).toBe('no_ar')
    expect(depois.e2!.estado).toBe('detalhando')
  })

  test('base_nao_foi_ao_ar: uma encerrada depois da retomada para a etapa de novo', async () => {
    const { roteiroId } = await roteiroAprovado()
    await detalharECriticar(3)
    await abrirEtapasAprovadas(min(5))
    const { e1 } = await etapasDo(roteiroId)
    const filhas = await db.demanda.findMany({
      where: { planoMestre: { etapaId: e1!.id } },
      orderBy: { ordemNoPlano: 'asc' },
    })
    await encerrar(filhas[0]!.id, min(9))
    await retomarEtapa(a.admin.usuarioId, e1!.id, min(10))
    await encerrar(filhas[1]!.id, min(11))
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'parada',
      motivoDaParada: 'base_nao_foi_ao_ar',
    })
  })

  test('importantes_sem_decisao: Retomar aceita o risco dos importantes e a etapa abre sozinha (Ruling 22)', async () => {
    const { ideiaId, roteiroId } = await roteiroAprovado()
    await detalharECriticar(3, {
      veredito: 'aprovado',
      resumo: '',
      achados: [
        { gravidade: 'media', texto: 'Sem índice por data; pode ficar lento.' },
        { gravidade: 'baixa', texto: 'Nomear melhor.' },
        { gravidade: 'media', texto: 'Falta o teste da recepção.' },
      ],
    })
    const { e1 } = await etapasDo(roteiroId)
    await paradaComCartao(ideiaId, e1!.id, 'importantes_sem_decisao', min(5))
    expect((await cartoesDeEtapa(min(5)))[0]!.planejamento?.contexto).toMatch(
      /Retomar aceita 2 pontos importantes como risco\.$/,
    )

    await retomarEtapa(a.admin.usuarioId, e1!.id, min(6))
    const doPlano = await db.planoMestre.findUniqueOrThrow({
      where: { etapaId: e1!.id },
      include: {
        revisoes: { orderBy: { numero: 'desc' }, take: 1, include: { decisoes: true } },
      },
    })
    expect(doPlano.estado).toBe('pronto')
    expect(
      doPlano.revisoes[0]!.decisoes.map((d) => [
        d.indice,
        d.acao,
        d.decididoPorId,
        d.gravidade,
      ]).sort(),
    ).toEqual([
      [0, 'aceitar_risco', a.admin.usuarioId, 'media'],
      [2, 'aceitar_risco', a.admin.usuarioId, 'media'],
    ])
    expect(await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).toMatchObject({
      estado: 'detalhando',
      motivoDaParada: null,
      paradaEm: null,
    })
    expect(await cartoesDeEtapa(min(6))).toEqual([])
    const avisos = await db.mensagemDaIdeia.findMany({ where: { ideiaId, autor: 'sistema' } })
    expect(avisos.some((m) => m.texto.includes('aceitou 2 pontos importantes como risco'))).toBe(
      true,
    )
    // nenhum turno novo do plano da etapa: a tarefa da liberação abre
    expect(DO_ROTEIRO).not.toContain((await pedir(min(7)))?.finalidade)
    expect(await abrirEtapasAprovadas(min(7))).toBe(1)
    expect((await etapasDo(roteiroId)).e1!.estado).toBe('em_execucao')
    expect(await db.demanda.count({ where: { ideiaId } })).toBe(2)
  })

  test('critico_esgotado: volta a detalhar do zero, conta as falhas de novo e tira o cartão', async () => {
    const { roteiroId } = await roteiroAprovado()
    await detalharECriticar(3, ALTO)
    await detalharECriticar(5, ALTO)
    await detalharECriticar(7, ALTO)
    const { e1 } = await etapasDo(roteiroId)
    expect(await cartoesDeEtapa(min(9))).toHaveLength(1)
    await retomarEtapa(a.admin.usuarioId, e1!.id, min(10))
    const depois = await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })
    expect(depois).toMatchObject({
      estado: 'detalhando',
      motivoDaParada: null,
      paradaEm: null,
      detalhandoDesde: min(10),
    })
    const doPlano = await db.planoMestre.findUniqueOrThrow({
      where: { etapaId: e1!.id },
      include: { revisoes: true },
    })
    expect(doPlano).toMatchObject({ estado: 'consolidando', rodadasSemODono: 0 })
    expect(doPlano.revisoes.every((r) => r.estado === 'substituida')).toBe(true)
    expect(await cartoesDeEtapa(min(10))).toEqual([])
    const t = await pedir(min(11))
    expect(t?.finalidade).toBe('detalhar_etapa')
    expect(t!.detalhamento!.motivo).toBe('inicio')
    // detalha e passa pelo crítico como na primeira vez
    expect(await responder(t!, plano(), min(11))).toBe('aplicado')
    const k = await pedir(min(12))
    expect(k?.finalidade).toBe('criticar_plano')
    expect(await responder(k!, APROVADO, min(12))).toBe('aplicado')
    expect(await abrirEtapasAprovadas(min(13))).toBe(1)
  })

  test('só a etapa parada se retoma; quem não gerencia não retoma', async () => {
    const { roteiroId } = await roteiroAprovado()
    const { e1 } = await etapasDo(roteiroId)
    await expect(retomarEtapa(a.admin.usuarioId, e1!.id, min(3))).rejects.toThrow(
      'Esta etapa não está parada.',
    )
    await db.etapaDoRoteiro.update({
      where: { id: e1!.id },
      data: { estado: 'parada', motivoDaParada: 'tela_nova', paradaEm: min(3) },
    })
    const leitor = await db.usuario.create({
      data: { email: 'leitor-etapa@local.test', nome: 'Leitor', senhaHash: 'x' },
    })
    await db.usuarioPapel.create({ data: { usuarioId: leitor.id, papel: 'LEITOR' } })
    await expect(retomarEtapa(leitor.id, e1!.id, min(4))).rejects.toThrow()
    await expect(retomarEtapa(a.admin.usuarioId, randomUUID(), min(4))).rejects.toThrow(
      'Ideia não encontrada.',
    )
    expect((await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1!.id } })).estado).toBe(
      'parada',
    )
  })
})
