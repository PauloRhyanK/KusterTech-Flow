import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/actions', () => ({
  retomarEtapaAction: vi.fn(async () => ({})),
}))

import { retomarEtapaAction } from '@/app/(app)/estudio/[ideiaId]/actions'
import type { FaixaDoRoteiro } from '@/modules/estudio/roteiro-queries'
import { FaixaDoRoteiro as Faixa } from './faixa-do-roteiro'

const ID = '11111111-1111-4111-8111-111111111111'

const faixa = (podeRetomar = true): FaixaDoRoteiro => ({
  podeRetomar,
  etapas: [
    {
      id: 'id-e1',
      chave: 'e1',
      titulo: 'Levantamento',
      estado: 'no_ar',
      dependeDe: [],
      demandas: [
        { id: 'd1', titulo: 'Canvas das telas', grupo: 'no_ar' },
        { id: 'd2', titulo: 'Base do projeto', grupo: 'no_ar' },
      ],
    },
    {
      id: 'id-e2',
      chave: 'e2',
      titulo: 'Carteira',
      estado: 'em_execucao',
      dependeDe: ['e1'],
      demandas: [
        { id: 'd3', titulo: 'Cadastro', grupo: 'no_ar' },
        { id: 'd4', titulo: 'Tela Carteira', grupo: 'a_caminho' },
        { id: 'd5', titulo: 'Limite mensal', grupo: 'espera_voce' },
        { id: 'd6', titulo: 'Experimento', grupo: 'encerrada' },
      ],
    },
    {
      id: 'id-e3',
      chave: 'e3',
      titulo: 'Integração Meta',
      estado: 'detalhando',
      dependeDe: ['e1'],
      demandas: [],
    },
    {
      id: 'id-e4',
      chave: 'e4',
      titulo: 'Painel',
      estado: 'parada',
      dependeDe: ['e2'],
      demandas: [],
      motivo: 'tela_nova',
      motivoDaParada: 'A etapa precisa de uma tela que ainda não foi aprovada.',
    },
    {
      id: 'id-e5',
      chave: 'e5',
      titulo: 'Relatórios',
      estado: 'aguardando',
      dependeDe: ['e2', 'e3'],
      demandas: [],
    },
  ],
})

beforeEach(() => vi.clearAllMocks())

describe('faixa do roteiro na ideia', () => {
  test('nada para null', () => {
    const { container } = render(<Faixa ideiaId={ID} faixa={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('cada etapa com chave, título, rótulo do estado e o progresso', () => {
    render(<Faixa ideiaId={ID} faixa={faixa()} />)
    const lista = screen.getByRole('list', { name: 'Etapas do roteiro' })
    const botao = (chave: string) =>
      within(lista).getByRole('button', { name: new RegExp(`^${chave.toUpperCase()}\\b`) })
    expect(botao('e1')).toHaveTextContent('Levantamento')
    expect(botao('e1')).toHaveTextContent('No ar')
    expect(botao('e1')).toHaveTextContent('2 de 2 no ar')
    expect(botao('e2')).toHaveTextContent('Em execução')
    expect(botao('e2')).toHaveTextContent('1 de 4 no ar')
    expect(botao('e3')).toHaveTextContent('Detalhando')
    expect(botao('e3')).toHaveTextContent('Montando o plano')
    expect(botao('e4')).toHaveTextContent('Parada')
    expect(botao('e4')).toHaveTextContent('Espera você')
    expect(botao('e5')).toHaveTextContent('Aguardando')
    expect(botao('e5')).toHaveTextContent('Depois de e2 e e3')
    expect(screen.getByText('1 de 5 no ar')).toBeInTheDocument()
  })

  test('as barras de progresso trazem a leitura em texto', () => {
    render(<Faixa ideiaId={ID} faixa={faixa()} />)
    expect(screen.getByRole('progressbar', { name: '1 de 4 no ar' })).toHaveAttribute(
      'aria-valuenow',
      '25',
    )
  })

  test('abre sozinha na primeira etapa parada, com o motivo e Retomar', async () => {
    render(<Faixa ideiaId={ID} faixa={faixa()} />)
    expect(screen.getByRole('button', { name: /^E4/ })).toHaveAttribute('aria-pressed', 'true')
    const detalhe = screen.getByRole('region', { name: /Etapa E4/ })
    expect(
      within(detalhe).getByText('A etapa precisa de uma tela que ainda não foi aprovada.'),
    ).toBeInTheDocument()
    expect(within(detalhe).getByRole('link', { name: 'Ver no Canvas' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/canvas`,
    )
    await userEvent.click(within(detalhe).getByRole('button', { name: 'Retomar' }))
    expect(retomarEtapaAction).toHaveBeenCalledTimes(1)
    const form = vi.mocked(retomarEtapaAction).mock.calls[0]![1]
    expect(form.get('etapaId')).toBe('id-e4')
    expect(form.get('ideiaId')).toBe(ID)
  })

  test('sem parada, abre a primeira em execução; escolher outra mostra as demandas com o estado', async () => {
    const f = faixa()
    f.etapas = f.etapas.filter((e) => e.estado !== 'parada')
    render(<Faixa ideiaId={ID} faixa={f} />)
    expect(screen.getByRole('button', { name: /^E2/ })).toHaveAttribute('aria-pressed', 'true')
    const detalhe = screen.getByRole('region', { name: /Etapa E2/ })
    const itens = within(detalhe).getAllByRole('listitem')
    expect(itens.map((i) => i.textContent)).toEqual([
      'CadastroNo ar',
      'Tela CarteiraA caminho',
      'Limite mensalEspera você',
      'ExperimentoEncerrada',
    ])
    expect(within(detalhe).queryByRole('button', { name: 'Retomar' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^E5/ }))
    expect(screen.getByRole('region', { name: /Etapa E5/ })).toHaveTextContent(
      'Começa quando e2 e e3 estiverem no ar.',
    )
  })

  test('só com etapas aguardando, abre a primeira', () => {
    const f = faixa()
    f.etapas = [f.etapas[4]!]
    render(<Faixa ideiaId={ID} faixa={f} />)
    expect(screen.getByRole('button', { name: /^E5/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test('sem permissão para gerenciar, a etapa parada mostra o motivo e não oferece Retomar', () => {
    render(<Faixa ideiaId={ID} faixa={faixa(false)} />)
    const detalhe = screen.getByRole('region', { name: /Etapa E4/ })
    expect(within(detalhe).getByText(/ainda não foi aprovada/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retomar' })).toBeNull()
  })

  test('mostra o erro de Retomar', async () => {
    vi.mocked(retomarEtapaAction).mockResolvedValueOnce({ erro: 'A etapa já foi retomada.' })
    render(<Faixa ideiaId={ID} faixa={faixa()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Retomar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A etapa já foi retomada.')
  })
})
