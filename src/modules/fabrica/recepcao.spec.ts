import { beforeEach, describe, expect, test, vi } from 'vitest'

const { mockDb, mockConsertos } = vi.hoisted(() => ({
  mockConsertos: { consertosParaAFabrica: vi.fn(), aplicarConsertosDoRetrato: vi.fn() },
  mockDb: {
    fonteDaFabrica: { findUnique: vi.fn(), update: vi.fn() },
    retratoDaFabrica: { findUnique: vi.fn() },
    $executeRaw: vi.fn(),
  },
}))

vi.mock('@/lib/db', () => ({ db: mockDb }))
vi.mock('@/lib/log', () => ({ log: { error: vi.fn() } }))
vi.mock('@/modules/fila-de-publicacao/consertos', () => mockConsertos)

import exemplo from './retrato-exemplo.json'
import { hashDoTokenDaFabrica } from './model'
import { receberRetratoDaFabrica } from './recepcao'

const AGORA = new Date('2026-11-03T21:41:00Z')
const TOKEN = 'ff_token-de-teste'

function enviar(
  corpo: unknown,
  o: { authorization?: string | null; contentType?: string | null; texto?: string } = {},
) {
  const texto = o.texto ?? JSON.stringify(corpo)
  return receberRetratoDaFabrica(
    {
      authorization: o.authorization === undefined ? `Bearer ${TOKEN}` : o.authorization,
      contentType: o.contentType === undefined ? 'application/json' : o.contentType,
      contentLength: String(Buffer.byteLength(texto)),
      corpo: async () => texto,
    },
    AGORA,
  )
}

function nenhumaEscrita() {
  expect(mockDb.fonteDaFabrica.update).not.toHaveBeenCalled()
  expect(mockDb.$executeRaw).not.toHaveBeenCalled()
}

// O retrato é gravado por um único INSERT ... ON CONFLICT condicional; devolve o SQL e os valores.
function gravacao() {
  expect(mockDb.$executeRaw).toHaveBeenCalledTimes(1)
  const [partes, ...valores] = mockDb.$executeRaw.mock.calls[0] as [
    TemplateStringsArray,
    ...unknown[],
  ]
  return { sql: partes.join('?'), valores }
}

beforeEach(() => {
  vi.resetAllMocks()
  mockDb.fonteDaFabrica.findUnique.mockResolvedValue({ id: 'f-1', revogadaEm: null })
  mockDb.retratoDaFabrica.findUnique.mockResolvedValue(null)
  mockDb.$executeRaw.mockResolvedValue(1)
  mockConsertos.consertosParaAFabrica.mockResolvedValue([])
})

const CONSERTO = {
  id: '0b6f3c2e-6a1d-4c8e-9f00-1a2b3c4d5e6f',
  estado: 'com_pr',
  runId: 'run-1',
  prUrl: 'https://github.com/kustertech-exemplo/portal/pull/9',
  motivo: null,
  em: '2026-11-03T21:39:00Z',
}

describe('fabrica / recepcao (db simulado)', () => {
  test('consulta a fonte pelo hash do token, nunca pelo token', async () => {
    await enviar(exemplo)
    expect(mockDb.fonteDaFabrica.findUnique.mock.calls[0]?.[0].where).toEqual({
      tokenHash: hashDoTokenDaFabrica(TOKEN),
    })
  })

  test('token ausente, sem esquema ou desconhecido → 401 sem escrever', async () => {
    mockDb.fonteDaFabrica.findUnique.mockResolvedValue(null)
    for (const authorization of [null, TOKEN, `Bearer ${TOKEN}`]) {
      expect((await enviar(exemplo, { authorization })).status).toBe(401)
    }
    nenhumaEscrita()
  })

  test('token revogado → 401 sem escrever', async () => {
    mockDb.fonteDaFabrica.findUnique.mockResolvedValue({ id: 'f-1', revogadaEm: new Date() })
    expect((await enviar(exemplo)).status).toBe(401)
    nenhumaEscrita()
  })

  test('tipo de conteúdo errado → 415', async () => {
    expect((await enviar(exemplo, { contentType: 'text/plain' })).status).toBe(415)
    expect((await enviar(exemplo, { contentType: null })).status).toBe(415)
    nenhumaEscrita()
  })

  test('corpo acima de 256 KB → 413, pelo cabeçalho e pelo tamanho real', async () => {
    const grande = 'x'.repeat(262_145)
    const r = await receberRetratoDaFabrica(
      {
        authorization: `Bearer ${TOKEN}`,
        contentType: 'application/json',
        contentLength: '262145',
        corpo: async () => {
          throw new Error('não deve ler')
        },
      },
      AGORA,
    )
    expect(r.status).toBe(413)
    expect((await enviar(null, { texto: grande })).status).toBe(413)
    nenhumaEscrita()
  })

  test('JSON quebrado ou fora do contrato → 400 sem ecoar o conteúdo', async () => {
    const intruso = { ...exemplo, segredo: 'valor-que-nao-pode-voltar' }
    for (const r of [
      await enviar(null, { texto: '{valor-que-nao-pode-voltar' }),
      await enviar(intruso),
      await enviar({ ...exemplo, versao: 2 }),
    ]) {
      expect(r.status).toBe(400)
      expect(r.corpo).toEqual({ erro: 'Corpo inválido.' })
      expect(JSON.stringify(r.corpo)).not.toContain('valor-que-nao-pode-voltar')
    }
    nenhumaEscrita()
  })

  test('geradoEm mais de 5 min no futuro → 400 sem gravar', async () => {
    const r = await enviar({ ...exemplo, geradoEm: '2026-11-03T21:46:01Z' })
    expect(r.status).toBe(400)
    nenhumaEscrita()
  })

  test('retrato não mais antigo é gravado num único comando atômico e responde 200', async () => {
    const r = await enviar(exemplo)
    expect(r).toEqual({ status: 200, corpo: { resultado: 'gravado', consertos: [] } })
    const { sql, valores } = gravacao()
    expect(sql).toContain('ON CONFLICT ("fonteId") DO UPDATE')
    expect(sql).toContain('WHERE "RetratoDaFabrica"."geradoEm" <= EXCLUDED."geradoEm"')
    expect(valores.slice(0, 3)).toEqual([
      'f-1',
      new Date(exemplo.geradoEm).toISOString(),
      AGORA.toISOString(),
    ])
  })

  test('retrato mais antigo que o guardado → 200 descartado, sem tocar no retrato', async () => {
    mockDb.retratoDaFabrica.findUnique.mockResolvedValue({
      geradoEm: new Date('2026-11-03T21:41:00Z'),
    })
    const r = await enviar(exemplo)
    expect(r).toEqual({ status: 200, corpo: { resultado: 'descartado', consertos: [] } })
    expect(mockDb.$executeRaw).not.toHaveBeenCalled()
  })

  test('corrida: um mais novo gravado no meio do caminho faz o comando não tocar a linha', async () => {
    mockDb.$executeRaw.mockResolvedValue(0)
    const r = await enviar({ ...exemplo, consertos: [CONSERTO] })
    expect(r.corpo).toEqual({ resultado: 'descartado', consertos: [] })
    expect(mockConsertos.aplicarConsertosDoRetrato).not.toHaveBeenCalled()
  })

  test('retrato gravado com consertos aplica os estados e responde os abertos', async () => {
    const aberto = {
      id: CONSERTO.id,
      repositorio: 'kustertech-exemplo/portal',
      commit: 'a'.repeat(40),
      execucaoUrl: null,
      trechoDoLog: 'Error',
      abertoEm: '2026-11-03T21:00:00Z',
    }
    mockConsertos.consertosParaAFabrica.mockResolvedValue([aberto])
    const r = await enviar({ ...exemplo, consertos: [CONSERTO] })
    expect(mockConsertos.aplicarConsertosDoRetrato).toHaveBeenCalledWith([CONSERTO], AGORA)
    expect(r).toEqual({ status: 200, corpo: { resultado: 'gravado', consertos: [aberto] } })
  })

  test('retrato sem consertos ou descartado não aplica consertos', async () => {
    await enviar(exemplo)
    mockDb.retratoDaFabrica.findUnique.mockResolvedValue({
      geradoEm: new Date('2026-11-03T21:41:00Z'),
    })
    const r = await enviar({ ...exemplo, consertos: [CONSERTO] })
    expect(r.corpo).toEqual({ resultado: 'descartado', consertos: [] })
    expect(mockConsertos.aplicarConsertosDoRetrato).not.toHaveBeenCalled()
  })

  test('falha inesperada → 500 genérico', async () => {
    mockDb.retratoDaFabrica.findUnique.mockRejectedValue(new Error('banco caiu: segredo'))
    const r = await enviar(exemplo)
    expect(r).toEqual({ status: 500, corpo: { erro: 'Falha ao registrar o retrato.' } })
  })
})
