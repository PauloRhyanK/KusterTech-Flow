/** Campos da filha de plano mestre na demanda e a política da revisão do plano (E14a). Dados fictícios. */
import { readFileSync } from 'node:fs'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import { limparBanco } from './banco-de-teste'
import { repositorio } from './estudio-plano-mestre-cenario'

let portal: string
let repositorioId: string
let ideiaId: string

beforeEach(async () => {
  await limparBanco()
  portal = (
    await db.projeto.create({
      data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo', motorPadrao: 'v2' },
    })
  ).id
  repositorioId = await repositorio(portal, 1)
  ideiaId = (
    await db.ideia.create({
      data: { titulo: 'Agenda online', origem: 'ideia', escopo: {}, ferramentas: {} },
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

const demanda = (data: Record<string, unknown> = {}) =>
  db.demanda.create({
    data: {
      projetoId: portal,
      repositorioId,
      titulo: 'Agenda e horários livres',
      nivel: 'VAI_SOZINHO',
      motor: 'v2',
      temTela: false,
      origem: 'FLOW',
      etapas: MODELO_PADRAO as never,
      etapaAtual: 'recebida',
      ...data,
    } as never,
  })

describe('esquema da liberação', () => {
  test('demanda sem plano mestre continua com os padrões', async () => {
    const d = await demanda()
    expect(d).toMatchObject({
      planoMestreId: null,
      ordemNoPlano: null,
      dependeDe: [],
      aguardaDecisao: [],
      criteriosDoPlano: [],
      escopoDoPlano: null,
      liberadaEm: null,
      liberacao: null,
    })
  })

  test('apagar o plano mestre deixa as filhas sem planoMestreId', async () => {
    const plano = await db.planoMestre.create({
      data: { ideiaId, projetoId: portal, titulo: 'Agenda online', estado: 'aprovado' },
    })
    const d = await demanda({
      planoMestreId: plano.id,
      ordemNoPlano: 1,
      criteriosDoPlano: ['Horário marcado some da lista na hora.'],
      escopoDoPlano: { repositorios: [repositorioId], toca: { dados: 'nenhum' } },
      liberadaEm: new Date('2026-12-01T15:00:00.000Z'),
      liberacao: { motivo: 'aprovacao' },
    })
    expect(
      await db.planoMestre.findUnique({ where: { id: plano.id }, include: { demandas: true } }),
    ).toMatchObject({ demandas: [{ id: d.id, ordemNoPlano: 1 }] })
    await db.planoMestre.delete({ where: { id: plano.id } })
    expect(await db.demanda.findUniqueOrThrow({ where: { id: d.id } })).toMatchObject({
      planoMestreId: null,
      ordemNoPlano: 1,
    })
  })

  test('revisões antigas aprovadas pela política ficam com politica vai_sozinho', async () => {
    const d = await demanda()
    const plano = await db.planoOperacional.create({ data: { demandaId: d.id } })
    const revisao = (numero: number, aprovadaPelaPolitica: boolean) =>
      db.revisaoDoPlano.create({
        data: { planoId: plano.id, numero, conteudo: {}, hash: `h${numero}`, aprovadaPelaPolitica },
      })
    const pela = await revisao(1, true)
    const peloDono = await revisao(2, false)
    expect(pela.politica).toBeNull()
    // o preenchimento da migração, aplicado de novo sobre as linhas de agora
    const sql = readFileSync(
      'prisma/migrations/20261204050000_estudio_liberacao/migration.sql',
      'utf8',
    )
    const update = /UPDATE "RevisaoDoPlano"[^;]+;/.exec(sql)?.[0]
    expect(update).toBeDefined()
    await db.$executeRaw(Prisma.raw(update!))
    expect((await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: pela.id } })).politica).toBe(
      'vai_sozinho',
    )
    expect(
      (await db.revisaoDoPlano.findUniqueOrThrow({ where: { id: peloDono.id } })).politica,
    ).toBeNull()
  })
})
