import { render, screen, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { montarPainel } from '@/modules/fabrica-operacao/painel'
import { PainelDeOperacao } from './painel-de-operacao'

const AGORA = new Date('2026-11-28T19:00:00.000Z')
const min = (m: number) => new Date(AGORA.getTime() + m * 60_000)

const painel = montarPainel(
  {
    demandas: [
      {
        id: 'd1',
        titulo: 'Busca por período',
        projeto: 'Flow',
        etapas: [
          {
            chave: 'banco',
            papel: 'engenheiro',
            estado: 'mergeada',
            motivo: null,
            proximaTentativaEm: null,
            execucaoDesde: null,
          },
          {
            chave: 'revisao',
            papel: 'revisor',
            estado: 'executando',
            motivo: null,
            proximaTentativaEm: null,
            execucaoDesde: min(-6),
          },
        ],
      },
      {
        id: 'd2',
        titulo: 'Aviso de versão',
        projeto: 'Flow',
        etapas: [
          {
            chave: 'rodape',
            papel: 'engenheiro',
            estado: 'pendente',
            motivo: 'o teste não instala',
            proximaTentativaEm: min(40),
            execucaoDesde: null,
          },
        ],
      },
    ],
    maquinas: [
      { nome: 'Oficina 1', ultimoSinalEm: min(-0.5), tarefa: 'revisao · Busca por período' },
    ],
    noArHoje: [{ titulo: 'Filtro por cliente' }],
  },
  AGORA,
)

describe('PainelDeOperacao', () => {
  test('mostra a situação, o que travou com a hora, o que anda e as máquinas', () => {
    render(<PainelDeOperacao painel={painel} />)
    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('data-tipo', 'travada')
    expect(within(status).getByText('Uma coisa travou')).toBeInTheDocument()
    expect(screen.getByText('16:40')).toBeInTheDocument()
    expect(screen.getByText('Revisor conferindo o código')).toBeInTheDocument()
    expect(screen.getByText('começou há 6 min')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByText('Oficina 1')).toBeInTheDocument()
    expect(screen.getByText('Filtro por cliente')).toBeInTheDocument()
    expect(screen.getByText('revisao: agora')).toBeInTheDocument()
  })

  test('vazio mostra só a frase, sem contadores', () => {
    render(
      <PainelDeOperacao
        painel={montarPainel({ demandas: [], maquinas: [], noArHoje: [] }, AGORA)}
      />,
    )
    expect(screen.getByText('Nenhuma demanda no motor novo')).toBeInTheDocument()
    expect(screen.queryByText('trabalhando')).not.toBeInTheDocument()
  })

  test('faixa de cota no topo e etiqueta na máquina que trabalha em outra conta (P3f)', () => {
    render(
      <PainelDeOperacao
        painel={montarPainel(
          {
            demandas: [],
            maquinas: [
              {
                nome: 'Oficina 2',
                ultimoSinalEm: AGORA,
                tarefa: 'tela · Relatório',
                troca: 'na reserva',
              },
            ],
            noArHoje: [],
            aviso: {
              tipo: 'atencao',
              texto: 'Claude principal sem cota até 19:00 — seguindo na reserva.',
            },
          },
          AGORA,
        )}
      />,
    )
    expect(
      screen.getByText('Claude principal sem cota até 19:00 — seguindo na reserva.'),
    ).toBeInTheDocument()
    expect(screen.getByText('na reserva')).toBeInTheDocument()
  })

  test('máquina com problema mostra o motivo (D2)', () => {
    render(
      <PainelDeOperacao
        painel={montarPainel(
          {
            demandas: [],
            maquinas: [
              {
                nome: 'Oficina 3',
                ultimoSinalEm: AGORA,
                tarefa: null,
                problema: 'erro no worker: OSError: No space left on device',
              },
            ],
            noArHoje: [],
          },
          AGORA,
        )}
      />,
    )
    expect(
      screen.getByText('Problema na máquina: erro no worker: OSError: No space left on device'),
    ).toBeInTheDocument()
  })

  test('Saúde da Fábrica: cada linha com o título, o detalhe e quem cuida (F3)', () => {
    const comSaude = {
      ...painel,
      saude: [
        {
          nivel: 'atencao' as const,
          titulo: 'Esperando a máquina há 1 h 20 min',
          detalhe: 'etapa “exportar” (CAIS v2): a máquina falhou 3 vezes seguidas',
          quem: 'a manutenção cuida' as const,
        },
        {
          nivel: 'erro' as const,
          titulo: 'Configuração inválida',
          detalhe: 'WhatsApp Door: checagemRapida.prazo fora da faixa',
          quem: 'a manutenção cuida' as const,
        },
      ],
    }
    render(<PainelDeOperacao painel={comSaude} />)
    const saude = screen.getByRole('region', { name: 'Saúde da Fábrica' })
    const linhas = within(saude).getAllByRole('listitem')
    expect(linhas).toHaveLength(2)
    expect(linhas[0]).toHaveTextContent('Esperando a máquina há 1 h 20 min')
    expect(linhas[0]).toHaveTextContent('· etapa “exportar” (CAIS v2): a máquina falhou 3 vezes')
    expect(linhas[0]).toHaveTextContent('a manutenção cuida')
    expect(linhas[0]).toHaveAttribute('data-nivel', 'atencao')
    expect(linhas[1]).toHaveTextContent('Configuração inválida')
    expect(within(saude).getByText(/Nada aqui pede decisão sua/)).toBeInTheDocument()
  })

  test('Saúde com tudo bem: só "Máquinas · tudo certo"', () => {
    render(<PainelDeOperacao painel={painel} />)
    const saude = screen.getByRole('region', { name: 'Saúde da Fábrica' })
    const linhas = within(saude).getAllByRole('listitem')
    expect(linhas).toHaveLength(1)
    expect(linhas[0]).toHaveTextContent('Máquinas')
    expect(linhas[0]).toHaveTextContent('tudo certo')
  })

  test('um cartão por aparelho, com os workers dentro; o Mac de tampa fechada aparece dormindo', () => {
    render(
      <PainelDeOperacao
        painel={montarPainel(
          {
            demandas: [],
            maquinas: [
              {
                nome: 'mac-1',
                ultimoSinalEm: min(-5),
                tarefa: 'filtro · Busca',
                aparelho: { nome: 'mac', portatil: true },
              },
              {
                nome: 'oficina-1',
                ultimoSinalEm: AGORA,
                tarefa: null,
                aparelho: { nome: 'oficina', portatil: false },
              },
            ],
            noArHoje: [],
          },
          AGORA,
        )}
      />,
    )
    expect(screen.getByText('Aparelhos')).toBeInTheDocument()
    const mac = screen.getByText('mac').closest('li')!
    expect(mac).toHaveAttribute('data-estado', 'dormindo')
    expect(within(mac).getByText(/^Dormindo · espera até \d\d:\d\d$/)).toBeInTheDocument()
    expect(within(mac).getByText('Parou em · filtro · Busca')).toBeInTheDocument()
    expect(within(mac).queryByText('portátil')).not.toBeInTheDocument()
    const oficina = screen.getByText('oficina').closest('li')!
    expect(within(oficina).getByText('oficina-1')).toBeInTheDocument()
    expect(within(oficina).queryByText('portátil')).not.toBeInTheDocument()
    expect(within(oficina).getByText('1 worker · 0 trabalhando')).toBeInTheDocument()
  })
})
