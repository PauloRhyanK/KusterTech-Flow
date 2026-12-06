import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import type { RoteiroProposto } from '@/modules/estudio/contrato'
import {
  AVISO_DAS_INVALIDAS,
  AVISO_DO_BLOQUEADOR_NA_TERCEIRA,
} from '@/modules/estudio/plano-mestre'
import {
  cancelarConsolidacao,
  consolidarNaDemanda,
  pedirConsolidacao,
} from '@/modules/estudio/plano-mestre-service'
import { roteiroDaIdeiaEmAndamento, roteiroParaAprovar } from '@/modules/estudio/roteiro-queries'
import { aprovarRoteiro, etapasParaDetalhar, retomarEtapa } from '@/modules/estudio/roteiro-service'
import { consolidarIdeia } from '@/modules/estudio/service'
import { candidatasAoTurno } from '@/modules/estudio/turno'
import { vezDaIdeiaNoPlano } from '@/modules/estudio/turno-plano-mestre'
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

const chaves = vi.hoisted(() => ({
  estudioLigado: true,
  leitorRestrito: false,
  semProjetosGerenciar: false,
}))

// só o ADMIN tem `configuracoes.gerenciar` hoje (e ele tem tudo): o papel que tem essa e não `projetos.gerenciar`
// é simulado aqui (I4)
vi.mock('@/lib/auth/autorizar', async (original) => {
  const real = await original<typeof import('@/lib/auth/autorizar')>()
  const autorizar: typeof real.autorizar = (s, acao, escopo) =>
    chaves.semProjetosGerenciar && acao === 'projetos.gerenciar'
      ? false
      : real.autorizar(s, acao, escopo)
  return {
    ...real,
    autorizar,
    exigirPermissao: (
      s: Parameters<typeof real.exigirPermissao>[0],
      acao: Parameters<typeof real.exigirPermissao>[1],
      escopo?: Parameters<typeof real.exigirPermissao>[2],
    ) => {
      if (!autorizar(s, acao, escopo)) throw new real.ErroDeAutorizacao(acao, escopo)
    },
  }
})

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio'
        ? chaves.estudioLigado
        : id === 'fabrica-operacao'
          ? true
          : real.moduloAtivo(id),
  }
})

vi.mock('@/modules/conhecimento/leitor', async (original) => {
  const real = await original<typeof import('@/modules/conhecimento/leitor')>()
  return {
    ...real,
    escopoDoLeitor: (...args: Parameters<typeof real.escopoDoLeitor>) =>
      chaves.leitorRestrito
        ? Promise.resolve({ global: false as const, clientes: [], projetos: [] })
        : real.escopoDoLeitor(...args),
  }
})

let a: Ambiente

beforeEach(async () => {
  chaves.estudioLigado = true
  chaves.leitorRestrito = false
  chaves.semProjetosGerenciar = false
  a = await prepararAmbiente('admin-roteiro@local.test')
  await db.usuarioPapel.create({ data: { usuarioId: a.admin.usuarioId, papel: 'ADMIN' } })
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date = AGORA): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio')
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const responder = (t: TarefaParaWorker, saida: unknown, agora: Date = AGORA) =>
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

async function anexarPacote(ideiaId: string): Promise<string> {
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
  return pacote.id
}

async function ideiaConsolidando() {
  const ideiaId = await ideiaEmConversa(a)
  await anexarPacote(ideiaId)
  const { planoMestreId } = await pedirConsolidacao(
    a.admin,
    ideiaId,
    { projetoId: null, repositorioId: a.repositorioId, temTela: false, telas: [] },
    min(-1),
  )
  return { ideiaId, planoMestreId }
}

const etapa = (chave: string, titulo: string, materiais: string[], dependeDe: string[] = []) => ({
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

/** Roteiro que esquece o segundo marco: nem etapa, nem arquivos fora. */
const SEM_O_M2: RoteiroProposto = {
  ...ROTEIRO,
  etapas: [
    etapa('e1', 'Base da agenda', ['README.md', 'marcos/m1-agenda.md']),
    etapa('e2', 'Painel da recepção', [], ['e1']),
  ],
}

const APROVADO = {
  veredito: 'aprovado',
  resumo: 'Divisão boa.',
  achados: [{ gravidade: 'baixa', texto: 'Novo: Nomear melhor a e2.' }],
}
const BLOQUEADOR = {
  veredito: 'ajustar',
  resumo: '',
  achados: [{ gravidade: 'alta', texto: 'Novo: A e1 passa de 8 demandas. Divida em duas.' }],
}

async function consolidar(saida: unknown, agora: Date) {
  const t = await pedir(agora)
  expect(t?.finalidade).toBe('consolidar')
  expect(await responder(t!, saida, agora)).toBe('aplicado')
  return t!
}

async function criticar(saida: unknown, agora: Date) {
  const t = await pedir(agora)
  expect(t?.finalidade).toBe('criticar_plano')
  expect(await responder(t!, saida, agora)).toBe('aplicado')
  return t!
}

/** Os turnos do plano: sem eles, a ideia só conversa (a fala do dono ainda não lida). */
const PLANO = ['consolidar', 'criticar_plano']

const roteiroDa = (ideiaId: string) =>
  db.roteiro.findUniqueOrThrow({
    where: { ideiaId },
    include: { revisoes: { orderBy: { numero: 'asc' } } },
  })

const mensagensDoSistema = async (ideiaId: string) =>
  (
    await db.mensagemDaIdeia.findMany({
      where: { ideiaId, autor: 'sistema' },
      orderBy: { seq: 'asc' },
    })
  ).map((m) => m.texto)

describe('consolidar devolve roteiro', () => {
  test('consolidar com resposta roteiro cria Roteiro + revisão 1 em criticando', async () => {
    const { ideiaId } = await ideiaConsolidando()
    const t = await consolidar(ROTEIRO, AGORA)
    expect(t.consolidacao!.pacotes[0]!.indice!.map((e) => e.caminho).sort()).toEqual(
      [...ARQUIVOS].sort(),
    )

    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.estado).toBe('criticando')
    expect(roteiro.revisoes).toHaveLength(1)
    expect(roteiro.revisoes[0]).toMatchObject({ numero: 1, estado: 'validada', critica: null })
    expect(roteiro.revisoes[0]!.conteudo).toMatchObject({ tipo: 'roteiro', resumo: ROTEIRO.resumo })
    // o plano mestre da ideia não ganha revisão: o roteiro vale no lugar dele
    expect(await db.revisaoDoPlanoMestre.count()).toBe(0)
    expect(await mensagensDoSistema(ideiaId)).toContain(
      'Montei o roteiro (versão 1): 2 etapas. O crítico vai conferir.',
    )

    // a vez seguinte é do crítico, com o roteiro e o índice do pacote; a cobertura do turno fica gravada
    const c = await pedir(min(1))
    expect(c?.finalidade).toBe('criticar_plano')
    const p = c!.criticaDoPlano!
    expect(p.plano).toBeNull()
    expect(p.roteiro).toMatchObject({ numero: 1, conteudo: { tipo: 'roteiro' } })
    expect(p.pacotes[0]!.indice!.map((e) => e.caminho).sort()).toEqual([...ARQUIVOS].sort())
    expect(p.rodada).toBe(1)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: c!.execucaoId } })
    expect(turno.revisaoId).toBe(roteiro.revisoes[0]!.id)
    expect(turno.cobertura).not.toBeNull()
  })

  test('roteiro que deixa arquivo sem etapa volta ao consolidar com o problema', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(SEM_O_M2, AGORA)
    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.estado).toBe('consolidando')
    expect(roteiro.revisoes[0]!.estado).toBe('invalida')
    const problemas = roteiro.revisoes[0]!.problemas as string[]
    expect(problemas.some((p) => /sem etapa/.test(p) && p.includes('marcos/m2-recepcao.md'))).toBe(
      true,
    )

    // o consolidar refaz com a versão anterior e os problemas
    const t = await pedir(min(1))
    expect(t?.finalidade).toBe('consolidar')
    expect(t!.consolidacao!.motivo).toBe('plano_invalido')
    expect(t!.consolidacao!.revisao).toMatchObject({
      numero: 1,
      conteudo: { tipo: 'roteiro' },
      problemas,
    })
    expect(await responder(t!, ROTEIRO, min(1))).toBe('aplicado')
    const depois = await roteiroDa(ideiaId)
    expect(depois.estado).toBe('criticando')
    expect(depois.revisoes.map((r) => r.estado)).toEqual(['substituida', 'validada'])
  })

  test('três roteiros inválidos seguidos avisam o dono e o roteiro espera por ele', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(SEM_O_M2, AGORA)
    await consolidar(SEM_O_M2, min(1))
    await consolidar(SEM_O_M2, min(2))
    expect((await pedir(min(3)))?.finalidade ?? null).toBe(null)
    expect((await roteiroDa(ideiaId)).estado).toBe('aguardando_dono')
    expect(await mensagensDoSistema(ideiaId)).toContain(AVISO_DAS_INVALIDAS)
    expect(PLANO).not.toContain((await pedir(min(4)))?.finalidade)
  })

  test('crítico aprova → aguardando_dono', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await criticar(APROVADO, min(1))
    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.estado).toBe('aguardando_dono')
    expect(roteiro.rodadasSemODono).toBe(1)
    expect(roteiro.revisoes[0]!.estado).toBe('criticada')
    expect(roteiro.revisoes[0]!.critica).toMatchObject({ veredito: 'aprovado' })
    // nada sozinho até o dono aprovar
    expect(PLANO).not.toContain((await pedir(min(2)))?.finalidade)
  })

  test('3 rodadas sem aprovar → aguardando_dono com os achados', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await criticar(BLOQUEADOR, min(1))
    expect((await roteiroDa(ideiaId)).estado).toBe('consolidando')

    const refaz = await pedir(min(2))
    expect(refaz?.consolidacao?.motivo).toBe('ajuste_do_critico')
    expect(refaz!.consolidacao!.revisao!.critica).toMatchObject({ veredito: 'ajustar' })
    expect(await responder(refaz!, ROTEIRO, min(2))).toBe('aplicado')
    const c2 = await criticar(BLOQUEADOR, min(3))
    expect(c2.criticaDoPlano!.rodada).toBe(2)
    expect(c2.criticaDoPlano!.historico.at(-1)?.critica).toMatchObject({ veredito: 'ajustar' })
    await consolidar(ROTEIRO, min(4))
    await criticar(BLOQUEADOR, min(5))

    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.estado).toBe('aguardando_dono')
    expect(roteiro.rodadasSemODono).toBe(3)
    expect(roteiro.revisoes.at(-1)!.critica).toMatchObject({
      achados: [{ gravidade: 'alta', texto: BLOQUEADOR.achados[0]!.texto }],
    })
    expect(await mensagensDoSistema(ideiaId)).toContain(AVISO_DO_BLOQUEADOR_NA_TERCEIRA)
    expect(PLANO).not.toContain((await pedir(min(6)))?.finalidade)
  })

  test('roteiro no crítico faz a ideia ter a vez mesmo com o plano parado', async () => {
    const { ideiaId, planoMestreId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    // a fala do dono já foi lida e o plano da ideia não está em consolidação: só o roteiro acorda a ideia
    const maior = await db.mensagemDaIdeia.aggregate({ where: { ideiaId }, _max: { seq: true } })
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId,
        finalidade: 'conversar',
        ateSeq: maior._max.seq,
        falhou: false,
        iniciadoEm: min(-5),
        encerradoEm: min(-4),
        resultado: { tipo: 'turno', continuar: false },
      },
    })
    await db.planoMestre.update({
      where: { id: planoMestreId },
      data: { estado: 'espera_o_dono' },
    })
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).toContain(ideiaId)
    expect((await pedir(min(1)))?.finalidade).toBe('criticar_plano')
  })
})

const PLANO_MESTRE = (repositorioId: string) => ({
  tipo: 'plano_mestre',
  resumo: 'Cabe em duas demandas.',
  demandas: [
    {
      chave: 'd1',
      titulo: 'Agenda',
      objetivo: 'Agenda online.',
      criterios: ['Horário marcado some da lista.'],
      dependeDe: [],
      telas: [],
      repositorioId,
      aguarda: [],
      toca: { dados: 'escrita', autorizacao: false, dependencias: false, infra: false },
      foraDoEscopo: [],
    },
    {
      chave: 'd2',
      titulo: 'Painel da recepção',
      objetivo: 'Painel.',
      criterios: ['Recepção vê os horários do dia.'],
      dependeDe: ['d1'],
      telas: [],
      repositorioId,
      aguarda: [],
      toca: { dados: 'so_leitura', autorizacao: false, dependencias: false, infra: false },
      foraDoEscopo: [],
    },
  ],
})

describe('roteiro aberto sai de cena', () => {
  test('cancelar a consolidação cancela o roteiro em crítica; pedir de novo começa do zero', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await cancelarConsolidacao(a.admin, ideiaId, min(1))
    expect((await roteiroDa(ideiaId)).estado).toBe('cancelado')

    await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: false, telas: [] },
      min(2),
    )
    const t = await pedir(min(3))
    expect(t?.finalidade).toBe('consolidar')
    expect(t!.consolidacao!.motivo).toBe('inicio')
    expect(t!.consolidacao!.revisao).toBeNull()
  })

  test('cancelar a consolidação cancela também o roteiro que espera o dono', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await criticar(APROVADO, min(1))
    expect((await roteiroDa(ideiaId)).estado).toBe('aguardando_dono')
    await cancelarConsolidacao(a.admin, ideiaId, min(2))
    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.estado).toBe('cancelado')
    expect(roteiro.revisoes.map((r) => r.estado)).toEqual(['substituida'])
  })

  test('plano_mestre com o roteiro esperando o dono cancela o roteiro (nunca dois esperando o dono)', async () => {
    const { ideiaId, planoMestreId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await criticar(APROVADO, min(1))
    await db.planoMestre.update({
      where: { id: planoMestreId },
      data: { pedidoDoDono: 'Cabe em duas demandas, sem etapas.' },
    })
    const t = await pedir(min(2))
    expect(t?.consolidacao?.motivo).toBe('pedido_do_dono')
    expect(await responder(t!, PLANO_MESTRE(a.repositorioId), min(2))).toBe('aplicado')
    expect((await roteiroDa(ideiaId)).estado).toBe('cancelado')
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'em_critica',
    )
  })

  test('o pedido do dono feito com o roteiro em crítica vai ao próximo turno do roteiro', async () => {
    const { ideiaId, planoMestreId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await db.planoMestre.update({
      where: { id: planoMestreId },
      data: { pedidoDoDono: 'Junte e1 e e2.' },
    })
    const t = await pedir(min(1))
    expect(t?.finalidade).toBe('consolidar')
    expect(t!.consolidacao!.motivo).toBe('pedido_do_dono')
    expect(t!.consolidacao!.pedidoDoDono).toBe('Junte e1 e e2.')
    expect(await responder(t!, ROTEIRO, min(1))).toBe('aplicado')
    // atendido pelo turno que o recebeu
    expect(
      (await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).pedidoDoDono,
    ).toBeNull()
    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.revisoes.at(-1)).toMatchObject({ numero: 2, motivo: 'pedido_do_dono' })
  })
})

describe('regressão: plano_mestre e uma seguem como hoje', () => {
  test('uma: plano uma_demanda, sem roteiro', async () => {
    const { ideiaId, planoMestreId } = await ideiaConsolidando()
    await consolidar({ tipo: 'uma', resumo: 'Pequeno.', criterios: ['Agenda no ar.'] }, AGORA)
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'uma_demanda',
    )
    expect(await db.roteiro.findUnique({ where: { ideiaId } })).toBeNull()
  })

  test('plano_mestre depois de um roteiro: o roteiro é cancelado e o plano vai ao crítico', async () => {
    const { ideiaId, planoMestreId } = await ideiaConsolidando()
    await consolidar(SEM_O_M2, AGORA)
    const plano = PLANO_MESTRE(a.repositorioId)
    await consolidar(plano, min(1))
    expect((await roteiroDa(ideiaId)).estado).toBe('cancelado')
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'em_critica',
    )
    const revisao = await db.revisaoDoPlanoMestre.findFirstOrThrow({ where: { planoMestreId } })
    expect(revisao.estado).toBe('validada')
    const c = await pedir(min(2))
    expect(c?.finalidade).toBe('criticar_plano')
    expect(c!.criticaDoPlano!.plano?.numero).toBe(revisao.numero)
    expect(c!.criticaDoPlano!.roteiro).toBeNull()
  })
})

describe('o dono aprova o roteiro', () => {
  async function esperandoODono(saida: RoteiroProposto = ROTEIRO) {
    const ideia = await ideiaConsolidando()
    await consolidar(saida, AGORA)
    await criticar(APROVADO, min(1))
    const roteiro = await roteiroDa(ideia.ideiaId)
    expect(roteiro.estado).toBe('aguardando_dono')
    return { ...ideia, roteiro, revisao: roteiro.revisoes.at(-1)! }
  }

  test('aprovar cria as etapas em aguardando e marca o roteiro (o gancho do detalhamento existe)', async () => {
    const { ideiaId, roteiro, revisao } = await esperandoODono()
    expect(typeof etapasParaDetalhar).toBe('function')
    await aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)

    const depois = await db.roteiro.findUniqueOrThrow({
      where: { id: roteiro.id },
      include: { etapas: { orderBy: { chave: 'asc' } } },
    })
    expect(depois).toMatchObject({ estado: 'aprovado', aprovadoPorId: a.admin.usuarioId })
    expect(depois.aprovadoEm).not.toBeNull()
    // o gancho do detalhamento (Task 12): a etapa sem dependência já passa a detalhar
    expect(depois.etapas.map((e) => [e.chave, e.estado, e.dependeDe])).toEqual([
      ['e1', 'detalhando', []],
      ['e2', 'aguardando', ['e1']],
    ])
    expect(depois.etapas[0]).toMatchObject({
      titulo: 'Base da agenda',
      materiais: ['README.md', 'marcos/m1-agenda.md'],
      criteriosDeSaida: ['Base da agenda no ar com os testes verdes.'],
    })
    expect(await mensagensDoSistema(ideiaId)).toContain('Roteiro aprovado: 2 etapas.')
  })

  test('o plano mestre da ideia deixa de pedir turno: a ideia não volta a ser candidata', async () => {
    const { ideiaId, planoMestreId, roteiro, revisao } = await esperandoODono()
    // a fala do dono já foi lida: sem o plano em crítica, nada acorda a ideia
    const maior = await db.mensagemDaIdeia.aggregate({ where: { ideiaId }, _max: { seq: true } })
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId,
        finalidade: 'conversar',
        ateSeq: maior._max.seq,
        iniciadoEm: min(2),
        encerradoEm: min(2),
        resultado: { tipo: 'turno' },
      },
    })
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'em_critica',
    )
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).toContain(ideiaId)

    await aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)

    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'cancelado',
    )
    // a ideia segue candidata só pela etapa a detalhar (Task 12); sem ela, o plano cancelado não a acorda
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).toContain(ideiaId)
    await db.etapaDoRoteiro.updateMany({
      where: { roteiroId: roteiro.id },
      data: { estado: 'parada' },
    })
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).not.toContain(ideiaId)
  })

  test('plano mestre já aprovado fica como está', async () => {
    const { planoMestreId, roteiro, revisao } = await esperandoODono()
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'aprovado' } })
    await aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'aprovado',
    )
  })

  test('segunda aprovação da mesma revisão → recusada, sem etapas duplicadas', async () => {
    const { roteiro, revisao } = await esperandoODono()
    await aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)
    await expect(aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)).rejects.toThrow(
      /esperando/i,
    )
    expect(await db.etapaDoRoteiro.count({ where: { roteiroId: roteiro.id } })).toBe(2)
  })

  test('módulo do Estúdio desligado → recusado', async () => {
    const { roteiro, revisao } = await esperandoODono()
    chaves.estudioLigado = false
    await expect(aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)).rejects.toThrow(
      'Ideia não encontrada.',
    )
    expect(await db.etapaDoRoteiro.count()).toBe(0)
  })

  test('ideia fora do escopo do leitor → recusado', async () => {
    const { roteiro, revisao } = await esperandoODono()
    chaves.leitorRestrito = true
    await expect(aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)).rejects.toThrow(
      'Ideia não encontrada.',
    )
    expect(await db.etapaDoRoteiro.count()).toBe(0)
    expect((await db.roteiro.findUniqueOrThrow({ where: { id: roteiro.id } })).estado).toBe(
      'aguardando_dono',
    )
  })

  test('versão antiga → recusado, sem etapas', async () => {
    const { ideiaId, roteiro, revisao } = await esperandoODono()
    await db.revisaoDoRoteiro.create({
      data: {
        roteiroId: roteiro.id,
        numero: revisao.numero + 1,
        conteudo: revisao.conteudo as object,
        estado: 'criticada',
        rodada: 2,
        motivo: 'pedido_do_dono',
        modeloPlanejador: 'opus',
        criadaEm: min(3),
      },
    })
    await expect(aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)).rejects.toThrow(
      /versão/i,
    )
    expect(await db.etapaDoRoteiro.count({ where: { roteiroId: roteiro.id } })).toBe(0)
    expect((await roteiroDa(ideiaId)).estado).toBe('aguardando_dono')
  })

  test('última versão inválida (3 inválidas) → recusado', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(SEM_O_M2, AGORA)
    await consolidar(SEM_O_M2, min(1))
    await consolidar(SEM_O_M2, min(2))
    // a vez seguinte avisa o dono e deixa o roteiro esperando por ele
    await pedir(min(3))
    const roteiro = await roteiroDa(ideiaId)
    expect(roteiro.estado).toBe('aguardando_dono')
    const ultima = roteiro.revisoes.at(-1)!
    expect(ultima.estado).toBe('invalida')
    await expect(aprovarRoteiro(a.admin.usuarioId, roteiro.id, ultima.id)).rejects.toThrow(
      /problemas|inválid/i,
    )
    expect(await db.etapaDoRoteiro.count({ where: { roteiroId: roteiro.id } })).toBe(0)
    expect((await roteiroDa(ideiaId)).estado).toBe('aguardando_dono')
  })

  test('roteiro fora de aguardando_dono → recusado', async () => {
    const { ideiaId } = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    const roteiro = await roteiroDa(ideiaId)
    await expect(
      aprovarRoteiro(a.admin.usuarioId, roteiro.id, roteiro.revisoes[0]!.id),
    ).rejects.toThrow()
    expect(await db.etapaDoRoteiro.count()).toBe(0)
  })

  test('sem permissão → recusado', async () => {
    const { roteiro, revisao } = await esperandoODono()
    const comum = await db.usuario.create({
      data: { email: 'sem-permissao@local.test', nome: 'Sem', senhaHash: 'x' },
    })
    await expect(aprovarRoteiro(comum.id, roteiro.id, revisao.id)).rejects.toThrow()
    expect((await db.roteiro.findUniqueOrThrow({ where: { id: roteiro.id } })).estado).toBe(
      'aguardando_dono',
    )
    expect(await db.etapaDoRoteiro.count()).toBe(0)
  })

  test('sem projetos.gerenciar → recusado, e a tela não oferece aprovar (I4)', async () => {
    const { ideiaId, roteiro, revisao } = await esperandoODono()
    chaves.semProjetosGerenciar = true
    await expect(aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)).rejects.toThrow(
      /projetos\.gerenciar/,
    )
    expect(await db.etapaDoRoteiro.count()).toBe(0)
    const tela = await roteiroParaAprovar(a.admin, ideiaId)
    expect(tela?.pode).toEqual({ ok: false, motivo: 'Só quem administra o Flow aprova o roteiro.' })
    chaves.semProjetosGerenciar = false
    expect((await roteiroParaAprovar(a.admin, ideiaId))?.pode).toEqual({ ok: true })
  })

  test('sem projetos.gerenciar não retoma a etapa parada (I4)', async () => {
    const { roteiro, revisao } = await esperandoODono()
    await aprovarRoteiro(a.admin.usuarioId, roteiro.id, revisao.id)
    const e1 = await db.etapaDoRoteiro.findFirstOrThrow({
      where: { roteiroId: roteiro.id, chave: 'e1' },
    })
    await db.etapaDoRoteiro.update({
      where: { id: e1.id },
      data: { estado: 'parada', motivoDaParada: 'tela_nova', paradaEm: min(3) },
    })
    chaves.semProjetosGerenciar = true
    await expect(retomarEtapa(a.admin.usuarioId, e1.id, min(4))).rejects.toThrow(
      /projetos\.gerenciar/,
    )
    expect((await db.etapaDoRoteiro.findUniqueOrThrow({ where: { id: e1.id } })).estado).toBe(
      'parada',
    )
  })
})

describe('roteiro aprovado: o plano da ideia não volta (C1)', () => {
  const CONSOLIDACAO = (repositorioId: string) => ({
    projetoId: null,
    repositorioId,
    temTela: false,
    telas: [],
  })

  async function aprovado() {
    const ideia = await ideiaConsolidando()
    await consolidar(ROTEIRO, AGORA)
    await criticar(APROVADO, min(1))
    const roteiro = await roteiroDa(ideia.ideiaId)
    await aprovarRoteiro(a.admin.usuarioId, roteiro.id, roteiro.revisoes.at(-1)!.id, min(2))
    // a fala do dono já foi lida: só o roteiro e o plano podem acordar a ideia
    const maior = await db.mensagemDaIdeia.aggregate({
      where: { ideiaId: ideia.ideiaId },
      _max: { seq: true },
    })
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId: ideia.ideiaId,
        finalidade: 'conversar',
        ateSeq: maior._max.seq,
        iniciadoEm: min(2),
        encerradoEm: min(2),
        resultado: { tipo: 'turno' },
      },
    })
    return { ...ideia, roteiroId: roteiro.id }
  }

  test('pedir a consolidação de novo é recusado e o plano da ideia fica cancelado', async () => {
    const { ideiaId, planoMestreId } = await aprovado()
    await expect(
      pedirConsolidacao(a.admin, ideiaId, CONSOLIDACAO(a.repositorioId), min(3)),
    ).rejects.toThrow('O roteiro desta ideia já foi aprovado: as etapas seguem por ele.')
    expect((await db.planoMestre.findUniqueOrThrow({ where: { id: planoMestreId } })).estado).toBe(
      'cancelado',
    )
    await expect(
      consolidarIdeia(a.admin, ideiaId, CONSOLIDACAO(a.repositorioId), min(3)),
    ).rejects.toThrow(/roteiro desta ideia já foi aprovado/)
    await expect(consolidarNaDemanda(a.admin, ideiaId, min(3))).rejects.toThrow(
      /roteiro desta ideia já foi aprovado/,
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
    expect(await db.demanda.count({ where: { ideiaId } })).toBe(0)
    expect(await roteiroDaIdeiaEmAndamento(a.admin, ideiaId)).toBe('aprovado')
  })

  test('o plano da ideia reaberto (o laço antigo) não é candidato nem tem a vez; concluído também', async () => {
    const { ideiaId, planoMestreId, roteiroId } = await aprovado()
    // o estado que o laço deixava: plano da ideia em `consolidando` com o roteiro aprovado
    await db.planoMestre.update({ where: { id: planoMestreId }, data: { estado: 'consolidando' } })
    await db.etapaDoRoteiro.updateMany({ where: { roteiroId }, data: { estado: 'parada' } })
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).not.toContain(ideiaId)
    expect(await db.$transaction((tx) => vezDaIdeiaNoPlano(tx, ideiaId, false, min(4)))).toBeNull()
    expect(PLANO).not.toContain((await pedir(min(4)))?.finalidade)

    await db.roteiro.update({ where: { id: roteiroId }, data: { estado: 'concluido' } })
    expect(await db.$transaction((tx) => candidatasAoTurno(tx))).not.toContain(ideiaId)
    expect(await db.$transaction((tx) => vezDaIdeiaNoPlano(tx, ideiaId, false, min(5)))).toBeNull()
    await expect(
      pedirConsolidacao(a.admin, ideiaId, CONSOLIDACAO(a.repositorioId), min(5)),
    ).rejects.toThrow(/roteiro desta ideia já foi aprovado/)
    expect(await roteiroDaIdeiaEmAndamento(a.admin, ideiaId)).toBe('concluido')
  })
})
