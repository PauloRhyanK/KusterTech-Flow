import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

beforeEach(async () => {
  await limparBanco()
})

afterAll(async () => {
  await db.$disconnect()
})

const ESCOPO = { conversa: true, clientes: [], projetos: [], padroes: false }

const novaIdeia = () =>
  db.ideia.create({
    data: {
      titulo: 'Agenda da Clínica Exemplo',
      origem: 'ideia',
      escopo: ESCOPO,
      ferramentas: { conhecimento: 'auto', demandas_parecidas: 'auto' },
    },
  })

describe('modelo de dados do Estúdio (E1)', () => {
  test('cria Ideia com os padrões (rascunho, claude:opus, assistido, cada_tela, APROVAR_DESENHO)', async () => {
    const ideia = await novaIdeia()
    expect(ideia).toMatchObject({
      estado: 'rascunho',
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'APROVAR_DESENHO',
      clienteId: null,
      projetoId: null,
      webLiberadaEm: null,
    })
  })

  test('turno com ideiaId e sem demandaId é aceito', async () => {
    const ideia = await novaIdeia()
    const turno = await db.turnoDePlanejamento.create({
      data: { ideiaId: ideia.id, finalidade: 'conversar', ferramentas: [] },
    })
    expect(turno.demandaId).toBeNull()
    expect(turno.ideiaId).toBe(ideia.id)
  })

  test('turno sem dono, de ideia com finalidade de demanda ou conversar sem ideia é recusado', async () => {
    const ideia = await novaIdeia()
    await expect(
      db.turnoDePlanejamento.create({ data: { finalidade: 'conversar' } }),
    ).rejects.toThrow(/dono_unico/)
    await expect(
      db.turnoDePlanejamento.create({ data: { ideiaId: ideia.id, finalidade: 'planejar' } }),
    ).rejects.toThrow(/dono_unico/)
  })

  test('apagar a ideia apaga mensagens, registros, materiais e turnos dela', async () => {
    const ideia = await novaIdeia()
    await db.mensagemDaIdeia.create({
      data: { ideiaId: ideia.id, autor: 'dono', texto: 'Quero uma agenda.' },
    })
    await db.registroDaIdeia.create({
      data: {
        ideiaId: ideia.id,
        tipo: 'pendencia',
        texto: 'Quantas salas?',
        estado: 'aberta',
        origem: { mensagemId: 'x' },
      },
    })
    await db.materialDaIdeia.create({
      data: { ideiaId: ideia.id, tipo: 'referencia', titulo: 'Agenda de exemplo' },
    })
    await db.turnoDePlanejamento.create({ data: { ideiaId: ideia.id, finalidade: 'conversar' } })

    await db.ideia.delete({ where: { id: ideia.id } })

    expect(await db.mensagemDaIdeia.count()).toBe(0)
    expect(await db.registroDaIdeia.count()).toBe(0)
    expect(await db.materialDaIdeia.count()).toBe(0)
    expect(await db.turnoDePlanejamento.count()).toBe(0)
  })

  test('FonteDeConhecimento aceita ideiaId e duracaoSeg; apagar a ideia solta a fonte', async () => {
    const ideia = await novaIdeia()
    const fonte = await db.fonteDeConhecimento.create({
      data: {
        titulo: 'Áudio da ideia',
        tipo: 'audio',
        ideiaId: ideia.id,
        duracaoSeg: 42,
        consentimento: 'Gravado pelo dono no Estúdio',
        criadaPorId: 'u',
      },
    })
    expect(fonte).toMatchObject({ ideiaId: ideia.id, duracaoSeg: 42 })
    await db.ideia.delete({ where: { id: ideia.id } })
    expect(
      (await db.fonteDeConhecimento.findUniqueOrThrow({ where: { id: fonte.id } })).ideiaId,
    ).toBe(null)
  })
})
