// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Acompanhamento as Dados } from '@/modules/estudio/acompanhamento-queries'
import { Acompanhamento } from './acompanhamento'

vi.mock('../actions', () => ({
  responderNoAcompanhamentoAction: vi.fn(),
  aprovarNoAcompanhamentoAction: vi.fn(),
}))

const ID = '11111111-1111-4111-8111-111111111111'

function dados(extra: Partial<Dados['planejamento']['tela']> = {}, d: Partial<Dados> = {}): Dados {
  return {
    planejamento: {
      demanda: { id: ID, titulo: 'Nova tela', projeto: 'Loja', projetoId: 'p', encerrada: false },
      anexadas: [],
      tela: {
        passo: 'aprovar',
        encerrada: false,
        trabalhando: false,
        respondidas: [],
        pergunta: null,
        ultimoAviso: null,
        avisoQuePara: null,
        pensando: false,
        plano: null,
        aprovar: null,
        mudou: null,
        ...extra,
      },
    },
    andamento: null,
    etapas: [],
    etapaAtual: null,
    verificacao: null,
    evidencias: [],
    espera: { itens: [], frase: 'Nada espera você agora.' },
    entregue: false,
    ...d,
  }
}

describe('Acompanhamento', () => {
  it('mostra o estado vazio e os links da demanda', () => {
    render(<Acompanhamento dados={dados()} demandaId={ID} podeAgir />)
    expect(screen.getByText('Nada espera você agora.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Página da demanda' }).getAttribute('href')).toBe(
      `/demandas/${ID}`,
    )
    expect(screen.getByText('Ainda não rodou.')).toBeTruthy()
  })

  it('leva o hash da versão no formulário de aprovar', () => {
    const hash = 'a'.repeat(64)
    render(
      <Acompanhamento
        dados={dados({ aprovar: { revisaoId: ID, hash, numero: 3 } })}
        demandaId={ID}
        podeAgir
      />,
    )
    const botao = screen.getByRole('button', { name: 'Aprovar a versão 3' })
    const form = botao.closest('form')!
    expect((form.querySelector('input[name="hash"]') as HTMLInputElement).value).toBe(hash)
  })

  it('mostra o PR da etapa atual e o resultado da verificação', () => {
    render(
      <Acompanhamento
        dados={dados(
          {},
          {
            etapaAtual: {
              chave: 'api',
              tipo: 'implementacao',
              estado: 'aguardando_gates',
              prUrl: 'https://github.com/x/y/pull/1',
            },
            verificacao: {
              etapa: 'api',
              situacao: 'falhou',
              codigo: 1,
              sha: 'abc',
              saida: 'erro no teste',
              em: new Date('2026-12-01T10:00:00Z'),
            },
          },
        )}
        demandaId={ID}
        podeAgir={false}
      />,
    )
    expect(screen.getByRole('link', { name: 'Abrir o PR' }).getAttribute('href')).toBe(
      'https://github.com/x/y/pull/1',
    )
    expect(screen.getByText('Falhou')).toBeTruthy()
    expect(screen.getByText('erro no teste')).toBeTruthy()
  })

  it('o desenho que espera o dono leva à página da demanda', () => {
    render(
      <Acompanhamento
        dados={dados(
          {},
          {
            espera: {
              itens: [
                {
                  tipo: 'desenho',
                  texto: 'Aprovar ou pedir ajuste no desenho "tela"',
                  href: `/demandas/${ID}`,
                },
              ],
              frase: 'Espera você: 1.',
            },
          },
        )}
        demandaId={ID}
        podeAgir
      />,
    )
    expect(
      screen
        .getByRole('link', { name: 'Aprovar ou pedir ajuste no desenho "tela"' })
        .getAttribute('href'),
    ).toBe(`/demandas/${ID}`)
  })

  it('com tudo entregue, mostra o ponto de entrega com o link para a demanda', () => {
    render(
      <Acompanhamento
        dados={dados(
          {},
          {
            andamento: [],
            etapas: [{ chave: 'api', tipo: 'implementacao', estado: 'mergeada', prUrl: null }],
            entregue: true,
          },
        )}
        demandaId={ID}
        podeAgir
      />,
    )
    expect(screen.getByText('Tudo entregue.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Ver a entrega' }).getAttribute('href')).toBe(
      `/demandas/${ID}`,
    )
  })

  it('sem entrega, não mostra o link de entrega', () => {
    render(<Acompanhamento dados={dados()} demandaId={ID} podeAgir />)
    expect(screen.queryByRole('link', { name: 'Ver a entrega' })).toBeNull()
  })
})
