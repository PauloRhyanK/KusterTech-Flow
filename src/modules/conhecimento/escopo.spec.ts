import { describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { escopoDoSujeito, podeLer } from './escopo'

const projetos = new Map<string, string[]>([
  ['p-a', ['cli-a']],
  ['p-b', ['cli-b']],
  ['p-flow', []],
])
const admin: Sujeito = { usuarioId: 'u', papeis: [{ papel: 'ADMIN', clienteId: null }] }
const doA: Sujeito = { usuarioId: 'v', papeis: [{ papel: 'APROVADOR', clienteId: 'cli-a' }] }
const leitor: Sujeito = { usuarioId: 'w', papeis: [{ papel: 'LEITOR', clienteId: null }] }

const item = (clienteId: string | null, projetoId: string | null) => ({ clienteId, projetoId })

describe('escopo do conhecimento', () => {
  test('admin vê tudo', () => {
    expect(escopoDoSujeito(admin, projetos)).toEqual({ global: true })
  })
  test('usuário do cliente A: empresa, cliente A e projetos do A; nada do B nem do projeto sem cliente', () => {
    const e = escopoDoSujeito(doA, projetos)
    expect(podeLer(item(null, null), e)).toBe(true)
    expect(podeLer(item('cli-a', null), e)).toBe(true)
    expect(podeLer(item(null, 'p-a'), e)).toBe(true)
    expect(podeLer(item('cli-b', null), e)).toBe(false)
    expect(podeLer(item(null, 'p-b'), e)).toBe(false)
    expect(podeLer(item(null, 'p-flow'), e)).toBe(false)
    expect(podeLer(item('cli-a', 'p-b'), e)).toBe(false)
  })
  test('sem a permissão de ler: não vê nem a empresa', () => {
    const e = escopoDoSujeito(leitor, projetos)
    expect(podeLer(item(null, null), e)).toBe(false)
  })
  test('com outra ação de leitura: LEITOR restrito ao cliente A lê pelo desenvolvimento.ler', () => {
    const doALeitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: 'cli-a' }] }
    expect(escopoDoSujeito(leitor, projetos, 'desenvolvimento.ler')).toEqual({ global: true })
    expect(escopoDoSujeito(doALeitor, projetos, 'desenvolvimento.ler')).toEqual({
      global: false,
      clientes: ['cli-a'],
      projetos: ['p-a'],
    })
  })
})
