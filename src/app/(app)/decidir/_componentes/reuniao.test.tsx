import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { ItemDaPilha } from '@/modules/decidir/model'
import { decidirPropostaAcao, resolverConflitoAcao } from '../actions'
import { ItemDaReuniao, ItemDoConflito } from './reuniao'

const { roteador } = vi.hoisted(() => ({ roteador: { refresh: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => roteador }))
vi.mock('../actions', () => ({
  decidirPropostaAcao: vi.fn(async () => ({})),
  resolverConflitoAcao: vi.fn(async () => ({})),
}))

afterEach(() => vi.clearAllMocks())

// Dados fictícios.
const fonte = (dia: string, titulo: string) => ({
  id: `f-${dia}`,
  titulo,
  data: new Date(`2026-11-${dia}T15:00:00Z`),
  duracaoSeg: 3120,
  projeto: 'Portal de pedidos',
})
const trecho = {
  revisaoId: 'r1',
  inicioSeg: 760,
  fimSeg: 785,
  texto: 'antes de ir para o site, a Marta dá o ok',
  audio: true,
}
const proposta = (itemId: string, titulo: string) => ({
  itemId,
  tipo: 'decisao',
  situacao: 'proposta',
  titulo,
  resumo: titulo,
  trecho,
})

function reuniao(): ItemDaPilha & { ref: Extract<ItemDaPilha['ref'], { tipo: 'reuniao' }> } {
  return {
    chave: 'reuniao:f-18',
    tipo: 'reuniao',
    titulo: 'Reunião de 18/11',
    pergunta: 'Isto foi decidido na reunião?',
    projeto: 'Portal de pedidos',
    repositorio: 'Portal de pedidos',
    linha: '',
    desde: null,
    fatos: [],
    relato: null,
    ref: {
      tipo: 'reuniao',
      fonte: fonte('18', 'Alinhamento do portal'),
      propostas: [
        proposta('i1', 'O cliente aprova cada publicação'),
        proposta('i2', 'Preço sobe toda segunda'),
      ],
    },
  }
}

describe('ItemDaReuniao', () => {
  test('mostra uma proposta por vez com o trecho e o minuto; → passa à próxima', () => {
    render(<ItemDaReuniao item={reuniao()} podeAgir aposSair={vi.fn()} />)
    expect(
      screen.getByRole('heading', { name: 'O cliente aprova cada publicação' }),
    ).toBeInTheDocument()
    expect(screen.getByText('12:40 – 13:05')).toBeInTheDocument()
    expect(screen.getByText(/Alinhamento do portal · 18\/11 · 52 min · 1 de 2/)).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('heading', { name: 'Preço sobe toda segunda' })).toBeInTheDocument()
  })

  test('contestar pede a frase do que está errado antes de enviar', async () => {
    render(<ItemDaReuniao item={reuniao()} podeAgir aposSair={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Contestar' }))
    const enviar = screen.getByRole('button', { name: 'Enviar contestação' })
    expect(enviar).toBeDisabled()
    fireEvent.change(screen.getByLabelText('O que está errado?'), {
      target: { value: 'só vale para preços' },
    })
    await act(async () => fireEvent.click(enviar))
    expect(decidirPropostaAcao).toHaveBeenCalledWith('i1', 'contestar', 'só vale para preços')
    expect(roteador.refresh).toHaveBeenCalled()
  })

  test('sem permissão, não há botões', () => {
    render(<ItemDaReuniao item={reuniao()} podeAgir={false} aposSair={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull()
  })
})

describe('ItemDoConflito', () => {
  const conflito = (): ItemDaPilha & {
    ref: Extract<ItemDaPilha['ref'], { tipo: 'conflito' }>
  } => ({
    ...reuniao(),
    chave: 'conflito:c1',
    tipo: 'conflito',
    titulo: 'Preço sobe sem a Marta',
    pergunta: 'Qual das duas vale daqui para frente?',
    ref: {
      tipo: 'conflito',
      relacaoId: 'c1',
      nova: { ...proposta('n', 'Preço sobe sem a Marta'), fonte: fonte('25', 'Revisão semanal') },
      existente: {
        ...proposta('e', 'Tudo passa pela Marta'),
        situacao: 'confirmado',
        fonte: fonte('18', 'Alinhamento do portal'),
      },
    },
  })

  test('mostra as duas reuniões e escolhe a que vale', async () => {
    const aposSair = vi.fn()
    render(<ItemDoConflito item={conflito()} podeAgir aposSair={aposSair} />)
    expect(screen.getByText('vigente')).toBeInTheDocument()
    expect(screen.getByText('Vale a de 25/11')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Vale a de 18/11'))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Escolher' })))
    expect(resolverConflitoAcao).toHaveBeenCalledWith('c1', 'existente', '')
    expect(aposSair).toHaveBeenCalled()
    expect(screen.getByText(/Nenhuma reunião apaga a outra sozinha/)).toBeInTheDocument()
  })

  test('responder com as minhas palavras', async () => {
    render(<ItemDoConflito item={conflito()} podeAgir aposSair={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Responder com as minhas palavras' }))
    fireEvent.change(screen.getByLabelText('O que vale daqui para frente?'), {
      target: { value: 'Preço sobe direto; o resto passa pela Marta.' },
    })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Vale este texto' })))
    expect(resolverConflitoAcao).toHaveBeenCalledWith(
      'c1',
      'propria',
      'Preço sobe direto; o resto passa pela Marta.',
    )
  })
})
