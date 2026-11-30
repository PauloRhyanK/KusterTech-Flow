import { describe, expect, test } from 'vitest'
import { ehTravaDePublicacao, motivoDaRessalva, recomendacao, ressalvaDaDemanda } from './ressalva'

const CAUDA = 'Retomar publica mesmo assim; Encerrar não publica.'
const MOTIVO = `O relatório final pede para não publicar: o servidor não tem as rotas. ${CAUDA}`
const dia = (n: number) => new Date(`2026-11-${n}T12:00:00Z`)

const trava = (n: number, motivo = MOTIVO) => ({ tipo: 'travada', dados: { motivo }, em: dia(n) })
const retomada = (n: number) => ({ tipo: 'retomada', dados: {}, em: dia(n) })
const conferida = (n: number) => ({ tipo: 'ressalva_conferida', dados: {}, em: dia(n) })

describe('trava de publicação', () => {
  test('é a trava cujo motivo termina com a frase da Fábrica', () => {
    expect(ehTravaDePublicacao(MOTIVO)).toBe(true)
    expect(ehTravaDePublicacao('o teste parou: o mesmo erro 3 ciclos seguidos')).toBe(false)
    expect(ehTravaDePublicacao(null)).toBe(false)
  })

  test('o motivo da ressalva sai sem a frase dos botões', () => {
    expect(motivoDaRessalva(MOTIVO)).toBe(
      'O relatório final pede para não publicar: o servidor não tem as rotas.',
    )
  })
})

describe('ressalva da demanda', () => {
  test('publicada mesmo assim: trava de publicação seguida da retomada', () => {
    expect(ressalvaDaDemanda([trava(26), retomada(27)])).toEqual({
      motivo: 'O relatório final pede para não publicar: o servidor não tem as rotas.',
      seguradaEm: dia(26),
      publicadaEm: dia(27),
      conferidaEm: null,
    })
  })

  test('sem retomada não há ressalva (continua esperando ou foi encerrada)', () => {
    expect(ressalvaDaDemanda([trava(26)])).toBeNull()
  })

  test('retomada de outra trava não vira ressalva', () => {
    expect(ressalvaDaDemanda([trava(26, 'o desenho parou'), retomada(27)])).toBeNull()
  })

  test('outra trava depois da de publicação não herda a retomada dela', () => {
    expect(ressalvaDaDemanda([trava(24), trava(25, 'o teste parou'), retomada(26)])).toBeNull()
  })

  test('uma trava comum posterior não apaga a ressalva já publicada', () => {
    const r = ressalvaDaDemanda([trava(24), retomada(25), trava(26, 'outra'), retomada(27)])
    expect(r?.publicadaEm).toEqual(dia(25))
  })

  test('conferida pelo Paulo guarda quando', () => {
    expect(ressalvaDaDemanda([trava(24), retomada(25), conferida(28)])?.conferidaEm).toEqual(
      dia(28),
    )
  })

  test('publicar de novo com ressalva pede nova conferência', () => {
    const eventos = [trava(22), retomada(23), conferida(24), trava(25), retomada(26)]
    expect(ressalvaDaDemanda(eventos)?.conferidaEm).toBeNull()
  })
})

describe('desfazer e recomendação', () => {
  test('reaberta volta a pedir conferência', () => {
    const reaberta = { tipo: 'ressalva_reaberta', dados: {}, em: dia(29) }
    const r = ressalvaDaDemanda([trava(24), retomada(25), conferida(28), reaberta])
    expect(r?.conferidaEm).toBeNull()
  })

  test('a recomendação depende do aviso', () => {
    expect(recomendacao('Testado só contra a simulação do back-end.')).toBe(
      'Teste você no sistema real antes de marcar.',
    )
    expect(recomendacao('O back-end mudou: rota.')).toBe(
      'O contrato com o servidor mudou. Peça à Fábrica para atualizar antes de testar.',
    )
    expect(recomendacao('O relatório final pede para não publicar: x.')).toBe(
      'Falta construir o que o aviso cita. Peça à Fábrica antes de testar.',
    )
  })
})
