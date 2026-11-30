import { describe, expect, test } from 'vitest'
import { mesmaOrigem } from './mesma-origem'

const h = (o: Record<string, string>) => new Headers(o)

describe('mesmaOrigem', () => {
  test('atrás do proxy: compara a origem com o host público (x-forwarded-host)', () => {
    expect(
      mesmaOrigem(
        h({
          origin: 'https://oficina.exemplo.ts.net',
          host: '0.0.0.0:3000',
          'x-forwarded-host': 'oficina.exemplo.ts.net',
        }),
      ),
    ).toBe(true)
  })
  test('sem proxy: o host da requisição', () => {
    expect(mesmaOrigem(h({ origin: 'http://localhost:3217', host: 'localhost:3217' }))).toBe(true)
  })
  test('outra origem, origem ausente ou inválida: recusa', () => {
    expect(mesmaOrigem(h({ origin: 'https://mal.exemplo', host: 'localhost:3217' }))).toBe(false)
    expect(mesmaOrigem(h({ host: 'localhost:3217' }))).toBe(false)
    expect(mesmaOrigem(h({ origin: 'null', host: 'localhost:3217' }))).toBe(false)
  })
})
