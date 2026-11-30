import { describe, expect, test } from 'vitest'
import { cabecalhosDoDiagrama } from './desenhos'

describe('cabecalhosDoDiagrama (E9)', () => {
  test('origem opaca, scripts do Archify sem rede, formulário nem base', () => {
    const h = cabecalhosDoDiagrama()
    const csp = h['Content-Security-Policy']!
    expect(csp.startsWith('sandbox allow-scripts;')).toBe(true)
    expect(csp).not.toContain('allow-same-origin')
    for (const d of [
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "default-src 'none'",
      "frame-ancestors 'self'",
    ]) {
      expect(csp).toContain(d)
    }
    expect(h).toMatchObject({
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    })
  })
})
