import { describe, expect, it } from 'vitest'
import {
  type FilaDeContas,
  TETO_ABAIXO_DO_MINIMO,
  filaHerdada,
  filaTemChave,
  lerTetos,
  lerTetosDoBanco,
  tetosHerdados,
  validarFila,
  validarTetos,
} from './fila'
import type { ContaLigada } from './roteamento'

const conta = (o: Partial<ContaLigada> & Pick<ContaLigada, 'chave'>): ContaLigada => ({
  executor: 'claude',
  tipo: 'assinatura',
  ordem: 0,
  modeloPadrao: 'opus',
  modelos: ['opus', 'sonnet'],
  ...o,
})

const LIGADAS: ContaLigada[] = [
  conta({ chave: 'fabrica' }),
  conta({ chave: 'fabrica-reserva', ordem: 1 }),
  conta({ chave: 'fabrica-sonnet', ordem: 2, modelos: ['sonnet'] }),
  conta({ chave: 'fabrica-api', ordem: 3, tipo: 'api' }),
  conta({ chave: 'fabrica-codex', executor: 'codex', modeloPadrao: 'gpt', modelos: ['gpt'] }),
  conta({ chave: 'fabrica-codex-api', executor: 'codex', tipo: 'api', modelos: [] }),
]

/** Fila de teste: o teto dado vale para a chave `fabrica-api` (a única chave da fila, na maioria dos casos). */
const fila = (contas: string[], teto: number | null = null): FilaDeContas => ({
  contas,
  tetos: teto === null ? {} : { 'fabrica-api': teto },
})

describe('validarFila', () => {
  it('aceita fila vazia', () => {
    expect(validarFila(fila([]), 'claude', 'opus', LIGADAS)).toEqual({ ok: true })
  })

  it('aceita assinatura reserva e chave com teto', () => {
    const r = validarFila(fila(['fabrica-reserva', 'fabrica-api'], 50), 'claude', 'opus', LIGADAS)
    expect(r).toEqual({ ok: true })
  })

  it('recusa conta de outro executor', () => {
    const r = validarFila(fila(['fabrica', 'fabrica-codex']), 'claude', 'opus', LIGADAS)
    expect(r).toEqual({ ok: false, erro: 'A fila só pode ter contas do mesmo executor.' })
  })

  it('recusa conta repetida', () => {
    const r = validarFila(fila(['fabrica', 'fabrica']), 'claude', 'opus', LIGADAS)
    expect(r).toEqual({ ok: false, erro: 'Conta repetida na fila.' })
  })

  it('recusa conta inexistente ou desligada', () => {
    const r = validarFila(fila(['fabrica-fantasma']), 'claude', 'opus', LIGADAS)
    expect(r).toEqual({ ok: false, erro: 'Essa conta não está ligada.' })
  })

  it('recusa conta de assinatura sem o modelo', () => {
    const r = validarFila(fila(['fabrica-sonnet']), 'claude', 'opus', LIGADAS)
    expect(r).toEqual({ ok: false, erro: 'A conta fabrica-sonnet não tem esse modelo.' })
  })

  it.each([null])('exige teto com a chave na fila (teto %s)', (teto) => {
    const r = validarFila(fila(['fabrica', 'fabrica-api'], teto), 'claude', 'opus', LIGADAS)
    expect(r).toEqual({ ok: false, erro: 'Falta o teto da conta fabrica-api.' })
    const comRotulo = validarFila(
      fila(['fabrica', 'fabrica-api'], teto),
      'claude',
      'opus',
      LIGADAS,
      {
        'fabrica-api': 'Chave de API',
      },
    )
    expect(comRotulo).toEqual({ ok: false, erro: 'Falta o teto da conta Chave de API.' })
  })

  it('recusa teto da chave abaixo de US$ 0,01 e aceita 0,01', () => {
    expect(validarFila(fila(['fabrica-api'], 0.009), 'claude', 'opus', LIGADAS)).toEqual({
      ok: false,
      erro: 'O teto mínimo é US$ 0,01.',
    })
    expect(validarFila(fila(['fabrica-api'], 0.01), 'claude', 'opus', LIGADAS)).toEqual({
      ok: true,
    })
  })

  it('recusa chave de API de executor que não é o claude', () => {
    const r = validarFila(fila(['fabrica-codex-api'], 10), 'codex', 'gpt', LIGADAS)
    expect(r).toEqual({ ok: false, erro: 'Só a chave da Anthropic é aceita por enquanto.' })
  })
})

describe('filaTemChave', () => {
  it('detecta a conta de API na fila', () => {
    expect(filaTemChave(fila(['fabrica', 'fabrica-api'], 5), LIGADAS)).toBe(true)
    expect(filaTemChave(fila(['fabrica']), LIGADAS)).toBe(false)
    expect(filaTemChave(fila([]), LIGADAS)).toBe(false)
  })
})

describe('filaHerdada', () => {
  it('tira as contas que não estão mais ligadas e mantém a ordem', () => {
    expect(filaHerdada(fila(['fabrica-desligada', 'fabrica-reserva', 'fabrica']), LIGADAS)).toEqual(
      fila(['fabrica-reserva', 'fabrica']),
    )
  })

  it('com a chave ainda ligada, o teto segue', () => {
    expect(filaHerdada(fila(['fabrica-reserva', 'fabrica-api'], 12.5), LIGADAS)).toEqual(
      fila(['fabrica-reserva', 'fabrica-api'], 12.5),
    )
  })

  it('a chave saiu: o teto dela sai junto', () => {
    const semChave = LIGADAS.filter((c) => c.chave !== 'fabrica-api')
    expect(filaHerdada(fila(['fabrica-reserva', 'fabrica-api'], 12.5), semChave)).toEqual(
      fila(['fabrica-reserva']),
    )
  })

  it('só os tetos das chaves que ficaram na fila seguem', () => {
    const f = {
      contas: ['fabrica-api', 'fabrica-api-2'],
      tetos: { 'fabrica-api': 5, 'fabrica-api-2': 7 },
    }
    const ligadas = LIGADAS.filter((c) => c.chave !== 'fabrica-api-2')
    expect(filaHerdada(f, ligadas)).toEqual({
      contas: ['fabrica-api'],
      tetos: { 'fabrica-api': 5 },
    })
  })
})

describe('validarTetos', () => {
  const ligadas = [...LIGADAS, conta({ chave: 'fabrica-api-2', ordem: 4, tipo: 'api' })]

  it('aceita duas chaves de API com os dois tetos', () => {
    const r = validarTetos(
      ['fabrica-api', 'fabrica-api-2'],
      { 'fabrica-api': 5, 'fabrica-api-2': 10 },
      ligadas,
    )
    expect(r).toEqual({ ok: true })
  })

  it('pede o teto da chave que está sem', () => {
    const r = validarTetos(['fabrica-api', 'fabrica-api-2'], { 'fabrica-api': 5 }, ligadas)
    expect(r).toEqual({ ok: false, erro: 'Falta o teto da conta fabrica-api-2.' })
  })

  it('com os rótulos, a mensagem de teto faltando traz o rótulo', () => {
    const r = validarTetos(['fabrica-api', 'fabrica-api-2'], { 'fabrica-api': 5 }, ligadas, {
      'fabrica-api-2': 'Chave do cliente X',
    })
    expect(r).toEqual({ ok: false, erro: 'Falta o teto da conta Chave do cliente X.' })
  })

  it('recusa teto abaixo do mínimo', () => {
    const r = validarTetos(['fabrica-api'], { 'fabrica-api': 0.001 }, ligadas)
    expect(r).toEqual({ ok: false, erro: TETO_ABAIXO_DO_MINIMO })
  })

  it('teto presente mas inválido (zero, negativo, acima do máximo, NaN) dá "Teto inválido", não "Falta"', () => {
    const rotulos = { 'fabrica-api': 'Chave A' }
    const erro = 'Teto inválido na conta Chave A.'
    for (const v of [0, -5, 100000.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(validarTetos(['fabrica-api'], { 'fabrica-api': v }, ligadas, rotulos)).toEqual({
        ok: false,
        erro,
      })
    }
    expect(validarTetos(['fabrica-api'], { 'fabrica-api': 100000 }, ligadas)).toEqual({ ok: true })
  })

  it('recusa teto em conta de assinatura ou fora da fila', () => {
    const erro = 'Teto de conta que não é chave de API na fila.'
    expect(validarTetos(['fabrica'], { fabrica: 5 }, ligadas)).toEqual({ ok: false, erro })
    expect(validarTetos(['fabrica'], { 'fabrica-api': 5 }, ligadas)).toEqual({ ok: false, erro })
  })
})

describe('tetosHerdados', () => {
  it('tira o teto da conta que saiu', () => {
    const r = tetosHerdados(['fabrica-api'], { 'fabrica-api': 5, 'fabrica-api-2': 10 })
    expect(r).toEqual({ 'fabrica-api': 5 })
  })
})

describe('lerTetosDoBanco', () => {
  it('lê os números e ignora o resto', () => {
    expect(lerTetosDoBanco({ 'fabrica-api': 5, b: '7', c: null, d: 2.5 })).toEqual({
      'fabrica-api': 5,
      d: 2.5,
    })
    expect(lerTetosDoBanco(null)).toEqual({})
    expect(lerTetosDoBanco([1, 2])).toEqual({})
    expect(lerTetosDoBanco('x')).toEqual({})
  })
})

describe('lerTetos', () => {
  const form = (campos: Record<string, string>) => {
    const f = new FormData()
    for (const [k, v] of Object.entries(campos)) f.set(k, v)
    return f
  }

  it('lê o campo teto:<conta> de cada conta da fila, com vírgula ou ponto', () => {
    const f = form({ 'teto:a': '50,5', 'teto:b': '20', 'teto:fora': '9' })
    expect(lerTetos(f, ['a', 'b'])).toEqual({ a: 50.5, b: 20 })
  })

  it('campo vazio ou ausente conta como sem teto', () => {
    const f = form({ 'teto:a': '  ' })
    expect(lerTetos(f, ['a', 'e'])).toEqual({})
  })

  it('guarda o valor inválido (texto, infinito, zero, negativo, acima do máximo) para o validarTetos recusar', () => {
    const f = form({
      'teto:a': 'muito',
      'teto:b': 'Infinity',
      'teto:c': '0',
      'teto:d': '-3',
      'teto:e': '100001',
    })
    const tetos = lerTetos(f, ['a', 'b', 'c', 'd', 'e'])
    expect(Object.keys(tetos)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(tetos.a).toBeNaN()
    expect(tetos.b).toBe(Number.POSITIVE_INFINITY)
    expect(tetos.c).toBe(0)
    expect(tetos.d).toBe(-3)
    expect(tetos.e).toBe(100001)
  })
})
