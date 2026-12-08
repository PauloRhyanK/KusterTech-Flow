import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { sincronizarCatalogo } from '@/modules/github/reconciliacao'
import { obterInicioA } from '@/modules/inicio/inicio-a'
import { limparBanco } from './banco-de-teste'

// 12:00 UTC = 09:00 em São Paulo; o dia começa às 03:00 UTC
const AGORA = new Date('2026-12-08T12:00:00Z')
const HOJE = new Date('2026-12-08T10:00:00Z')
const ONTEM = new Date('2026-12-07T10:00:00Z')
const admin: Sujeito = { usuarioId: 'u-admin', papeis: [{ papel: 'ADMIN', clienteId: null }] }

async function cenario() {
  await sincronizarCatalogo(criarFonteFixtures(), AGORA)
  const repositorio = await db.repositorioGitHub.findFirstOrThrow()
  const projeto = await db.projeto.create({ data: { nome: 'P', nomeNormalizado: 'p' } })
  return { repositorio, projeto }
}

function demanda(projetoId: string, repositorioId: string, extra: object = {}) {
  return db.demanda.create({
    data: {
      projetoId,
      repositorioId,
      titulo: 'T',
      nivel: 'APROVAR_DESENHO',
      temTela: true,
      origem: 'FLOW',
      etapas: [],
      etapaAtual: 'recebida',
      ...extra,
    },
  })
}

beforeEach(async () => {
  await limparBanco()
})

afterAll(async () => {
  await db.$disconnect()
})

describe('obterInicioA', () => {
  test('com uma demanda no ar hoje e outra ontem, noArHoje é 1', async () => {
    const { projeto, repositorio } = await cenario()
    await demanda(projeto.id, repositorio.id, { noArEm: HOJE })
    await demanda(projeto.id, repositorio.id, { noArEm: ONTEM })
    const r = await obterInicioA(admin, AGORA)
    expect(r.placar.noArHoje).toBe(1)
  })

  test('pedido de nova tentativa publicado hoje conta como o plantão resolveu', async () => {
    const { repositorio } = await cenario()
    await db.pedidoDePublicacao.create({
      data: {
        repositorioId: repositorio.id,
        modo: 'IMEDIATO',
        estado: 'PUBLICADO',
        tentativa: 1,
        concluidoEm: HOJE,
      },
    })
    // o original (tentativa 0) e uma nova tentativa de ontem não contam
    await db.pedidoDePublicacao.create({
      data: {
        repositorioId: repositorio.id,
        modo: 'IMEDIATO',
        estado: 'PUBLICADO',
        tentativa: 0,
        concluidoEm: HOJE,
      },
    })
    await db.pedidoDePublicacao.create({
      data: {
        repositorioId: repositorio.id,
        modo: 'IMEDIATO',
        estado: 'PUBLICADO',
        tentativa: 1,
        concluidoEm: ONTEM,
      },
    })
    const r = await obterInicioA(admin, AGORA)
    expect(r.placar.plantaoResolveuHoje).toBe(1)
  })

  test('sem nada, tudo vem vazio e não quebra', async () => {
    const r = await obterInicioA(admin, AGORA)
    expect(r.esperaVoce).toEqual([])
    expect(r.planos).toEqual([])
    expect(r.conversando).toEqual([])
    expect(r.placar).toMatchObject({ noArHoje: 0, plantaoResolveuHoje: 0, plantaoNaoConseguiu: [] })
  })
})
