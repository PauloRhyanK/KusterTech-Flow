import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import type { SessaoAtual } from '@/lib/auth/sessao'

const { redirectMock, obterSessaoMock, responderMock, aprovarMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`)
  }),
  obterSessaoMock: vi.fn<() => Promise<SessaoAtual | null>>(),
  responderMock: vi.fn(),
  aprovarMock: vi.fn(),
}))

vi.mock('next/navigation', () => ({ redirect: redirectMock }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/log', () => ({ log: { error: vi.fn() } }))
vi.mock('@/lib/modulos-rota', () => ({ exigirModulo: vi.fn() }))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: obterSessaoMock }))
vi.mock('@/modules/fabrica-operacao/planejamento', () => ({
  responderNoPlanejamento: responderMock,
}))
vi.mock('@/modules/fabrica-operacao/service', () => ({ aprovarRevisao: aprovarMock }))

import { aprovarNoAcompanhamentoAction, responderNoAcompanhamentoAction } from './actions'

const sujeito: Sujeito = { usuarioId: randomUUID(), papeis: [{ papel: 'ADMIN', clienteId: null }] }
const sessao: SessaoAtual = {
  sessaoId: 'ses-1',
  usuario: { id: sujeito.usuarioId, nome: 'Admin', email: 'a@kustertech.com.br', tema: 'sistema' },
  sujeito,
}

function formulario(campos: Record<string, string>): FormData {
  const form = new FormData()
  for (const [k, v] of Object.entries(campos)) form.set(k, v)
  return form
}

const demandaId = randomUUID()
const revisaoId = randomUUID()
const hash = 'a'.repeat(64)

beforeEach(() => {
  vi.clearAllMocks()
  obterSessaoMock.mockResolvedValue(sessao)
})

describe('responderNoAcompanhamentoAction', () => {
  test('sessão nula redireciona para /entrar sem chamar o service', async () => {
    obterSessaoMock.mockResolvedValue(null)
    await expect(responderNoAcompanhamentoAction({}, formulario({ demandaId }))).rejects.toThrow(
      'NEXT_REDIRECT:/entrar',
    )
    expect(responderMock).not.toHaveBeenCalled()
  })

  test('demanda inválida é recusada', async () => {
    const r = await responderNoAcompanhamentoAction({}, formulario({ demandaId: 'x', texto: 'ok' }))
    expect(r.erro).toBe('Resposta inválida.')
    expect(responderMock).not.toHaveBeenCalled()
  })

  test('delega ao service com o sujeito da sessão', async () => {
    const r = await responderNoAcompanhamentoAction({}, formulario({ demandaId, texto: 'Sim' }))
    expect(r.sucesso).toBe('Recebido.')
    expect(responderMock).toHaveBeenCalledWith(sujeito, demandaId, {
      texto: 'Sim',
      opcao: null,
      fonteId: null,
    })
  })
})

describe('aprovarNoAcompanhamentoAction', () => {
  test('sessão nula redireciona para /entrar sem chamar o service', async () => {
    obterSessaoMock.mockResolvedValue(null)
    await expect(
      aprovarNoAcompanhamentoAction({}, formulario({ demandaId, revisaoId, hash })),
    ).rejects.toThrow('NEXT_REDIRECT:/entrar')
    expect(aprovarMock).not.toHaveBeenCalled()
  })

  test('hash inválido é recusado', async () => {
    for (const ruim of ['', 'abc', 'G'.repeat(64), 'A'.repeat(64)]) {
      const r = await aprovarNoAcompanhamentoAction(
        {},
        formulario({ demandaId, revisaoId, hash: ruim }),
      )
      expect(r.erro).toBe('Versão inválida.')
    }
    expect(aprovarMock).not.toHaveBeenCalled()
  })

  test('revisaoId inválido é recusado', async () => {
    const r = await aprovarNoAcompanhamentoAction(
      {},
      formulario({ demandaId, revisaoId: 'nao-uuid', hash }),
    )
    expect(r.erro).toBe('Versão inválida.')
    expect(aprovarMock).not.toHaveBeenCalled()
  })

  test('aprova com revisaoId e hash válidos', async () => {
    const r = await aprovarNoAcompanhamentoAction({}, formulario({ demandaId, revisaoId, hash }))
    expect(r.sucesso).toContain('Aprovado')
    expect(aprovarMock).toHaveBeenCalledWith(sujeito, { revisaoId, hash })
  })
})
