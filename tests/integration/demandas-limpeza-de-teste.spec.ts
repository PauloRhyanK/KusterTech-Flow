import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { encerrarDemandasDeTeste } from '@/modules/demandas/limpeza-de-teste-service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
let projetoId: string
let repositorioId: string

beforeEach(async () => {
  await limparBanco()
  projetoId = (await db.projeto.create({ data: { nome: 'Alfa', nomeNormalizado: 'alfa' } })).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9701),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/alfa',
        urlHtml: 'https://github.com/exemplo/alfa',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

const recebida = MODELO_PADRAO.find((e) => e.marco === 'recebida')!.chave
const planejada = MODELO_PADRAO.find((e) => e.marco === 'planejada')!.chave

function nova(titulo: string, extra: Record<string, unknown> = {}) {
  return db.demanda.create({
    data: {
      projetoId,
      repositorioId,
      titulo,
      nivel: 'VAI_SOZINHO',
      temTela: false,
      origem: 'GLITCHTIP',
      etapas: MODELO_PADRAO as never,
      etapaAtual: recebida,
      concluidas: [],
      ...extra,
    },
  })
}

describe('limpeza das demandas de teste (F4, 4.14)', () => {
  test('sem --confirmar só lista; com ele encerra só as listadas, como descartadas', async () => {
    const relato = await nova('Erro: Error: código ERELATO_TESTE', { origem: 'USUARIO' })
    const smoke = await nova('Erro: GlitchTipSmokeTest: falha de propósito')
    // fora da lista: outro título, já encerrada, já planejada
    const real = await nova('Erro: TypeError: x is undefined')
    const encerrada = await nova('Erro: GlitchTipSmokeTest 2', { encerrada: 'descartada' })
    const andou = await nova('Erro: GlitchTipSmokeTest 3', {
      etapaAtual: planejada,
      concluidas: [recebida],
    })

    const so = await encerrarDemandasDeTeste(false, AGORA)
    expect(so.encerradas).toBe(0)
    expect(so.lista.map((d) => d.id).sort()).toEqual([relato.id, smoke.id].sort())
    expect(await db.demanda.count({ where: { encerrada: { not: null } } })).toBe(1)
    expect(await db.eventoDaDemanda.count()).toBe(0)

    const r = await encerrarDemandasDeTeste(true, AGORA)
    expect(r.encerradas).toBe(2)
    for (const id of [relato.id, smoke.id]) {
      expect((await db.demanda.findUniqueOrThrow({ where: { id } })).encerrada).toBe('descartada')
    }
    for (const d of [real, andou]) {
      expect((await db.demanda.findUniqueOrThrow({ where: { id: d.id } })).encerrada).toBeNull()
    }
    expect((await db.demanda.findUniqueOrThrow({ where: { id: encerrada.id } })).encerrada).toBe(
      'descartada',
    )
    // de novo: nada mais a encerrar
    expect(await encerrarDemandasDeTeste(true, AGORA)).toEqual({ lista: [], encerradas: 0 })
  })
})
