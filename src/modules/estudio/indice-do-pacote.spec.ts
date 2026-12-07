import { describe, expect, test } from 'vitest'
import {
  arquivosParecidos,
  conteudoDaPastaMaisProxima,
  montarIndice,
  montarIndicesDoTurno,
  tituloDoArquivo,
} from './indice-do-pacote'

const pacote = (arquivos: { caminho: string; texto: string | null }[]) => ({
  id: 'p1',
  titulo: 'cais.zip',
  arquivos,
})

describe('tituloDoArquivo', () => {
  test('título vem do primeiro "# "', () => {
    expect(tituloDoArquivo('docs/a.md', 'texto\n## Sub\n# Visão geral\n# Outro')).toBe(
      'Visão geral',
    )
  })
  test('sem título usa o nome', () => {
    expect(tituloDoArquivo('docs/a.md', 'só texto')).toBe('a.md')
    expect(tituloDoArquivo('docs/b.pdf', null)).toBe('b.pdf')
  })
})

describe('montarIndice', () => {
  test('pdf sem texto fica processando', () => {
    const { pacote: p, agrupado } = montarIndice(
      pacote([
        { caminho: 'a.md', texto: '# A\ncorpo' },
        { caminho: 'b.pdf', texto: null },
      ]),
    )
    expect(agrupado).toBe(false)
    expect(p.indice).toEqual([
      { caminho: 'a.md', titulo: 'A', tamanho: 9, estado: 'pronto' },
      { caminho: 'b.pdf', titulo: 'b.pdf', tamanho: 0, estado: 'processando' },
    ])
    expect(p.pastas).toBeNull()
    expect(p.readme).toBeNull()
  })

  test('README.md e 00-README.md da raiz vão inteiros até 20 KB', () => {
    expect(montarIndice(pacote([{ caminho: 'README.md', texto: 'leia' }])).pacote.readme).toBe(
      'leia',
    )
    expect(montarIndice(pacote([{ caminho: '00-README.md', texto: 'ordem' }])).pacote.readme).toBe(
      'ordem',
    )
  })

  test('README dentro da pasta raiz única do zip conta como da raiz; o de subpasta, não', () => {
    const a = montarIndice(
      pacote([
        { caminho: 'cais/00-README.md', texto: 'raiz' },
        { caminho: 'cais/x/README.md', texto: 'fundo' },
      ]),
    )
    expect(a.pacote.readme).toBe('raiz')
    const b = montarIndice(
      pacote([
        { caminho: 'a/README.md', texto: 'a' },
        { caminho: 'b/c.md', texto: 'c' },
      ]),
    )
    expect(b.pacote.readme).toBeNull()
    const c = montarIndice(
      pacote([
        { caminho: 'README.md', texto: 'topo' },
        { caminho: 'x/README.md', texto: 'fundo' },
      ]),
    )
    expect(c.pacote.readme).toBe('topo')
  })

  test('acima de 20 KB o README é cortado em 20 KB', () => {
    const { pacote: p } = montarIndice(
      pacote([{ caminho: 'README.md', texto: 'x'.repeat(25_000) }]),
    )
    expect(p.readme).toHaveLength(20_000)
  })

  test('README ainda processando fica nulo', () => {
    expect(montarIndice(pacote([{ caminho: 'README.md', texto: null }])).pacote.readme).toBeNull()
  })

  test('pacote de 115 arquivos que não cabe com títulos leva só os caminhos, sem agrupar', () => {
    const arquivos = Array.from({ length: 115 }, (_, i) => ({
      caminho: `agroflow-planejamento/02-canvas/02-inventario/AREA-${i}.md`,
      texto: `# Ficha de telas da área número ${i} com um título bem comprido\ncorpo`,
    }))
    const { pacote: p, agrupado } = montarIndice(pacote(arquivos))
    expect(agrupado).toBe(false)
    expect(p.indice).toBeNull()
    expect(p.pastas).toBeNull()
    expect(p.caminhos).toHaveLength(115)
    expect(p.caminhos).toContain('agroflow-planejamento/02-canvas/02-inventario/AREA-7.md')
  })

  test('índice acima de 12 000 caracteres vira pastas e agrupado = true', () => {
    const arquivos = Array.from({ length: 300 }, (_, i) => ({
      caminho: `${i % 2 === 0 ? 'telas' : 'regras'}/documento-com-nome-comprido-${i}.md`,
      texto: `# Título ${i}\ncorpo`,
    }))
    const { pacote: p, agrupado } = montarIndice(pacote(arquivos))
    expect(agrupado).toBe(true)
    expect(p.indice).toBeNull()
    expect(p.pastas).toEqual([
      { pasta: 'regras', arquivos: 150 },
      { pasta: 'telas', arquivos: 150 },
    ])
  })

  test('o teto é um parâmetro', () => {
    const { agrupado } = montarIndice(pacote([{ caminho: 'a/b.md', texto: 'x' }]), 5)
    expect(agrupado).toBe(true)
  })

  test('pastas ainda acima do teto agrupam só pelo primeiro nível', () => {
    const arquivos = Array.from({ length: 400 }, (_, i) => ({
      caminho: `n${i % 40}/sub-pasta-bem-comprida-${i % 97}/arquivo-${i}.md`,
      texto: 'x',
    }))
    const { pacote: p, agrupado } = montarIndice(pacote(arquivos), 1_500)
    expect(agrupado).toBe(true)
    expect(p.pastas).toHaveLength(40)
    expect(p.pastas!.every((x) => !x.pasta.includes('/'))).toBe(true)
    expect(p.pastas!.reduce((n, x) => n + x.arquivos, 0)).toBe(400)
  })
})

describe('montarIndicesDoTurno', () => {
  const grande = (id: string, n: number) => ({
    id,
    titulo: id,
    arquivos: Array.from({ length: n }, (_, i) => ({
      caminho: `pasta/documento-${i}.md`,
      texto: `# T${i}`,
    })),
  })

  test('o teto vale para o turno inteiro: o segundo pacote usa o que sobrou', () => {
    const um = montarIndice(grande('a', 60), 100_000).pacote
    const tamanho = JSON.stringify(um.indice).length
    const r = montarIndicesDoTurno([grande('a', 60), grande('b', 60)], tamanho + 100)
    expect(r.pacotes[0]!.indice).not.toBeNull()
    expect(r.pacotes[1]!.indice).toBeNull()
    expect(r.pacotes[1]!.pastas).toEqual([{ pasta: 'pasta', arquivos: 60 }])
    expect(r.agrupado).toBe(true)
  })

  test('cabendo tudo, nada agrupa', () => {
    const r = montarIndicesDoTurno([grande('a', 3), grande('b', 3)], 12_000)
    expect(r.agrupado).toBe(false)
    expect(r.pacotes.every((p) => p.indice !== null)).toBe(true)
  })
})

describe('arquivosParecidos', () => {
  const existentes = ['p/inv/COM.md', 'p/inv/STK.md', 'p/prompts/COM.md', 'p/README.md']

  test('caminho errado numa pasta que existe: os arquivos dessa pasta', () => {
    expect(arquivosParecidos('p/inv/EST.md', existentes)).toEqual(['p/inv/COM.md', 'p/inv/STK.md'])
  })

  test('pasta que não existe: os arquivos de mesmo nome, sem caixa nem extensão', () => {
    expect(arquivosParecidos('p/ux/com.txt', existentes)).toEqual([
      'p/inv/COM.md',
      'p/prompts/COM.md',
    ])
  })

  test('nada parecido: lista vazia', () => {
    expect(arquivosParecidos('x/y/z.md', existentes)).toEqual([])
  })
})

describe('conteudoDaPastaMaisProxima', () => {
  const existentes = ['p/inv/COM.md', 'p/inv/STK.md', 'p/prompts/COM.md', 'p/README.md']

  test('pasta que não existe: o que há um nível abaixo da pasta acima que existe', () => {
    expect(conteudoDaPastaMaisProxima('p/inventario/', existentes)).toEqual([
      'p/inv/',
      'p/prompts/',
      'p/README.md',
    ])
    expect(conteudoDaPastaMaisProxima('p/inv/telas/', existentes)).toEqual([
      'p/inv/COM.md',
      'p/inv/STK.md',
    ])
  })

  test('nada acima: o topo do pacote', () => {
    expect(conteudoDaPastaMaisProxima('x/y/', existentes)).toEqual(['p/'])
  })
})
