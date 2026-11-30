import { describe, expect, test } from 'vitest'
import { lerContasDeclaradas, lerModeloEscolhido } from './contas'
import type { ContaLigada } from './roteamento'

const CONTAS: ContaLigada[] = [
  {
    chave: 'fabrica-reserva',
    executor: 'claude',
    ordem: 2,
    modeloPadrao: 'sonnet',
    modelos: ['opus', 'sonnet'],
  },
  {
    chave: 'fabrica',
    executor: 'claude',
    ordem: 1,
    modeloPadrao: 'sonnet',
    modelos: ['opus', 'sonnet', 'haiku'],
  },
  {
    chave: 'fabrica-codex',
    executor: 'codex',
    ordem: 3,
    modeloPadrao: 'gpt-6.2-sol',
    modelos: ['gpt-6.2-sol', 'gpt-6.2-astra'],
  },
]

describe('lerContasDeclaradas', () => {
  test('lista separada por vírgula, com espaços', () => {
    expect(lerContasDeclaradas('fabrica, fabrica-reserva')).toEqual(
      new Set(['fabrica', 'fabrica-reserva']),
    )
  })
  test('sem cabeçalho → vazio', () => {
    expect(lerContasDeclaradas(null)).toEqual(new Set())
    expect(lerContasDeclaradas('')).toEqual(new Set())
  })
  test('ignora nomes inválidos', () => {
    expect(lerContasDeclaradas('fabrica,Root!,../x,,fabrica-agy')).toEqual(
      new Set(['fabrica', 'fabrica-agy']),
    )
  })
})

describe('lerModeloEscolhido', () => {
  test("'claude:opus' → a primeira conta Claude pela ordem", () => {
    expect(lerModeloEscolhido('claude:opus', CONTAS)).toEqual({
      executor: 'claude',
      conta: 'fabrica',
      modelo: 'opus',
    })
  })
  test("'codex:gpt-6.2-astra' → conta do Codex", () => {
    expect(lerModeloEscolhido('codex:gpt-6.2-astra', CONTAS)).toEqual({
      executor: 'codex',
      conta: 'fabrica-codex',
      modelo: 'gpt-6.2-astra',
    })
  })
  test('modelo fora da lista, executor sem conta ou formato ruim → null', () => {
    expect(lerModeloEscolhido('codex:inexistente', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('agy:gemini-4-neon-high', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('conteiner:x', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('opus', CONTAS)).toBeNull()
    expect(lerModeloEscolhido('', CONTAS)).toBeNull()
  })
})
