/**
 * A migration `tetos_por_chave`: o teto único (`tetoApiUsd`) vira o mapa `{ "fabrica-api": US$ }` na demanda e na
 * ideia, só onde a fila ainda tem a chave. Roda o SQL da própria migration sobre tabelas no formato de antes, num
 * esquema à parte (o banco de teste já está na versão nova). Dados fictícios.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { db } from '@/lib/db'

const ESQUEMA = 'teste_tetos_migration'
const SQL = readFileSync(
  join(process.cwd(), 'prisma/migrations/20261208000000_tetos_por_chave/migration.sql'),
  'utf8',
)
const COMANDOS = SQL.split('\n')
  .filter((linha) => !linha.trim().startsWith('--'))
  .join('\n')
  .split(';')
  .map((c) => c.trim())
  .filter((c) => c !== '')

afterAll(async () => {
  await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${ESQUEMA} CASCADE`)
  await db.$disconnect()
})

type Linha = { id: string; tetosApiUsd: unknown }

describe('migration tetos_por_chave', () => {
  test('converte o teto antigo só onde a fila tem fabrica-api e apaga a coluna antiga', async () => {
    const { demandas, ideias, colunas } = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${ESQUEMA} CASCADE`)
      await tx.$executeRawUnsafe(`CREATE SCHEMA ${ESQUEMA}`)
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${ESQUEMA}`)
      for (const tabela of ['Demanda', 'Ideia']) {
        await tx.$executeRawUnsafe(`
          CREATE TABLE "${tabela}" (
            "id" TEXT PRIMARY KEY,
            "filaDeContas" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
            "tetoApiUsd" DECIMAL(10, 2)
          )`)
        await tx.$executeRawUnsafe(`
          INSERT INTO "${tabela}" ("id", "filaDeContas", "tetoApiUsd") VALUES
            ('com-chave', ARRAY['fabrica', 'fabrica-api'], 12.50),
            ('sem-chave', ARRAY['fabrica'], 7.00),
            ('sem-teto', ARRAY['fabrica-api'], NULL),
            ('fila-vazia', ARRAY[]::TEXT[], NULL)`)
      }
      for (const comando of COMANDOS) await tx.$executeRawUnsafe(comando)
      const ler = (tabela: string) =>
        tx.$queryRawUnsafe<Linha[]>(`SELECT "id", "tetosApiUsd" FROM "${tabela}" ORDER BY "id"`)
      return {
        demandas: await ler('Demanda'),
        ideias: await ler('Ideia'),
        colunas: await tx.$queryRawUnsafe<{ column_name: string }[]>(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = '${ESQUEMA}' AND table_name = 'Demanda'`,
        ),
      }
    })
    const esperado = [
      { id: 'com-chave', tetosApiUsd: { 'fabrica-api': 12.5 } },
      { id: 'fila-vazia', tetosApiUsd: {} },
      { id: 'sem-chave', tetosApiUsd: {} },
      { id: 'sem-teto', tetosApiUsd: {} },
    ]
    expect(demandas).toEqual(esperado)
    expect(ideias).toEqual(esperado)
    expect(colunas.map((c) => c.column_name)).not.toContain('tetoApiUsd')
  })
})
