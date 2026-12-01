import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Inicio, PlanoNoInicio } from '@/modules/inicio/queries'
import { FabricaAgora, type FabricaAgoraProps } from './fabrica-agora'
import { FaixaDeRaias } from './faixa-de-raias'

const AGORA = new Date('2026-11-19T12:00:00Z')

function plano(extra: Partial<PlanoNoInicio> = {}): PlanoNoInicio {
  return {
    id: 'p1',
    repo: 'o/portal',
    feature: 'telas-crm',
    estado: 'ativo',
    faseAtual: 'f2',
    indiceDaFase: 2,
    totalDeFases: 4,
    raias: { concluidas: 3, executando: 2, falharam: 1, planejadas: 4, total: 10 },
    decisoes: 0,
    pausado: null,
    nomeDoProjeto: 'Projeto Alfa',
    ...extra,
  }
}

function fabrica(extra: Partial<NonNullable<Inicio['fabrica']>> = {}): Inicio['fabrica'] {
  return {
    planos: [plano()],
    vagas: {
      efetivas: 5,
      configuradas: 5,
      ocupadas: 3,
      ramMinimaMb: 2048,
      memDisponivelMb: 2970,
      oomEm: null,
    },
    recebidoEm: new Date('2026-11-19T11:59:20Z'),
    ...extra,
  }
}

function semNoticias(
  extra: Partial<NonNullable<Inicio['semNoticias']>> = {},
): Inicio['semNoticias'] {
  return {
    minutos: 47,
    desde: new Date('2026-11-19T11:13:00Z'),
    href: '/maquinas/r1',
    ...extra,
  } as Inicio['semNoticias']
}

function renderizar(props: Partial<FabricaAgoraProps> = {}) {
  return render(
    <FabricaAgora fabrica={fabrica()} semNoticias={null} falhou={false} agora={AGORA} {...props} />,
  )
}

describe('FabricaAgora', () => {
  it('sem retrato mostra o texto fixo e o link para configurar', () => {
    renderizar({ fabrica: null })
    expect(screen.getByText('A Fábrica ainda não enviou dados.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Configurar o envio' })).toHaveAttribute(
      'href',
      '/configuracoes/fabrica',
    )
  })

  it('falha na leitura não diz que a Fábrica nunca enviou', () => {
    renderizar({ fabrica: null, falhou: true })
    expect(screen.getByText('Não foi possível ler o retrato da Fábrica agora.')).toBeVisible()
    expect(screen.queryByText('A Fábrica ainda não enviou dados.')).toBeNull()
  })

  it('uma linha por plano com projeto, feature, fase, raias, estado; rodapé de vagas e link', () => {
    renderizar()

    const linha = within(screen.getByRole('list', { name: 'Planos em curso' })).getByRole(
      'listitem',
    )
    expect(within(linha).getByText('Projeto Alfa · telas-crm')).toBeVisible()
    expect(linha).toHaveTextContent(
      'Fase 2 de 4 · 3 de 10 raias concluídas · 2 executando · 1 falhou',
    )
    expect(within(linha).getByText('Ativo')).toHaveAttribute('data-tom', 'execucao')
    expect(within(linha).getByRole('img')).toHaveAttribute(
      'aria-label',
      '3 de 10 raias concluídas, 2 executando, 1 falharam',
    )
    expect(screen.getByText('Vagas: 3 de 5 ocupadas · memória disponível 2,9 GB')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Abrir a Fábrica' })).toHaveAttribute(
      'href',
      '/fabrica',
    )
    expect(screen.getByText('às 08:59')).toBeVisible()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('plano com decisão aberta mostra "Aguarda decisão"; sem planos em curso, o texto vazio', () => {
    const { rerender } = render(
      <FabricaAgora
        fabrica={fabrica({ planos: [plano({ decisoes: 1, nomeDoProjeto: null })] })}
        semNoticias={null}
        falhou={false}
        agora={AGORA}
      />,
    )
    expect(screen.getByText('Aguarda decisão')).toHaveAttribute('data-tom', 'atencao')
    expect(screen.getByText('o/portal · telas-crm')).toBeVisible()

    rerender(
      <FabricaAgora
        fabrica={fabrica({ planos: [] })}
        semNoticias={null}
        falhou={false}
        agora={AGORA}
      />,
    )
    expect(screen.getByText('Nenhum plano em curso.')).toBeVisible()
  })

  it('retrato de outro dia mostra a data no cabeçalho', () => {
    renderizar({ fabrica: fabrica({ recebidoEm: new Date('2026-11-18T17:02:00Z') }) })
    expect(screen.getByText('em 18/11/2026 às 14:02')).toBeVisible()
  })

  it('sem notícias: faixa com as frases longa e curta e o link da oficina', () => {
    renderizar({ semNoticias: semNoticias() })

    const faixa = screen.getByRole('status')
    const longa = within(faixa).getByText('Sem notícias da Fábrica há 47 min')
    const curta = within(faixa).getByText('Sem notícias há 47 min')
    expect(longa).toHaveClass('hidden', 'sm:inline')
    expect(curta).toHaveClass('sm:hidden')
    expect(within(faixa).getByText('Os números abaixo podem estar velhos.')).toHaveClass(
      'hidden',
      'sm:inline',
    )
    expect(within(faixa).getByText('Os números podem estar velhos.')).toHaveClass('sm:hidden')
    expect(within(faixa).getByRole('link', { name: 'Ver a oficina' })).toHaveAttribute(
      'href',
      '/maquinas/r1',
    )
  })

  it('sem notícias: o cabeçalho mostra a hora da última e as linhas seguem sem opacidade', () => {
    renderizar({ semNoticias: semNoticias() })

    expect(screen.getByText('às 08:13')).toBeVisible()
    expect(screen.queryByText('às 08:59')).toBeNull()
    const linha = within(screen.getByRole('list', { name: 'Planos em curso' })).getByRole(
      'listitem',
    )
    expect(linha).toBeVisible()
    for (let no: HTMLElement | null = linha; no; no = no.parentElement) {
      expect(no.className).not.toMatch(/opacity/)
    }
  })

  it('sem nenhuma data: faixa sem minutos e cabeçalho sem hora', () => {
    renderizar({ semNoticias: semNoticias({ minutos: null, desde: null }) })

    expect(screen.getByText('Sem notícias da Fábrica')).toBeInTheDocument()
    expect(screen.getByText('Sem notícias')).toBeInTheDocument()
    expect(screen.queryByText(/^(em .+ )?às \d{2}:\d{2}$/)).toBeNull()
  })

  it('sem retrato mas com notícia antiga: só a faixa, sem dizer que nunca enviou', () => {
    renderizar({ fabrica: null, semNoticias: semNoticias() })

    expect(screen.getByRole('status')).toHaveTextContent('Sem notícias da Fábrica há 47 min')
    expect(screen.getByText('às 08:13')).toBeVisible()
    expect(screen.queryByText('A Fábrica ainda não enviou dados.')).toBeNull()
    expect(screen.queryByText(/podem estar velhos/)).toBeNull()
  })

  it('sem retrato e sem nenhuma data: a faixa aparece e o texto de configurar fica', () => {
    renderizar({ fabrica: null, semNoticias: semNoticias({ minutos: null, desde: null }) })

    expect(screen.getByRole('status')).toHaveTextContent('Sem notícias da Fábrica')
    expect(screen.getByText('A Fábrica ainda não enviou dados.')).toBeVisible()
    expect(screen.queryByText(/podem estar velhos/)).toBeNull()
  })
})

describe('FaixaDeRaias', () => {
  it('segmentos proporcionais com os tokens de cada estado', () => {
    render(
      <FaixaDeRaias
        raias={{ concluidas: 2, executando: 1, falharam: 1, planejadas: 0, total: 4 }}
      />,
    )
    const faixa = screen.getByRole('img')
    expect(faixa).toHaveAttribute('aria-label', '2 de 4 raias concluídas, 1 executando, 1 falharam')
    const segmentos = [...faixa.children] as HTMLElement[]
    expect(segmentos.map((s) => s.className.match(/bg-[\w-]+/)?.[0])).toEqual([
      'bg-context-active',
      'bg-execucao',
      'bg-erro',
    ])
    expect(segmentos[0]).toHaveStyle({ flexGrow: '2' })
  })
})
