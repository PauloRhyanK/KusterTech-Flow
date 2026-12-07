import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import {
  contadores,
  organizarFeatures,
  resumirFeature,
  type FeatureDaVisao,
  type FilhaDaVisao,
} from '@/modules/estudio/visao'
import { Visao } from './visao'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const AGORA = new Date('2026-12-10T15:00:00.000Z')
const dias = (n: number) => new Date(AGORA.getTime() - n * 86_400_000)

function filha(ordem: number, p: Partial<FilhaDaVisao>): FilhaDaVisao {
  return {
    id: `f${ordem}`,
    ordem,
    titulo: `Demanda ${ordem}`,
    href: `/demandas/f${ordem}`,
    situacao: 'no_ar',
    detalhe: null,
    desde: null,
    ...p,
  }
}

function feature(
  ideiaId: string,
  titulo: string,
  filhas: FilhaDaVisao[],
  plano: { planoId?: string; etapa?: string | null } = {},
): FeatureDaVisao {
  return {
    planoId: plano.planoId ?? `plano-${ideiaId}`,
    ideiaId,
    etapa: plano.etapa ?? null,
    titulo,
    projeto: 'KusterTech Flow',
    aprovadaEm: dias(9),
    filhas,
    ...resumirFeature(filhas),
  }
}

const busca = feature('i1', 'Busca com IA', [
  filha(1, { situacao: 'no_ar', desde: dias(5) }),
  filha(2, { situacao: 'no_ar', desde: dias(4) }),
  filha(3, { situacao: 'em_execucao', detalhe: 'Em Desenvolvimento', desde: dias(1) }),
  filha(4, { situacao: 'travada', detalhe: 'Teste falhou · 3 falhas no teste', desde: dias(2) }),
  filha(5, { situacao: 'nao_liberada', detalhe: 'Depois da 3 e da 4 no ar' }),
])
const fila = feature('i2', 'Fila expansível', [
  filha(1, { situacao: 'no_ar', desde: dias(5) }),
  filha(2, { situacao: 'espera_voce', detalhe: 'Aprovar desenho', desde: dias(0) }),
])
const origem = feature('i3', 'Origem na Fábrica', [
  filha(1, { situacao: 'no_ar', desde: dias(1) }),
  filha(2, { situacao: 'em_execucao', detalhe: 'Em Desenvolvimento', desde: dias(0) }),
])

function montar(features: FeatureDaVisao[]) {
  return render(
    <Visao
      agora={AGORA}
      features={organizarFeatures(features, AGORA)}
      contadores={contadores(features, AGORA)}
    />,
  )
}

describe('Visão das features', () => {
  test('mostra os quatro contadores, em demandas', () => {
    montar([busca, fila, origem])
    const grupo = screen.getByRole('group', { name: 'Filtrar por situação' })
    expect(within(grupo).getByRole('button', { name: /Travadas/ })).toHaveTextContent('1')
    expect(within(grupo).getByRole('button', { name: /Esperando você/ })).toHaveTextContent('1')
    expect(within(grupo).getByRole('button', { name: /Em andamento/ })).toHaveTextContent('2')
    expect(within(grupo).getByRole('button', { name: /No ar em 7 dias/ })).toHaveTextContent('4')
  })

  test('agrupa por atenção e andamento, com a feature travada primeiro', () => {
    montar([origem, fila, busca])
    expect(screen.getByRole('heading', { name: 'Pedem atenção' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Em andamento' })).toBeInTheDocument()
    const nomes = screen.getAllByTestId('nome-da-feature').map((n) => n.textContent)
    expect(nomes).toEqual(['Busca com IA', 'Fila expansível', 'Origem na Fábrica'])
  })

  test('clicar em Travadas deixa só a feature com filha travada; clicar de novo limpa', async () => {
    const u = userEvent.setup()
    montar([busca, fila, origem])
    const botao = screen.getByRole('button', { name: /Travadas/ })
    await u.click(botao)
    expect(botao).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByTestId('nome-da-feature').map((n) => n.textContent)).toEqual([
      'Busca com IA',
    ])
    await u.click(botao)
    expect(botao).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByTestId('nome-da-feature')).toHaveLength(3)
  })

  test('a feature travada vem aberta com o motivo e há quanto tempo', () => {
    montar([busca])
    const f = screen.getByTestId('feature-plano-i1')
    expect(f).toHaveAttribute('open')
    expect(within(f).getByText(/d4: Teste falhou/)).toBeInTheDocument()
    expect(within(f).getAllByText(/há 2 d/).length).toBeGreaterThan(0)
  })

  test('a barra tem um segmento por filha e descreve as contagens', () => {
    montar([busca])
    const barra = screen.getByRole('img', {
      name: /2 no ar, 1 em execução, 1 travada, 1 não liberada/,
    })
    expect(barra.children).toHaveLength(5)
    expect(screen.getByText('2 de 5 no ar')).toBeInTheDocument()
  })

  test('filha não liberada diz o que a libera; travada leva à demanda', () => {
    montar([busca])
    expect(screen.getByText('Depois da 3 e da 4 no ar')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir demanda' })).toHaveAttribute(
      'href',
      '/demandas/f4',
    )
  })

  test('esperando você leva à demanda com "Decidir"', () => {
    montar([fila])
    expect(screen.getByRole('link', { name: 'Decidir' })).toHaveAttribute('href', '/demandas/f2')
  })

  test('filtro sem resultado diz que não há nada, em vez de deixar a tela em branco', async () => {
    const u = userEvent.setup()
    montar([origem])
    await u.click(screen.getByRole('button', { name: /Travadas/ }))
    expect(screen.getByText('Nenhuma feature nesse filtro.')).toBeInTheDocument()
  })

  test('dois planos da mesma ideia viram duas linhas, cada uma com a sua etapa', () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {})
    const base = feature('i9', 'Portal', [filha(1, { situacao: 'em_execucao', desde: dias(1) })], {
      planoId: 'pa',
      etapa: 'Base',
    })
    const painel = feature(
      'i9',
      'Portal',
      [filha(1, { situacao: 'em_execucao', desde: dias(1) })],
      {
        planoId: 'pb',
        etapa: 'Painel',
      },
    )
    montar([painel, base])
    expect(within(screen.getByTestId('feature-pa')).getByText('Etapa Base')).toBeInTheDocument()
    expect(within(screen.getByTestId('feature-pb')).getByText('Etapa Painel')).toBeInTheDocument()
    // sem chave React duplicada
    expect(erro.mock.calls.flat().join(' ')).not.toMatch(/same key/)
    erro.mockRestore()
  })

  test('o aberto ou fechado de cada plano sobrevive à atualização', async () => {
    const u = userEvent.setup()
    const base = feature('i9', 'Portal', [filha(1, { situacao: 'travada', desde: dias(1) })], {
      planoId: 'pa',
      etapa: 'Base',
    })
    const painel = feature(
      'i9',
      'Portal',
      [filha(1, { situacao: 'em_execucao', desde: dias(1) })],
      {
        planoId: 'pb',
        etapa: 'Painel',
      },
    )
    const { rerender } = montar([base, painel])
    expect(screen.getByTestId('feature-pa')).toHaveAttribute('open')
    expect(screen.getByTestId('feature-pb')).not.toHaveAttribute('open')
    await u.click(within(screen.getByTestId('feature-pa')).getByText('Etapa Base'))
    await u.click(within(screen.getByTestId('feature-pb')).getByText('Etapa Painel'))
    expect(screen.getByTestId('feature-pa')).not.toHaveAttribute('open')
    expect(screen.getByTestId('feature-pb')).toHaveAttribute('open')
    // a atualização traz os dados de novo, em outra ordem
    const novas = [{ ...painel }, { ...base }]
    rerender(
      <Visao
        agora={AGORA}
        features={organizarFeatures(novas, AGORA)}
        contadores={contadores(novas, AGORA)}
      />,
    )
    expect(screen.getByTestId('feature-pa')).not.toHaveAttribute('open')
    expect(screen.getByTestId('feature-pb')).toHaveAttribute('open')
  })

  test('sem features mostra o estado vazio', () => {
    montar([])
    expect(screen.getByText('Nenhuma feature aprovada ainda.')).toBeInTheDocument()
  })
})
