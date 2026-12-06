import { describe, expect, test } from 'vitest'
import { montarIndice, tituloDoArquivo } from './indice-do-pacote'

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
    const { agrupado } = montarIndice(pacote([{ caminho: 'a/b.md', texto: 'x' }]), 10)
    expect(agrupado).toBe(true)
  })
})
