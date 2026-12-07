import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/nova/actions', () => ({
  configurarIdeiaAction: vi.fn(async () => ({})),
}))
vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  sessaoAoVivoAction: vi.fn(async () => ({})),
}))

import { configurarIdeiaAction } from '@/app/(app)/estudio/nova/actions'
import { sessaoAoVivoAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import { ComoTrabalhar, type PropsDoComoTrabalhar } from './como-trabalhar'

const PROPS: PropsDoComoTrabalhar = {
  ideia: {
    id: 'i-1',
    origem: 'ideia',
    estado: 'rascunho',
    projetoId: null,
    parceiro: 'claude:opus',
    autonomiaDoPlanejamento: 'assistido',
    aprovacaoVisual: 'cada_tela',
    nivelDeExecucao: 'aprovar_desenho',
    escopo: { conversa: true, clientes: ['c-1'], projetos: [], padroes: false },
    ferramentas: {
      conhecimento: 'auto',
      demandas_parecidas: 'auto',
      ler_projeto: 'auto',
      ler_material: 'auto',
      diagramas_e_telas: 'auto',
      auditoria_seguranca: 'manual',
    },
    pedidoDoCliente: false,
    pedidoDoClienteFixo: false,
  },
  clientes: [
    { id: 'c-1', nome: 'Clínica Exemplo' },
    { id: 'c-2', nome: 'Loja Exemplo' },
  ],
  projetos: [{ id: 'p-1', nome: 'Portal Exemplo' }],
  parceiros: [
    {
      valor: 'claude:opus',
      rotulo: 'Claude Code · Opus',
      ajuda: 'Assinatura principal. O mais cuidadoso.',
      ligado: true,
    },
    {
      valor: 'claude:sonnet',
      rotulo: 'Claude Code · Sonnet',
      ajuda: 'Mais rápido, gasta menos cota.',
      ligado: true,
    },
    {
      valor: 'codex',
      rotulo: 'Codex · GPT',
      ajuda: 'Conta desligada em Contas e cotas.',
      ligado: false,
    },
    {
      valor: 'agy',
      rotulo: 'Antigravity · Gemini',
      ajuda: 'Conta desligada em Contas e cotas.',
      ligado: false,
    },
  ],
}

const com = (ideia: Partial<PropsDoComoTrabalhar['ideia']>): PropsDoComoTrabalhar => ({
  ...PROPS,
  ideia: { ...PROPS.ideia, ...ideia },
})

describe('Como vamos trabalhar', () => {
  test('título e Opus vem marcado e recomendado', () => {
    render(<ComoTrabalhar {...PROPS} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Como vamos trabalhar' })).toBeVisible()
    expect(screen.getByText('Dá para mudar a qualquer momento da conversa.')).toBeVisible()
    const opus = screen.getByRole('radio', { name: /Claude Code · Opus/ })
    expect(opus).toBeChecked()
    expect(opus.closest('label')).toHaveTextContent('Recomendado')
  })

  test('Codex desabilitado com "Conta desligada em Contas e cotas."', () => {
    render(<ComoTrabalhar {...PROPS} />)
    const codex = screen.getByRole('radio', { name: /Codex · GPT/ })
    expect(codex).toBeDisabled()
    expect(codex.closest('label')).toHaveTextContent('Conta desligada em Contas e cotas.')
    expect(codex.closest('label')).toHaveTextContent('Desligado')
    expect(screen.getByRole('radio', { name: /Antigravity · Gemini/ })).toBeDisabled()
  })

  test('Como vamos trabalhar mostra Codex e Antigravity ligados quando as contas estão ligadas', async () => {
    const acao = vi.mocked(configurarIdeiaAction)
    acao.mockClear()
    const parceiros = [
      ...PROPS.parceiros.slice(0, 2),
      {
        valor: 'codex:gpt-6.2-sol',
        rotulo: 'Codex · GPT-6.2 Sol',
        ajuda: 'O de sempre.',
        ligado: true,
      },
      {
        valor: 'agy:gemini-4-neon-high',
        rotulo: 'Antigravity · Gemini 4 Neon',
        ajuda: 'O de sempre.',
        ligado: true,
      },
    ]
    render(<ComoTrabalhar {...PROPS} parceiros={parceiros} />)
    const codex = screen.getByRole('radio', { name: /Codex · GPT-6.2 Sol/ })
    expect(codex).toBeEnabled()
    expect(codex.closest('label')).not.toHaveTextContent('Desligado')
    expect(screen.getByRole('radio', { name: /Antigravity · Gemini 4 Neon/ })).toBeEnabled()
    await userEvent.click(screen.getByText('Codex · GPT-6.2 Sol'))
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    expect(acao.mock.calls[0]![1].get('parceiro')).toBe('codex:gpt-6.2-sol')
  })

  test('não mostra Pesquisa na web nem Navegador', () => {
    render(<ComoTrabalhar {...PROPS} />)
    expect(screen.getByRole('radiogroup', { name: 'Base de conhecimento' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Demandas parecidas' })).toBeInTheDocument()
    expect(screen.queryByText(/Pesquisa na web/)).toBeNull()
    expect(screen.queryByText(/Navegador/)).toBeNull()
    expect(screen.queryByText(/Especialistas/)).toBeNull()
  })

  test('escopo: o que eu mandar fixo, um cartão por cliente e projeto, padrões', () => {
    render(<ComoTrabalhar {...PROPS} />)
    const fixo = screen.getByRole('checkbox', { name: /O que eu mandar/ })
    expect(fixo).toBeChecked()
    expect(fixo).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: /Conhecimento da Clínica Exemplo/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Conhecimento da Loja Exemplo/ })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Projeto: Portal Exemplo/ })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Padrões da KusterTech/ })).not.toBeChecked()
  })

  test('evolução sem projeto pede o projeto', () => {
    const { unmount } = render(<ComoTrabalhar {...com({ origem: 'evolucao' })} />)
    const qual = screen.getByRole('combobox', { name: 'Qual projeto?' })
    expect(qual).toBeRequired()
    expect(within(qual).getByRole('option', { name: 'Portal Exemplo' })).toBeInTheDocument()
    unmount()
    render(<ComoTrabalhar {...com({ origem: 'evolucao', projetoId: 'p-1' })} />)
    expect(screen.queryByRole('combobox', { name: 'Qual projeto?' })).toBeNull()
  })

  test('rascunho mostra Começar a conversa; ideia em explorando mostra Salvar', () => {
    const { unmount } = render(<ComoTrabalhar {...PROPS} />)
    expect(screen.getByRole('button', { name: 'Começar a conversa' })).toBeVisible()
    expect(screen.getByText('Tudo pela assinatura. Sem custo extra.')).toBeVisible()
    unmount()
    render(<ComoTrabalhar {...com({ estado: 'explorando' })} />)
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Começar a conversa' })).toBeNull()
  })

  test('envia autonomia, escopo e modos no FormData', async () => {
    const acao = vi.mocked(configurarIdeiaAction)
    acao.mockClear()
    render(<ComoTrabalhar {...PROPS} />)
    await userEvent.click(screen.getByText('Claude Code · Sonnet'))
    await userEvent.click(screen.getByText('Autônomo'))
    await userEvent.click(screen.getByText('Aprovo o conjunto'))
    await userEvent.click(screen.getByText('Vai sozinho se o risco for baixo'))
    await userEvent.click(screen.getByText('Projeto: Portal Exemplo'))
    await userEvent.click(screen.getByText('Padrões da KusterTech'))
    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Demandas parecidas' })).getByRole('radio', {
        name: 'Manual',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))

    expect(acao).toHaveBeenCalledTimes(1)
    const form = acao.mock.calls[0]![1]
    expect(form.get('ideiaId')).toBe('i-1')
    expect(form.get('parceiro')).toBe('claude:sonnet')
    expect(form.get('autonomiaDoPlanejamento')).toBe('autonomo')
    expect(form.get('aprovacaoVisual')).toBe('conjunto')
    expect(form.get('nivelDeExecucao')).toBe('vai_sozinho')
    expect(form.getAll('clientes')).toEqual(['c-1'])
    expect(form.getAll('projetos')).toEqual(['p-1'])
    expect(form.get('padroes')).toBe('sim')
    expect(form.get('ferramenta.conhecimento')).toBe('auto')
    expect(form.get('ferramenta.demandas_parecidas')).toBe('manual')
  })

  test('Como trabalhar mostra "Diagramas e Canvas" com Auto e Manual', async () => {
    const acao = vi.mocked(configurarIdeiaAction)
    acao.mockClear()
    render(<ComoTrabalhar {...PROPS} />)
    expect(screen.getByText('Diagramas e Canvas')).toBeInTheDocument()
    expect(screen.getByText('Archify, telas e protótipos')).toBeInTheDocument()
    const grupo = screen.getByRole('radiogroup', { name: 'Diagramas e Canvas' })
    expect(within(grupo).getByRole('radio', { name: 'Auto' })).toBeChecked()
    await userEvent.click(within(grupo).getByRole('radio', { name: 'Manual' }))
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    expect(acao.mock.calls[0]![1].get('ferramenta.diagramas_e_telas')).toBe('manual')
  })

  test('Auditoria de segurança aparece só com Manual e Não', async () => {
    const acao = vi.mocked(configurarIdeiaAction)
    acao.mockClear()
    render(<ComoTrabalhar {...PROPS} />)
    expect(screen.getByText('Revisão do código do projeto')).toBeInTheDocument()
    const grupo = screen.getByRole('radiogroup', { name: 'Auditoria de segurança' })
    expect(within(grupo).queryByRole('radio', { name: 'Auto' })).toBeNull()
    expect(within(grupo).getByRole('radio', { name: 'Manual' })).toBeChecked()
    await userEvent.click(within(grupo).getByRole('radio', { name: 'Não' }))
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    expect(acao.mock.calls[0]![1].get('ferramenta.auditoria_seguranca')).toBe('nao')
  })

  test('Pedido do cliente: chave desligada; ligar manda "sim"', async () => {
    const acao = vi.mocked(configurarIdeiaAction)
    acao.mockClear()
    render(<ComoTrabalhar {...PROPS} />)
    const chave = screen.getByRole('switch', { name: 'Pedido do cliente' })
    expect(chave).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.getByText(
        'Cada demanda passa por você antes de começar. Desligado: depois do plano aprovado, a Fábrica faz tudo sozinha.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(chave)
    expect(chave).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    expect(acao.mock.calls[0]![1].get('pedidoDoCliente')).toBe('sim')
  })

  test('Pedido do cliente vindo de relato ou ticket: ligada e sem desligar', async () => {
    const acao = vi.mocked(configurarIdeiaAction)
    acao.mockClear()
    render(<ComoTrabalhar {...com({ pedidoDoCliente: true, pedidoDoClienteFixo: true })} />)
    const chave = screen.getByRole('switch', { name: 'Pedido do cliente' })
    expect(chave).toHaveAttribute('aria-checked', 'true')
    expect(chave).toBeDisabled()
    expect(screen.getByText('Veio de relato ou ticket: fica ligado.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Começar a conversa' }))
    expect(acao.mock.calls[0]![1].get('pedidoDoCliente')).toBe('sim')
  })

  test('Sessão ao vivo (em teste): só na conversa aberta; ligar vale na hora', async () => {
    const acao = vi.mocked(sessaoAoVivoAction)
    acao.mockClear()
    vi.mocked(configurarIdeiaAction).mockClear()
    const { unmount } = render(<ComoTrabalhar {...PROPS} />)
    expect(screen.queryByRole('switch', { name: 'Sessão ao vivo (em teste)' })).toBeNull()
    unmount()
    render(<ComoTrabalhar {...com({ estado: 'explorando', sessaoAoVivo: false })} />)
    const chave = screen.getByRole('switch', { name: 'Sessão ao vivo (em teste)' })
    expect(chave).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(chave)
    await waitFor(() => expect(chave).toHaveAttribute('aria-checked', 'true'))
    const form = acao.mock.calls[0]![1]
    expect([form.get('ideiaId'), form.get('ligada')]).toEqual(['i-1', 'sim'])
    // não é o "Salvar" da configuração
    expect(vi.mocked(configurarIdeiaAction)).not.toHaveBeenCalled()
  })

  test('Sessão ao vivo: com erro, a chave volta e o motivo aparece; só com Claude', async () => {
    vi.mocked(sessaoAoVivoAction).mockResolvedValueOnce({ erro: 'Sem permissão.' })
    const { unmount } = render(
      <ComoTrabalhar {...com({ estado: 'explorando', sessaoAoVivo: true })} />,
    )
    const chave = screen.getByRole('switch', { name: 'Sessão ao vivo (em teste)' })
    await userEvent.click(chave)
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem permissão.')
    expect(chave).toHaveAttribute('aria-checked', 'true')
    unmount()
    render(<ComoTrabalhar {...com({ estado: 'explorando', parceiro: 'codex' })} />)
    expect(screen.getByRole('switch', { name: 'Sessão ao vivo (em teste)' })).toBeDisabled()
    expect(screen.getByText('Só com o Claude.')).toBeInTheDocument()
  })
})
