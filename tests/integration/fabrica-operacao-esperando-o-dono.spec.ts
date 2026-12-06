import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  pegarTurno,
  receberResultadoDoTurno,
  responderNoPlanejamento,
} from '@/modules/fabrica-operacao/planejamento'
import { planejamentosEsperandoODono } from '@/modules/fabrica-operacao/queries-do-planejamento'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

// relógio real: a consulta compara a reserva do turno com o agora do servidor
let inicio: Date
const depois = (min: number) => new Date(inicio.getTime() + min * 60_000)

let admin: Sujeito
let projetoId: string
let repositorioId: string
let demandaId: string
let w1: string

beforeEach(async () => {
  await limparBanco()
  inicio = new Date()
  const usuario = await criarUsuario({
    email: 'admin-espera@local.test',
    nome: 'Admin Espera',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9102),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId,
        vinculadoEm: inicio,
        catalogadoEm: inicio,
      } as never,
    })
  ).id
  demandaId = (
    await db.demanda.create({
      data: {
        projetoId,
        repositorioId,
        titulo: 'Relatório de custos',
        nivel: 'PLANEJAR_COMIGO',
        motor: 'v2',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
  ).id
  w1 = (await criarWorker(admin, 'oficina-1')).id
})

afterAll(async () => {
  await db.$disconnect()
})

const pergunta = {
  tipo: 'pergunta',
  texto: 'Custo real ou estimado?',
  contexto: 'A assinatura é fixa.',
  opcoes: [
    { rotulo: 'Só o real', consequencia: 'Simples.', recomendada: false },
    { rotulo: 'Os dois', consequencia: 'Completo.', recomendada: true },
  ],
}

const plano = () => ({
  tipo: 'plano',
  resumo: 'Montei o plano.',
  conteudo: {
    objetivo: 'Ver o custo de cada cliente.',
    entregas: ['Página Custos'],
    foraDoEscopo: [],
    riscos: [],
    criterios: ['Um número por cliente'],
    suposicoes: [],
    estimativa: { etapas: 1, horas: 1, cota: 'baixa' },
    triagem: { risco: 'medio' },
    reutilizacao: [],
    decisoes: [],
  },
  etapas: [
    {
      chave: 'custos',
      tipo: 'implementacao',
      papel: 'engenheiro',
      instrucoes: 'Faça custos.',
      verificacao: 'pnpm test',
      repositorioId,
      arquivos: ['src/custos/**'],
      dependeDe: [],
      prioridade: 0,
    },
  ],
})

let envios = 0
async function turno(saida: unknown, min: number) {
  const t = await pegarTurno(w1, depois(min))
  await receberResultadoDoTurno(
    w1,
    {
      idExterno: `t-${++envios}`,
      turnoId: t!.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: 'opus', saida },
    },
    depois(min),
  )
}

async function ateACritica() {
  await turno(plano(), 0)
  await turno({ veredito: 'aprovado', achados: [] }, 1)
}

const identificacao = () => ({
  demandaId,
  titulo: 'Relatório de custos',
  projeto: 'Flow',
  repositorio: 'exemplo/flow',
})

describe('planejamentosEsperandoODono', () => {
  test('sem conversa, é a vez da Fábrica: nada espera', async () => {
    expect(await planejamentosEsperandoODono()).toEqual([])
  })

  test('pergunta pendente, com qualquer espera e nível', async () => {
    await turno(pergunta, 0)
    await db.demanda.update({
      where: { id: demandaId },
      data: { nivel: 'VAI_SOZINHO', espera: 'travada' },
    })
    const m = await db.mensagemDoPlanejamento.findFirstOrThrow({ where: { demandaId } })
    expect(await planejamentosEsperandoODono()).toEqual([
      {
        ...identificacao(),
        espera: {
          momento: 'pergunta',
          texto: 'Custo real ou estimado?',
          contexto: 'A assinatura é fixa.',
          opcoes: expect.arrayContaining(pergunta.opcoes),
          desde: m.criadaEm,
        },
      },
    ])
    await responderNoPlanejamento(admin, demandaId, { opcao: 'Os dois' }, depois(1))
    expect(await planejamentosEsperandoODono()).toEqual([])
  })

  test('revisão criticada espera a aprovação, contada desde a revisão', async () => {
    await ateACritica()
    const r = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(await planejamentosEsperandoODono()).toEqual([
      {
        ...identificacao(),
        espera: {
          momento: 'aprovar',
          numero: 1,
          objetivo: 'Ver o custo de cada cliente.',
          mudanca: null,
          porQue: [
            'A triagem classificou o risco como médio.',
            'O nível da demanda é “Planejar comigo”, não “Vai sozinho”.',
          ],
          desde: r.criadaEm,
        },
      },
    ])
  })

  test('o porQue vem da revisão e da crítica gravadas: achado médio e tela entram', async () => {
    await db.demanda.update({ where: { id: demandaId }, data: { temTela: true } })
    // com tela, o plano precisa de uma etapa de desenho antes do código
    const base = plano()
    await turno(
      {
        ...base,
        conteudo: {
          ...base.conteudo,
          qa: [{ rota: '/custos', conferir: 'A página mostra os custos.' }],
        },
        etapas: [
          {
            chave: 'desenho',
            tipo: 'desenho',
            papel: 'designer',
            instrucoes: 'Desenhe a página.',
            verificacao: '',
            repositorioId,
            arquivos: [],
            dependeDe: [],
            prioridade: 0,
          },
          ...base.etapas.map((e) => ({ ...e, dependeDe: ['desenho'] })),
        ],
      },
      0,
    )
    await turno(
      { veredito: 'aprovado', achados: [{ gravidade: 'media', texto: 'Falta paginação.' }] },
      1,
    )
    const [e] = await planejamentosEsperandoODono()
    expect(e!.espera.momento === 'aprovar' && e!.espera.porQue).toEqual([
      'O crítico apontou um risco médio: Falta paginação.',
      'A triagem classificou o risco como médio.',
      'A demanda tem tela.',
      'O nível da demanda é “Planejar comigo”, não “Vai sozinho”.',
    ])
  })

  test('turno em curso tira a espera; reserva vencida não conta', async () => {
    await turno(pergunta, 0)
    const t = await db.turnoDePlanejamento.create({
      data: { demandaId, finalidade: 'planejar', reservaExpiraEm: depois(60) },
    })
    expect(await planejamentosEsperandoODono()).toEqual([])
    await db.turnoDePlanejamento.update({
      where: { id: t.id },
      data: { reservaExpiraEm: depois(-60) },
    })
    expect(await planejamentosEsperandoODono()).toHaveLength(1)
  })

  test('pedido do dono que a versão não leu: nada a aprovar', async () => {
    await turno(plano(), 0)
    const critico = await pegarTurno(w1, depois(1))
    await responderNoPlanejamento(admin, demandaId, { texto: 'Inclua X.' }, depois(2))
    await receberResultadoDoTurno(
      w1,
      {
        idExterno: `t-${++envios}`,
        turnoId: critico!.execucaoId,
        geracao: 1,
        resultado: { tipo: 'turno', modelo: 'sonnet', saida: { veredito: 'aprovado' } },
      },
      depois(3),
    )
    // a última mensagem é da Fábrica e a revisão está criticada: só o pedido não lido segura
    const r = await db.revisaoDoPlano.findFirstOrThrow({ where: { plano: { demandaId } } })
    expect(r.estado).toBe('criticada')
    expect(await planejamentosEsperandoODono()).toEqual([])
  })

  test('três versões inválidas: o aviso espera o dono, com os problemas, até ele responder', async () => {
    const invalido = () => {
      const p = plano()
      p.etapas[0]!.verificacao = 'x'.repeat(1001)
      return p
    }
    for (let i = 0; i < 3; i++) await turno(invalido(), i)
    // a Fábrica decide avisar ao procurar o próximo turno
    expect(await pegarTurno(w1, depois(4))).toBeNull()
    const aviso = await db.mensagemDoPlanejamento.findFirstOrThrow({
      where: { demandaId, tipo: 'aviso' },
    })
    const [e] = await planejamentosEsperandoODono()
    expect(e).toMatchObject({
      ...identificacao(),
      espera: { momento: 'aviso', texto: aviso.texto, desde: aviso.criadaEm },
    })
    expect(e!.espera.momento === 'aviso' && e!.espera.contexto).toContain('verificacao')

    await responderNoPlanejamento(admin, demandaId, { texto: 'Encurte a verificação.' }, depois(5))
    expect(await planejamentosEsperandoODono()).toEqual([])
  })

  test('entregue, encerrada, de projeto arquivado ou do motor legado ficam de fora', async () => {
    await ateACritica()
    const fora = [
      { entregueEm: depois(2) },
      { encerrada: 'cancelada' },
      { motor: 'legado' },
    ] as const
    for (const data of fora) {
      await db.demanda.update({ where: { id: demandaId }, data })
      expect(await planejamentosEsperandoODono()).toEqual([])
      await db.demanda.update({
        where: { id: demandaId },
        data: { entregueEm: null, encerrada: null, motor: 'v2' },
      })
    }
    expect(await planejamentosEsperandoODono()).toHaveLength(1)
    await db.projeto.update({ where: { id: projetoId }, data: { arquivadoEm: depois(2) } })
    expect(await planejamentosEsperandoODono()).toEqual([])
  })
})
