/**
 * Salvar a fila de contas e o teto de cada chave de API: na demanda (criar e alterar) e na ideia do Estúdio.
 * Permissão, validação, teto sem chave e o aviso `teto` apagado ao subir o teto. Dados fictícios.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { alterarFilaDaDemanda, criarDemanda } from '@/modules/demandas/service'
import { criarIdeiaDaDemanda } from '@/modules/estudio/service'
import { herdarFilaDaIdeia } from '@/modules/fabrica-operacao/fila-do-banco'
import { registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'
import { cifraDeTeste } from './chave-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const SEM_MODELO = 'Escolha o modelo antes da fila de contas.'

let admin: Sujeito
let leitor: Sujeito
let projetoId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-fila-salvar@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  leitor = { usuarioId: usuario.id, papeis: [{ papel: 'LEITOR', clienteId: null }] }
  const cliente = await db.cliente.create({
    data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
  })
  projetoId = (
    await db.projeto.create({
      data: {
        nome: 'Portal Exemplo',
        nomeNormalizado: 'portal exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: cliente.id } },
      },
    })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9301),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/portal',
        urlHtml: 'https://github.com/exemplo/portal',
        privado: false,
        catalogadoEm: AGORA,
        projetoId,
      },
    })
  ).id
  await db.contaDeExecucao.create({
    data: {
      chave: 'fabrica-api-2',
      tipo: 'api',
      chaveApiCifrada: cifraDeTeste(),
      executor: 'claude',
      rotulo: 'Chave do cliente X',
      ordem: 4,
      ligada: true,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku'],
    },
  })
  await db.contaDeExecucao.create({
    data: {
      chave: 'fabrica-api',
      tipo: 'api',
      chaveApiCifrada: cifraDeTeste(),
      executor: 'claude',
      rotulo: 'Chave de API',
      ordem: 0,
      ligada: true,
      modeloPadrao: 'sonnet',
      modelos: ['opus', 'sonnet', 'haiku'],
    },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

const entrada = (extra: Record<string, unknown> = {}) => ({
  projetoId,
  repositorioId,
  titulo: 'Agenda online',
  descricao: null,
  temTela: false,
  anexos: [],
  modeloEscolhido: 'claude:sonnet',
  ...extra,
})

type Tetos = Record<string, number>

async function demandaComFila(fila: string[], tetos: Tetos = {}): Promise<string> {
  const { id } = await criarDemanda(admin, entrada({ filaDeContas: fila, tetosApiUsd: tetos }))
  return id
}

describe('alterarFilaDaDemanda', () => {
  test('sem projetos.gerenciar: erro de permissão e nada muda', async () => {
    const id = await demandaComFila([])
    await expect(
      alterarFilaDaDemanda(leitor, id, { contas: ['fabrica'], tetos: {} }),
    ).rejects.toThrow()
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).filaDeContas).toEqual([])
  })

  test('fila inválida: a mensagem da validação', async () => {
    const id = await demandaComFila([])
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica', 'fabrica'], tetos: {} }),
    ).rejects.toThrow('Conta repetida na fila.')
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['nao-existe'], tetos: {} }),
    ).rejects.toThrow(ErroDeDominio)
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica-api'], tetos: {} }),
    ).rejects.toThrow('Falta o teto da conta Chave de API.')
  })

  test('fila sem modelo escolhido na demanda é recusada', async () => {
    const id = await demandaComFila([])
    await db.demanda.update({ where: { id }, data: { modeloEscolhido: null } })
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetos: {} }),
    ).rejects.toThrow(SEM_MODELO)
  })

  test('fila válida com a chave e teto 50 é gravada', async () => {
    const id = await demandaComFila([])
    await alterarFilaDaDemanda(admin, id, {
      contas: ['fabrica', 'fabrica-api'],
      tetos: { 'fabrica-api': 50 },
    })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual(['fabrica', 'fabrica-api'])
    expect(d.tetosApiUsd).toEqual({ 'fabrica-api': 50 })
  })

  test('teto de conta que não é chave de API é recusado; fila vazia limpa tudo', async () => {
    const id = await demandaComFila(['fabrica-api'], { 'fabrica-api': 5 })
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetos: { fabrica: 50 } }),
    ).rejects.toThrow('Teto de conta que não é chave de API na fila.')
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetos: { 'fabrica-api': 50 } }),
    ).rejects.toThrow('Teto de conta que não é chave de API na fila.')
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).tetosApiUsd).toEqual({
      'fabrica-api': 5,
    })
    await alterarFilaDaDemanda(admin, id, { contas: [], tetos: {} })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual([])
    expect(d.tetosApiUsd).toEqual({})
  })

  test('três contas com duas chaves gravam um teto por chave; tirar uma chave não deixa teto órfão', async () => {
    const id = await demandaComFila([])
    await alterarFilaDaDemanda(admin, id, {
      contas: ['fabrica', 'fabrica-api', 'fabrica-api-2'],
      tetos: { 'fabrica-api': 30, 'fabrica-api-2': 20 },
    })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual(['fabrica', 'fabrica-api', 'fabrica-api-2'])
    expect(d.tetosApiUsd).toEqual({ 'fabrica-api': 30, 'fabrica-api-2': 20 })
    // tirar a segunda chave: só o teto da primeira fica
    await alterarFilaDaDemanda(admin, id, {
      contas: ['fabrica', 'fabrica-api'],
      tetos: { 'fabrica-api': 30 },
    })
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).tetosApiUsd).toEqual({
      'fabrica-api': 30,
    })
    // o teto da chave que saiu não passa pela validação
    await expect(
      alterarFilaDaDemanda(admin, id, {
        contas: ['fabrica', 'fabrica-api'],
        tetos: { 'fabrica-api': 30, 'fabrica-api-2': 20 },
      }),
    ).rejects.toThrow('Teto de conta que não é chave de API na fila.')
  })

  test('falta o teto de uma das chaves, ou ele é menor que o mínimo: a mensagem da validação', async () => {
    const id = await demandaComFila([])
    await expect(
      alterarFilaDaDemanda(admin, id, {
        contas: ['fabrica-api', 'fabrica-api-2'],
        tetos: { 'fabrica-api': 30 },
      }),
    ).rejects.toThrow('Falta o teto da conta Chave do cliente X.')
    await expect(
      alterarFilaDaDemanda(admin, id, {
        contas: ['fabrica-api'],
        tetos: { 'fabrica-api': 0.001 },
      }),
    ).rejects.toThrow('O teto mínimo é US$ 0,01.')
  })

  test('com execução aberta na demanda a fila é aceita', async () => {
    const id = await demandaComFila(['fabrica-api'], { 'fabrica-api': 10 })
    await registrarPlanoAprovado(admin, {
      demandaId: id,
      conteudo: { objetivo: 'x', triagem: { risco: 'medio' } },
      etapas: [
        {
          chave: 'a',
          tipo: 'implementacao',
          papel: 'backend',
          instrucoes: 'Faça a.',
          verificacao: 'pnpm test',
          repositorioId,
          arquivos: ['src/a/**'],
          dependeDe: [],
          prioridade: 0,
        },
      ],
    })
    const etapa = await db.etapaOperacional.findFirstOrThrow({
      where: { revisao: { plano: { demandaId: id } } },
    })
    await db.execucaoOperacional.create({
      data: {
        etapaId: etapa.id,
        tentativa: 1,
        papel: 'backend',
        executor: 'claude',
        conta: 'fabrica-api',
        iniciadaEm: AGORA,
      },
    })
    await alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetos: {} })
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).filaDeContas).toEqual([
      'fabrica',
    ])
  })

  test('subir o teto apaga o aviso `teto`, mantém os outros; não subir mantém', async () => {
    const id = await demandaComFila(['fabrica-api'], { 'fabrica-api': 10 })
    const avisos = [
      { tipo: 'teto', em: AGORA.toISOString() },
      { tipo: 'custo_nao_informado', em: AGORA.toISOString() },
    ]
    await db.demanda.update({ where: { id }, data: { avisosDaChave: avisos } })
    await alterarFilaDaDemanda(admin, id, {
      contas: ['fabrica-api'],
      tetos: { 'fabrica-api': 10 },
    })
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).avisosDaChave).toEqual(avisos)
    await alterarFilaDaDemanda(admin, id, {
      contas: ['fabrica-api'],
      tetos: { 'fabrica-api': 25 },
    })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.tetosApiUsd).toEqual({ 'fabrica-api': 25 })
    expect(d.avisosDaChave).toEqual([avisos[1]])
  })
})

describe('alterarFilaDaDemanda: avisos por chave', () => {
  test('subir o teto de uma chave só libera os avisos dela', async () => {
    const id = await demandaComFila(['fabrica-api', 'fabrica-api-2'], {
      'fabrica-api': 10,
      'fabrica-api-2': 10,
    })
    const em = AGORA.toISOString()
    const avisos = [
      { tipo: 'teto', em, conta: 'fabrica-api' },
      { tipo: 'chave_80', em, conta: 'fabrica-api' },
      { tipo: 'teto', em, conta: 'fabrica-api-2' },
      { tipo: 'chave_80', em, conta: 'fabrica-api-2' },
      { tipo: 'custo_nao_informado', em },
    ]
    await db.demanda.update({ where: { id }, data: { avisosDaChave: avisos } })
    await alterarFilaDaDemanda(admin, id, {
      contas: ['fabrica-api', 'fabrica-api-2'],
      tetos: { 'fabrica-api': 10, 'fabrica-api-2': 25 },
    })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.avisosDaChave).toEqual([avisos[0], avisos[1], avisos[4]])
  })
})

describe('criarDemanda com fila', () => {
  test('grava fila e teto; fila sem modelo é recusada', async () => {
    const id = await demandaComFila(['fabrica', 'fabrica-api'], { 'fabrica-api': 30 })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual(['fabrica', 'fabrica-api'])
    expect(d.tetosApiUsd).toEqual({ 'fabrica-api': 30 })
    await expect(
      criarDemanda(admin, entrada({ modeloEscolhido: null, filaDeContas: ['fabrica'] })),
    ).rejects.toThrow(SEM_MODELO)
    expect(await db.demanda.count()).toBe(1)
  })

  test('sem fila, o modelo que só a chave tem é recusado; com a chave na fila, aceito', async () => {
    await db.contaDeExecucao.update({
      where: { chave: 'fabrica-api' },
      data: { modelos: ['opus', 'sonnet', 'haiku', 'claude-futuro'] },
    })
    await expect(
      criarDemanda(admin, entrada({ modeloEscolhido: 'claude:claude-futuro' })),
    ).rejects.toThrow('Esse modelo não está disponível.')
    expect(await db.demanda.count()).toBe(0)
    const { id } = await criarDemanda(
      admin,
      entrada({
        modeloEscolhido: 'claude:claude-futuro',
        filaDeContas: ['fabrica-api'],
        tetosApiUsd: { 'fabrica-api': 5 },
      }),
    )
    expect(await db.demanda.findUniqueOrThrow({ where: { id } })).toMatchObject({
      modeloEscolhido: 'claude:claude-futuro',
      filaDeContas: ['fabrica-api'],
    })
  })

  test('fila inválida não cria a demanda', async () => {
    await expect(criarDemanda(admin, entrada({ filaDeContas: ['fabrica-api'] }))).rejects.toThrow(
      'Falta o teto da conta Chave de API.',
    )
    expect(await db.demanda.count()).toBe(0)
  })
})

describe('criarIdeiaDaDemanda com fila', () => {
  const ideia = (extra: Record<string, unknown> = {}) => ({
    projetoId,
    titulo: 'Agenda online',
    descricao: 'Pacientes marcam pelo celular.',
    anexos: [],
    temTela: false,
    planejamentoPesado: false,
    modeloEscolhido: 'claude:sonnet',
    ...extra,
  })

  test('grava a fila e os tetos na ideia', async () => {
    const { ideiaId } = await criarIdeiaDaDemanda(
      admin,
      ideia({ filaDeContas: ['fabrica-api'], tetosApiUsd: { 'fabrica-api': 40 } }),
      AGORA,
    )
    const i = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(i.filaDeContas).toEqual(['fabrica-api'])
    expect(i.tetosApiUsd).toEqual({ 'fabrica-api': 40 })
  })

  test('fila sem modelo, fila inválida e teto sem chave na fila', async () => {
    await expect(
      criarIdeiaDaDemanda(
        admin,
        ideia({ modeloEscolhido: null, filaDeContas: ['fabrica'] }),
        AGORA,
      ),
    ).rejects.toThrow(SEM_MODELO)
    await expect(
      criarIdeiaDaDemanda(admin, ideia({ filaDeContas: ['fabrica-api'] }), AGORA),
    ).rejects.toThrow('Falta o teto da conta Chave de API.')
    await expect(
      criarIdeiaDaDemanda(
        admin,
        ideia({ filaDeContas: ['fabrica'], tetosApiUsd: { 'fabrica-api': 40 } }),
        AGORA,
      ),
    ).rejects.toThrow('Teto de conta que não é chave de API na fila.')
    expect(await db.ideia.count()).toBe(0)
  })
})

describe('a ideia herda os tetos na demanda', () => {
  test('os tetos seguem e saem os das contas que não estão mais ligadas', async () => {
    const { ideiaId } = await criarIdeiaDaDemanda(
      admin,
      {
        projetoId,
        titulo: 'Agenda online',
        descricao: 'Pacientes marcam pelo celular.',
        anexos: [],
        temTela: false,
        planejamentoPesado: false,
        modeloEscolhido: 'claude:sonnet',
        filaDeContas: ['fabrica', 'fabrica-api', 'fabrica-api-2'],
        tetosApiUsd: { 'fabrica-api': 30, 'fabrica-api-2': 20 },
      },
      AGORA,
    )
    expect(
      await herdarFilaDaIdeia(db, await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })),
    ).toEqual({
      filaDeContas: ['fabrica', 'fabrica-api', 'fabrica-api-2'],
      tetosApiUsd: { 'fabrica-api': 30, 'fabrica-api-2': 20 },
    })
    // a segunda chave foi desligada: some da fila herdada, e o teto dela junto
    await db.contaDeExecucao.update({ where: { chave: 'fabrica-api-2' }, data: { ligada: false } })
    expect(
      await herdarFilaDaIdeia(db, await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })),
    ).toEqual({
      filaDeContas: ['fabrica', 'fabrica-api'],
      tetosApiUsd: { 'fabrica-api': 30 },
    })
  })
})
