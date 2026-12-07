import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const alias = {
  '@': fileURLToPath(new URL('./src', import.meta.url)),
}

export default defineConfig({
  resolve: {
    alias,
  },
  test: {
    projects: [
      {
        resolve: {
          alias,
        },
        test: {
          name: 'unit',
          // a diferença de pixels do teste no navegador (E20) roda no Node e no Chromium, sem DOM
          include: ['src/**/*.spec.ts', 'fabrica/worker/**/*.test.mjs'],
          exclude: ['node_modules', '.next', 'tests/integration/**', 'e2e/**'],
          environment: 'node',
          // os testes cobrem a verificação por PR ligada; o modo desligado (padrão, D86) troca a variável no teste
          env: { FABRICA_VERIFICACAO_POR_PR: '1' },
        },
      },
      {
        resolve: {
          alias,
        },
        test: {
          name: 'componentes',
          include: ['src/**/*.test.tsx'],
          exclude: ['node_modules', '.next', 'tests/integration/**', 'e2e/**'],
          environment: 'jsdom',
          // a suíte inteira cria um jsdom por arquivo; sob carga o primeiro render passa de 5s
          testTimeout: 30_000,
          setupFiles: ['./tests/support/testing-library.ts'],
        },
      },
    ],
  },
})
