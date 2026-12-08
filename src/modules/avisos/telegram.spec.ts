import { beforeEach, describe, expect, test, vi } from 'vitest'

const registros: unknown[][] = []
vi.mock('@/lib/log', () => {
  const grava = (...a: unknown[]) => void registros.push(a)
  return { log: { warn: grava, error: grava, info: grava, debug: grava } }
})

import { enviarTelegram } from './telegram'

const TOKEN = 'token-de-teste-123'
const env = { FLOW_TELEGRAM_TOKEN: TOKEN, FLOW_TELEGRAM_CHAT: '42' }

beforeEach(() => {
  registros.length = 0
})

describe('enviarTelegram', () => {
  test('sem as variáveis, não chama o fetch', async () => {
    const f = vi.fn()
    expect(await enviarTelegram('oi', { fetch: f as never, env: {} })).toBe('sem_configuracao')
    expect(
      await enviarTelegram('oi', { fetch: f as never, env: { FLOW_TELEGRAM_TOKEN: TOKEN } }),
    ).toBe('sem_configuracao')
    expect(f).not.toHaveBeenCalled()
  })

  test('resposta 200 faz POST na API do bot', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    expect(await enviarTelegram('olá', { fetch: f as never, env })).toBe('enviado')
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      chat_id: '42',
      text: 'olá',
      disable_web_page_preview: true,
    })
  })

  test('resposta 500 devolve falhou sem lançar e sem o token no log', async () => {
    const f = vi.fn().mockResolvedValue({ ok: false, status: 500 })
    expect(await enviarTelegram('oi', { fetch: f as never, env })).toBe('falhou')
    expect(JSON.stringify(registros)).not.toContain(TOKEN)
  })

  test('exceção (mesmo com o token na mensagem) devolve falhou e não vaza o token', async () => {
    const f = vi.fn().mockRejectedValue(new Error(`fetch failed https://x/bot${TOKEN}/sendMessage`))
    expect(await enviarTelegram('oi', { fetch: f as never, env })).toBe('falhou')
    expect(JSON.stringify(registros)).not.toContain(TOKEN)
  })
})
