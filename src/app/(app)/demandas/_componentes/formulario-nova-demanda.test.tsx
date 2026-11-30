import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/demandas/nova/actions', () => ({
  criarDemandaAction: vi.fn(async () => ({})),
}))

import { criarDemandaAction } from '@/app/(app)/demandas/nova/actions'
import { FormularioNovaDemanda } from './formulario-nova-demanda'

const png = (nome: string, bytes = 2048) =>
  new File([new Uint8Array(bytes)], nome, { type: 'image/png' })

const PROJETOS = [
  {
    id: 'p-alfa',
    nome: 'Projeto Alfa',
    nivelPadrao: 'aprovar_desenho' as const,
    repositorios: [{ id: 'r-1', nomeCompleto: 'kustertech-exemplo/alfa' }],
  },
  {
    id: 'p-beta',
    nome: 'Projeto Beta',
    nivelPadrao: 'vai_sozinho' as const,
    repositorios: [
      { id: 'r-2', nomeCompleto: 'kustertech-exemplo/beta-api' },
      { id: 'r-3', nomeCompleto: 'kustertech-exemplo/beta-web' },
    ],
  },
]

describe('FormularioNovaDemanda', () => {
  test('começa com Aprovar desenho e Sim marcados; trocar para um projeto com nivelPadrao VAI_SOZINHO marca Vai sozinho', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)

    expect(screen.getByLabelText('Projeto')).toHaveValue('p-alfa')
    expect(screen.getByRole('radio', { name: 'Aprovar desenho' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Sim' })).toBeChecked()
    expect(screen.getByLabelText('O que você quer')).toHaveAttribute('placeholder', 'Título curto')
    expect(screen.getByLabelText('Detalhes (opcional)')).toHaveAttribute(
      'placeholder',
      'Escreva, cole imagem ou anexe um áudio',
    )
    expect(screen.getByRole('button', { name: 'Criar demanda' })).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Projeto'), 'p-beta')

    expect(screen.getByRole('radio', { name: 'Vai sozinho' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Aprovar desenho' })).not.toBeChecked()
  })

  test('o campo Repositório só aparece para projeto com dois repositórios', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)

    expect(screen.queryByLabelText('Repositório')).toBeNull()

    await userEvent.selectOptions(screen.getByLabelText('Projeto'), 'p-beta')

    const repo = screen.getByLabelText('Repositório')
    expect(repo).toHaveValue('r-2')
    expect(screen.getByRole('option', { name: 'kustertech-exemplo/beta-web' })).toBeInTheDocument()
  })

  test('o campo de arquivo aceita imagem, áudio e vídeo', () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    const campo = screen.getByLabelText('Anexos')
    expect(campo).toHaveAttribute(
      'accept',
      'image/png,image/jpeg,image/webp,audio/mpeg,audio/mp4,audio/webm,audio/ogg,video/mp4,video/webm,video/quicktime',
    )
    expect(campo).toHaveAttribute('multiple')
  })

  test('anexar mostra cada arquivo com o tamanho e deixa remover', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    await userEvent.upload(screen.getByLabelText('Anexos'), [png('tela.png'), png('outra.png')])

    expect(screen.getByText('tela.png')).toBeInTheDocument()
    expect(screen.getAllByText('2 KB')).toHaveLength(2)

    await userEvent.click(screen.getByRole('button', { name: 'Remover tela.png' }))
    expect(screen.queryByText('tela.png')).toBeNull()
    expect(screen.getByText('outra.png')).toBeInTheDocument()
  })

  test('arquivo fora da regra é avisado na hora e não entra', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    const pdf = new File(['x'], 'proposta.pdf', { type: 'application/pdf' })
    await userEvent.upload(screen.getByLabelText('Anexos'), pdf, { applyAccept: false })

    expect(screen.getByText(/proposta\.pdf: só imagem/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remover proposta.pdf' })).toBeNull()
  })

  test('colar uma imagem nos detalhes vira anexo', () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    fireEvent.paste(screen.getByLabelText('Detalhes (opcional)'), {
      clipboardData: { files: [png('colada.png')], getData: () => '' },
    })
    expect(screen.getByText('colada.png')).toBeInTheDocument()
  })

  test('colar texto que traz imagem de prévia (planilha) cola só o texto', () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    fireEvent.paste(screen.getByLabelText('Detalhes (opcional)'), {
      clipboardData: { files: [png('previa.png')], getData: () => 'A1\tB1' },
    })
    expect(screen.queryByText('previa.png')).toBeNull()
  })

  test('arrastar arquivos para a área de anexos', () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    fireEvent.drop(screen.getByTestId('zona-de-anexos'), {
      dataTransfer: { files: [png('arrastada.png')] },
    })
    expect(screen.getByText('arrastada.png')).toBeInTheDocument()
  })

  test('criar envia os anexos escolhidos', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    await userEvent.type(screen.getByLabelText('O que você quer'), 'Nova tela')
    await userEvent.upload(screen.getByLabelText('Anexos'), png('tela.png'))
    await userEvent.click(screen.getByRole('button', { name: 'Criar demanda' }))

    await waitFor(() => expect(criarDemandaAction).toHaveBeenCalled())
    const form = vi.mocked(criarDemandaAction).mock.calls.at(-1)![1] as FormData
    expect((form.getAll('anexos') as File[]).map((f) => f.name)).toEqual(['tela.png'])
  })

  test('planejamento pesado começa desligado e não vai no envio', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    const opcao = screen.getByRole('checkbox', { name: /Planejamento pesado \(Fable\)/ })
    expect(opcao).not.toBeChecked()
    expect(screen.getByText(/Usa o modelo mais forte só para montar o plano/)).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('O que você quer'), 'Nova tela')
    await userEvent.click(screen.getByRole('button', { name: 'Criar demanda' }))

    await waitFor(() => expect(criarDemandaAction).toHaveBeenCalled())
    const form = vi.mocked(criarDemandaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('planejamentoPesado')).toBeNull()
  })

  test('ligar o planejamento pesado envia sim', async () => {
    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    await userEvent.type(screen.getByLabelText('O que você quer'), 'Pedido grande')
    await userEvent.click(screen.getByRole('checkbox', { name: /Planejamento pesado \(Fable\)/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Criar demanda' }))

    await waitFor(() => expect(criarDemandaAction).toHaveBeenCalled())
    const form = vi.mocked(criarDemandaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('planejamentoPesado')).toBe('sim')
  })
})

describe('Resolver uma ressalva', () => {
  test('envia qual demanda está sendo resolvida', async () => {
    render(
      <FormularioNovaDemanda
        projetos={PROJETOS}
        inicial={{ titulo: 'Resolver: X', descricao: 'Y', projetoId: 'p-alfa', demandaId: 'd1' }}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Criar demanda' }))
    await waitFor(() => expect(criarDemandaAction).toHaveBeenCalled())
    const form = vi.mocked(criarDemandaAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('resolver')).toBe('d1')
  })

  test('vem com o projeto selecionado e o nível padrão dele', () => {
    render(
      <FormularioNovaDemanda
        projetos={PROJETOS}
        inicial={{
          titulo: 'Resolver: Editor',
          descricao: 'Falta a rota.',
          projetoId: 'p-beta',
          demandaId: 'd1',
        }}
      />,
    )
    expect(screen.getByLabelText('Onde está o que falta?')).toHaveValue('p-beta')
    expect(screen.getByLabelText('Repositório')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Vai sozinho' })).toBeChecked()
  })

  test('vem preenchida e pede para escolher onde está o que falta', async () => {
    render(
      <FormularioNovaDemanda
        projetos={PROJETOS}
        inicial={{
          titulo: 'Resolver: Editor',
          descricao: 'Falta a rota.',
          projetoId: 'p-sumiu',
          demandaId: 'd1',
        }}
      />,
    )
    expect(screen.getByLabelText('O que você quer')).toHaveValue('Resolver: Editor')
    expect(screen.getByLabelText('Detalhes (opcional)')).toHaveValue('Falta a rota.')
    const projeto = screen.getByLabelText('Onde está o que falta?')
    expect(projeto).toHaveValue('')
    expect(projeto).toBeRequired()
    await userEvent.selectOptions(projeto, 'p-beta')
    expect(screen.getByLabelText('Repositório')).toBeInTheDocument()
  })

  test('formulário mostra a ajuda do Estúdio só com o módulo ativo', async () => {
    const AJUDA = 'Abre no Estúdio para conversar antes de virar demanda.'
    const { unmount } = render(<FormularioNovaDemanda projetos={PROJETOS} estudioAtivo />)
    expect(screen.queryByText(AJUDA)).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: 'Planejar comigo' }))
    expect(screen.getByText(AJUDA)).toBeInTheDocument()
    unmount()

    render(<FormularioNovaDemanda projetos={PROJETOS} />)
    await userEvent.click(screen.getByRole('radio', { name: 'Planejar comigo' }))
    expect(screen.queryByText(AJUDA)).toBeNull()
  })

  describe('quem faz o trabalho (P3e)', () => {
    const MODELOS = [
      {
        executor: 'claude' as const,
        rotulo: 'Claude',
        opcoes: [{ valor: 'claude:opus', rotulo: 'Opus', nota: 'mais forte' }],
      },
      {
        executor: 'codex' as const,
        rotulo: 'Codex',
        opcoes: [{ valor: 'codex:gpt-6.2-astra', rotulo: 'GPT-6.2 Astra', nota: 'mais forte' }],
      },
    ]

    test('sem contas ligadas, o campo não aparece', () => {
      render(<FormularioNovaDemanda projetos={PROJETOS} />)
      expect(screen.queryByLabelText('Quem faz o trabalho')).toBeNull()
    })

    test('mostra só os grupos recebidos, com "A Fábrica escolhe" marcado', () => {
      render(<FormularioNovaDemanda projetos={PROJETOS} modelos={MODELOS} />)
      const campo = screen.getByLabelText('Quem faz o trabalho')
      expect(campo).toHaveValue('')
      expect(screen.getByRole('option', { name: 'A Fábrica escolhe' })).toBeInTheDocument()
      expect(screen.getByRole('group', { name: 'Codex' })).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: 'Antigravity' })).toBeNull()
      expect(screen.getByText(/Se a cota dele acabar, a demanda espera/)).toBeInTheDocument()
    })

    test('o padrão envia vazio e a escolha envia executor:modelo', async () => {
      const criar = vi.mocked(criarDemandaAction)
      criar.mockClear()
      render(<FormularioNovaDemanda projetos={PROJETOS} modelos={MODELOS} />)
      await userEvent.type(screen.getByLabelText('O que você quer'), 'Relatório em PDF')
      await userEvent.click(screen.getByRole('button', { name: 'Criar demanda' }))
      await waitFor(() => expect(criar).toHaveBeenCalledTimes(1))
      expect((criar.mock.calls[0]![1] as FormData).get('modeloEscolhido')).toBe('')

      await userEvent.selectOptions(
        screen.getByLabelText('Quem faz o trabalho'),
        'codex:gpt-6.2-astra',
      )
      await userEvent.click(screen.getByRole('button', { name: 'Criar demanda' }))
      await waitFor(() => expect(criar).toHaveBeenCalledTimes(2))
      expect((criar.mock.calls[1]![1] as FormData).get('modeloEscolhido')).toBe(
        'codex:gpt-6.2-astra',
      )
      // a ação volta (até com erro) e a escolha continua no campo
      expect(screen.getByLabelText('Quem faz o trabalho')).toHaveValue('codex:gpt-6.2-astra')
    })
  })
})
