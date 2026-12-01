import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-01T15:00:00.000Z')

let usuarioId: string
let revisaoId: string

beforeEach(async () => {
  await limparBanco()
  usuarioId = (
    await db.usuario.create({
      data: { email: 'admin-critica@local.test', nome: 'Paulo', senhaHash: 'x' },
    })
  ).id
  const projetoId = (
    await db.projeto.create({
      data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo', motorPadrao: 'v2' },
    })
  ).id
  const ideiaId = (
    await db.ideia.create({
      data: {
        titulo: 'Agenda online',
        origem: 'ideia',
        projetoId,
        criadaPorId: usuarioId,
        escopo: {},
        ferramentas: {},
      },
    })
  ).id
  const plano = await db.planoMestre.create({
    data: { ideiaId, projetoId, titulo: 'Agenda online' },
  })
  revisaoId = (
    await db.revisaoDoPlanoMestre.create({
      data: {
        planoMestreId: plano.id,
        numero: 1,
        conteudo: { tipo: 'plano_mestre' },
        hash: 'h1',
        estado: 'validada',
        baseDoPainel: { decisoes: [], telas: [], pendencias: [] },
        motivo: 'inicio',
      },
    })
  ).id
})

afterAll(async () => {
  await db.$disconnect()
})

const decidir = (indice: number, acao = 'aceitar_risco') =>
  db.decisaoSobreAchado.create({
    data: {
      revisaoId,
      indice,
      gravidade: 'media',
      texto: 'Sem limite de pedidos por celular.',
      acao,
      nota: 'Vale o risco no início.',
      decididoPorId: usuarioId,
      decididoEm: AGORA,
    },
  })

describe('decisões sobre os achados (E15a)', () => {
  test('uma decisão por achado', async () => {
    const d = await decidir(1)
    expect(d).toMatchObject({ indice: 1, gravidade: 'media', acao: 'aceitar_risco' })
    await expect(decidir(1, 'corrigir')).rejects.toThrow()
    await expect(decidir(2)).resolves.toMatchObject({ indice: 2 })
  })

  test('ação e gravidade fora da lista são recusadas pelo banco', async () => {
    await expect(decidir(1, 'ignorar')).rejects.toThrow()
    await expect(
      db.decisaoSobreAchado.create({
        data: { revisaoId, indice: 3, gravidade: 'altissima', texto: 'x', acao: 'discordar' },
      }),
    ).rejects.toThrow()
  })

  test('apagar a revisão apaga as decisões', async () => {
    await decidir(1)
    await db.revisaoDoPlanoMestre.delete({ where: { id: revisaoId } })
    expect(await db.decisaoSobreAchado.count()).toBe(0)
  })

  test('usuário apagado mantém a decisão sem autor', async () => {
    await decidir(1)
    await db.usuario.delete({ where: { id: usuarioId } })
    const d = await db.decisaoSobreAchado.findFirstOrThrow()
    expect(d).toMatchObject({ decididoPorId: null, texto: 'Sem limite de pedidos por celular.' })
  })
})
