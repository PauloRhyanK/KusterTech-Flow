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

/**
 * Esvazia todas as tabelas numa ida só ao banco. `DELETE` em vez de `TRUNCATE`: o `TRUNCATE` recria os arquivos
 * de cada tabela e índice a cada teste, e era quase todo o tempo da suíte. As chaves estrangeiras ficam
 * desligadas só dentro deste comando (`SET LOCAL`), então a ordem das tabelas não importa.
 */
const ESVAZIAR = `
DO $$
DECLARE nome text;
BEGIN
  SET LOCAL session_replication_role = replica;
  FOR nome IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  LOOP
    EXECUTE format('DELETE FROM %I', nome);
  END LOOP;
  FOR nome IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL
  LOOP
    PERFORM setval(format('%I', nome)::regclass, 1, false);
  END LOOP;
END $$`

/** O Postgres recusou por permissão (42501): o banco de teste não é de superusuário. */
function semPermissao(erro: unknown): boolean {
  const texto = `${String(erro)} ${JSON.stringify(erro, Object.getOwnPropertyNames(erro ?? {}))}`
  return /42501|permission denied|must be superuser/i.test(texto)
}

let avisouDoCaminhoLento = false

/** Limpa todas as tabelas e reaplica o que as migrations semeiam (modelo de etapas e contas de execução). */
export async function limparBanco(): Promise<void> {
  try {
    await db.$executeRawUnsafe(ESVAZIAR)
  } catch (erro) {
    // só a falta de permissão cai no caminho antigo; qualquer outro erro da limpeza aparece
    if (!semPermissao(erro)) throw erro
    if (!avisouDoCaminhoLento) {
      avisouDoCaminhoLento = true
      console.warn(
        'banco de teste sem superusuário: a limpeza usa o TRUNCATE (lento). Use um usuário superusuário no DATABASE_URL_TEST.',
      )
    }
    await truncarTudo()
  }
  await semearModeloPadrao()
}

/** O caminho antigo, para o banco de teste sem superusuário. */
export async function truncarTudo(): Promise<void> {
  const tabelas = await db.$queryRaw<LinhaTabela[]>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations'
  `
  if (tabelas.length === 0) return
  const nomesCitados = tabelas
    .map(({ table_name }) => `"${table_name.replaceAll('"', '""')}"`)
    .join(', ')
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${nomesCitados} RESTART IDENTITY CASCADE`)
}

// A limpeza apaga o modelo semeado pelas migrations; reaplica só os trechos de semente (sem o índice).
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
