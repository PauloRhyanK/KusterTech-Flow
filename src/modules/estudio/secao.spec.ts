import { describe, expect, test } from 'vitest'
import { lerSecao } from './secao'

const DOC = [
  '# Título',
  'abertura',
  '## Escopo',
  'linha do escopo',
  '### Detalhe',
  'sub do escopo',
  '## Riscos',
  'linha dos riscos',
  '## Escopo',
  'segundo escopo',
].join('\n')

describe('lerSecao', () => {
  test('devolve do `## X` até o próximo `## `, com as subseções', () => {
    expect(lerSecao(DOC, 'Escopo')).toEqual({
      texto: '## Escopo\nlinha do escopo\n### Detalhe\nsub do escopo',
    })
  })

  test('para no próximo `## `, e a última seção vai até o fim', () => {
    expect(lerSecao(DOC, 'Riscos')).toEqual({ texto: '## Riscos\nlinha dos riscos' })
    expect(lerSecao('## A\nx\ny', 'A')).toEqual({ texto: '## A\nx\ny' })
  })

  test('título repetido devolve a primeira', () => {
    const r = lerSecao(DOC, 'Escopo')
    expect('texto' in r && r.texto).not.toContain('segundo escopo')
  })

  test('ignora maiúsculas, acento e o prefixo `## ` no pedido', () => {
    expect(lerSecao(DOC, '## ESCOPO')).toEqual(lerSecao(DOC, 'Escopo'))
  })

  test('seção ausente lista as seções `##` do arquivo', () => {
    expect(lerSecao(DOC, 'Orçamento')).toEqual({
      erro: 'secao_nao_existe',
      secoes: ['Escopo', 'Riscos', 'Escopo'],
    })
  })

  test('`## ` dentro de bloco de código não abre seção', () => {
    const t = '## A\n```\n## B\n```\nfim\n## C\nx'
    expect(lerSecao(t, 'A')).toEqual({ texto: '## A\n```\n## B\n```\nfim' })
    expect(lerSecao(t, 'B')).toMatchObject({ erro: 'secao_nao_existe', secoes: ['A', 'C'] })
  })
})
