import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/(app)/estudio/[ideiaId]/critica/actions', () => ({
  decidirAchadoAction: vi.fn(async () => ({ feitoEm: 1 })),
  pedirCorrecaoAction: vi.fn(async () => ({})),
}))

import { decidirAchadoAction } from '@/app/(app)/estudio/[ideiaId]/critica/actions'
import type { CriticaNaTela } from '@/modules/estudio/critica-queries'
import type { AchadoNaTela } from '@/modules/estudio/plano-mestre'
import { Critica } from './critica'

const ID = '11111111-1111-4111-8111-111111111111'
const REV = '22222222-2222-4222-8222-222222222222'

const achado = (o: Partial<AchadoNaTela>): AchadoNaTela => ({
  indice: 0,
  classe: 'bloqueador',
  gravidade: 'alta',
  titulo: 'Qualquer usuário do Flow vê os pacientes.',
  detalhe: 'A demanda 3 não diz quem pode abrir o painel. É dado de saúde.',
  texto: 'x',
  decisao: null,
  acoes: ['corrigir', 'discordar'],
  ...o,
})

const DADOS: CriticaNaTela = {
  ideia: { id: ID, titulo: 'Agenda online da Clínica Exemplo' },
  quem: 'Revisão independente · Claude Sonnet',
  versao: 2,
  placar: { bloqueadores: 1, importantes: 2, sugestoes: 3 },
  achados: [
    achado({}),
    achado({
      indice: 1,
      classe: 'importante',
      gravidade: 'media',
      titulo: 'Sem limite de pedidos por celular.',
      detalhe: 'Alguém pode encher a agenda de pedidos falsos.',
      acoes: ['corrigir', 'aceitar_risco'],
    }),
    achado({
      indice: 2,
      classe: 'importante',
      gravidade: 'media',
      titulo: 'Horário de verão e fuso não citados.',
      detalhe: 'Clínica e servidor podem estar em fusos diferentes.',
      acoes: ['corrigir', 'aceitar_risco'],
      decisao: { acao: 'aceitar_risco', nota: null, por: 'u', em: new Date() },
    }),
  ],
  sugestoes: [
    'Mostrar o endereço da clínica na tela 3.',
    'Ordenar o painel por horário.',
    'Cor diferente para retorno.',
  ],
  corrigidos: [],
  rodadas: [
    { rodada: 1, texto: '2 bloqueadores · resolvidos', atual: false },
    { rodada: 2, texto: '1 bloqueador novo', atual: true },
    { rodada: 3, texto: 'última antes de você', atual: false },
  ],
  revisaoId: REV,
  decidir: true,
  podeAprovar: { ok: false, motivo: 'Há um bloqueador aberto.' },
  esperando: null,
  esperaODono: false,
}

afterEach(() => vi.clearAllMocks())

const cartao = (titulo: string) => screen.getByText(titulo).closest('article') as HTMLElement

describe('tela 7 Crítico (E15b)', () => {
  test('cabeçalho com o modelo e placar 1/2/3 com os textos do protótipo', () => {
    render(<Critica dados={DADOS} />)
    expect(screen.getByText('Revisão independente · Claude Sonnet')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'O crítico revisou o plano' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver o plano' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/plano`,
    )
    const placar = within(screen.getByRole('list', { name: 'Placar' })).getAllByRole('listitem')
    expect(placar.map((p) => p.textContent)).toEqual([
      '1bloqueadorimpede aprovar',
      '2importantesvocê decide',
      '3sugestõesnão travam',
    ])
  })

  test('bloqueador mostra Pedir correção e Discordar', () => {
    render(<Critica dados={DADOS} />)
    const b = cartao('Qualquer usuário do Flow vê os pacientes.')
    expect(within(b).getByText('Bloqueador')).toBeInTheDocument()
    expect(within(b).getByRole('button', { name: 'Pedir correção ao planejador' })).toBeEnabled()
    expect(within(b).getByRole('button', { name: 'Discordar' })).toBeEnabled()
  })

  test('importante sem decisão mostra Corrigir e Aceitar como risco', () => {
    render(<Critica dados={DADOS} />)
    const i = cartao('Sem limite de pedidos por celular.')
    expect(within(i).getByRole('button', { name: 'Corrigir' })).toBeInTheDocument()
    expect(within(i).getByRole('button', { name: 'Aceitar como risco' })).toBeInTheDocument()
  })

  test('importante decidido mostra "Registrado. Vai junto na aprovação."', () => {
    render(<Critica dados={DADOS} />)
    const i = cartao('Horário de verão e fuso não citados.')
    expect(i).toHaveTextContent('Registrado. Vai junto na aprovação.')
    expect(within(i).queryByRole('button')).toBeNull()
  })

  test('Corrigir envia a decisão sem nota', async () => {
    render(<Critica dados={DADOS} />)
    await userEvent.click(
      within(cartao('Sem limite de pedidos por celular.')).getByRole('button', {
        name: 'Corrigir',
      }),
    )
    await waitFor(() => expect(decidirAchadoAction).toHaveBeenCalled())
    const form = vi.mocked(decidirAchadoAction).mock.calls[0]![1]
    expect(Object.fromEntries(form)).toMatchObject({
      revisaoId: REV,
      indice: '1',
      acao: 'corrigir',
    })
  })

  test('Aceitar como risco abre a folha da nota e envia a nota', async () => {
    render(<Critica dados={DADOS} />)
    await userEvent.click(
      within(cartao('Sem limite de pedidos por celular.')).getByRole('button', {
        name: 'Aceitar como risco',
      }),
    )
    const folha = screen.getByRole('dialog')
    expect(folha).toHaveTextContent('Aceitar "Sem limite de pedidos por celular" como risco?')
    await userEvent.type(within(folha).getByLabelText('Por quê (opcional)'), 'Clínica pequena.')
    await userEvent.click(within(folha).getByRole('button', { name: 'Aceitar como risco' }))
    await waitFor(() => expect(decidirAchadoAction).toHaveBeenCalled())
    const form = vi.mocked(decidirAchadoAction).mock.calls[0]![1]
    expect(Object.fromEntries(form)).toMatchObject({
      indice: '1',
      acao: 'aceitar_risco',
      nota: 'Clínica pequena.',
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('Discordar de um bloqueador pede "Por que não é um problema?"', async () => {
    render(<Critica dados={DADOS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Discordar' }))
    expect(
      within(screen.getByRole('dialog')).getByLabelText('Por que não é um problema? (opcional)'),
    ).toBeInTheDocument()
  })

  test('rodada atual marcada', () => {
    render(<Critica dados={DADOS} />)
    const rodadas = within(screen.getByRole('list', { name: 'Rodadas' })).getAllByRole('listitem')
    expect(rodadas[1]).toHaveAttribute('aria-current', 'step')
    expect(rodadas[1]).toHaveTextContent('Rodada 21 bloqueador novo')
    expect(rodadas[0]).not.toHaveAttribute('aria-current')
  })

  test('Ir para a aprovação desabilitado mostra o motivo', () => {
    render(<Critica dados={DADOS} />)
    const botao = screen.getByRole('button', { name: 'Ir para a aprovação' })
    expect(botao).toBeDisabled()
    expect(botao).toHaveAccessibleDescription('Há um bloqueador aberto.')
  })

  test('pode aprovar: Ir para a aprovação leva à tela 8', () => {
    render(<Critica dados={{ ...DADOS, podeAprovar: { ok: true } }} />)
    expect(screen.getByRole('link', { name: 'Ir para a aprovação' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/aprovar`,
    )
  })

  test('sugestões recolhíveis', () => {
    render(<Critica dados={DADOS} />)
    expect(screen.getByText('3 sugestões')).toBeInTheDocument()
    expect(screen.getByText('Ordenar o painel por horário.')).toBeInTheDocument()
  })

  test('esperando: sem ações e com a linha de estado', () => {
    render(
      <Critica dados={{ ...DADOS, decidir: false, esperando: 'O planejador está corrigindo…' }} />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('O planejador está corrigindo…')
    expect(screen.queryByRole('button', { name: 'Corrigir' })).toBeNull()
  })

  test('depois da 3ª rodada aparece "Pedir correção ao planejador" com o texto', () => {
    render(<Critica dados={{ ...DADOS, esperaODono: true }} />)
    expect(screen.getByLabelText('O que o planejador deve corrigir')).toBeInTheDocument()
  })

  test('achados, corrigidos e sugestões com o mesmo texto aparecem todos, sem chave repetida', () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <Critica
        dados={{
          ...DADOS,
          sugestoes: ['Ordenar.', 'Ordenar.'],
          corrigidos: [
            { classe: 'bloqueador', titulo: 'Sem login.', versao: 2 },
            { classe: 'importante', titulo: 'Sem login.', versao: 2 },
          ],
        }}
      />,
    )
    expect(screen.getAllByText('Ordenar.')).toHaveLength(2)
    expect(screen.getAllByText('Sem login.')).toHaveLength(2)
    expect(erro.mock.calls.flat().join(' ')).not.toMatch(/same key/)
    erro.mockRestore()
  })
})
