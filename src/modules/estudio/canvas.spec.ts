import { describe, expect, test } from 'vitest'
import {
  alvosDeNavegacao,
  lerLinkDoElemento,
  mapaDoCanvas,
  normalizarNavegacao,
  rotuloDaVersao,
  situacaoDaTela,
} from './canvas'

describe('situacaoDaTela', () => {
  test('sem versões → neutra "Rascunho"', () => {
    expect(situacaoDaTela([])).toEqual({
      bola: 'neutra',
      rotulo: 'Rascunho',
      atual: null,
      aprovada: null,
    })
  })

  test('v2 aprovada e mais nova → ok "Aprovada v2"', () => {
    expect(
      situacaoDaTela([
        { numero: 1, estado: 'substituida' },
        { numero: 2, estado: 'aprovada' },
      ]),
    ).toEqual({ bola: 'ok', rotulo: 'Aprovada v2', atual: 2, aprovada: 2 })
  })

  test('v2 aprovada e v3 proposta → warn "v3 em revisão"', () => {
    expect(
      situacaoDaTela([
        { numero: 3, estado: 'proposta' },
        { numero: 2, estado: 'aprovada' },
      ]),
    ).toEqual({ bola: 'warn', rotulo: 'v3 em revisão', atual: 3, aprovada: 2 })
  })

  test('só v1 proposta → warn "v1 em revisão"', () => {
    expect(situacaoDaTela([{ numero: 1, estado: 'proposta' }])).toEqual({
      bola: 'warn',
      rotulo: 'v1 em revisão',
      atual: 1,
      aprovada: null,
    })
  })

  test('v3 recusada depois da v2 aprovada → ok "Aprovada v2"', () => {
    expect(
      situacaoDaTela([
        { numero: 2, estado: 'aprovada' },
        { numero: 3, estado: 'recusada' },
      ]),
    ).toEqual({ bola: 'ok', rotulo: 'Aprovada v2', atual: 2, aprovada: 2 })
  })
})

describe('rotuloDaVersao', () => {
  test('cada estado tem texto e tom', () => {
    expect(rotuloDaVersao('proposta')).toEqual({ texto: 'Revisar', tom: 'atencao' })
    expect(rotuloDaVersao('aprovada')).toEqual({ texto: 'Aprovada', tom: 'sucesso' })
    expect(rotuloDaVersao('substituida')).toEqual({ texto: 'Antiga', tom: 'neutro' })
    expect(rotuloDaVersao('antiga')).toEqual({ texto: 'Antiga', tom: 'neutro' })
    expect(rotuloDaVersao('recusada')).toEqual({ texto: 'Recusada', tom: 'neutro' })
  })
})

describe('mapaDoCanvas', () => {
  const telas = [
    { id: 'c', nome: 'Fila do dia', trilha: 'Recepção', ordem: 3 },
    { id: 'd', nome: 'Rascunho solto', trilha: '', ordem: 0 },
    { id: 'b', nome: 'Confirmar', trilha: 'Paciente', ordem: 2 },
    { id: 'a', nome: 'Escolher horário', trilha: 'Paciente', ordem: 1 },
  ]

  test('agrupa "Paciente" antes de "Recepção" pela ordem', () => {
    const mapa = mapaDoCanvas(telas)
    expect(mapa.map((g) => g.trilha).slice(0, 2)).toEqual(['Paciente', 'Recepção'])
    expect(mapa[0]!.telas.map((t) => t.id)).toEqual(['a', 'b'])
  })

  test('trilha vazia vai para "Sem jornada" no fim', () => {
    const mapa = mapaDoCanvas(telas)
    expect(mapa.at(-1)!.trilha).toBe('Sem jornada')
    expect(mapa.at(-1)!.telas.map((t) => t.id)).toEqual(['d'])
  })

  test('numera 1..4 em todo o canvas', () => {
    const ns = mapaDoCanvas(telas).flatMap((g) => g.telas.map((t) => [t.id, t.n]))
    expect(ns).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
      ['d', 4],
    ])
  })
})

describe('normalizarNavegacao', () => {
  const externos = new Map([['tela-2', 'frameB']])

  test('data-ir de tela com externoId vira data-doop-on="click" data-doop-action="navigate:<frame>"', () => {
    expect(normalizarNavegacao('<button data-ir="tela-2">Ir</button>', externos)).toBe(
      '<button data-doop-on="click" data-doop-action="navigate:frameB">Ir</button>',
    )
  })

  test('data-ir sem externoId fica', () => {
    const html = '<a data-ir="tela-9">Ir</a>'
    expect(normalizarNavegacao(html, externos)).toBe(html)
  })

  test('não mexe em data-ir dentro de <script> ou de comentário', () => {
    const html =
      '<script>const s = \'<b data-ir="tela-2">\'</script><!-- <i data-ir="tela-2"> --><p data-ir="tela-2">x</p>'
    expect(normalizarNavegacao(html, externos)).toBe(
      '<script>const s = \'<b data-ir="tela-2">\'</script><!-- <i data-ir="tela-2"> --><p data-doop-on="click" data-doop-action="navigate:frameB">x</p>',
    )
  })

  test('atributo com aspas simples também', () => {
    expect(normalizarNavegacao("<a class='x' data-ir='tela-2'>Ir</a>", externos)).toBe(
      '<a class=\'x\' data-doop-on="click" data-doop-action="navigate:frameB">Ir</a>',
    )
  })
})

describe('alvosDeNavegacao', () => {
  test('lê data-ir e navigate:, ignora back e url', () => {
    const html = [
      '<a data-ir="tela-1">a</a>',
      '<b data-doop-on="click" data-doop-action="navigate:frameX">b</b>',
      '<c data-doop-on="click" data-doop-action="back">c</c>',
      '<d data-doop-on="click" data-doop-action="url:https://exemplo.invalid">d</d>',
    ].join('')
    expect(alvosDeNavegacao(html)).toEqual([{ telaId: 'tela-1' }, { frameId: 'frameX' }])
  })
})

describe('lerLinkDoElemento', () => {
  const origem = 'https://oficina.exemplo.ts.net:8443'

  test('link válido → {canvas, frame, elemento}', () => {
    expect(lerLinkDoElemento(`${origem}/c/CanvasA1?frame=FrameB2&element=el_3-x`, origem)).toEqual({
      canvas: 'CanvasA1',
      frame: 'FrameB2',
      elemento: 'el_3-x',
    })
  })

  test('outra origem → null', () => {
    expect(
      lerLinkDoElemento('https://outro.exemplo.invalid/c/C?frame=F&element=E', origem),
    ).toBeNull()
  })

  test('sem element → null', () => {
    expect(lerLinkDoElemento(`${origem}/c/C?frame=F`, origem)).toBeNull()
  })

  test('element com caractere fora de [A-Za-z0-9_-] → null', () => {
    expect(lerLinkDoElemento(`${origem}/c/C?frame=F&element=a%22b`, origem)).toBeNull()
    expect(lerLinkDoElemento(`${origem}/c/C?frame=F&element=a.b`, origem)).toBeNull()
  })

  test('javascript: → null', () => {
    expect(lerLinkDoElemento('javascript:alert(1)//c/C?frame=F&element=E', origem)).toBeNull()
  })
})
