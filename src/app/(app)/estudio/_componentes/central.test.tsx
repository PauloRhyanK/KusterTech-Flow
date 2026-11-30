import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/actions', () => ({
  criarIdeiaAction: vi.fn(async () => ({})),
}))

import { criarIdeiaAction } from '@/app/(app)/estudio/actions'
import { Central, type IdeiaDaCentral } from './central'

const IDEIAS: IdeiaDaCentral[] = [
  {
    id: 'i-1',
    titulo: 'Agenda online da Clínica Exemplo',
    origem: 'ideia',
    estado: 'explorando',
    projeto: null,
    parceiro: 'Claude · Opus',
    selo: { texto: '2 pendências', tom: 'atencao' },
    linha: '1 decisão aprovada',
    ha: 'há 10 min',
  },
  {
    id: 'i-2',
    titulo: 'Relatórios mensais do Portal Exemplo',
    origem: 'evolucao',
    estado: 'rascunho',
    projeto: 'Portal Exemplo',
    parceiro: 'Claude · Sonnet',
    selo: { texto: 'Rascunho', tom: 'neutro' },
    linha: 'Só conversa, nada decidido',
    ha: 'há 1 d',
  },
]

describe('Central do Estúdio', () => {
  test('mostra o título, a caixa e o parceiro padrão', () => {
    render(<Central ideias={IDEIAS} />)
    expect(
      screen.getByRole('heading', { level: 1, name: 'O que vamos criar?' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Comece do jeito que for mais fácil. Não precisa de projeto nem de demanda.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Sua ideia')).toHaveAttribute(
      'placeholder',
      'Conte a ideia do seu jeito. Pode colar texto, anexar arquivos ou gravar um áudio.',
    )
    expect(screen.getByText('Claude · Opus · assistido')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anexar' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Anexar' })).toHaveAttribute(
      'title',
      'Chega em breve',
    )
    expect(screen.getByRole('button', { name: 'Gravar áudio' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Começar/ })).toHaveAttribute('type', 'submit')
  })

  test('mostra os seis começos com os rótulos do protótipo', () => {
    render(<Central ideias={[]} />)
    const comecos = within(screen.getByRole('group', { name: 'Como começar' }))
    for (const [rotulo, descricao] of [
      ['Ideia solta', 'Explorar sem compromisso'],
      ['Projeto novo', 'Do zero, com Canvas'],
      ['Evoluir um projeto', 'O parceiro lê o que já existe'],
      ['Reunião ou áudio', 'Vira transcrição e decisões'],
      ['Documento', 'PDF, texto ou planilha'],
      ['Demanda rápida', 'Vai direto para a Fábrica'],
    ]) {
      expect(comecos.getByText(rotulo!)).toBeInTheDocument()
      expect(comecos.getByText(descricao!)).toBeInTheDocument()
    }
  })

  test('Demanda rápida aponta para /demandas/nova', () => {
    render(<Central ideias={[]} />)
    expect(screen.getByRole('link', { name: /Demanda rápida/ })).toHaveAttribute(
      'href',
      '/demandas/nova',
    )
  })

  test('escolher Projeto novo manda origem=projeto_novo e foca a caixa', async () => {
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    const caixa = screen.getByLabelText('Sua ideia')
    const projetoNovo = screen.getByRole('button', { name: /Projeto novo/ })
    await usuario.click(projetoNovo)
    expect(projetoNovo).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Ideia solta/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(caixa).toHaveFocus()
    await usuario.type(caixa, 'Um app de estoque')
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(criarIdeiaAction).toHaveBeenCalled())
    const form = vi.mocked(criarIdeiaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('origem')).toBe('projeto_novo')
    expect(form.get('texto')).toBe('Um app de estoque')
  })

  test('sem escolher começo, a origem é ideia', async () => {
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    await usuario.type(screen.getByLabelText('Sua ideia'), 'Algo')
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    await waitFor(() => expect(criarIdeiaAction).toHaveBeenCalled())
    const form = vi.mocked(criarIdeiaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('origem')).toBe('ideia')
  })

  test('mostra o erro devolvido pela ação', async () => {
    vi.mocked(criarIdeiaAction).mockResolvedValueOnce({ erro: 'Conte a ideia ou grave um áudio.' })
    const usuario = userEvent.setup()
    render(<Central ideias={[]} />)
    await usuario.click(screen.getByRole('button', { name: /Começar/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Conte a ideia ou grave um áudio.')
  })

  test('lista Continuar com selo e parceiro', () => {
    render(<Central ideias={IDEIAS} />)
    const continuar = within(screen.getByRole('region', { name: 'Continuar' }))
    const agenda = continuar.getByRole('link', { name: /Agenda online da Clínica Exemplo/ })
    expect(agenda).toHaveAttribute('href', '/estudio/i-1')
    expect(within(agenda).getByText('Ideia · sem projeto ainda')).toBeInTheDocument()
    expect(within(agenda).getByText('1 decisão aprovada')).toBeInTheDocument()
    expect(within(agenda).getByText('há 10 min')).toBeInTheDocument()
    expect(within(agenda).getByText('2 pendências')).toHaveAttribute('data-tom', 'atencao')
    expect(within(agenda).getByText('Claude · Opus')).toBeInTheDocument()

    const portal = continuar.getByRole('link', { name: /Relatórios mensais/ })
    // rascunho ainda não escolheu como trabalhar
    expect(portal).toHaveAttribute('href', '/estudio/nova?ideia=i-2')
    expect(within(portal).getByText('Evolução · Portal Exemplo')).toBeInTheDocument()
    expect(within(portal).getByText('Claude · Sonnet')).toBeInTheDocument()
  })

  test('sem ideias mostra o estado vazio', () => {
    render(<Central ideias={[]} />)
    expect(screen.getByText('Nenhuma ideia ainda.')).toBeInTheDocument()
    expect(screen.getByText('Comece pela caixa acima.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Agenda/ })).toBeNull()
  })
})
