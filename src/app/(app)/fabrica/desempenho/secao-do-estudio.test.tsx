import { render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import type { MetricasDoEstudio } from '@/modules/estudio/metricas'
import { SecaoDoEstudio } from './secao-do-estudio'

const M: MetricasDoEstudio = {
  dias: 30,
  porIdeia: [
    {
      ideiaId: 'i1',
      titulo: 'Agenda online da Clínica Exemplo',
      turnos: 23,
      tempoMs: 48 * 60_000,
      tokens: 1_200_000,
      semMedida: 0,
      planejamentoMs: 30 * 60_000,
      execucaoMs: 18 * 60_000,
    },
    {
      ideiaId: 'i3',
      titulo: 'Importar planilhas de estoque',
      turnos: 4,
      tempoMs: 6 * 60_000,
      tokens: null,
      semMedida: 4,
      planejamentoMs: 6 * 60_000,
      execucaoMs: 0,
    },
  ],
  porModelo: [
    { modelo: 'claude:opus', turnos: 20, tempoMs: 40 * 60_000, tokens: 1_000_000, semMedida: 0 },
    { modelo: 'codex:gpt-6.2-sol', turnos: 3, tempoMs: 8 * 60_000, tokens: null, semMedida: 3 },
  ],
  porFerramenta: [
    {
      nome: 'buscar_conhecimento',
      chamadas: 12,
      tempoMs: 90_000,
      semTempo: 0,
      turnos: 5,
      origem: 'flow',
    },
    { nome: 'WebSearch', chamadas: 4, tempoMs: null, semTempo: 4, turnos: 2, origem: 'cli' },
  ],
  porFinalidade: [],
}

const tabela = (nome: string) => screen.getByRole('table', { name: nome })

describe('SecaoDoEstudio', () => {
  test('seção aparece só com o módulo estudio (sem métricas, nada)', () => {
    const { container } = render(<SecaoDoEstudio m={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('tabelas usam a mesma janela', () => {
    render(<SecaoDoEstudio m={M} />)
    expect(screen.getByRole('heading', { name: 'Estúdio' })).toBeInTheDocument()
    expect(screen.getByText('Últimos 30 dias.', { exact: false })).toBeInTheDocument()
    for (const nome of ['Ideias', 'Modelos', 'Ferramentas'])
      expect(tabela(nome)).toBeInTheDocument()
    const ideias = within(tabela('Ideias'))
    expect(ideias.getByText('Agenda online da Clínica Exemplo')).toBeInTheDocument()
    expect(ideias.getByText('23')).toBeInTheDocument()
    expect(ideias.getByText('1,2 mi')).toBeInTheDocument()
    expect(ideias.getByText('48 min')).toBeInTheDocument()
    // sem medida, nunca zero
    expect(ideias.getByText('sem medida')).toBeInTheDocument()
    expect(within(tabela('Modelos')).getByText('codex:gpt-6.2-sol')).toBeInTheDocument()
    // turnos e execuções contam juntos (a execução da filha também é medida)
    for (const nome of ['Ideias', 'Modelos'])
      expect(
        within(tabela(nome)).getByRole('columnheader', { name: 'Turnos e execuções' }),
      ).toBeInTheDocument()
    expect(
      screen.getByText('Tokens são por turno; ferramenta mostra chamadas e tempo.', {
        exact: false,
      }),
    ).toBeInTheDocument()
  })

  test('ferramenta do CLI mostra tempo "—"', () => {
    render(<SecaoDoEstudio m={M} />)
    const linha = within(tabela('Ferramentas')).getByText('WebSearch').closest('tr')!
    expect(within(linha).getByText('—')).toBeInTheDocument()
    expect(within(linha).getByText('do CLI')).toBeInTheDocument()
    const doFlow = within(tabela('Ferramentas')).getByText('buscar_conhecimento').closest('tr')!
    expect(within(doFlow).getByText('2 min')).toBeInTheDocument()
  })

  test('período sem nada diz que não houve uso', () => {
    render(<SecaoDoEstudio m={{ ...M, porIdeia: [], porModelo: [], porFerramenta: [], dias: 7 }} />)
    expect(screen.getByText('Nenhum uso do Estúdio no período.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
