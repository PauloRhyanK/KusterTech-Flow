// Semente do ambiente de QA da Fábrica (dado fictício). Recusa banco cujo nome não termine em `_qa`.
// Uso: pnpm semente:qa   (com DATABASE_URL e FABRICA_QA_EMAIL do ambiente)
import { bancoEhDeQa, semearQa } from '@/modules/fabrica/semente-qa'

async function main(): Promise<void> {
  if (!bancoEhDeQa(process.env.DATABASE_URL)) {
    throw new Error('Recusado: o banco de DATABASE_URL não termina em _qa.')
  }

  // Importado só depois da checagem: nada abre conexão com um banco recusado.
  const { db } = await import('@/lib/db')
  try {
    await semearQa(db, new Date())
    console.log('semente de QA aplicada')
  } finally {
    await db.$disconnect()
  }
}

main().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro)
  process.exitCode = 1
})
