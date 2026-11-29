import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

beforeEach(async () => {
  await limparBanco()
})

afterAll(async () => {
  await db.$disconnect()
})

const casa = async (tabela: 'ItemDeConhecimento' | 'Fragmento', termo: string) =>
  (
    await db.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM "${tabela}" WHERE busca @@ websearch_to_tsquery('portuguese', conhecimento_normalizar($1))`,
      termo,
    )
  )[0]!.n

describe('busca textual do conhecimento (K1)', () => {
  test('sem acento, plural e maiúscula casam item e fragmento', async () => {
    const item = await db.itemDeConhecimento.create({
      data: {
        chave: 'cobranca',
        camada: 'empresa',
        titulo: 'Decisões de Cobrança',
        resumo: 'Quem aprova o desconto.',
        versao: '1',
      },
    })
    const fonte = await db.fonteDeConhecimento.create({
      data: { titulo: 'Reunião fictícia', tipo: 'texto', criadaPorId: 'u' },
    })
    const revisao = await db.revisaoDaFonte.create({
      data: { fonteId: fonte.id, numero: 1, hash: 'a'.repeat(64), tamanho: 10, mime: 'text/plain' },
    })
    await db.fragmento.create({
      data: { revisaoId: revisao.id, ordem: 0, texto: 'A decisão sobre a cobrança foi adiada.' },
    })
    expect(await casa('ItemDeConhecimento', 'decisao')).toBe(1)
    expect(await casa('ItemDeConhecimento', 'COBRANCAS')).toBe(1)
    expect(await casa('Fragmento', 'decisões adiadas')).toBe(1)
    expect(await casa('Fragmento', "a' & b:")).toBe(0)
    // a coluna é gerada: editar o texto atualiza a busca
    await db.itemDeConhecimento.update({
      where: { id: item.id },
      data: { titulo: 'Outro assunto' },
    })
    expect(await casa('ItemDeConhecimento', 'decisao')).toBe(0)
  })
})
