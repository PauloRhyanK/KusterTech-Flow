import { describe, expect, test, vi } from 'vitest'

// a recepção importa o banco; nada aqui conecta
vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://x:x@127.0.0.1:1/x'
})

vi.mock('@/lib/modulos', () => ({ moduloAtivo: () => true }))
vi.mock('@/modules/fabrica-operacao/recepcao', async (original) => ({
  ...(await original<typeof import('@/modules/fabrica-operacao/recepcao')>()),
  // devolve o tamanho do que a rota leu: a recepção decide o limite por tipo de execução
  receberResultadoDoWorker: vi.fn(async (_id: string, e: { corpo: () => Promise<string> }) => ({
    status: 200,
    corpo: { lidos: (await e.corpo()).length },
  })),
}))

// importados no topo (os vi.mock acima são içados): carregar a rota e o service leva segundos
// sob a suíte inteira e, dentro do teste, estourava o limite de 5s
import { LIMITE_DO_DESENHO } from '@/modules/fabrica-operacao/service'
import { POST } from './route'

describe('rota do resultado do worker', () => {
  test('lê o corpo inteiro de um desenho grande (o limite por tipo fica na recepção)', async () => {
    const corpo = JSON.stringify({ html: 'a'.repeat(LIMITE_DO_DESENHO) })
    // pela rede o corpo chega em pedaços, não num bloco só
    const bytes = new TextEncoder().encode(corpo)
    const pedacos = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 8192) c.enqueue(bytes.slice(i, i + 8192))
        c.close()
      },
    })
    const req = new Request('http://local/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: pedacos,
      duplex: 'half',
    } as RequestInit)
    const r = await POST(req, { params: Promise.resolve({ id: 'x' }) })
    expect(await r.json()).toEqual({ lidos: corpo.length })
  })
})
