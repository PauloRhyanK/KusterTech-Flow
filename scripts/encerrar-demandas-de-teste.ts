// Limpeza única da F4 da esteira (spec 4.14): encerra como descartadas as demandas de teste paradas em
// "recebida" (`Erro: Error: código ERELATO_TESTE` e `Erro: GlitchTipSmokeTest…`). Sem `--confirmar` só lista:
// mostre a lista ao dono antes de confirmar. Usa a DATABASE_URL do ambiente.
// Uso: pnpm encerrar:demandas-de-teste [--confirmar]

function carregarEnvSeNecessario(): void {
  if (!process.env.DATABASE_URL && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile()
    } catch {
      // Ignora se .env não existir (ex.: dentro do container)
    }
  }
}

async function executar(): Promise<void> {
  carregarEnvSeNecessario()
  const confirmar = process.argv.includes('--confirmar')
  const { db } = await import('@/lib/db')
  const { encerrarDemandasDeTeste } = await import('@/modules/demandas/limpeza-de-teste-service')
  try {
    const { lista, encerradas } = await encerrarDemandasDeTeste(confirmar)
    for (const d of lista) console.log(`${d.id}  ${d.criadaEm.toISOString()}  ${d.titulo}`)
    console.log(
      confirmar
        ? `${encerradas} de ${lista.length} encerradas como descartadas.`
        : `${lista.length} demandas de teste paradas em "recebida". Nada mudou; rode com --confirmar para encerrar.`,
    )
  } finally {
    await db.$disconnect()
  }
}

executar().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro)
  process.exitCode = 1
})

// módulo próprio: as funções não colidem com as dos outros scripts
export {}
