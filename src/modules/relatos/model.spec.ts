import { describe, expect, test } from 'vitest'
import {
  anexosParaCopiar,
  caminhoDoAnexo,
  MENSAGEM_AUTOMATICA,
  primeiraLinhaUtil,
  proximaTentativa,
  proximoAndamento,
  quandoEmBrasilia,
  relatosNovos,
  sinaisNovos,
  situacaoDoSistema,
  textoSemNomes,
} from './model'

const MIN = 60_000
const agora = new Date('2026-11-26T15:00:00.000Z')

describe('textoSemNomes', () => {
  test('troca o nome completo e cada parte, só em palavra inteira', () => {
    expect(
      textoSemNomes('A Maria da Silva pediu; maria disse; Mariana fica', ['Maria da Silva']),
    ).toBe('A [pessoa] pediu; [pessoa] disse; Mariana fica')
  })
  test('ignora acento e caixa', () => {
    expect(textoSemNomes('JOSÉ ligou e jose voltou', ['José Souza'])).toBe(
      '[pessoa] ligou e [pessoa] voltou',
    )
  })
})

describe('primeiraLinhaUtil', () => {
  test('pula saudação e frase de abertura', () => {
    expect(
      primeiraLinhaUtil('Oi\n\nQuero acrescentar uma ideia\n\nVi que essa aba dá sugestões'),
    ).toBe('Vi que essa aba dá sugestões')
  })
})

describe('relatosNovos e sinaisNovos', () => {
  test('tira o repetido na mesma página (o primeiro vale)', () => {
    expect(
      relatosNovos([
        { id: 'a', n: 1 },
        { id: 'b', n: 2 },
        { id: 'a', n: 3 },
      ]),
    ).toEqual([
      { id: 'a', n: 1 },
      { id: 'b', n: 2 },
    ])
  })
  test('sinaisNovos conta pela chave tipo+autor+em', () => {
    const s = (tipo: string, em: string) => ({
      tipo: tipo as 'reforco',
      autor: { id: 'u', nome: 'N', papel: '' },
      texto: '',
      em,
    })
    expect(sinaisNovos([s('reforco', '1')], [s('reforco', '1'), s('urgencia', '2')])).toEqual([
      s('urgencia', '2'),
    ])
  })
})

describe('caminhoDoAnexo', () => {
  const base = 'https://alfa.exemplo.com/v1'
  test('aceita só o mesmo host e devolve a URL refeita com a origem cadastrada', () => {
    expect(caminhoDoAnexo(base, 'http://alfa.exemplo.com/v1/relatos/anexos/abc')).toBe(
      'https://alfa.exemplo.com/v1/relatos/anexos/abc',
    )
    expect(caminhoDoAnexo(base, 'https://outro.exemplo.com/v1/relatos/anexos/abc')).toBeNull()
    expect(caminhoDoAnexo(base, 'nada')).toBeNull()
  })
})

describe('proximoAndamento', () => {
  test('anda só para a frente e pula os intermediários', () => {
    expect(proximoAndamento('em-andamento', ['recebido'])).toBe('em-andamento')
    expect(proximoAndamento('na-fila', ['em-andamento'])).toBeNull()
    expect(proximoAndamento('recebido', ['recebido'])).toBeNull()
    expect(proximoAndamento('entregue', ['recusado'])).toBeNull()
    expect(proximoAndamento(null, [])).toBeNull()
    expect(proximoAndamento('recebido', [])).toBe('recebido')
  })
  test('mensagens automáticas exatas', () => {
    expect(MENSAGEM_AUTOMATICA.recebido).toBe('Recebemos seu relato. Você terá notícias por aqui.')
    expect(MENSAGEM_AUTOMATICA.entregue).toBe('Pronto: o que você relatou já está no ar.')
  })
})

describe('situacaoDoSistema', () => {
  const s = (p: Partial<Parameters<typeof situacaoDoSistema>[0]>) =>
    situacaoDoSistema(
      {
        estado: 'ATIVO',
        ultimaBuscaOkEm: null,
        criadoEm: new Date(agora.getTime() - 2 * MIN),
        ...p,
      },
      agora,
    )
  test('buscou há 1 min → neutro; 42 min sem buscar → erro com alerta', () => {
    expect(s({ ultimaBuscaOkEm: new Date(agora.getTime() - MIN) })).toEqual({
      texto: 'buscou há 1 min',
      tom: 'neutro',
      alerta: false,
    })
    expect(s({ ultimaBuscaOkEm: new Date(agora.getTime() - 42 * MIN) })).toEqual({
      texto: 'sem buscar há 42 min',
      tom: 'erro',
      alerta: true,
    })
  })
  test('nunca buscou → "ainda não buscou"; DESCONECTADO → "token recusado"', () => {
    expect(s({}).texto).toBe('ainda não buscou')
    expect(s({ estado: 'DESCONECTADO' })).toEqual({
      texto: 'token recusado',
      tom: 'erro',
      alerta: true,
    })
  })
})

describe('proximaTentativa', () => {
  test('1, 2, 5, 15 e depois 60 min; depois de 7 dias → null', () => {
    expect(proximaTentativa(0, agora, agora)).toEqual(new Date(agora.getTime() + MIN))
    expect(proximaTentativa(3, agora, agora)).toEqual(new Date(agora.getTime() + 15 * MIN))
    expect(proximaTentativa(9, agora, agora)).toEqual(new Date(agora.getTime() + 60 * MIN))
    const criado = new Date(agora.getTime() - 7 * 24 * 60 * MIN - MIN)
    expect(proximaTentativa(1, criado, agora)).toBeNull()
  })
})

describe('quando o relato aconteceu e os anexos que vêm junto', () => {
  test('o dia e a hora saem no horário de Brasília', () => {
    expect(quandoEmBrasilia(new Date('2026-11-26T19:38:34.504Z'))).toBe('26/11/2026 às 16:38')
  })

  test('anexosParaCopiar: um por anexo com caminho, id estável por relato e posição, nome pelo tipo', () => {
    const anexos = [
      {
        tipo: 'imagem' as const,
        bytes: 10,
        caminho: 'https://alfa.exemplo.com/v1/relatos/anexos/a',
      },
      { tipo: 'audio' as const, bytes: 10, caminho: null },
      {
        tipo: 'audio' as const,
        bytes: 10,
        caminho: 'https://alfa.exemplo.com/v1/relatos/anexos/c',
      },
    ]
    const a = anexosParaCopiar('rel-1', anexos)
    expect(a.map((x) => [x.url, x.nome])).toEqual([
      ['https://alfa.exemplo.com/v1/relatos/anexos/a', 'print-1-do-relato'],
      ['https://alfa.exemplo.com/v1/relatos/anexos/c', 'audio-3-do-relato'],
    ])
    expect(a[0]!.arquivoId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(anexosParaCopiar('rel-1', anexos)[0]!.arquivoId).toBe(a[0]!.arquivoId)
    expect(anexosParaCopiar('rel-2', anexos)[0]!.arquivoId).not.toBe(a[0]!.arquivoId)
    expect(a[1]!.arquivoId).not.toBe(a[0]!.arquivoId)
  })
})
