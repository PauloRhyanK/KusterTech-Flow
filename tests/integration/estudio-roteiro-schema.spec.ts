/** Dados do roteiro e índice parcial do plano mestre (pacotes grandes, 3.6). Dados fictícios. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { planoMestreDaEtapa, planoMestreDaIdeia } from '@/modules/estudio/plano-mestre-queries'
import { ideiaEmConversa, prepararAmbiente, type Ambiente } from './estudio-plano-mestre-cenario'

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-roteiro-schema@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function roteiroComEtapas(ideiaId: string, chaves: string[]) {
  const roteiro = await db.roteiro.create({ data: { ideiaId, estado: 'aprovado' } })
  const etapas = []
  for (const chave of chaves) {
    etapas.push(
      await db.etapaDoRoteiro.create({
        data: {
          roteiroId: roteiro.id,
          chave,
          titulo: `Etapa ${chave}`,
          objetivo: 'Objetivo',
          criteriosDeSaida: [],
          foraDoEscopo: [],
          estado: 'aguardando',
        },
      }),
    )
  }
  return etapas
}

const dadosDoPlano = (ideiaId: string, a: Ambiente) => ({
  ideiaId,
  projetoId: a.portal,
  titulo: 'Plano',
})

describe('plano mestre: índice parcial por ideia sem etapa', () => {
  test('dois planos sem etapa na mesma ideia → violação do índice parcial', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await db.planoMestre.create({ data: dadosDoPlano(ideiaId, a) })
    await expect(db.planoMestre.create({ data: dadosDoPlano(ideiaId, a) })).rejects.toThrow()
  })

  test('dois planos com etapas diferentes na mesma ideia → ok, e cada leitura acha o seu', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const [e1, e2] = await roteiroComEtapas(ideiaId, ['e1', 'e2'])
    const p1 = await db.planoMestre.create({
      data: { ...dadosDoPlano(ideiaId, a), etapaId: e1!.id },
    })
    const p2 = await db.planoMestre.create({
      data: { ...dadosDoPlano(ideiaId, a), etapaId: e2!.id },
    })
    const solto = await db.planoMestre.create({ data: dadosDoPlano(ideiaId, a) })
    expect((await planoMestreDaEtapa(db, e1!.id))?.id).toBe(p1.id)
    expect((await planoMestreDaEtapa(db, e2!.id))?.id).toBe(p2.id)
    expect((await planoMestreDaIdeia(db, ideiaId))?.id).toBe(solto.id)
  })

  test('a mesma etapa não tem dois planos', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const [e1] = await roteiroComEtapas(ideiaId, ['e1'])
    await db.planoMestre.create({ data: { ...dadosDoPlano(ideiaId, a), etapaId: e1!.id } })
    await expect(
      db.planoMestre.create({ data: { ...dadosDoPlano(ideiaId, a), etapaId: e1!.id } }),
    ).rejects.toThrow()
  })

  test('aprovadoAutomaticamente nasce falso; etapa tem divisões 0 e estado', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const [e1] = await roteiroComEtapas(ideiaId, ['e1'])
    const p = await db.planoMestre.create({ data: dadosDoPlano(ideiaId, a) })
    expect(p.aprovadoAutomaticamente).toBe(false)
    expect(e1!.divisoes).toBe(0)
    expect(e1!.origemId).toBeNull()
  })
})

describe('apagar com plano de etapa', () => {
  test('apagar a ideia com roteiro, etapa e plano da etapa funciona (cascata)', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const [e1] = await roteiroComEtapas(ideiaId, ['e1'])
    await db.planoMestre.create({ data: { ...dadosDoPlano(ideiaId, a), etapaId: e1!.id } })
    await db.ideia.delete({ where: { id: ideiaId } })
    expect(await db.planoMestre.count({ where: { ideiaId } })).toBe(0)
    expect(await db.etapaDoRoteiro.count({ where: { id: e1!.id } })).toBe(0)
  })

  test('apagar só a etapa com plano é recusado: o plano não vira o plano da ideia', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const [e1] = await roteiroComEtapas(ideiaId, ['e1'])
    const plano = await db.planoMestre.create({
      data: { ...dadosDoPlano(ideiaId, a), etapaId: e1!.id },
    })
    await expect(db.etapaDoRoteiro.delete({ where: { id: e1!.id } })).rejects.toThrow()
    expect(await planoMestreDaIdeia(db, ideiaId)).toBeNull()
    expect((await planoMestreDaEtapa(db, e1!.id))?.id).toBe(plano.id)
  })
})
