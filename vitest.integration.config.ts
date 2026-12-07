import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['tests/integration/**/*.spec.ts'],
    fileParallelism: false,
    globalSetup: ['./tests/integration/setup.ts'],
    env: {
      // a suíte cobre a verificação por PR ligada (D86 a desliga por padrão); os testes do modo desligado trocam a variável
      FABRICA_VERIFICACAO_POR_PR: '1',
      ...(process.env.DATABASE_URL_TEST ? { DATABASE_URL: process.env.DATABASE_URL_TEST } : {}),
    },
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
})
