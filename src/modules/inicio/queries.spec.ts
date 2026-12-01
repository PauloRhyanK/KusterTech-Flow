import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'

const { erroLog, obterRetrato, obterSinais, obterLeitura, obterPilha, obterBeszel } = vi.hoisted(
  () => ({
    obterSinais: vi.fn(),
    obterPilha: vi.fn(),
    obterBeszel: vi.fn(),
    erroLog: vi.fn(),
    obterRetrato: vi.fn(),
    obterLeitura: vi.fn(),
  }),
)

vi.mock('@/lib/log', () => ({ log: { error: erroLog, warn: vi.fn(), info: vi.fn() } }))

vi.mock('@/modules/demandas/queries', () => ({ esperasDeDemandas: vi.fn().mockResolvedValue([]) }))

vi.mock('@/modules/decidir/queries', () => ({
  obterPilha,
}))

vi.mock('@/modules/fabrica/queries', () => ({ obterRetratoMaisRecente: obterRetrato }))
vi.mock('@/modules/fabrica/escritorio/motor-novo', () => ({
  lerRetratoAtual: async (sujeito: unknown) => ({
    recebido: await obterRetrato(sujeito),
    motorNovo: null,
    sinais: obterSinais(),
  }),
}))

vi.mock('@/modules/oficina/queries', () => ({
  obterLeituraDaMaquinaLocal: obterLeitura,
  maquinaLocalConfigurada: () => 'oficina',
}))

vi.mock('@/modules/beszel/queries', () => ({ obterMaquinasNoBeszel: obterBeszel }))

vi.mock('@/lib/db', () => ({
  db: {
    homologacaoItem: { findMany: vi.fn() },
    homologacao: { count: vi.fn() },
    composicaoDePublicacao: { findMany: vi.fn() },
    divergenciaDeDeploy: { findMany: vi.fn() },
    integracaoGitHub: { findUnique: vi.fn() },
    repositorioGitHub: { findMany: vi.fn(), count: vi.fn() },
    pullRequestGitHub: { findMany: vi.fn() },
    projeto: { count: vi.fn() },
    cliente: { count: vi.fn() },
    recurso: { count: vi.fn(), findUnique: vi.fn() },
  },
}))

import { db } from '@/lib/db'
import { obterInicio } from './queries'

const ADMIN: Sujeito = { usuarioId: 'u1', papeis: [{ papel: 'ADMIN', clienteId: null }] }
const TESTADOR_A: Sujeito = { usuarioId: 'u2', papeis: [{ papel: 'TESTADOR', clienteId: 'A' }] }
const APROVADOR_GLOBAL: Sujeito = {
  usuarioId: 'u3',
  papeis: [{ papel: 'APROVADOR', clienteId: null }],
}
const AGORA = new Date('2026-11-19T12:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  obterBeszel.mockResolvedValue({ situacao: 'nao_configurado', lidaEm: null, maquinas: [] })
  obterRetrato.mockResolvedValue(null)
  obterSinais.mockReturnValue({
    sinalDosWorkers: AGORA,
    recebidoEmDoLegado: null,
    consertoEmCursoDesde: null,
  })
  obterLeitura.mockResolvedValue(null)
  obterPilha.mockResolvedValue({ itens: [], guardados: [], conversas: {} })
  vi.mocked(db.integracaoGitHub.findUnique).mockResolvedValue({ configurada: true } as never)
  vi.mocked(db.repositorioGitHub.findMany).mockResolvedValue([])
  vi.mocked(db.repositorioGitHub.count).mockResolvedValue(0)
  vi.mocked(db.pullRequestGitHub.findMany).mockResolvedValue([])
  vi.mocked(db.projeto.count).mockResolvedValue(0)
  vi.mocked(db.cliente.count).mockResolvedValue(0)
  vi.mocked(db.recurso.count).mockResolvedValue(0)
  vi.mocked(db.recurso.findUnique).mockResolvedValue(null)
})

describe('obterInicio', () => {
  it('perfil escopado não consulta retrato, oficina nem cadastro', async () => {
    vi.mocked(db.projeto.count).mockResolvedValue(2)

    const inicio = await obterInicio(TESTADOR_A, AGORA)

    expect(inicio).toMatchObject({
      escopo: 'cliente',
      fabrica: null,
      maquinas: null,
      cadastro: null,
    })
    expect(inicio.seusProjetos?.indicadores[0]).toMatchObject({
      rotulo: 'Projetos dos seus clientes',
      valor: '2',
    })
    expect(obterRetrato).not.toHaveBeenCalled()
    expect(obterLeitura).not.toHaveBeenCalled()
    expect(db.cliente.count).not.toHaveBeenCalled()
    expect(db.recurso.count).not.toHaveBeenCalled()
    expect(db.recurso.findUnique).not.toHaveBeenCalled()
    expect(db.repositorioGitHub.count).not.toHaveBeenCalled()
  })

  it('falha em "Seus projetos" não derruba o Início do perfil escopado', async () => {
    vi.mocked(db.projeto.count).mockRejectedValue(new Error('segredo-xyz'))

    const inicio = await obterInicio(TESTADOR_A, AGORA)

    expect(inicio.escopo).toBe('cliente')
    expect(inicio.seusProjetos).toBeNull()
    expect(inicio.espera).toEqual({ itens: [], total: 0, ocultos: 0, fontesComFalha: [] })
    expect(erroLog).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(erroLog.mock.calls)).not.toContain('segredo-xyz')
  })

  it('falha numa fonte simples marca só integracao', async () => {
    vi.mocked(db.integracaoGitHub.findUnique).mockRejectedValue(new Error('segredo-xyz'))

    const inicio = await obterInicio(ADMIN, AGORA)

    expect(inicio.espera.fontesComFalha).toEqual(['integracao'])
    expect(inicio.cadastro).not.toBeNull()
  })

  it('falha na leitura do retrato marca os três tipos da Fábrica e fabrica fica nula', async () => {
    obterRetrato.mockRejectedValue(new Error('segredo-xyz'))

    const inicio = await obterInicio(ADMIN, AGORA)

    expect(inicio.espera.fontesComFalha).toEqual([
      'decisao',
      'plano-pausado',
      'fabrica-sem-noticias',
    ])
    expect(inicio.fabrica).toBeNull()
  })

  it('perfil global sem permissão de Fábrica e de máquinas não lê retrato nem oficina', async () => {
    const inicio = await obterInicio(APROVADOR_GLOBAL, AGORA)

    expect(inicio.escopo).toBe('total')
    expect(obterRetrato).not.toHaveBeenCalled()
    expect(obterLeitura).not.toHaveBeenCalled()
    expect(db.recurso.findUnique).not.toHaveBeenCalled()
    expect(inicio).toMatchObject({ fabrica: null, maquinas: null })
    expect(obterBeszel).not.toHaveBeenCalled()
  })

  it('com homologacao congelada, db.homologacaoItem não é consultado', async () => {
    await obterInicio(ADMIN, AGORA)
    await obterInicio(TESTADOR_A, AGORA)

    expect(db.homologacaoItem.findMany).not.toHaveBeenCalled()
    expect(db.homologacao.count).not.toHaveBeenCalled()
    expect(db.composicaoDePublicacao.findMany).not.toHaveBeenCalled()
    expect(db.divergenciaDeDeploy.findMany).not.toHaveBeenCalled()
  })

  it('falha na leitura da oficina marca só aviso-da-oficina', async () => {
    obterLeitura.mockRejectedValue(new Error('segredo-xyz'))

    const inicio = await obterInicio(ADMIN, AGORA)

    expect(inicio.espera.fontesComFalha).toEqual(['aviso-da-oficina'])
    expect(inicio.maquinas?.oficina).toBeNull()
    expect(inicio.cadastro).toEqual({ clientes: 0, projetos: 0, repositorios: 0, maquinas: 0 })
    expect(erroLog).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(erroLog.mock.calls)).not.toContain('segredo-xyz')
  })

  it('Beszel fora não entra em Espera você e vira falha só no quadro Máquinas', async () => {
    obterBeszel.mockRejectedValue(new Error('segredo-xyz'))

    const inicio = await obterInicio(ADMIN, AGORA)

    expect(inicio.espera.fontesComFalha).toEqual([])
    expect(inicio.maquinas?.beszel).toBe('falha')
    expect(JSON.stringify(erroLog.mock.calls)).not.toContain('segredo-xyz')
  })

  it('admin sem retrato: fabrica nula e nenhuma espera; com retrato, os planos em curso e o nome do projeto', async () => {
    const vazio = await obterInicio(ADMIN, AGORA)
    expect(vazio.fabrica).toBeNull()
    expect(vazio.espera).toEqual({ itens: [], total: 0, ocultos: 0, fontesComFalha: [] })

    obterRetrato.mockResolvedValue({
      retrato: {
        versao: 1,
        geradoEm: '2026-11-19T11:59:00Z',
        vagas: {
          efetivas: 2,
          configuradas: 3,
          ocupadas: 1,
          ramMinimaMb: 2048,
          memDisponivelMb: 5120,
          oomEm: null,
        },
        drenagem: null,
        warren: { preparo: null, em: null },
        planos: [
          {
            id: 'p1',
            repo: 'o/portal',
            feature: 'telas',
            estado: 'ativo',
            entrouEm: '2026-11-19T10:00:00Z',
            faseAtual: null,
            fases: [],
            pausado: null,
            decisoes: [{ titulo: 'Decidir', url: 'https://github.com/o/portal/issues/1' }],
            orquestradorAtivo: true,
          },
        ],
        avisos: [],
      },
      geradoEm: new Date('2026-11-19T11:59:00Z'),
      recebidoEm: new Date('2026-11-19T11:59:00Z'),
    })
    // Só a busca dos nomes filtra por nomeCompleto; a de integração não recebe repositórios.
    vi.mocked(db.repositorioGitHub.findMany).mockImplementation(((args: {
      where: { nomeCompleto?: unknown }
    }) =>
      Promise.resolve(
        args.where.nomeCompleto ? [{ nomeCompleto: 'o/portal', projeto: { nome: 'Portal' } }] : [],
      )) as never)

    // Com o Decidir ativo a decisão da Fábrica vira o item único da pilha.
    obterPilha.mockResolvedValue({
      itens: [
        { chave: 'issue:x', ref: { tipo: 'issue', url: 'https://github.com/o/portal/issues/1' } },
      ],
      guardados: [],
      conversas: {},
    })
    const comRetrato = await obterInicio(ADMIN, AGORA)
    expect(comRetrato.fabrica).toMatchObject({
      planos: [{ id: 'p1', nomeDoProjeto: 'Portal' }],
    })
    expect(comRetrato.espera.itens).toEqual([
      expect.objectContaining({ tipo: 'decidir', titulo: '1 item espera sua resposta' }),
    ])
  })
})

describe('obterInicio: semNoticias', () => {
  const HA_47_MIN = new Date(AGORA.getTime() - 47 * 60_000)

  beforeEach(() => {
    obterSinais.mockReturnValue({
      sinalDosWorkers: HA_47_MIN,
      recebidoEmDoLegado: null,
      consertoEmCursoDesde: null,
    })
  })

  it('com a Fábrica em dia, é nulo', async () => {
    obterSinais.mockReturnValue({
      sinalDosWorkers: AGORA,
      recebidoEmDoLegado: null,
      consertoEmCursoDesde: null,
    })
    expect((await obterInicio(ADMIN, AGORA)).semNoticias).toBeNull()
  })

  it('calada, leva à máquina local cadastrada, mesmo sem retrato', async () => {
    vi.mocked(db.recurso.findUnique).mockResolvedValue({ id: 'r1' } as never)

    const inicio = await obterInicio(ADMIN, AGORA)

    expect(inicio.fabrica).toBeNull()
    expect(inicio.semNoticias).toEqual({ minutos: 47, desde: HA_47_MIN, href: '/maquinas/r1' })
  })

  it('sem máquina local cadastrada, ou com a busca dela falhando, leva à Fábrica', async () => {
    expect((await obterInicio(ADMIN, AGORA)).semNoticias?.href).toBe('/fabrica')

    vi.mocked(db.recurso.findUnique).mockRejectedValue(new Error('segredo-xyz'))
    expect((await obterInicio(ADMIN, AGORA)).semNoticias?.href).toBe('/fabrica')
  })

  it('na falha da leitura da Fábrica é nulo', async () => {
    obterRetrato.mockRejectedValue(new Error('segredo-xyz'))
    expect((await obterInicio(ADMIN, AGORA)).semNoticias).toBeNull()
  })

  it('para quem não vê a Fábrica é nulo', async () => {
    expect((await obterInicio(TESTADOR_A, AGORA)).semNoticias).toBeNull()
    expect((await obterInicio(APROVADOR_GLOBAL, AGORA)).semNoticias).toBeNull()
  })
})
