import { describe, expect, test } from 'vitest'
import {
  coberturaDoTurno,
  lerCobertura,
  registrarLeitura,
  resumoDaCobertura,
  type Cobertura,
} from './cobertura'
import type { PacoteNoTurno } from './indice-do-pacote'

const vazia: Cobertura = {
  completos: [],
  peloIndice: 0,
  lidos: [],
  cortados: [],
  naoLidos: [],
  deFora: [],
  indiceAgrupado: false,
  telasSemHtml: 0,
  mensagensForaDaJanela: 0,
}

describe('resumoDaCobertura', () => {
  test('4 completos e 33 pelo índice', () => {
    expect(
      resumoDaCobertura({ ...vazia, completos: ['a', 'b', 'c', 'd'], peloIndice: 33 }),
    ).toEqual({ texto: 'Leu 4 arquivos; os outros 33 pelo índice', tom: 'neutro' })
  })

  test('índice agrupado é aviso', () => {
    const r = resumoDaCobertura({ ...vazia, peloIndice: 300, indiceAgrupado: true })
    expect(r.tom).toBe('aviso')
    expect(r.texto).toContain('agrupado')
  })

  test('arquivo pedido que não existe é aviso e cita o caminho', () => {
    const r = resumoDaCobertura({ ...vazia, naoLidos: ['11-MILESTONES/M9.md'] })
    expect(r.tom).toBe('aviso')
    expect(r.texto).toContain('11-MILESTONES/M9.md')
  })

  test('reunião de fora é aviso', () => {
    const r = resumoDaCobertura({
      ...vazia,
      deFora: [{ fonteId: 'f1', titulo: 'Reunião 4', motivo: 'mais_de_3' }],
    })
    expect(r.tom).toBe('aviso')
  })

  test('o que o agente pediu com ler_material conta como lido', () => {
    expect(
      resumoDaCobertura({ ...vazia, completos: ['a'], peloIndice: 10, lidos: ['x.md', 'y.md'] }),
    ).toEqual({ texto: 'Leu 3 arquivos; os outros 8 pelo índice', tom: 'neutro' })
  })

  test('telas sem HTML e mensagens fora da janela são só informação', () => {
    const r = resumoDaCobertura({ ...vazia, telasSemHtml: 2, mensagensForaDaJanela: 5 })
    expect(r.tom).toBe('neutro')
    expect(r.texto).toContain('2 telas sem HTML')
    expect(r.texto).toContain('5 mensagens antigas')
  })

  test('sem nada a dizer, o texto é vazio', () => {
    expect(resumoDaCobertura(vazia)).toEqual({ texto: '', tom: 'neutro' })
  })
})

describe('registrarLeitura', () => {
  test('separa lidos, cortados e não lidos sem repetir', () => {
    const c = registrarLeitura(vazia, [
      { caminho: 'a.md', texto: 'x', cortado: false },
      { caminho: 'b.md', texto: 'x', cortado: true },
      { caminho: 'c.md', erro: 'nao_existe' },
      { caminho: 'd.md', erro: 'secao_nao_existe', secoes: [] },
    ])
    expect(c.lidos).toEqual(['a.md', 'b.md'])
    expect(c.cortados).toEqual(['b.md'])
    expect(c.naoLidos).toEqual(['c.md', 'd.md'])
    const d = registrarLeitura(c, [{ caminho: 'a.md', texto: 'x', cortado: false }])
    expect(d.lidos).toEqual(['a.md', 'b.md'])
  })

  test('um arquivo lido depois tira o aviso de não lido', () => {
    const c = registrarLeitura(vazia, [{ caminho: 'c.md', erro: 'nao_existe' }])
    const d = registrarLeitura(c, [{ caminho: 'c.md', texto: 'ok', cortado: false }])
    expect(d.naoLidos).toEqual([])
  })
})

describe('coberturaDoTurno', () => {
  const pacote = (o: Partial<PacoteNoTurno>): PacoteNoTurno => ({
    pacoteId: 'p',
    titulo: 'CAIS',
    indice: null,
    caminhos: null,
    pastas: null,
    readme: null,
    ...o,
  })
  const entrada = (caminho: string) => ({
    caminho,
    titulo: caminho,
    tamanho: 1,
    estado: 'pronto' as const,
  })

  test('README e reunião inteira são completos; o resto do pacote vai pelo índice', () => {
    const c = coberturaDoTurno({
      pacotes: [
        pacote({ indice: [entrada('README.md'), entrada('a.md'), entrada('b.md')], readme: 'x' }),
      ],
      agrupado: false,
      reunioes: [
        { titulo: 'Reunião 1', cortada: false, trechos: 3 },
        { titulo: 'Reunião 2', cortada: true, trechos: 3 },
      ],
      deFora: [],
      telasSemHtml: 0,
      mensagensForaDaJanela: 0,
    })
    expect(c.completos).toEqual(['README: CAIS', 'Reunião 1'])
    expect(c.peloIndice).toBe(2)
    expect(c.indiceAgrupado).toBe(false)
  })

  test('índice agrupado conta os arquivos pelas pastas', () => {
    const c = coberturaDoTurno({
      pacotes: [
        pacote({
          pastas: [
            { pasta: 'a', arquivos: 7 },
            { pasta: 'b', arquivos: 3 },
          ],
        }),
      ],
      agrupado: true,
      reunioes: [],
      deFora: [],
      telasSemHtml: 0,
      mensagensForaDaJanela: 0,
    })
    expect(c.peloIndice).toBe(10)
    expect(c.indiceAgrupado).toBe(true)
  })
})

describe('lerCobertura', () => {
  test('lixo vira nulo e o que está certo volta igual', () => {
    expect(lerCobertura(null)).toBeNull()
    expect(lerCobertura({ completos: 3 })).toBeNull()
    const c = { ...vazia, completos: ['a'], peloIndice: 2 }
    expect(lerCobertura(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })
})
