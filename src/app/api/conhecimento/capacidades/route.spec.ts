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

const sujeitoAdmin = { usuarioId: 'u', papeis: [{ papel: 'ADMIN', clienteId: null }] }

test('sem a permissão conhecimento.ler responde 403 e não busca', async () => {
  sessao.mockResolvedValue({
    sujeito: { usuarioId: 'u', papeis: [{ papel: 'LEITOR', clienteId: null }] },
  })
  const r = await GET(consulta())
  expect(r.status).toBe(403)
  expect(buscar).not.toHaveBeenCalled()
})

test('módulo inativo responde 404 sem consultar a sessão', async () => {
  ativo.mockReturnValue(false)
  const r = await GET(consulta())
  expect(r.status).toBe(404)
  expect(sessao).not.toHaveBeenCalled()
  expect(buscar).not.toHaveBeenCalled()
})

test.each([
  ['sem q', 'http://local.test/api/conhecimento/capacidades'],
  ['q vazio', 'http://local.test/api/conhecimento/capacidades?q=%20'],
  ['projeto que não é uuid', 'http://local.test/api/conhecimento/capacidades?q=x&projeto=abc'],
  ['propostas inválido', 'http://local.test/api/conhecimento/capacidades?q=x&propostas=2'],
])('filtros inválidos (%s) respondem 400', async (_nome, url) => {
  sessao.mockResolvedValue({ sujeito: sujeitoAdmin })
  const r = await GET(new Request(url))
  expect(r.status).toBe(400)
  expect(buscar).not.toHaveBeenCalled()
})

test('repassa projeto e propostas à busca', async () => {
  const projeto = '0b0f4f5e-6f0e-4c52-9a53-0d5e9d3f2a11'
  sessao.mockResolvedValue({ sujeito: sujeitoAdmin })
  buscar.mockResolvedValue({ itens: [], trechos: [] })
  const r = await GET(
    new Request(
      `http://local.test/api/conhecimento/capacidades?q=reuso&projeto=${projeto}&propostas=1`,
    ),
  )
  expect(r.status).toBe(200)
  expect(buscar).toHaveBeenCalledWith(sujeitoAdmin, 'reuso', {
    somenteCapacidades: true,
    incluirPropostas: true,
    projetoId: projeto,
  })
})
