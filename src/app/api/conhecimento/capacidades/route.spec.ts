import { beforeEach, expect, test, vi } from 'vitest'

const { sessao, buscar, ativo } = vi.hoisted(() => ({
  sessao: vi.fn(),
  buscar: vi.fn(),
  ativo: vi.fn(),
}))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: sessao }))
vi.mock('@/lib/modulos', () => ({ moduloAtivo: ativo }))
vi.mock('@/modules/conhecimento/busca', () => ({ buscarConhecimento: buscar }))

import { GET } from './route'

const consulta = () => new Request('http://local.test/api/conhecimento/capacidades?q=reuso')

beforeEach(() => {
  vi.resetAllMocks()
  ativo.mockReturnValue(true)
})

test('credencial de máquina sem sessão não autoriza a leitura', async () => {
  sessao.mockResolvedValue(null)
  const r = await GET(
    new Request(consulta(), { headers: { Authorization: 'Bearer somente-teste' } }),
  )
  expect(r.status).toBe(401)
  expect(buscar).not.toHaveBeenCalled()
})

test('permite consultar pelo mesmo escopo da sessão e omite trechos de outras fontes', async () => {
  const sujeito = { usuarioId: 'u', papeis: [{ papel: 'ADMIN', clienteId: null }] }
  sessao.mockResolvedValue({ sujeito })
  buscar.mockResolvedValue({ itens: [{ titulo: 'SDK fictício' }], trechos: ['fora da projeção'] })
  const r = await GET(consulta())
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect(await r.json()).toEqual({ itens: [{ titulo: 'SDK fictício' }] })
  expect(buscar).toHaveBeenCalledWith(sujeito, 'reuso', {
    somenteCapacidades: true,
    incluirPropostas: false,
  })
})
