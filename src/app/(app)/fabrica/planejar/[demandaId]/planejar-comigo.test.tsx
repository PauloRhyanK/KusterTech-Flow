import { render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import {
  montarTela,
  type MensagemLida,
  type RevisaoLida,
} from '@/modules/fabrica-operacao/tela-do-planejamento'
import { PlanejarComigo } from './planejar-comigo'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('./actions', () => ({
  responderAction: vi.fn(async () => ({})),
  aprovarVersaoAction: vi.fn(async () => ({})),
}))

const demanda = {
  id: '11111111-1111-4111-8111-111111111111',
  titulo: 'Relatório de custos',
  projeto: 'Flow',
  projetoId: '22222222-2222-4222-8222-222222222222',
  encerrada: false,
}

const pergunta: MensagemLida = {
  autor: 'fabrica',
  tipo: 'pergunta',
  texto: 'Real ou estimado?',
  opcao: null,
  pergunta: {
    contexto: 'A assinatura é fixa.',
    opcoes: [
      { rotulo: 'Os dois', consequencia: 'Completo.', recomendada: true },
      { rotulo: 'Só o real', consequencia: 'Simples.', recomendada: false },
    ],
    rascunho: { objetivo: 'Ver o custo.', entregas: ['Página Custos'] },
  },
}

const revisao = (mais: Partial<RevisaoLida>): RevisaoLida => ({
  id: '22222222-2222-4222-8222-222222222222',
  numero: 2,
  estado: 'criticada',
  hash: 'a'.repeat(64),
  conteudo: { objetivo: 'Ver o custo.', entregas: ['Página Custos por projeto'] },
  etapas: [{ chave: 'dados', tipo: 'implementacao' }],
  problemas: [],
  critica: { veredito: 'aprovado', achados: [] },
  aprovadaPelaPolitica: false,
  ...mais,
})

describe('PlanejarComigo', () => {
  test('pergunta com a recomendada primeiro, o pedido do que preciso e o plano se formando', () => {
    const tela = montarTela({
      temTela: false,
      mensagens: [pergunta],
      turnoEmCurso: null,
      ultima: null,
      aprovada: null,
    })
    render(<PlanejarComigo demanda={demanda} tela={tela} podeAgir />)
    expect(screen.getByRole('heading', { name: 'Real ou estimado?' })).toBeInTheDocument()
    const opcoes = screen.getAllByRole('button', { name: /Os dois|Só o real/ })
    expect(opcoes[0]).toHaveAccessibleName(/Recomendada/)
    expect(opcoes[0]).toHaveAttribute('value', 'Os dois')
    expect(screen.getAllByText('O que preciso de você').length).toBeGreaterThan(0)
    const plano = screen.getByRole('region', { name: 'Plano' })
    expect(within(plano).getByText('Página Custos')).toBeInTheDocument()
    expect(within(plano).getByText(/depende da sua resposta/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Aprovar/ })).toBeNull()
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Decidir')
  })

  test('versão criticada: aprova exatamente a versão, com o hash no formulário', () => {
    const tela = montarTela({
      temTela: false,
      mensagens: [],
      turnoEmCurso: null,
      ultima: revisao({ numero: 1 }),
      aprovada: null,
    })
    const { container } = render(<PlanejarComigo demanda={demanda} tela={tela} podeAgir />)
    expect(screen.getByRole('button', { name: 'Aprovar esta versão e começar' })).toBeEnabled()
    expect(container.querySelector('input[name="hash"]')).toHaveValue('a'.repeat(64))
    expect(screen.getByText('Crítica independente aprovou')).toBeInTheDocument()
  })

  test('plano aprovado que mudou: aviso com o que saiu e entrou, e aprovar a versão nova', () => {
    const tela = montarTela({
      temTela: false,
      mensagens: [],
      turnoEmCurso: null,
      ultima: revisao({}),
      aprovada: revisao({
        id: '33333333-3333-4333-8333-333333333333',
        numero: 1,
        estado: 'substituida',
        conteudo: { objetivo: 'Ver o custo.', entregas: ['Página Custos'] },
      }),
    })
    render(<PlanejarComigo demanda={demanda} tela={tela} podeAgir />)
    const aviso = screen.getByRole('region', { name: 'O plano mudou' })
    expect(aviso).toHaveTextContent('a Fábrica parou até você aprovar a versão 2')
    expect(within(aviso).getByText('Saiu:', { exact: false })).toBeInTheDocument()
    expect(within(aviso).getByRole('button', { name: 'Aprovar a versão 2' })).toBeInTheDocument()
  })

  test('plano aprovado: o dono ainda pode pedir ajuste (a Fábrica replaneja e para se mudar o objetivo)', () => {
    const aprovada = revisao({ numero: 1, estado: 'aprovada' })
    const tela = montarTela({
      temTela: false,
      mensagens: [],
      turnoEmCurso: null,
      ultima: aprovada,
      aprovada,
    })
    render(<PlanejarComigo demanda={demanda} tela={tela} podeAgir />)
    expect(screen.getByRole('button', { name: 'Pedir ajuste' })).toBeInTheDocument()
  })

  test('quem só lê não vê responder nem aprovar', () => {
    const tela = montarTela({
      temTela: false,
      mensagens: [],
      turnoEmCurso: null,
      ultima: revisao({ numero: 1 }),
      aprovada: null,
    })
    render(<PlanejarComigo demanda={demanda} tela={tela} podeAgir={false} />)
    expect(screen.queryByRole('button', { name: /Aprovar|Pedir ajuste/ })).toBeNull()
  })

  test('a Fábrica pensando: sem botões de opção nem de aprovar', () => {
    const tela = montarTela({
      temTela: false,
      mensagens: [],
      turnoEmCurso: 'planejar',
      ultima: null,
      aprovada: null,
    })
    render(<PlanejarComigo demanda={demanda} tela={tela} podeAgir />)
    expect(screen.getByText('A Fábrica está pensando…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Aprovar/ })).toBeNull()
  })
})
