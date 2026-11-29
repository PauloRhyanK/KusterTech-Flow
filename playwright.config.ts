import { defineConfig, devices } from '@playwright/test'
import { PASTA_DOS_ARQUIVOS_E2E } from './e2e/support/arquivos'
import { MAQUINA_LOCAL_E2E, PASTA_DA_OFICINA } from './e2e/support/oficina'
import { SEGREDO_DE_WEBHOOK_E2E } from './e2e/support/webhook'

if (!process.env.DATABASE_URL_TEST && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile()
  } catch {
    // Ignora se .env não existir
  }
}

const porta = Number(process.env.E2E_PORT ?? '3131')
const baseURL = `http://127.0.0.1:${porta}`
const urlBancoTeste = process.env.DATABASE_URL_TEST ?? ''

export default defineConfig({
  testDir: './e2e',
  outputDir: 'e2e/resultados',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  grepInvert: process.env.FLOW_MODULOS_EXTRAS ? undefined : /@congelado/,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalSetup: './e2e/support/global-setup.ts',
  use: {
    baseURL,
    actionTimeout: 5_000,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
      },
    },
  ],
  // Nota: no Playwright, o webServer sobe antes do globalSetup; a rota inicial sem cookie
  // apenas redireciona para /entrar sem consultar o banco antes de o globalSetup aplicar as migrations.
  webServer: {
    command: `pnpm start -p ${porta}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      ...process.env,
      DATABASE_URL: urlBancoTeste,
      GITHUB_WEBHOOK_SECRET: SEGREDO_DE_WEBHOOK_E2E,
      // Painel da máquina local: as specs gravam o cenário que precisam nesta pasta e
      // voltam ao 'vazia' (setup global) ao terminar.
      OFICINA_DIR: PASTA_DA_OFICINA,
      FLOW_MAQUINA_LOCAL: MAQUINA_LOCAL_E2E,
      FLOW_ARQUIVOS_DIR: PASTA_DOS_ARQUIVOS_E2E,
      // O servidor fala com o GitHub de exemplo (como o worker do E2E), nunca com a App real do `.env`.
      GITHUB_FONTE: 'fixtures',
      // O mesmo catálogo do worker do E2E (`e2e/support/worker.ts`).
      FLOW_MODULOS_EXTRAS: [process.env.FLOW_MODULOS_EXTRAS, 'fabrica-operacao']
        .filter(Boolean)
        .join(','),
    },
  },
})
