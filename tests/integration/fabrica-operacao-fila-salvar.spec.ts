/**
 * Salvar a fila de contas e o teto da chave de API: na demanda (criar e alterar) e na ideia do Estúdio.
 * Permissão, validação, teto sem chave e o aviso `teto` apagado ao subir o teto. Dados fictícios.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { alterarFilaDaDemanda, criarDemanda } from '@/modules/demandas/service'
import { criarIdeiaDaDemanda } from '@/modules/estudio/service'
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

async function demandaComFila(fila: string[], teto: number | null): Promise<string> {
  const { id } = await criarDemanda(admin, entrada({ filaDeContas: fila, tetoApiUsd: teto }))
  return id
}

describe('alterarFilaDaDemanda', () => {
  test('sem projetos.gerenciar: erro de permissão e nada muda', async () => {
    const id = await demandaComFila([], null)
    await expect(
      alterarFilaDaDemanda(leitor, id, { contas: ['fabrica'], tetoApiUsd: null }),
    ).rejects.toThrow()
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).filaDeContas).toEqual([])
  })

  test('fila inválida: a mensagem da validação', async () => {
    const id = await demandaComFila([], null)
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica', 'fabrica'], tetoApiUsd: null }),
    ).rejects.toThrow('Conta repetida na fila.')
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['nao-existe'], tetoApiUsd: null }),
    ).rejects.toThrow(ErroDeDominio)
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica-api'], tetoApiUsd: null }),
    ).rejects.toThrow('Com a chave de API na fila, o teto em US$ é obrigatório.')
  })

  test('fila sem modelo escolhido na demanda é recusada', async () => {
    const id = await demandaComFila([], null)
    await db.demanda.update({ where: { id }, data: { modeloEscolhido: null } })
    await expect(
      alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetoApiUsd: null }),
    ).rejects.toThrow(SEM_MODELO)
  })

  test('fila válida com a chave e teto 50 é gravada', async () => {
    const id = await demandaComFila([], null)
    await alterarFilaDaDemanda(admin, id, { contas: ['fabrica', 'fabrica-api'], tetoApiUsd: 50 })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual(['fabrica', 'fabrica-api'])
    expect(Number(d.tetoApiUsd)).toBe(50)
  })

  test('teto sem a chave na fila é gravado como nulo; fila vazia limpa tudo', async () => {
    const id = await demandaComFila([], null)
    await alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetoApiUsd: 50 })
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).tetoApiUsd).toBeNull()
    await alterarFilaDaDemanda(admin, id, { contas: [], tetoApiUsd: 10 })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual([])
    expect(d.tetoApiUsd).toBeNull()
  })

  test('com execução aberta na demanda a fila é aceita', async () => {
    const id = await demandaComFila(['fabrica-api'], 10)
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
    await alterarFilaDaDemanda(admin, id, { contas: ['fabrica'], tetoApiUsd: null })
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).filaDeContas).toEqual([
      'fabrica',
    ])
  })

  test('subir o teto apaga o aviso `teto`, mantém os outros; não subir mantém', async () => {
    const id = await demandaComFila(['fabrica-api'], 10)
    const avisos = [
      { tipo: 'teto', em: AGORA.toISOString() },
      { tipo: 'custo_nao_informado', em: AGORA.toISOString() },
    ]
    await db.demanda.update({ where: { id }, data: { avisosDaChave: avisos } })
    await alterarFilaDaDemanda(admin, id, { contas: ['fabrica-api'], tetoApiUsd: 10 })
    expect((await db.demanda.findUniqueOrThrow({ where: { id } })).avisosDaChave).toEqual(avisos)
    await alterarFilaDaDemanda(admin, id, { contas: ['fabrica-api'], tetoApiUsd: 25 })
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(Number(d.tetoApiUsd)).toBe(25)
    expect(d.avisosDaChave).toEqual([avisos[1]])
  })
})

describe('criarDemanda com fila', () => {
  test('grava fila e teto; fila sem modelo é recusada', async () => {
    const id = await demandaComFila(['fabrica', 'fabrica-api'], 30)
    const d = await db.demanda.findUniqueOrThrow({ where: { id } })
    expect(d.filaDeContas).toEqual(['fabrica', 'fabrica-api'])
    expect(Number(d.tetoApiUsd)).toBe(30)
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
        tetoApiUsd: 5,
      }),
    )
    expect(await db.demanda.findUniqueOrThrow({ where: { id } })).toMatchObject({
      modeloEscolhido: 'claude:claude-futuro',
      filaDeContas: ['fabrica-api'],
    })
  })

  test('fila inválida não cria a demanda', async () => {
    await expect(
      criarDemanda(admin, entrada({ filaDeContas: ['fabrica-api'], tetoApiUsd: null })),
    ).rejects.toThrow('Com a chave de API na fila, o teto em US$ é obrigatório.')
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

  test('grava a fila e o teto na ideia', async () => {
    const { ideiaId } = await criarIdeiaDaDemanda(
      admin,
      ideia({ filaDeContas: ['fabrica-api'], tetoApiUsd: 40 }),
      AGORA,
    )
    const i = await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
    expect(i.filaDeContas).toEqual(['fabrica-api'])
    expect(Number(i.tetoApiUsd)).toBe(40)
  })

  test('fila sem modelo, fila inválida e teto sem chave', async () => {
    await expect(
      criarIdeiaDaDemanda(
        admin,
        ideia({ modeloEscolhido: null, filaDeContas: ['fabrica'] }),
        AGORA,
      ),
    ).rejects.toThrow(SEM_MODELO)
    await expect(
      criarIdeiaDaDemanda(admin, ideia({ filaDeContas: ['fabrica-api'] }), AGORA),
    ).rejects.toThrow('Com a chave de API na fila, o teto em US$ é obrigatório.')
    const { ideiaId } = await criarIdeiaDaDemanda(
      admin,
      ideia({ filaDeContas: ['fabrica'], tetoApiUsd: 40 }),
      AGORA,
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).tetoApiUsd).toBeNull()
    expect(await db.ideia.count()).toBe(1)
  })
})
