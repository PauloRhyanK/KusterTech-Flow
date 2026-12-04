import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('@/app/(app)/estudio/[ideiaId]/plano/actions', () => ({
  consolidarDeNovoAction: vi.fn(async () => ({})),
}))

import { consolidarDeNovoAction } from '@/app/(app)/estudio/[ideiaId]/plano/actions'
import type { DemandaNaTela, PlanoMestreNaTela } from '@/modules/estudio/plano-mestre-queries'
import { PlanoMestre } from './plano-mestre'

const ID = '11111111-1111-4111-8111-111111111111'

const demanda = (
  numero: number,
  titulo: string,
  liberacao: string,
  chip: string,
  criterios: string[],
  espera: string | null = null,
): DemandaNaTela => ({
  numero,
  chave: `d${numero}`,
  titulo,
  objetivo: '',
  criterios,
  liberacao,
  comeca: numero === 1,
  chip,
  espera,
  andamento: null,
})

const PROTOTIPO: PlanoMestreNaTela = {
  ideia: { id: ID, titulo: 'Agenda online da Clínica Exemplo' },
  estado: 'pronto',
  rotulo: 'Plano mestre · v1 do planejador',
  titulo: 'Agenda online da Clínica Exemplo',
  resumo:
    'Grande demais para uma demanda só. Dividi em quatro. Cada uma só começa quando a anterior estiver no ar.',
  demandas: [
    demanda(1, 'Agenda e horários livres', 'Começa quando você aprovar', 'API Exemplo · sem tela', [
      'Horário marcado some da lista na hora.',
      'Retorno só até 30 dias.',
      'Testes da regra de horário passam.',
    ]),
    demanda(
      2,
      'Marcação pelo paciente',
      'Depois da 1 no ar',
      'Telas 1, 2 e 3 · desenhos aprovados',
      ['a', 'b', 'c', 'd'],
    ),
    demanda(3, 'Painel do dia da recepção', 'Depois da 1 no ar', 'Tela 4 · desenho aprovado', [
      'a',
      'b',
      'c',
    ]),
    demanda(
      4,
      'Confirmação para o paciente',
      'Depois da 2 e da 3 no ar',
      'API Exemplo · sem tela',
      ['a', 'b', 'c'],
      'Espera: WhatsApp ou e-mail?',
    ),
  ],
  leva: { decisoes: 6, desenhos: 4, criterios: 13, materiais: 5 },
  desatualizado: false,
  problemas: [],
  esperaVoce: [],
  esperando: null,
  umaDemanda: null,
  refazer: {
    projetoId: 'p-1',
    repositorioId: 'r-1',
    temTela: true,
    titulo: 'Agenda online da Clínica Exemplo',
    telas: ['t-1', 't-2'],
  },
  aprovado: null,
}

beforeEach(() => {
  vi.mocked(consolidarDeNovoAction).mockClear()
})

describe('PlanoMestre (tela 6)', () => {
  test('mostra as 4 demandas do protótipo com liberação e chips', () => {
    render(<PlanoMestre tela={PROTOTIPO} />)
    expect(screen.getByText('Plano mestre · v1 do planejador')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Agenda online da Clínica Exemplo' }),
    ).toBeInTheDocument()
    const cartoes = screen.getAllByRole('article')
    expect(cartoes).toHaveLength(4)
    const d1 = within(cartoes[0]!)
    expect(d1.getByText('DEMANDA 1')).toBeInTheDocument()
    expect(d1.getByRole('heading', { name: 'Agenda e horários livres' })).toBeInTheDocument()
    expect(d1.getByText('Começa quando você aprovar')).toBeInTheDocument()
    expect(d1.getByText('API Exemplo · sem tela')).toBeInTheDocument()
    expect(d1.getByText('3 critérios de aceite')).toBeInTheDocument()
    expect(d1.getByText('Retorno só até 30 dias.')).toBeInTheDocument()
    expect(within(cartoes[1]!).getByText('Telas 1, 2 e 3 · desenhos aprovados')).toBeInTheDocument()
    expect(within(cartoes[3]!).getByText('Depois da 2 e da 3 no ar')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Voltar à conversa' })).toHaveAttribute(
      'href',
      `/estudio/${ID}`,
    )
    expect(screen.getByRole('link', { name: 'Pedir revisão do crítico' })).toHaveAttribute(
      'href',
      `/estudio/${ID}/critica`,
    )
    expect(
      screen.getByText('Pedido pequeno continua simples: sai uma demanda só, sem plano mestre.'),
    ).toBeInTheDocument()
  })

  test('demanda que espera mostra o traço e o selo', () => {
    render(<PlanoMestre tela={PROTOTIPO} />)
    expect(screen.getByText('a demanda 4 espera uma decisão sua')).toBeInTheDocument()
    const d4 = within(screen.getAllByRole('article')[3]!)
    expect(d4.getByText('Espera: WhatsApp ou e-mail?')).toBeInTheDocument()
  })

  test('"O que vai para a Fábrica" com 6, 4, 13 e 5', () => {
    render(<PlanoMestre tela={PROTOTIPO} />)
    const leva = within(screen.getByRole('region', { name: 'O que vai para a Fábrica' }))
    expect(leva.getByText('6').nextSibling).toHaveTextContent('decisões aprovadas')
    expect(leva.getByText('4').nextSibling).toHaveTextContent('desenhos aprovados')
    expect(leva.getByText('13').nextSibling).toHaveTextContent('critérios de aceite')
    expect(leva.getByText('5').nextSibling).toHaveTextContent('materiais de referência')
  })

  test('desatualizado mostra "Consolidar de novo" e esconde "Pedir revisão"', async () => {
    render(<PlanoMestre tela={{ ...PROTOTIPO, desatualizado: true }} />)
    expect(screen.getByText('O painel mudou depois desta versão.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Pedir revisão do crítico' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar de novo' }))
    const form = vi.mocked(consolidarDeNovoAction).mock.calls.at(-1)![1] as FormData
    expect(form.get('ideiaId')).toBe(ID)
    expect(form.get('projetoId')).toBe('p-1')
    expect(form.get('repositorioId')).toBe('r-1')
    expect(form.get('temTela')).toBe('sim')
    expect(form.getAll('telas')).toEqual(['t-1', 't-2'])
  })

  test('inválido lista os problemas', () => {
    render(
      <PlanoMestre
        tela={{
          ...PROTOTIPO,
          estado: 'em_critica',
          problemas: ['A demanda 3 não diz o repositório.', 'Um critério não pode ser testado.'],
        }}
      />,
    )
    expect(
      screen.getByText('O plano voltou com 2 problemas. O parceiro está refazendo.'),
    ).toBeInTheDocument()
    expect(screen.getByText('A demanda 3 não diz o repositório.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Pedir revisão do crítico' })).toBeNull()
  })

  test('espera o dono: "Espera você", responder no painel e consolidar de novo, sem "refazendo"', async () => {
    render(
      <PlanoMestre
        tela={{
          ...PROTOTIPO,
          estado: 'espera_o_dono',
          demandas: [],
          leva: null,
          esperaVoce: ['Responda o que está esperando você antes de consolidar.'],
        }}
      />,
    )
    expect(
      screen.getByText('Espera você: Responda o que está esperando você antes de consolidar.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/O parceiro está refazendo/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Responder no painel' })).toHaveAttribute(
      'href',
      `/estudio/${ID}`,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Consolidar de novo' }))
    expect(consolidarDeNovoAction).toHaveBeenCalled()
  })

  test('montando avisa sem cartões', () => {
    render(
      <PlanoMestre
        tela={{
          ...PROTOTIPO,
          estado: 'consolidando',
          rotulo: 'Plano mestre',
          resumo: null,
          demandas: [],
          leva: null,
          esperando: 'O parceiro está montando o plano…',
        }}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent('O parceiro está montando o plano…')
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(screen.queryByRole('link', { name: 'Pedir revisão do crítico' })).toBeNull()
  })

  test('uma demanda: avisa e leva à demanda criada', () => {
    render(
      <PlanoMestre
        tela={{
          ...PROTOTIPO,
          estado: 'uma_demanda',
          demandas: [],
          leva: null,
          umaDemanda: { demandaId: 'd-9' },
        }}
      />,
    )
    expect(screen.getByText('É pequeno: vai como uma demanda só.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Acompanhar' })).toHaveAttribute(
      'href',
      '/estudio/demandas/d-9',
    )
    expect(screen.getByRole('link', { name: 'Abrir a demanda' })).toHaveAttribute(
      'href',
      '/demandas/d-9',
    )
  })

  test('depois de aprovado: estado vivo no cartão, link para a filha e "Espera você"', () => {
    const com = (d: DemandaNaTela, tipo: string, rotulo: string): DemandaNaTela => ({
      ...d,
      andamento: {
        tipo: tipo as never,
        rotulo,
        href: `/demandas/${d.chave}`,
        acompanhar: `/estudio/demandas/${d.chave}`,
      },
    })
    render(
      <PlanoMestre
        tela={{
          ...PROTOTIPO,
          estado: 'aprovado',
          rotulo: 'Plano mestre · aprovado em 01/12',
          demandas: [
            com(PROTOTIPO.demandas[0]!, 'no_ar', 'No ar'),
            com(PROTOTIPO.demandas[1]!, 'na_fabrica', 'Na Fábrica'),
            com(
              PROTOTIPO.demandas[2]!,
              'espera_voce',
              'Espera você: a demanda 1 foi encerrada sem ir ao ar',
            ),
            com(PROTOTIPO.demandas[3]!, 'espera_pendencia', 'Espera: WhatsApp ou e-mail?'),
          ],
          aprovado: {
            pendencias: [
              { id: 'p-1', texto: 'WhatsApp ou e-mail?', rotulo: 'bloqueia a demanda 4 do plano' },
            ],
          },
        }}
      />,
    )
    expect(screen.getByText('Plano mestre · aprovado em 01/12')).toBeInTheDocument()
    const cartoes = screen.getAllByRole('article')
    expect(within(cartoes[0]!).getByText('No ar')).toBeInTheDocument()
    expect(within(cartoes[0]!).queryByText('Começa quando você aprovar')).toBeNull()
    expect(
      within(cartoes[1]!).getByRole('link', { name: /Marcação pelo paciente/ }),
    ).toHaveAttribute('href', '/demandas/d2')
    expect(
      within(cartoes[2]!).getByText('Espera você: a demanda 1 foi encerrada sem ir ao ar'),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Responder no painel' })).toHaveAttribute(
      'href',
      `/estudio/${ID}`,
    )
    expect(
      within(cartoes[1]!).getByRole('link', { name: /Acompanhar no Estúdio/ }),
    ).toHaveAttribute('href', '/estudio/demandas/d2')
    expect(screen.queryByRole('link', { name: 'Pedir revisão do crítico' })).toBeNull()
  })
})
