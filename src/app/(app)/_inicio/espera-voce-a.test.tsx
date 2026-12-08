import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InicioA } from '@/modules/inicio/inicio-a-model'
import { EsperaVoceA } from './espera-voce-a'

const itens: InicioA['esperaVoce'] = [
  {
    id: 'a',
    titulo: 'Plano de Aquisição',
    classe: 'aprovar_plano',
    href: '/decidir',
    projeto: 'Projeto Alfa',
    contexto: '8 demandas',
  },
  {
    id: 'b',
    titulo: 'Qual preço mostrar?',
    classe: 'negocio',
    href: '/demandas/b',
    projeto: null,
    contexto: '',
  },
  {
    id: 'c',
    titulo: 'Distribuição de leads',
    classe: 'conferir_tela',
    href: '/demandas/c',
    projeto: 'Loja Beta',
    contexto: '4 capturas',
  },
]

describe('EsperaVoceA', () => {
  it('sem itens mostra "Nada espera você agora."', () => {
    render(<EsperaVoceA itens={[]} />)
    expect(screen.getByText('Nada espera você agora.')).toBeVisible()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('o título leva a contagem e cada cartão tem selo da classe, título, contexto e botão', () => {
    render(<EsperaVoceA itens={itens} />)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Espera você · 3')
    const linhas = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(linhas).toHaveLength(3)
    expect(within(linhas[0]!).getByText('Aprovar plano')).toHaveAttribute('data-tom', 'informacao')
    expect(within(linhas[1]!).getByText('Decisão de negócio')).toHaveAttribute(
      'data-tom',
      'atencao',
    )
    expect(within(linhas[2]!).getByText('Conferir tela')).toHaveAttribute('data-tom', 'execucao')
    expect(within(linhas[0]!).getByText('Projeto Alfa · 8 demandas')).toBeVisible()
    expect(within(linhas[0]!).getByRole('link', { name: 'Abrir' })).toHaveAttribute(
      'href',
      '/decidir',
    )
    expect(within(linhas[2]!).getByRole('link', { name: 'Conferir' })).toHaveAttribute(
      'href',
      '/demandas/c',
    )
  })

  it('leitura que falhou mostra o aviso de erro, não o vazio', () => {
    render(<EsperaVoceA itens={[]} falhou />)
    expect(screen.getByRole('alert')).toHaveTextContent('Não consegui ler o que espera você agora.')
    expect(screen.queryByText('Nada espera você agora.')).toBeNull()
  })
})
