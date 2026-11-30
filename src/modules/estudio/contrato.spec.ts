import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  aplicarPropostas,
  pedidoDeFerramentaSchema,
  refSchema,
  respostaDoParceiroSchema,
} from './contrato'
import type { NomeDaFerramenta } from './model'

const U1 = '11111111-1111-4111-8111-111111111111'
const U2 = '22222222-2222-4222-8222-222222222222'
const U3 = '33333333-3333-4333-8333-333333333333'

const ler = (r: unknown) => respostaDoParceiroSchema.parse(r)

describe('respostaDoParceiroSchema', () => {
  it('resposta mínima { mensagem } vale com padrões vazios', () => {
    expect(ler({ mensagem: 'Oi, vamos lá.' })).toEqual({
      mensagem: 'Oi, vamos lá.',
      ferramentasUsadas: [],
      propostas: { decisoes: [], pendencias: [], materiais: [] },
      continuar: false,
      pedidosDeFerramenta: [],
    })
  })
  it('sem mensagem → inválida', () => {
    expect(respostaDoParceiroSchema.safeParse({}).success).toBe(false)
    expect(respostaDoParceiroSchema.safeParse({ mensagem: '   ' }).success).toBe(false)
  })
  it('mensagem longa é cortada, não recusada', () => {
    expect(ler({ mensagem: 'a'.repeat(7000) }).mensagem).toHaveLength(6000)
  })
  it('pergunta com 5 opções → inválida', () => {
    expect(
      respostaDoParceiroSchema.safeParse({
        mensagem: 'x',
        pergunta: { texto: 'Qual?', opcoes: ['a', 'b', 'c', 'd', 'e'] },
      }).success,
    ).toBe(false)
  })
  it('pergunta com padrões', () => {
    expect(ler({ mensagem: 'x', pergunta: { texto: 'Qual?' } }).pergunta).toEqual({
      texto: 'Qual?',
      opcoes: [],
      bloqueia: false,
    })
  })
  it('ref fora dos formatos → inválida', () => {
    expect(refSchema.safeParse('http://exemplo.test').success).toBe(false)
    expect(refSchema.safeParse(`item:${U1}`).success).toBe(false)
    expect(refSchema.safeParse(`demanda:nao-e-uuid`).success).toBe(false)
    expect(
      respostaDoParceiroSchema.safeParse({
        mensagem: 'x',
        propostas: { decisoes: [{ texto: 'd', ref: 'qualquer' }] },
      }).success,
    ).toBe(false)
  })
  it('refs nos quatro formatos valem', () => {
    for (const ref of [
      `item:${U1}@3`,
      `fonte:${U1}#12`,
      `demanda:${U1}`,
      `projeto:${U1}:src/app/page.tsx`,
      `projeto:${U1}`,
    ]) {
      expect(refSchema.safeParse(ref).success).toBe(true)
    }
  })
  it('pedido de leitura do worker não é pedido do parceiro', () => {
    expect(
      pedidoDeFerramentaSchema.safeParse({ leitura: { projetoId: U1, caminhos: ['a'] } }).success,
    ).toBe(false)
  })
  it('pedido ler_projeto sem uuid → inválido', () => {
    expect(
      pedidoDeFerramentaSchema.safeParse({ ferramenta: 'ler_projeto', projetoId: 'portal' })
        .success,
    ).toBe(false)
    expect(pedidoDeFerramentaSchema.parse({ ferramenta: 'ler_projeto', projetoId: U1 })).toEqual({
      ferramenta: 'ler_projeto',
      projetoId: U1,
      caminhos: [],
    })
  })
  it('pedido com campo a mais ou ferramenta desconhecida → inválido', () => {
    expect(
      pedidoDeFerramentaSchema.safeParse({ ferramenta: 'conhecimento', consulta: 'a', x: 1 })
        .success,
    ).toBe(false)
    expect(pedidoDeFerramentaSchema.safeParse({ ferramenta: 'web', consulta: 'a' }).success).toBe(
      false,
    )
  })
  it('mais de 3 pedidos de ferramenta → inválida', () => {
    const p = { ferramenta: 'conhecimento', consulta: 'agenda' }
    expect(
      respostaDoParceiroSchema.safeParse({ mensagem: 'x', pedidosDeFerramenta: [p, p, p, p] })
        .success,
    ).toBe(false)
  })
})

describe('aplicarPropostas', () => {
  const painelVazio = { decisoes: [], pendencias: [], materiais: [] }
  const aplicar = (
    r: Partial<z.input<typeof respostaDoParceiroSchema>>,
    e: {
      painel?: Parameters<typeof aplicarPropostas>[0]['painel']
      chamadas?: NomeDaFerramenta[]
      refs?: string[]
    } = {},
  ) =>
    aplicarPropostas({
      resposta: ler({ mensagem: 'Resposta.', ...r }),
      painel: e.painel ?? painelVazio,
      chamadas: new Set(e.chamadas ?? []),
      refsDevolvidas: new Set(e.refs ?? []),
    })

  it('decisão igual (sem acento/caixa/espaço) a uma existente é descartada', () => {
    const s = aplicar(
      {
        propostas: { decisoes: [{ texto: '  Agenda  POR sala ' }], pendencias: [], materiais: [] },
      },
      {
        painel: {
          ...painelVazio,
          decisoes: [{ id: U1, texto: 'Agênda por sala', estado: 'aprovada' }],
        },
      },
    )
    expect(s.novasDecisoes).toEqual([])
    expect(s.descartes.some((d) => d.includes('decisão repetida'))).toBe(true)
  })
  it('decisão igual a uma recusada é descartada', () => {
    const s = aplicar(
      { propostas: { decisoes: [{ texto: 'Usar WhatsApp' }], pendencias: [], materiais: [] } },
      {
        painel: {
          ...painelVazio,
          decisoes: [{ id: U1, texto: 'usar whatsapp', estado: 'recusada' }],
        },
      },
    )
    expect(s.novasDecisoes).toEqual([])
  })
  it('decisão repetida na mesma resposta entra uma vez', () => {
    const s = aplicar({
      propostas: {
        decisoes: [{ texto: 'Agenda por sala' }, { texto: 'agenda por sala' }],
        pendencias: [],
        materiais: [],
      },
    })
    expect(s.novasDecisoes).toHaveLength(1)
  })
  it('substitui id de decisão aprovada → substituiId', () => {
    const s = aplicar(
      {
        propostas: {
          decisoes: [{ texto: 'Retorno só até 15 dias', substitui: U1 }],
          pendencias: [],
          materiais: [],
        },
      },
      {
        painel: {
          ...painelVazio,
          decisoes: [{ id: U1, texto: 'Retorno até 30 dias', estado: 'aprovada' }],
        },
      },
    )
    expect(s.novasDecisoes).toEqual([
      { texto: 'Retorno só até 15 dias', substituiId: U1, ref: null },
    ])
  })
  it('substitui id inexistente ou proposta → substituiId null', () => {
    const painel = {
      ...painelVazio,
      decisoes: [{ id: U1, texto: 'Retorno até 30 dias', estado: 'proposta' }],
    }
    const s = aplicar(
      {
        propostas: {
          decisoes: [
            { texto: 'Retorno até 15 dias', substitui: U1 },
            { texto: 'Retorno até 10 dias', substitui: U2 },
          ],
          pendencias: [],
          materiais: [],
        },
      },
      { painel },
    )
    expect(s.novasDecisoes.map((d) => d.substituiId)).toEqual([null, null])
  })
  it('ferramentasUsadas de ferramenta não chamada some', () => {
    const s = aplicar(
      {
        ferramentasUsadas: [
          { nome: 'conhecimento', resumo: 'Li as regras', fontes: [] },
          { nome: 'demandas_parecidas', resumo: 'Vi demandas', fontes: [] },
        ],
      },
      { chamadas: ['conhecimento'] },
    )
    expect(s.mensagem.ferramentas.map((f) => f.nome)).toEqual(['conhecimento'])
    expect(s.descartes.some((d) => d.includes('demandas_parecidas'))).toBe(true)
  })
  it('fonte com ref não devolvida some (descartes cita "fonte não consultada")', () => {
    const s = aplicar(
      {
        ferramentasUsadas: [
          {
            nome: 'conhecimento',
            resumo: 'Li as regras',
            fontes: [
              { rotulo: 'Regra de retorno', ref: `item:${U1}@2` },
              { rotulo: 'Inventada', ref: `item:${U2}@1` },
            ],
          },
        ],
      },
      { chamadas: ['conhecimento'], refs: [`item:${U1}@2`] },
    )
    expect(s.mensagem.ferramentas[0]!.fontes).toEqual([
      { rotulo: 'Regra de retorno', ref: `item:${U1}@2` },
    ])
    expect(s.descartes.some((d) => d.includes('fonte não consultada'))).toBe(true)
  })
  it('decisão com ref não devolvida perde a ref; com ref devolvida mantém', () => {
    const s = aplicar(
      {
        propostas: {
          decisoes: [
            { texto: 'A', ref: `item:${U1}@1` },
            { texto: 'B', ref: `item:${U2}@1` },
          ],
          pendencias: [],
          materiais: [],
        },
      },
      { refs: [`item:${U2}@1`] },
    )
    expect(s.novasDecisoes).toEqual([
      { texto: 'A', substituiId: null, ref: null },
      { texto: 'B', substituiId: null, ref: `item:${U2}@1` },
    ])
  })
  it('pergunta vira pendência daPergunta com o mesmo bloqueia', () => {
    const s = aplicar({
      pergunta: { texto: 'Quantas salas?', opcoes: ['1', '2'], bloqueia: true },
    })
    expect(s.mensagem.pergunta).toEqual({
      texto: 'Quantas salas?',
      opcoes: ['1', '2'],
      bloqueia: true,
    })
    expect(s.novasPendencias).toEqual([
      { texto: 'Quantas salas?', bloqueia: true, daPergunta: true },
    ])
  })
  it('pendência igual a uma aberta é descartada', () => {
    const s = aplicar(
      {
        propostas: {
          decisoes: [],
          pendencias: [{ texto: 'Quantas salas?' }, { texto: 'Quem confirma?', bloqueia: true }],
          materiais: [],
        },
      },
      {
        painel: {
          ...painelVazio,
          pendencias: [{ id: U3, texto: 'quantas salas?', estado: 'aberta' }],
        },
      },
    )
    expect(s.novasPendencias).toEqual([
      { texto: 'Quem confirma?', bloqueia: true, daPergunta: false },
    ])
  })
  it('material repetido pelo título é descartado', () => {
    const s = aplicar(
      {
        propostas: {
          decisoes: [],
          pendencias: [],
          materiais: [
            { titulo: 'Agenda de exemplo', tipo: 'referencia' },
            {
              titulo: 'Pesquisa de horários',
              tipo: 'pesquisa',
              resumo: 'Manhã',
              ref: `demanda:${U1}`,
            },
          ],
        },
      },
      {
        painel: { ...painelVazio, materiais: [{ titulo: 'AGENDA de exemplo' }] },
        refs: [`demanda:${U1}`],
      },
    )
    expect(s.novosMateriais).toEqual([
      { titulo: 'Pesquisa de horários', tipo: 'pesquisa', ref: `demanda:${U1}`, resumo: 'Manhã' },
    ])
    expect(s.descartes.some((d) => d.includes('material repetido'))).toBe(true)
  })
  it('pedidosDeFerramenta não aparecem na saída', () => {
    const s = aplicar({
      pedidosDeFerramenta: [{ ferramenta: 'conhecimento', consulta: 'agenda' }],
    })
    expect(JSON.stringify(s)).not.toContain('pedidosDeFerramenta')
    expect(JSON.stringify(s)).not.toContain('agenda')
    expect(s.mensagem).toEqual({ texto: 'Resposta.', ferramentas: [], pergunta: null })
  })
})
