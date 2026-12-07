import { describe, expect, it } from 'vitest'
import {
  contextoDaChave,
  finalDaChave,
  modelosDoExecutor,
  normalizarChaveDaApi,
  validarEdicao,
} from './edicao-da-conta'

const CHAVE = 'sk-ant-teste-' + 'a'.repeat(24)

describe('normalizarChaveDaApi', () => {
  it('tira espaços das pontas', () => {
    expect(normalizarChaveDaApi('  ' + CHAVE + '\n')).toBe(CHAVE)
  })
  it('recusa chave curta, de outro prefixo ou com espaço no meio', () => {
    expect(normalizarChaveDaApi('sk-ant-curta')).toBeNull()
    expect(normalizarChaveDaApi('sk-proj-' + 'a'.repeat(24))).toBeNull()
    expect(normalizarChaveDaApi('sk-ant-teste-aaaaaaaa aaaaaaaaaaaaaaaa')).toBeNull()
  })
})

describe('finalDaChave e contextoDaChave', () => {
  it('devolve os 4 últimos caracteres', () => {
    expect(finalDaChave('sk-ant-teste-aaaa4f2a')).toBe('4f2a')
  })
  it('monta o contexto da cifra', () => {
    expect(contextoDaChave('fabrica-api')).toBe('conta-de-execucao:fabrica-api')
  })
})

describe('modelosDoExecutor', () => {
  it('lista os modelos do executor na ordem do catálogo', () => {
    expect(modelosDoExecutor('claude')).toEqual(['opus', 'sonnet', 'haiku'])
  })
})

describe('validarEdicao', () => {
  const ok = { rotulo: ' Claude reserva ', modelos: ['opus', 'sonnet'], modeloPadrao: 'sonnet' }
  it('aceita e normaliza o rótulo', () => {
    expect(validarEdicao('claude', ok)).toEqual({
      ok: true,
      valor: { rotulo: 'Claude reserva', modelos: ['opus', 'sonnet'], modeloPadrao: 'sonnet' },
    })
  })
  it.each([
    [{ ...ok, rotulo: '   ' }, 'O nome precisa ter de 1 a 40 caracteres.'],
    [{ ...ok, rotulo: 'a'.repeat(41) }, 'O nome precisa ter de 1 a 40 caracteres.'],
    [{ ...ok, modelos: [] }, 'Escolha pelo menos um modelo.'],
    [{ ...ok, modelos: ['sonnet', 'gpt-6.2-sol'] }, 'Modelo fora do catálogo deste executor.'],
    [{ ...ok, modelos: ['sonnet', 'sonnet'] }, 'Modelo repetido.'],
    [{ ...ok, modeloPadrao: 'haiku' }, 'O modelo padrão precisa estar entre os liberados.'],
  ])('recusa %#', (entrada, erro) => {
    expect(validarEdicao('claude', entrada)).toEqual({ ok: false, erro })
  })
})
