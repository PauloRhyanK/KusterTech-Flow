import { expect, test } from 'vitest'
import { assinaturaVale, urlAssinada } from './assinatura'

test('vale 5 minutos, só para o mesmo anexo, o mesmo prazo e a mesma chave', () => {
  const agora = new Date('2026-12-27T12:00:00.000Z')
  const { url, expiraEm } = urlAssinada('https://flow.exemplo.test', 'a-1', 'segredo', agora)
  const u = new URL(url)
  expect(u.pathname).toBe('/api/tickets/anexos/a-1')
  expect(expiraEm.toISOString()).toBe('2026-12-27T12:05:00.000Z')
  const q = { expira: u.searchParams.get('expira'), assinatura: u.searchParams.get('assinatura') }
  const em = (min: number) => new Date(agora.getTime() + min * 60_000)
  expect(assinaturaVale('a-1', q, 'segredo', em(4.9))).toBe(true)
  expect(assinaturaVale('a-1', q, 'segredo', em(5))).toBe(false)
  expect(assinaturaVale('a-2', q, 'segredo', agora)).toBe(false)
  expect(assinaturaVale('a-1', q, 'outro', agora)).toBe(false)
  const esticado = { ...q, expira: String(Number(q.expira) + 60_000) }
  expect(assinaturaVale('a-1', esticado, 'segredo', agora)).toBe(false)
  expect(assinaturaVale('a-1', { expira: null, assinatura: null }, 'segredo', agora)).toBe(false)
})
