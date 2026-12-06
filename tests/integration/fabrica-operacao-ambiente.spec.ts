import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { voltarTravasDeAmbiente } from '@/modules/fabrica-operacao/ambiente-service'
import { registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
let etapaId: string
let demandaId: string
let admin: Sujeito

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-ambiente@local.test',
    nome: 'Admin Ambiente',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  const repo = await db.repositorioGitHub.create({
    data: {
      githubId: BigInt(9302),
      instalacaoId: BigInt(1),
      nomeCompleto: 'exemplo/flow',
      urlHtml: 'https://github.com/exemplo/flow',
      privado: false,
      projetoId: projeto.id,
      vinculadoEm: AGORA,
      catalogadoEm: AGORA,
    } as never,
  })
  const demanda = await db.demanda.create({
    data: {
      projetoId: projeto.id,
      repositorioId: repo.id,
      titulo: 'Ambiente',
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
    } as never,
  })
  demandaId = demanda.id
  await registrarPlanoAprovado(admin, {
    demandaId: demanda.id,
    conteudo: { o: 1 },
    etapas: [
      {
        chave: 'a',
        tipo: 'implementacao',
        papel: 'engenheiro',
        instrucoes: 'Faça a.',
        verificacao: 'pnpm test',
        repositorioId: repo.id,
        arquivos: ['src/**'],
        dependeDe: [],
        prioridade: 0,
      },
    ],
  })
  etapaId = (await db.etapaOperacional.findFirstOrThrow()).id
  // o orçamento conta desde a criação da etapa; o relógio dos testes é fixo e anterior ao de verdade
  await db.etapaOperacional.update({
    where: { id: etapaId },
    data: { orcamentoDesde: new Date(0) },
  })
})

afterAll(async () => {
  await db.$disconnect()
})

const NO_GATE =
  'a máquina falhou 10 vezes seguidas na verificação: a verificação estourou o tempo (código 124)'
const DUAS_HORAS_E_POUCO = 121 * 60_000
const etapa = () => db.etapaOperacional.findUniqueOrThrow({ where: { id: etapaId } })

/** Bloqueia a etapa pela máquina; `ha` é há quanto tempo (o `atualizadaEm` marca o bloqueio). */
const bloquear = (motivo: string, ha: number, extra: object = {}) =>
  db.etapaOperacional.update({
    where: { id: etapaId },
    data: {
      estado: 'bloqueada',
      motivo,
      falhasDeAmbiente: 10,
      atualizadaEm: new Date(AGORA.getTime() - ha),
      ...extra,
    },
  })

describe('a trava da máquina volta sozinha', () => {
  test('antes de duas horas fica como está', async () => {
    await bloquear(NO_GATE, 30 * 60_000)
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 0 })
    expect(await etapa()).toMatchObject({ estado: 'bloqueada', motivo: NO_GATE })
  })

  test('passado o tempo, a etapa com PR volta ao gate com uma tentativa só', async () => {
    await bloquear(NO_GATE, DUAS_HORAS_E_POUCO, {
      prUrl: 'https://github.com/exemplo/flow/pull/1',
      headSha: 'a'.repeat(40),
    })
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 1, aoDono: 0 })
    expect(await etapa()).toMatchObject({
      estado: 'aguardando_gates',
      motivo: null,
      falhasDeAmbiente: 9,
    })
  })

  test('sem PR, a execução recomeça', async () => {
    await bloquear(
      'a máquina falhou 10 vezes seguidas: prazo de 3600 s estourado',
      DUAS_HORAS_E_POUCO,
    )
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 1, aoDono: 0 })
    expect((await etapa()).estado).toBe('pendente')
  })

  test('depois de três voltas vai ao dono com um motivo de decisão', async () => {
    for (let i = 0; i < 3; i++) {
      await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
      expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 1, aoDono: 0 })
    }
    await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 1 })
    const e = await etapa()
    expect(e.estado).toBe('bloqueada')
    expect(e.motivo).toMatch(/^precisa do dono: a máquina continua falhando depois de 3 voltas/)
    // não repete no ciclo seguinte
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 0 })
  })

  test('demanda encerrada e trava que não é da máquina ficam como estão', async () => {
    await bloquear('a correção não mudou nada no PR', DUAS_HORAS_E_POUCO)
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 0 })
    await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
    await db.demanda.update({ where: { id: demandaId }, data: { encerrada: 'descartada' } })
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 0 })
  })

  test('o PR de sessão sem como voltar ao gate vai ao dono, nunca ao agente', async () => {
    // sem esperar as duas horas: não há volta possível para ele
    await bloquear('a máquina falhou 10 vezes seguidas: prazo estourado', 60_000, {
      externa: true,
    })
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 1 })
    const e = await etapa()
    expect(e.estado).toBe('bloqueada')
    expect(e.motivo).toMatch(/^precisa do dono: a máquina continua falhando/)
  })

  test('a retomada do dono recomeça a conta das voltas', async () => {
    for (let i = 0; i < 3; i++) {
      await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
      await voltarTravasDeAmbiente(AGORA)
    }
    // o dono retomou depois das três voltas
    await db.eventoDaDemanda.create({
      data: {
        idExterno: 'retomada-de-teste',
        demandaId,
        tipo: 'retomada',
        origem: 'flow',
        dados: {},
        em: new Date(AGORA.getTime() + 1000),
      },
    })
    const depois = new Date(AGORA.getTime() + 3 * 60 * 60_000)
    await bloquear(NO_GATE, 0)
    expect(await voltarTravasDeAmbiente(depois)).toEqual({ voltaram: 1, aoDono: 0 })
  })

  test('a etapa que progrediu entre as quedas recomeça a conta das voltas', async () => {
    for (let i = 0; i < 3; i++) {
      await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
      await voltarTravasDeAmbiente(AGORA)
    }
    // depois da terceira volta a verificação rodou de verdade (vermelha é veredito, não é a máquina)
    await db.execucaoOperacional.create({
      data: {
        etapaId,
        tentativa: 1,
        papel: 'engenheiro',
        finalidade: 'verificar',
        iniciadaEm: new Date(AGORA.getTime() + 60_000),
        encerradaEm: new Date(AGORA.getTime() + 120_000),
        resultado: { tipo: 'verificacao', sha: 'a'.repeat(40), codigo: 1 },
      },
    })
    const depois = new Date(AGORA.getTime() + 5 * 60 * 60_000)
    await bloquear(NO_GATE, 0)
    await db.etapaOperacional.update({
      where: { id: etapaId },
      data: { atualizadaEm: new Date(depois.getTime() - DUAS_HORAS_E_POUCO) },
    })
    expect(await voltarTravasDeAmbiente(depois)).toEqual({ voltaram: 1, aoDono: 0 })
  })

  test('ir ao dono não mexe na hora do bloqueio (a retomada dele continua valendo)', async () => {
    for (let i = 0; i < 3; i++) {
      await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
      await voltarTravasDeAmbiente(AGORA)
    }
    await bloquear(NO_GATE, DUAS_HORAS_E_POUCO)
    const antes = (await etapa()).atualizadaEm
    expect(await voltarTravasDeAmbiente(AGORA)).toEqual({ voltaram: 0, aoDono: 1 })
    expect((await etapa()).atualizadaEm).toEqual(antes)
  })
})
