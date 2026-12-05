import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import type { ItemDaPilha } from '@/modules/decidir/model'
import { CabecalhoDoItem } from './cabecalho-do-item'

const PEDIDO: ItemDaPilha = {
  chave: 'demanda:d1:decidir_destino:1',
  tipo: 'pedido',
  titulo: 'Lembrete <img src=x onerror=alert(1)>',
  pergunta: 'Fazemos isso agora, depois, ou não fazemos?',
  projeto: 'Projeto Alfa',
  repositorio: 'kustertech-exemplo/alfa',
  linha: 'Ideia · Usuário · há 2 h',
  desde: new Date('2026-11-21T12:00:00Z'),
  fatos: [
    { rotulo: 'Tamanho', valor: 'médio' },
    { rotulo: 'Mexe em', valor: 'cobrança e conector' },
    { rotulo: 'Já pediram', valor: '3 pessoas' },
    { rotulo: 'Quarto', valor: 'não aparece' },
  ],
  relato: { resumo: 'Relato original: texto e 1 anexo', href: '/demandas/d1', externo: false },
  ref: {
    tipo: 'demanda',
    demandaId: 'd1',
    espera: 'decidir_destino',
    nivel: 'aprovar_desenho',
    tipoDeDemanda: 'ideia',
    versaoDoDesenho: 0,
    etapaAtual: 'triagem',
    rotuloDaEtapa: 'Triagem',
    prDaTrava: null,
    desfecho: null,
  },
}

describe('CabecalhoDoItem', () => {
  test('a pergunta lida da mensagem vale no lugar da do item; sem ela, fica a do item', () => {
    const { rerender } = render(<CabecalhoDoItem item={PEDIDO} pergunta="Escolher a ordem." />)
    const destaque = () => screen.getByRole('region', { name: 'O que preciso de você' })
    expect(within(destaque()).getByText('Escolher a ordem.')).toBeInTheDocument()
    rerender(<CabecalhoDoItem item={PEDIDO} pergunta={null} />)
    expect(within(destaque()).getByText(PEDIDO.pergunta)).toBeInTheDocument()
  })

  test('CabecalhoDoItem mostra a linha, o título, "O QUE PRECISO DE VOCÊ" com a pergunta, até três fatos e o relato recolhido; texto com <img onerror> aparece literal', () => {
    const { container } = render(<CabecalhoDoItem item={PEDIDO} />)
    expect(screen.getByText('Ideia · Usuário · há 2 h')).toBeInTheDocument()
    expect(screen.getByText('Projeto Alfa')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: PEDIDO.titulo })).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()

    expect(screen.getByText('O QUE PRECISO DE VOCÊ')).toBeInTheDocument()
    expect(screen.getByText('Fazemos isso agora, depois, ou não fazemos?')).toBeInTheDocument()

    expect(screen.getByText('médio')).toBeInTheDocument()
    expect(screen.getByText('cobrança e conector')).toBeInTheDocument()
    expect(screen.getByText('3 pessoas')).toBeInTheDocument()
    expect(screen.queryByText('não aparece')).toBeNull()

    expect(screen.getByText('Relato original: texto e 1 anexo')).toBeInTheDocument()
    const ver = screen.getByRole('link', { name: 'Ver o relato' })
    expect(ver).toHaveAttribute('href', '/demandas/d1')
    expect(ver).not.toHaveAttribute('target')
  })

  test('decisão da Fábrica: "Abrir no GitHub ↗" em nova aba, com noopener', () => {
    const url = 'https://github.com/kustertech-exemplo/alfa/issues/41'
    render(
      <CabecalhoDoItem
        item={{
          ...PEDIDO,
          chave: `issue:${url}`,
          tipo: 'fim_de_fase',
          titulo: 'Fase f1 concluída: cadastro',
          projeto: null,
          fatos: [{ rotulo: 'Raias', valor: '3 de 3' }],
          relato: { resumo: 'Issue da Fábrica no GitHub', href: url, externo: true },
          ref: {
            tipo: 'issue',
            url,
            repositorio: 'kustertech-exemplo/alfa',
            numero: 41,
            planoId: 'p',
            feature: 'cadastro',
          },
        }}
      />,
    )
    expect(screen.getByText('kustertech-exemplo/alfa')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Abrir no GitHub ↗' })
    expect(link).toHaveAttribute('href', url)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('pedido: mostra o que foi pedido antes do plano, e o plano com o que muda, opções, conflitos e recomendação', () => {
    render(
      <CabecalhoDoItem
        item={{
          ...PEDIDO,
          pedido: 'Vi que a aba sugere ações.\nSeria bom marcar como feito.',
          plano: {
            pedido:
              'Quer um texto pronto para conversar com o lead e marcar a sugestão como feita.',
            muda: ['Meu dia: aba de sugestões ganha o texto', 'Caderno: item marcado como feito'],
            opcoes: [
              {
                nome: 'Texto fixo por etapa',
                tamanho: 'pequeno',
                descricao: 'Escrito pela equipe.',
              },
              { nome: 'Texto gerado pela IA', tamanho: 'medio', descricao: 'Escrito na hora.' },
            ],
            conflitos: [
              {
                decisao: 'IA no Meu dia só por botão (15/11)',
                explicacao: 'Gerar o texto sozinho, sem a pessoa pedir, contraria essa decisão.',
              },
            ],
            recomendacao: 'Começar pelo texto fixo por etapa.',
          },
        }}
      />,
    )
    const pedido = screen.getByRole('region', { name: 'O que foi pedido' })
    expect(within(pedido).getByText(/Seria bom marcar como feito/)).toBeInTheDocument()
    const plano = screen.getByRole('region', { name: 'Plano para avaliar' })
    expect(pedido.compareDocumentPosition(plano) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(plano).getByText(/Quer um texto pronto/)).toBeInTheDocument()
    expect(within(plano).getByText('Caderno: item marcado como feito')).toBeInTheDocument()
    expect(within(plano).getByText('Texto gerado pela IA')).toBeInTheDocument()
    expect(within(plano).getByText('médio')).toBeInTheDocument()
    expect(within(plano).getByText('IA no Meu dia só por botão (15/11)')).toBeInTheDocument()
    expect(within(plano).getByText(/contraria essa decisão/)).toBeInTheDocument()
    expect(within(plano).getByText('Começar pelo texto fixo por etapa.')).toBeInTheDocument()
  })

  test('sem pedido nem plano, os blocos não aparecem; em item que não é pedido, também não', () => {
    const { rerender } = render(<CabecalhoDoItem item={PEDIDO} />)
    expect(screen.queryByRole('region', { name: 'O que foi pedido' })).toBeNull()
    rerender(<CabecalhoDoItem item={{ ...PEDIDO, tipo: 'desenho', pedido: 'algo' }} />)
    expect(screen.queryByRole('region', { name: 'O que foi pedido' })).toBeNull()
  })

  describe('cartão da trava (D4)', () => {
    const TRAVA: ItemDaPilha = {
      ...PEDIDO,
      tipo: 'trava',
      pergunta: 'O agente não conseguiu concluir “exportar-pessoas” sozinho. Tento de novo?',
      trava: {
        pergunta: 'O agente não conseguiu concluir “exportar-pessoas” sozinho. Tento de novo?',
        recomendacao: 'Recomendo tentar de novo. Se travar outra vez, encerre a demanda.',
        acoes: [
          { chave: 'retomar', rotulo: 'Tentar de novo' },
          { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
        ],
        prUrl: 'https://github.com/kustertech-exemplo/alfa/pull/7',
        fatos: {
          oQueE: 'Botão para baixar a lista de pessoas.',
          oQueAconteceu: 'CI vermelho',
          oQueJaTentei: ['Abri o PR', 'A verificação falhou (código 1)'],
        },
        tecnico: 'escalar: CI vermelho\nstack',
      },
    }

    test('pergunta com recomendação e botões, a recomendada primeiro; o toque chama a ação', () => {
      const onAcao = vi.fn()
      render(<CabecalhoDoItem item={TRAVA} onAcao={onAcao} />)
      const destaque = screen.getByRole('region', { name: 'O que preciso de você' })
      expect(within(destaque).getByText(/Recomendo tentar de novo/)).toBeInTheDocument()
      const botoes = within(destaque).getAllByRole('button')
      expect(botoes.map((b) => b.textContent)).toEqual(['Tentar de novo', 'Encerrar a demanda'])
      fireEvent.click(botoes[0]!)
      expect(onAcao).toHaveBeenCalledWith('retomar')
      expect(within(destaque).getByRole('link', { name: /Ver o PR/ })).toHaveAttribute(
        'href',
        'https://github.com/kustertech-exemplo/alfa/pull/7',
      )
    })

    test('três fatos e os detalhes técnicos recolhidos; sem os fatos da triagem', () => {
      render(<CabecalhoDoItem item={TRAVA} onAcao={() => {}} />)
      const fatos = screen.getByRole('region', { name: 'Fatos da trava' })
      expect(within(fatos).getByText('O que é')).toBeInTheDocument()
      expect(within(fatos).getByText('CI vermelho')).toBeInTheDocument()
      expect(within(fatos).getAllByRole('listitem')).toHaveLength(2)
      expect(screen.getByText('Detalhes técnicos')).toBeInTheDocument()
      expect(screen.queryByText('Mexe em')).toBeNull()
    })

    test('desabilitado: os botões não respondem', () => {
      render(<CabecalhoDoItem item={TRAVA} onAcao={() => {}} desabilitado />)
      for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled()
    })

    test('a parte que não sai (F3): Dividir mais, Adiar e Descartar, com o que cada um faz', () => {
      const onAcao = vi.fn()
      const parte: ItemDaPilha = {
        ...TRAVA,
        trava: {
          ...TRAVA.trava!,
          pergunta: 'Esta parte não sai. Como seguimos?',
          recomendacao: 'Recomendo: dividir em partes menores.',
          acoes: [
            { chave: 'dividir', rotulo: 'Dividir mais' },
            { chave: 'adiar', rotulo: 'Adiar' },
            { chave: 'descartar', rotulo: 'Descartar' },
          ],
          ajuda: 'Dividir pede ao planejador para quebrar a parte. Descartar cancela a parte.',
        },
      }
      render(<CabecalhoDoItem item={parte} onAcao={onAcao} />)
      const destaque = screen.getByRole('region', { name: 'O que preciso de você' })
      expect(
        within(destaque).getByText('Recomendo: dividir em partes menores.'),
      ).toBeInTheDocument()
      const botoes = within(destaque).getAllByRole('button')
      expect(botoes.map((b) => b.textContent)).toEqual(['Dividir mais', 'Adiar', 'Descartar'])
      fireEvent.click(botoes[2]!)
      expect(onAcao).toHaveBeenCalledWith('descartar')
      expect(within(destaque).getByText(/Descartar cancela a parte/)).toBeInTheDocument()
    })
  })
})

describe('pedido de usuário em triagem (F4)', () => {
  const TRIAGEM: ItemDaPilha = {
    ...PEDIDO,
    chave: 'demanda:d1:triagem:1',
    tipo: 'triagem',
    titulo: 'Exportar a lista',
    pergunta: 'Um usuário pediu isto. Seguimos?',
    fatos: [],
    pedido: 'Quero baixar a lista de pessoas.',
    analiseDoPedido: {
      analise: 'Pede exportar a lista em CSV; não muda regra.',
      falhou: false,
      recomendacao: 'Recomendo recusar o pedido.',
      acoes: [
        { chave: 'recusar_pedido', rotulo: 'Recusar' },
        { chave: 'aceitar_pedido', rotulo: 'Aceitar' },
        { chave: 'ajustar_pedido', rotulo: 'Ajustar e aceitar' },
      ],
      textoAjustado: null,
      respostaAoUsuario: 'Já existe.',
    },
    ref: { ...(PEDIDO.ref as Extract<ItemDaPilha['ref'], { tipo: 'demanda' }>), espera: 'triagem' },
  }

  test('a pergunta, o pedido, a análise e os botões com a recomendada primeiro (principal)', () => {
    const onAcao = vi.fn()
    render(<CabecalhoDoItem item={TRIAGEM} onAcao={onAcao} />)
    const destaque = screen.getByRole('region', { name: 'O que preciso de você' })
    expect(within(destaque).getByText('Um usuário pediu isto. Seguimos?')).toBeInTheDocument()
    expect(within(destaque).getByText('Recomendo recusar o pedido.')).toBeInTheDocument()
    const botoes = within(destaque).getAllByRole('button')
    expect(botoes.map((b) => b.textContent)).toEqual(['Recusar', 'Aceitar', 'Ajustar e aceitar'])
    fireEvent.click(botoes[0]!)
    expect(onAcao).toHaveBeenCalledWith('recusar_pedido')
    expect(screen.getByRole('region', { name: 'O que foi pedido' })).toHaveTextContent(
      'Quero baixar a lista de pessoas.',
    )
    expect(screen.getByRole('region', { name: 'Análise da Fábrica' })).toHaveTextContent(
      'Pede exportar a lista em CSV; não muda regra.',
    )
  })

  test('a análise que falhou: o aviso no lugar da análise', () => {
    render(
      <CabecalhoDoItem
        item={{
          ...TRIAGEM,
          analiseDoPedido: {
            ...TRIAGEM.analiseDoPedido!,
            analise: null,
            falhou: true,
            aviso: 'A análise falhou: decida sem a recomendação.',
            recomendacao: null,
          },
        }}
      />,
    )
    expect(screen.getByRole('region', { name: 'Análise da Fábrica' })).toHaveTextContent(
      'A análise falhou: decida sem a recomendação.',
    )
  })
})
