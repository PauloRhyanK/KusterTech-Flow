import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const ir = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: ir }) }))
vi.mock('@/lib/ui/gravador-de-audio', () => ({ GravadorDeAudio: () => null }))
vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  responderAction: vi.fn(async () => ({})),
  liberarWebAction: vi.fn(async () => ({})),
  anexarReuniaoAction: vi.fn(async () => ({ enviadoEm: 1 })),
  pedirCriticaAction: vi.fn(async () => ({ destino: 'conversa', enviadoEm: 1 })),
  pedirEspecialistaAction: vi.fn(async () => ({})),
}))

import {
  anexarReuniaoAction,
  pedirCriticaAction,
  responderAction,
} from '@/app/(app)/estudio/[ideiaId]/actions'
import type { TelaDaConversa } from '@/modules/estudio/queries'
import { Compositor, type PropsDoCompositor } from './compositor'

const PROPS: PropsDoCompositor = {
  ideiaId: 'i-1',
  ferramentasManuais: [],
  desenhos: 'auto',
  webLiberada: true,
  fechada: false,
}

beforeEach(() => vi.mocked(responderAction).mockClear())

describe('clipe: arquivo ou reunião do projeto (E16)', () => {
  const REUNIOES = [
    {
      id: '6f1c2a3b-1111-4222-8333-944455556666',
      titulo: 'Reunião com a clínica',
      data: new Date('2026-11-12T13:00:00Z'),
      duracaoSeg: 1200,
      pronta: true,
      itens: 3,
    },
    {
      id: '6f1c2a3b-2222-4222-8333-944455556666',
      titulo: 'Reunião de 20/11',
      data: new Date('2026-11-20T13:00:00Z'),
      duracaoSeg: 600,
      pronta: false,
      itens: 0,
    },
  ]

  test('menu do clipe mostra Reunião do projeto só com projeto', async () => {
    const { unmount } = render(<Compositor {...PROPS} reunioes={null} />)
    await userEvent.click(screen.getByRole('button', { name: 'Anexar' }))
    expect(screen.getByRole('menuitem', { name: 'Arquivo ou áudio' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Reunião do projeto' })).toBeNull()
    unmount()
    render(<Compositor {...PROPS} reunioes={REUNIOES} />)
    await userEvent.click(screen.getByRole('button', { name: 'Anexar' }))
    expect(screen.getByRole('menuitem', { name: 'Reunião do projeto' })).toBeInTheDocument()
  })

  test('escolher a reunião pronta anexa na conversa; a não pronta fica desligada', async () => {
    render(<Compositor {...PROPS} reunioes={REUNIOES} />)
    await userEvent.click(screen.getByRole('button', { name: 'Anexar' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reunião do projeto' }))
    const dialogo = screen.getByRole('dialog', { name: 'Reuniões do projeto' })
    expect(within(dialogo).getByRole('button', { name: /Reunião de 20\/11/ })).toBeDisabled()
    await userEvent.click(within(dialogo).getByRole('button', { name: /Reunião com a clínica/ }))
    const form = vi.mocked(anexarReuniaoAction).mock.calls[0]![1]
    expect([form.get('ideiaId'), form.get('fonteId')]).toEqual(['i-1', REUNIOES[0]!.id])
  })

  test('falha ao anexar não deixa o clipe desligado', async () => {
    vi.mocked(anexarReuniaoAction).mockRejectedValueOnce(new Error('rede'))
    render(<Compositor {...PROPS} reunioes={REUNIOES} />)
    await userEvent.click(screen.getByRole('button', { name: 'Anexar' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reunião do projeto' }))
    await userEvent.click(screen.getByRole('button', { name: /Reunião com a clínica/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Anexar' })).toBeEnabled())
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível anexar a reunião.')
  })
})

describe('chips Diagrama e Desenhar tela (E9)', () => {
  test('chip Diagrama marca a ferramenta no envio em manual', async () => {
    render(
      <Compositor
        {...PROPS}
        desenhos="manual"
        ferramentasManuais={[{ nome: 'diagramas_e_telas', rotulo: 'Diagramas e Canvas' }]}
      />,
    )
    // a ferramenta de desenhos não vira um chip genérico: são os dois chips dela
    expect(screen.queryByRole('button', { name: 'Diagramas e Canvas' })).toBeNull()
    const chip = screen.getByRole('button', { name: 'Diagrama' })
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Desenhar tela' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.type(screen.getByLabelText('Mensagem'), 'Fluxo do agendamento')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    const form = vi.mocked(responderAction).mock.calls[0]![1]
    expect(form.getAll('ferramentasPedidas')).toEqual(['diagramas_e_telas'])
  })

  test('chip Desenhar tela começa a mensagem no automático', async () => {
    render(<Compositor {...PROPS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Desenhar tela' }))
    const caixa = screen.getByLabelText('Mensagem')
    expect(caixa).toHaveValue('Desenhe a tela ')
    expect(caixa).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Diagrama' }))
    expect(caixa).toHaveValue('Desenhe um diagrama de ')
    await userEvent.type(caixa, 'agendamento')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    const form = vi.mocked(responderAction).mock.calls[0]![1]
    expect(form.get('texto')).toBe('Desenhe um diagrama de agendamento')
    expect(form.getAll('ferramentasPedidas')).toEqual([])
  })

  test('com a ferramenta em Não os chips não aparecem', () => {
    render(<Compositor {...PROPS} desenhos="nao" />)
    expect(screen.queryByRole('button', { name: 'Diagrama' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Desenhar tela' })).toBeNull()
  })
})

describe('chips de pesquisa e navegador (E17)', () => {
  const caixa = () => screen.getByRole('textbox', { name: 'Mensagem' }) as HTMLTextAreaElement

  test('web liberada mostra os dois chips, só no computador', () => {
    render(<Compositor {...PROPS} />)
    for (const nome of ['Pesquisar na web', 'Abrir site']) {
      const chip = screen.getByRole('button', { name: nome })
      expect(chip).toHaveClass('hidden', 'lg:inline-flex')
    }
    expect(screen.queryByRole('button', { name: 'Liberar pesquisa e navegador' })).toBeNull()
  })

  test('web liberada com parceiro fora do Claude: "Pesquisa só com Claude" no lugar dos chips', () => {
    render(<Compositor {...PROPS} pesquisaSoComClaude />)
    expect(screen.getByText('Pesquisa só com Claude')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Pesquisar na web' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Abrir site' })).toBeNull()
    expect(screen.queryByText('Pesquisa liberada')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Liberar pesquisa e navegador' })).toBeNull()
  })

  test('parceiro fora do Claude: "Liberar pesquisa e navegador" desabilitado com o motivo', () => {
    render(<Compositor {...PROPS} webLiberada={false} pesquisaSoComClaude />)
    expect(screen.getByRole('button', { name: 'Liberar pesquisa e navegador' })).toBeDisabled()
    expect(screen.getByText('Pesquisa só com Claude')).toBeVisible()
  })

  test('sem web mostra só Liberar pesquisa e navegador', () => {
    render(<Compositor {...PROPS} webLiberada={false} />)
    expect(screen.queryByRole('button', { name: 'Pesquisar na web' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Abrir site' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Liberar pesquisa e navegador' })).toBeVisible()
  })

  test('Pesquisar na web começa a mensagem e troca o começo de outro chip', async () => {
    render(<Compositor {...PROPS} />)
    await userEvent.type(caixa(), 'preços de agenda online')
    await userEvent.click(screen.getByRole('button', { name: 'Diagrama' }))
    expect(caixa().value).toBe('Desenhe um diagrama de preços de agenda online')
    await userEvent.click(screen.getByRole('button', { name: 'Pesquisar na web' }))
    expect(caixa().value).toBe('Pesquise na web: preços de agenda online')
    expect(caixa()).toHaveFocus()
  })

  test('Abrir site preenche a url do projeto', async () => {
    const { unmount } = render(
      <Compositor {...PROPS} siteDoProjeto="https://agenda.exemplo.test" />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Abrir site' }))
    expect(caixa().value).toBe('Abra o site https://agenda.exemplo.test e ')
    unmount()
    render(<Compositor {...PROPS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Abrir site' }))
    expect(caixa().value).toBe('Abra o site ')
  })
})

describe('Pedir crítica (E15b)', () => {
  const ESPECIALISTAS: TelaDaConversa['especialistas'] = {
    papeis: [],
    modelos: [],
    padrao: null,
    fila: [],
  }

  test('sem plano mestre o crítico entra na fila e a tela fica', async () => {
    render(<Compositor {...PROPS} ideiaId="i-1" especialistas={ESPECIALISTAS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Pedir crítica' }))
    await waitFor(() => expect(pedirCriticaAction).toHaveBeenCalled())
    expect(vi.mocked(pedirCriticaAction).mock.calls[0]![1].get('ideiaId')).toBe('i-1')
    expect(ir).not.toHaveBeenCalled()
  })

  test('com plano mestre o chip leva à tela do crítico', async () => {
    vi.mocked(pedirCriticaAction).mockResolvedValueOnce({ destino: 'critica', enviadoEm: 2 })
    render(<Compositor {...PROPS} ideiaId="i-1" especialistas={ESPECIALISTAS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Pedir crítica' }))
    await waitFor(() => expect(ir).toHaveBeenCalledWith('/estudio/i-1/critica'))
  })
})

describe('anexar pacote', () => {
  test('o seletor aceita .zip e vários arquivos', () => {
    render(<Compositor {...PROPS} />)
    const input = screen.getByLabelText('Arquivo para anexar')
    expect(input).toHaveAttribute('multiple')
    expect(input.getAttribute('accept')).toContain('.zip')
  })

  test('escolher 2 arquivos espera o envio do pacote e mostra a contagem', async () => {
    render(<Compositor {...PROPS} />)
    const arquivos = [
      new File(['a'], 'a.md', { type: 'text/markdown' }),
      new File(['b'], 'b.md', { type: 'text/markdown' }),
    ]
    await userEvent.upload(screen.getByLabelText('Arquivo para anexar'), arquivos)
    expect(await screen.findByText('2 arquivos')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enviar pacote' })).toBeInTheDocument()
  })

  test('recusa com tudo de fora mostra o que não entrou; com sucesso a conversa é que mostra', async () => {
    const naoEntraram = [{ caminho: 'logo.png', motivo: 'tipo_nao_aceito' }]
    const resposta = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ motivo: 'vazio', naoEntraram }), { status: 422 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ pacoteId: 'p', fontes: 1, naoEntraram }), { status: 201 }),
      )
    vi.stubGlobal('fetch', resposta)
    render(<Compositor {...PROPS} />)
    const arquivos = () => [
      new File(['a'], 'a.md', { type: 'text/markdown' }),
      new File(['b'], 'b.md', { type: 'text/markdown' }),
    ]
    await userEvent.upload(screen.getByLabelText('Arquivo para anexar'), arquivos())
    await userEvent.click(await screen.findByRole('button', { name: 'Enviar pacote' }))
    expect(await screen.findByText(/logo\.png · tipo não aceito/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Enviar pacote' }))
    await waitFor(() => expect(screen.queryByText(/logo\.png/)).toBeNull())
    vi.unstubAllGlobals()
  })
})

describe('sessão ao vivo', () => {
  test('com resposta ao vivo, mostra o Parar e envia mesmo assim', async () => {
    const enviar = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', enviar)
    render(
      <Compositor
        {...PROPS}
        respostaAoVivo={{ iniciadaEm: '2026-12-07T19:02:00.000Z', semSinal: false }}
      />,
    )
    const caixa = screen.getByLabelText('Mensagem')
    expect(caixa).toHaveAttribute('placeholder', 'Escreva — ele recebe mesmo enquanto trabalha…')
    expect(
      screen.getByText(
        'Ele está trabalhando. O que você escrever entra na conversa agora, sem esperar ele terminar.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Parar' }))
    expect(enviar).toHaveBeenCalledWith('/api/estudio/ideias/i-1/parar', { method: 'POST' })
    await userEvent.type(caixa, 'Use a cor da marca.')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(responderAction).toHaveBeenCalled())
    expect(vi.mocked(responderAction).mock.calls[0]![1].get('texto')).toBe('Use a cor da marca.')
    vi.unstubAllGlobals()
  })

  test('sem sinal: o Parar fica, a dica de trabalho some', () => {
    render(
      <Compositor
        {...PROPS}
        respostaAoVivo={{ iniciadaEm: '2026-12-07T19:02:00.000Z', semSinal: true }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Parar' })).toBeInTheDocument()
    expect(screen.queryByText(/Ele está trabalhando/)).toBeNull()
  })

  test('sem resposta ao vivo, nada muda', () => {
    render(<Compositor {...PROPS} />)
    expect(screen.queryByRole('button', { name: 'Parar' })).toBeNull()
    expect(screen.getByLabelText('Mensagem')).toHaveAttribute(
      'placeholder',
      'Converse, peça opções, uma comparação…',
    )
  })
})
