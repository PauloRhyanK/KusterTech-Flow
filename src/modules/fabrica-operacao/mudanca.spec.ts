import { describe, expect, test } from 'vitest'
import {
  afetadasPelaPendente,
  conferirMudanca,
  quadroDaMudanca,
  situacaoDaEtapa,
  type Andamento,
} from './mudanca'
import type { DefinicaoDaEtapa } from './plano'

const def = (chave: string, extra: Partial<DefinicaoDaEtapa> = {}): DefinicaoDaEtapa => ({
  chave,
  tipo: 'implementacao',
  papel: 'engenheiro',
  instrucoes: `faça ${chave}`,
  verificacao: 'pnpm test',
  repositorioId: 'r',
  arquivos: ['src/a.ts'],
  dependeDe: [],
  prioridade: 0,
  ...extra,
})

describe('situacaoDaEtapa', () => {
  test('agrupa os estados como o dono entende', () => {
    expect(situacaoDaEtapa('mergeada')).toBe('pronta')
    expect(situacaoDaEtapa('concluida')).toBe('pronta')
    expect(situacaoDaEtapa('aguardando_gates')).toBe('em_andamento')
    expect(situacaoDaEtapa('executando')).toBe('em_andamento')
    expect(situacaoDaEtapa('pendente')).toBe('nao_comecou')
    expect(situacaoDaEtapa('bloqueada')).toBe('travada')
  })
})

describe('conferirMudanca', () => {
  const andamento: Andamento[] = [
    { chave: 'a', situacao: 'pronta' },
    { chave: 'b', situacao: 'em_andamento' },
    { chave: 'c', situacao: 'nao_comecou' },
  ]
  test('mudança coerente com o plano novo e com o andamento passa', () => {
    expect(
      conferirMudanca(
        {
          resumo: 'Entra na c e cria a d.',
          etapas: [
            { chave: 'a', efeito: 'sem_mudanca' },
            { chave: 'c', efeito: 'muda' },
            { chave: 'd', efeito: 'nova' },
          ],
        },
        ['a', 'b', 'c', 'd'],
        andamento,
      ),
    ).toEqual([])
  })
  test('não dá para "mudar" etapa pronta (é "refaz" numa etapa nova), nem citar etapa que não existe', () => {
    const p = conferirMudanca(
      {
        resumo: 'x',
        etapas: [
          { chave: 'a', efeito: 'muda' },
          { chave: 'z', efeito: 'nova' },
          { chave: 'c', efeito: 'sai' },
        ],
      },
      ['a', 'b', 'c'],
      andamento,
    ).join(' ')
    expect(p).toMatch(/"a" já está pronta/)
    expect(p).toMatch(/"z" não está no plano/)
    expect(p).toMatch(/"c" está marcada como saindo/)
  })
  test('"nova" precisa ser etapa que não existia; "sai" precisa ter saído', () => {
    const p = conferirMudanca(
      { resumo: 'x', etapas: [{ chave: 'b', efeito: 'nova' }] },
      ['a', 'b', 'c'],
      andamento,
    ).join(' ')
    expect(p).toMatch(/"b" já existia/)
  })
})

describe('afetadasPelaPendente', () => {
  test('etapas que saem ou mudam de forma material (a mesma regra da aprovação)', () => {
    const aprovadas = [def('a'), def('b'), def('c'), def('e')]
    const propostas = [
      def('a', { prioridade: 5, instrucoes: 'texto melhor' }), // não material: o PR serve
      def('b', { verificacao: 'pnpm test:integration' }),
      def('e', { papel: 'revisor' }),
      def('d'),
    ]
    expect([...afetadasPelaPendente(aprovadas, propostas)].sort()).toEqual(['b', 'c', 'e'])
  })
  test('sem versão pendente com etapas, nada é afetado', () => {
    expect(afetadasPelaPendente([def('a')], null).size).toBe(0)
  })
})

describe('quadroDaMudanca', () => {
  test('marca cada etapa como o dono entende, com a segurada por cima do que o planejador disse', () => {
    const q = quadroDaMudanca({
      mudanca: {
        resumo: 'Entra na etapa envio e cria a pdf.',
        etapas: [
          { chave: 'dados-do-relatorio', efeito: 'sem_mudanca' },
          { chave: 'envio', efeito: 'muda' },
          { chave: 'pdf', efeito: 'nova' },
          { chave: 'cabecalho', efeito: 'muda' },
          { chave: 'tela-v2', efeito: 'refaz' },
          { chave: 'velha', efeito: 'sai' },
        ],
      },
      andamento: [
        { chave: 'dados-do-relatorio', situacao: 'pronta' },
        { chave: 'envio', situacao: 'nao_comecou' },
        { chave: 'cabecalho', situacao: 'em_andamento' },
        { chave: 'velha', situacao: 'nao_comecou' },
      ],
      seguradas: new Set(['cabecalho']),
    })
    expect(q.resumo).toBe('Entra na etapa envio e cria a pdf.')
    expect(q.etapas.map((e) => [e.nome, e.marca])).toEqual([
      ['Dados do relatorio', 'pronta'],
      ['Envio', 'muda'],
      ['Pdf', 'nova'],
      ['Cabecalho', 'segurada'],
      ['Tela v2', 'refaz'],
      ['Velha', 'sai'],
    ])
  })
})
