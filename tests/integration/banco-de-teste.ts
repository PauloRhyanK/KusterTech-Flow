import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { db } from '@/lib/db'

interface LinhaTabela {
  table_name: string
}

const MIGRATION_DE_DEMANDAS = 'prisma/migrations/20261120120000_demandas/migration.sql'
const MARCADOR_DO_MODELO_PADRAO = '-- Modelo padrão'
const MIGRATION_DO_NO_AR = 'prisma/migrations/20261126120100_etapa_no_ar/migration.sql'
const MARCADOR_DO_NO_AR = '-- Etapa "No ar"'
const MIGRATION_DAS_CONTAS = 'prisma/migrations/20261202100000_p3_contas/migration.sql'
const MARCADOR_DAS_CONTAS = '-- Contas de execução'

/** Limpa todas as tabelas e reaplica o que as migrations semeiam (modelo de etapas e contas de execução). */
export async function limparBanco(): Promise<void> {
  const tabelas = await db.$queryRaw<LinhaTabela[]>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations'
  `

  if (tabelas.length > 0) {
    const nomesCitados = tabelas
      .map(({ table_name }) => `"${table_name.replaceAll('"', '""')}"`)
      .join(', ')

    await db.$executeRawUnsafe(`TRUNCATE TABLE ${nomesCitados} RESTART IDENTITY CASCADE`)
  }

  await semearModeloPadrao()
}

// O TRUNCATE apaga o modelo semeado pelas migrations; reaplica só os trechos de semente (sem o índice).
export async function semearModeloPadrao(): Promise<void> {
  await executarTrecho(MIGRATION_DE_DEMANDAS, MARCADOR_DO_MODELO_PADRAO)
  await executarTrecho(MIGRATION_DO_NO_AR, MARCADOR_DO_NO_AR)
  await executarTrecho(MIGRATION_DAS_CONTAS, MARCADOR_DAS_CONTAS)
}

async function executarTrecho(arquivo: string, marcador: string): Promise<void> {
  const sql = readFileSync(join(process.cwd(), arquivo), 'utf8')
  const inicio = sql.indexOf(marcador)
  if (inicio < 0) {
    throw new Error(`"${marcador}" não está em ${arquivo}.`)
  }
  const trecho = sql.slice(inicio)
  for (const comando of trecho.split(';')) {
    const util = comando
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .trim()
    if (util !== '' && !util.startsWith('CREATE UNIQUE INDEX')) await db.$executeRawUnsafe(util)
  }
}
