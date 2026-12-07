import { afterAll, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco, semearModeloPadrao, truncarTudo } from './banco-de-teste'

afterAll(async () => {
  await limparBanco()
  await db.$disconnect()
})

interface Contagem {
  tabela: string
  linhas: bigint
}

/** Tabelas com alguma linha, fora as que a semente das migrations repõe. */
async function tabelasComLinhas(): Promise<string[]> {
  const tabelas = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `
  const cheias: string[] = []
  for (const { tablename } of tabelas) {
    const [c] = await db.$queryRawUnsafe<Contagem[]>(
      `SELECT '${tablename}' AS tabela, count(*) AS linhas FROM "${tablename}"`,
    )
    if (c!.linhas > BigInt(0)) cheias.push(tablename)
  }
  return cheias.sort()
}

async function sujar(): Promise<void> {
  const projeto = await db.projeto.create({ data: { nome: 'Sujo', nomeNormalizado: 'sujo' } })
  // tabela com sequência (seq) e uma filha com chave estrangeira
  for (const n of [1, 2, 3]) {
    await db.eventoOperacional.create({
      data: {
        idExterno: `sujo:${n}`,
        entidade: 'projeto',
        entidadeId: projeto.id,
        tipo: 'teste',
        origem: 'teste',
        dados: {},
      },
    })
  }
}

const proximoSeq = async () =>
  (
    await db.eventoOperacional.create({
      data: {
        idExterno: 'depois',
        entidade: 'x',
        entidadeId: 'x',
        tipo: 't',
        origem: 't',
        dados: {},
      },
    })
  ).seq

describe('limparBanco', () => {
  test('esvazia tudo, volta as sequências ao início e semeia o modelo de novo', async () => {
    await limparBanco()
    const semeadas = await tabelasComLinhas()
    expect(semeadas.length).toBeGreaterThan(0)
    await sujar()
    expect(await tabelasComLinhas()).not.toEqual(semeadas)

    await limparBanco()
    expect(await tabelasComLinhas()).toEqual(semeadas)
    expect(await proximoSeq()).toBe(BigInt(1))
  })

  test('o caminho do TRUNCATE (banco sem superusuário) continua limpando igual', async () => {
    await limparBanco()
    const semeadas = await tabelasComLinhas()
    await sujar()

    await truncarTudo()
    expect(await tabelasComLinhas()).toEqual([])
    await semearModeloPadrao()
    expect(await tabelasComLinhas()).toEqual(semeadas)
    expect(await proximoSeq()).toBe(BigInt(1))
  })
})
