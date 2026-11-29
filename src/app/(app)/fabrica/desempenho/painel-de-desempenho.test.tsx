import { render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { montarDesempenho, type TarefaMedida } from '@/modules/fabrica-operacao/desempenho'
import { PainelDeDesempenho } from './painel-de-desempenho'

const AGORA = new Date('2026-11-30T18:00:00Z')
const ha = (min: number) => new Date(AGORA.getTime() - min * 60_000)
const t = (mais: Partial<TarefaMedida>): TarefaMedida => ({
  tipo: 'implementacao',
  modelo: 'sonnet',
  iniciadaEm: ha(70),
  encerradaEm: ha(64),
  deuCerto: true,
  falhaTecnica: false,
  correcoes: 0,
  tokens: 1_200_000,
  esperaMs: 3 * 60_000,
  ...mais,
})

describe('PainelDeDesempenho', () => {
  test('números do topo, uma linha por modelo e tarefa, período e dica do segundo worker', () => {
    const d = montarDesempenho(
      [t({}), t({ tipo: 'revisao', modelo: 'opus', correcoes: null, tokens: 900_000 })],
      [{ criadaEm: ha(100), noArEm: ha(76) }],
      7,
      AGORA,
    )
    render(<PainelDeDesempenho d={d} />)
    expect(screen.getByText('tarefas que deram certo').previousSibling).toHaveTextContent('100%')
    expect(screen.getByText('do pedido ao ar (mediana)').previousSibling).toHaveTextContent(
      '24 min',
    )
    const linhas = screen.getAllByRole('row')
    expect(linhas).toHaveLength(3)
    expect(within(linhas[1]!).getByText('Implementação')).toBeInTheDocument()
    expect(within(linhas[1]!).getByText('1,2 mi')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '7 dias' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('status')).toHaveTextContent('Um worker dá conta')
  })

  test('sem tarefas no período, diz isso', () => {
    render(<PainelDeDesempenho d={montarDesempenho([], [], 30, AGORA)} />)
    expect(screen.getByText('Nenhuma tarefa no período.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '30 dias' })).toHaveAttribute('aria-current', 'page')
  })
})
