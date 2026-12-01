import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import type { ComparacaoMostrada, ComparacoesDaTela } from '@/modules/estudio/comparacao-visual'
import { ComparacaoVisual } from './comparacao-visual'

const ID = '6f1c2b8e-0000-4000-8000-000000000001'
const A = '6f1c2b8e-0000-4000-8000-0000000000a1'
const I = '6f1c2b8e-0000-4000-8000-0000000000a2'
const D = '6f1c2b8e-0000-4000-8000-0000000000a3'

const pronta: ComparacaoMostrada = {
  id: 'c3',
  estado: 'pronta',
  percentual: 3.2,
  regioes: [
    { x: 10, y: 20, largura: 32, altura: 16 },
    { x: 100, y: 200, largura: 64, altura: 32 },
  ],
  alturaAprovada: 7000,
  alturaImplementada: 7100,
  alturaComparada: 6000,
  larguraComparada: 1280,
  larguraImplementada: 1280,
  motivo: null,
  versao: 3,
  rota: '/agenda/dados',
  aprovadaId: A,
  implementadaId: I,
  diferencaId: D,
  criadaEm: new Date('2026-12-03T10:00:00Z'),
}

const falha: ComparacaoMostrada = {
  ...pronta,
  id: 'c2',
  estado: 'falhou',
  percentual: null,
  regioes: [],
  motivo: 'tela grande demais para comparar',
  aprovadaId: null,
  implementadaId: null,
  diferencaId: null,
  criadaEm: new Date('2026-12-02T10:00:00Z'),
}

const tela = (c: Partial<ComparacoesDaTela> = {}): ComparacoesDaTela => ({
  telaId: 't2',
  n: 2,
  nome: 'Seus dados',
  atual: pronta,
  anteriores: [],
  ...c,
})

describe('ComparacaoVisual', () => {
  test('mostra as três imagens e o resumo com a versão e o corte', () => {
    render(<ComparacaoVisual demandaId={ID} telas={[tela()]} />)
    expect(screen.getByRole('heading', { name: 'Aprovada × implementada' })).toBeInTheDocument()
    expect(screen.getByText('Tela 2 · v3 aprovada')).toBeInTheDocument()
    expect(
      screen.getByText('3,2% diferente · 2 regiões · comparado até 6000 px'),
    ).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Tela aprovada' })).toHaveAttribute(
      'src',
      `/demandas/${ID}/arquivos/${A}`,
    )
    expect(screen.getByRole('img', { name: 'Tela implementada' })).toHaveAttribute(
      'src',
      `/demandas/${ID}/arquivos/${I}`,
    )
    expect(screen.getByRole('img', { name: 'Diferenças em vermelho' })).toHaveAttribute(
      'src',
      `/demandas/${ID}/arquivos/${D}`,
    )
    // regiões contornadas sobre a implementada
    expect(screen.getByTestId('regioes').querySelectorAll('rect')).toHaveLength(2)
    // é informação: nada de selo de aprovado/reprovado
    expect(screen.queryByText(/reprovad|aprovada ✓|passou|falhou/i)).toBeNull()
  })

  test('captura de 1600 px: as regiões na escala do trecho comparado, a imagem recortada a ele', () => {
    const larga: ComparacaoMostrada = {
      ...pronta,
      alturaAprovada: 900,
      alturaImplementada: 1400,
      alturaComparada: 900,
      larguraComparada: 1280,
      larguraImplementada: 1600,
    }
    render(<ComparacaoVisual demandaId={ID} telas={[tela({ atual: larga })]} />)
    const svg = screen.getByTestId('regioes')
    expect(svg.getAttribute('viewBox')).toBe('0 0 1280 900')
    // a caixa tem a proporção do trecho comparado e esconde o resto da captura
    const recorte = screen.getByTestId('recorte-comparado')
    expect(recorte.style.paddingBottom).toBe(`${(900 / 1280) * 100}%`)
    expect(recorte.className).toContain('overflow-hidden')
    // a imagem inteira tem 1600 px: fica 125% da caixa, presa no canto de cima
    expect(screen.getByRole('img', { name: 'Tela implementada' }).style.width).toBe('125%')
    expect(
      screen.getByText(
        '3,2% diferente · 2 regiões · alturas diferentes (900 × 1400 px) · comparado até 900 px',
      ),
    ).toBeInTheDocument()
  })

  test('comparação antiga sem a largura gravada não desenha regiões (não adivinha a escala)', () => {
    render(
      <ComparacaoVisual
        demandaId={ID}
        telas={[tela({ atual: { ...pronta, larguraComparada: null, larguraImplementada: null } })]}
      />,
    )
    expect(screen.queryByTestId('regioes')).toBeNull()
    expect(screen.getByRole('img', { name: 'Tela implementada' })).toBeInTheDocument()
  })

  test('falha mostra Sem comparação, nunca 0%', () => {
    render(<ComparacaoVisual demandaId={ID} telas={[tela({ atual: falha })]} />)
    expect(screen.getByText('Sem comparação: tela grande demais para comparar')).toBeInTheDocument()
    expect(screen.queryByText(/0%/)).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  })

  test('imagem apagada diz a retenção no lugar dela', () => {
    render(
      <ComparacaoVisual
        demandaId={ID}
        telas={[tela({ atual: { ...pronta, aprovadaId: null } })]}
      />,
    )
    expect(screen.getAllByText('Imagem apagada (guardada por 90 dias)').length).toBe(1)
  })

  test('no celular alterna entre as três', () => {
    render(<ComparacaoVisual demandaId={ID} telas={[tela()]} />)
    const grupo = screen.getByRole('radiogroup', { name: 'Vista da Tela 2' })
    const vista = (nome: string) => screen.getByTestId(`vista-${nome}`)
    expect(vista('aprovada').className).not.toMatch(/(^|\s)hidden(\s|$)/)
    expect(vista('implementada').className).toMatch(/(^|\s)hidden(\s|$)/)
    fireEvent.click(within(grupo).getByRole('radio', { name: 'Diferenças' }))
    expect(vista('diferencas').className).not.toMatch(/(^|\s)hidden(\s|$)/)
    expect(vista('aprovada').className).toMatch(/(^|\s)hidden(\s|$)/)
    // no computador as três ficam lado a lado
    expect(vista('aprovada').className).toContain('md:flex')
  })

  test('histórico lista as comparações anteriores', () => {
    render(<ComparacaoVisual demandaId={ID} telas={[tela({ anteriores: [falha] })]} />)
    const historico = screen.getByRole('group', { name: 'Comparações anteriores' })
    expect(within(historico).getByText(/1 anterior/)).toBeInTheDocument()
    expect(
      within(historico).getByText(/Sem comparação: tela grande demais para comparar/),
    ).toBeInTheDocument()
    expect(within(historico).getByText(/02\/12/)).toBeInTheDocument()
  })
})
