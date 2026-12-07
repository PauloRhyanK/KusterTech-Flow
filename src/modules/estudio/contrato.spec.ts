import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  respostaDoDesenhoSchema,
  respostaDoEspecialistaSchema,
  aplicarPropostas,
  pedidoDeFerramentaSchema,
  arquivosDaSaidaSchema,
  LIMITE_DO_DIAGRAMA,
  refSchema,
  respostaDaConsolidacaoSchema,
  respostaDoParceiroSchema,
  motivoDaRespostaDoParceiro,
  telasDaConversa,
  type FonteEntregue,
} from './contrato'
import { planoDoPrototipo } from './__fixtures__/plano-mestre'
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
      propostas: { decisoes: [], pendencias: [], materiais: [], telas: [] },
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
  it('pergunta com 5 opções fica com as 4 primeiras, não recusa a resposta', () => {
    expect(
      ler({ mensagem: 'x', pergunta: { texto: 'Qual?', opcoes: ['a', 'b', 'c', 'd', 'e'] } })
        .pergunta?.opcoes,
    ).toEqual(['a', 'b', 'c', 'd'])
  })
  it('null em campo opcional vale como ausente (o agente costuma escrever null)', () => {
    const r = ler({
      mensagem: 'x',
      pergunta: null,
      especialista: null,
      propostas: {
        decisoes: [{ texto: 'usar whatsapp', substitui: null, ref: null }],
        telas: null,
      },
    })
    expect(r.pergunta).toBeUndefined()
    expect(r.especialista).toBeUndefined()
    expect(r.propostas.decisoes).toEqual([{ texto: 'usar whatsapp' }])
    expect(r.propostas.telas).toEqual([])
  })
  it('texto longo de proposta, pergunta e tela é cortado, não recusa a resposta', () => {
    const r = ler({
      mensagem: 'x',
      pergunta: { texto: 'p'.repeat(1200), opcoes: ['o'.repeat(200)] },
      propostas: {
        decisoes: [{ texto: 'd'.repeat(700) }],
        pendencias: [{ texto: 'e'.repeat(700) }],
        materiais: [{ titulo: 't'.repeat(300), tipo: 'referencia' }],
        telas: [
          {
            nome: 'n'.repeat(100),
            trilha: 'Paciente',
            arquivo: 'saida/telas/a.html',
            resumo: 'r'.repeat(300),
          },
        ],
      },
    })
    expect(r.pergunta?.texto).toHaveLength(1000)
    expect(r.pergunta?.opcoes[0]).toHaveLength(120)
    expect(r.propostas.decisoes[0]!.texto).toHaveLength(500)
    expect(r.propostas.pendencias[0]!.texto).toHaveLength(500)
    expect(r.propostas.materiais[0]!.titulo).toHaveLength(200)
    expect(r.propostas.telas[0]!.nome).toHaveLength(80)
    expect(r.propostas.telas[0]!.resumo).toHaveLength(120)
  })
  it('proposta fora do formato some sozinha; o resto da resposta vale', () => {
    const r = ler({
      mensagem: 'x',
      propostas: {
        decisoes: [{ texto: 'boa' }, { texto: '' }, { texto: 'com ref ruim', ref: 'http://x' }],
        pendencias: [1, 2, 3, 4, 5, 6].map((i) => ({ texto: `p${i}` })),
      },
      especialista: { papel: 'astrologo', pergunta: 'x' },
    })
    expect(r.propostas.decisoes).toEqual([{ texto: 'boa' }, { texto: 'com ref ruim' }])
    expect(r.propostas.pendencias).toHaveLength(5)
    expect(r.especialista).toBeUndefined()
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
    // na resposta do parceiro a ref ruim some e a decisão fica, sem ref
    expect(
      ler({ mensagem: 'x', propostas: { decisoes: [{ texto: 'd', ref: 'qualquer' }] } }).propostas
        .decisoes,
    ).toEqual([{ texto: 'd' }])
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
  it('mais de 3 pedidos de ferramenta: ficam os 3 primeiros', () => {
    const p = { ferramenta: 'conhecimento', consulta: 'agenda' }
    expect(
      ler({ mensagem: 'x', pedidosDeFerramenta: [p, p, p, p] }).pedidosDeFerramenta,
    ).toHaveLength(3)
  })
  it('resposta recusada diz qual campo quebrou', () => {
    expect(motivoDaRespostaDoParceiro({ mensagem: '' })).toMatch(/^mensagem: /)
    expect(motivoDaRespostaDoParceiro('nao é objeto')).toMatch(/formato/)
    expect(motivoDaRespostaDoParceiro({ mensagem: 'ok' })).toBeNull()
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
      {
        titulo: 'Pesquisa de horários',
        tipo: 'pesquisa',
        ref: `demanda:${U1}`,
        resumo: 'Manhã',
        arquivo: null,
      },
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

describe('aplicarPropostas: reuniões entregues no turno (E16)', () => {
  // reunião de 20 min, com trechos de 0 a 60 s e de 780 a 900 s
  const fontes: FonteEntregue[] = [
    {
      fonteId: U2,
      duracaoSeg: 1200,
      trechos: [
        [0, 60],
        [780, 900],
      ],
    },
  ]
  const aplicar = (ref: string, entregues = fontes, refs: string[] = []) =>
    aplicarPropostas({
      resposta: ler({
        mensagem: 'Resposta.',
        ferramentasUsadas: [
          { nome: 'conhecimento', resumo: 'Base', fontes: [{ rotulo: 'reunião 12/11', ref }] },
        ],
        propostas: { decisoes: [{ texto: 'Retorno só até 30 dias', ref }] },
      }),
      painel: { decisoes: [], pendencias: [], materiais: [] },
      chamadas: new Set<NomeDaFerramenta>(['conhecimento']),
      refsDevolvidas: new Set(refs),
      fontesEntregues: entregues,
    })

  it('ref de fonte entregue no turno fica na decisão', () => {
    const s = aplicar(`fonte:${U2}#840`)
    expect(s.novasDecisoes[0]?.ref).toBe(`fonte:${U2}#840`)
    expect(s.mensagem.ferramentas[0]?.fontes).toEqual([
      { rotulo: 'reunião 12/11', ref: `fonte:${U2}#840` },
    ])
    expect(s.descartes).toEqual([])
  })
  it('ref de fonte que o turno não levou é descartada', () => {
    const s = aplicar(`fonte:${U3}#840`)
    expect(s.novasDecisoes[0]?.ref).toBeNull()
    expect(s.mensagem.ferramentas[0]?.fontes).toEqual([])
    expect(s.descartes.some((d) => d.includes(`fonte:${U3}#840`))).toBe(true)
    // sem reuniões no turno, a mesma ref também cai
    expect(aplicar(`fonte:${U2}#840`, []).novasDecisoes[0]?.ref).toBeNull()
  })
  it('minuto fora da duração da reunião é descartado', () => {
    expect(aplicar(`fonte:${U2}#1201`).novasDecisoes[0]?.ref).toBeNull()
    // dentro da duração, mas fora de qualquer trecho entregue: não é um minuto real da transcrição
    expect(aplicar(`fonte:${U2}#300`).novasDecisoes[0]?.ref).toBeNull()
    expect(aplicar(`fonte:${U2}#900`).novasDecisoes[0]?.ref).toBe(`fonte:${U2}#900`)
  })
  it('documento sem minuto aceita só a ref da fonte inteira (#0)', () => {
    const doc: FonteEntregue[] = [{ fonteId: U2, duracaoSeg: null, trechos: [] }]
    expect(aplicar(`fonte:${U2}#0`, doc).novasDecisoes[0]?.ref).toBe(`fonte:${U2}#0`)
    expect(aplicar(`fonte:${U2}#12`, doc).novasDecisoes[0]?.ref).toBeNull()
  })
  it('ref devolvida pela ferramenta continua valendo sem reunião no turno', () => {
    expect(aplicar(`fonte:${U3}#5`, [], [`fonte:${U3}#5`]).novasDecisoes[0]?.ref).toBe(
      `fonte:${U3}#5`,
    )
  })
})

describe('telas e diagramas da conversa (E9)', () => {
  const TELA = {
    nome: 'Escolher horário',
    trilha: 'Paciente',
    arquivo: 'saida/telas/escolher-horario.html',
    resumo: 'Lista de horários do dia',
  }

  it('tela proposta vale com formato padrão computador; arquivo fora de saida/telas → tela descartada', () => {
    expect(ler({ mensagem: 'x', propostas: { telas: [TELA] } }).propostas.telas).toEqual([
      { ...TELA, formato: 'computador' },
    ])
    for (const arquivo of [
      'saida/telas/../segredo.html',
      'telas/a.html',
      'saida/telas/A.html',
      'saida/diagramas/a.html',
    ]) {
      expect(
        ler({ mensagem: 'x', propostas: { telas: [{ ...TELA, arquivo }] } }).propostas.telas,
      ).toEqual([])
    }
  })

  it('no máximo 6 telas por resposta', () => {
    const telas = Array.from({ length: 7 }, (_, i) => ({
      ...TELA,
      nome: `Tela ${i}`,
      arquivo: `saida/telas/t-${i}.html`,
    }))
    expect(ler({ mensagem: 'x', propostas: { telas } }).propostas.telas).toHaveLength(6)
  })

  it('material diagrama aceita só arquivo de saida/diagramas', () => {
    const m = { titulo: 'Fluxo do agendamento', tipo: 'diagrama' }
    expect(
      ler({
        mensagem: 'x',
        propostas: { materiais: [{ ...m, arquivo: 'saida/diagramas/fluxo.html' }] },
      }).propostas.materiais[0],
    ).toMatchObject({ tipo: 'diagrama', arquivo: 'saida/diagramas/fluxo.html' })
    expect(
      ler({
        mensagem: 'x',
        propostas: { materiais: [{ ...m, arquivo: 'saida/telas/fluxo.html' }] },
      }).propostas.materiais,
    ).toEqual([])
  })

  it('diagrama sem a ferramenta liberada ou sem arquivo é descartado', () => {
    const resposta = ler({
      mensagem: 'x',
      propostas: {
        materiais: [
          { titulo: 'Fluxo', tipo: 'diagrama', arquivo: 'saida/diagramas/fluxo.html' },
          { titulo: 'Sem arquivo', tipo: 'diagrama' },
        ],
      },
    })
    const painel = { decisoes: [], pendencias: [], materiais: [] }
    const base = {
      resposta,
      painel,
      chamadas: new Set<NomeDaFerramenta>(),
      refsDevolvidas: new Set<string>(),
    }
    const sem = aplicarPropostas(base)
    expect(sem.novosMateriais).toEqual([])
    expect(sem.descartes).toEqual([
      'diagrama sem a ferramenta liberada: Fluxo',
      'diagrama sem a ferramenta liberada: Sem arquivo',
    ])
    const com = aplicarPropostas({ ...base, desenhosLiberados: true })
    expect(com.novosMateriais).toEqual([
      {
        titulo: 'Fluxo',
        tipo: 'diagrama',
        ref: null,
        resumo: null,
        arquivo: 'saida/diagramas/fluxo.html',
      },
    ])
    expect(com.descartes).toEqual(['diagrama sem arquivo: Sem arquivo'])
  })

  it('telasDaConversa cria a nova e versiona a de mesmo nome', () => {
    const resposta = ler({
      mensagem: 'x',
      propostas: {
        telas: [
          TELA,
          {
            nome: 'confirmar  CONSULTA',
            trilha: 'Paciente',
            formato: 'celular',
            sobre: 4,
            arquivo: 'saida/telas/confirmar.html',
            resumo: 'Botão maior',
          },
          { ...TELA, arquivo: 'saida/telas/outra.html' },
        ],
      },
    })
    const r = telasDaConversa({
      resposta,
      arquivos: {
        'saida/telas/escolher-horario.html': '<main>horários</main>',
        'saida/telas/confirmar.html': '<main>confirmar</main>',
        'saida/telas/outra.html': '<main>outra</main>',
      },
      telasExistentes: [{ id: 't-1', nome: 'Confirmar consulta' }],
    })
    expect(r.novas).toEqual([
      {
        nome: 'Escolher horário',
        trilha: 'Paciente',
        formato: 'computador',
        html: '<main>horários</main>',
        resumo: 'Lista de horários do dia',
      },
    ])
    expect(r.versoes).toEqual([
      { telaId: 't-1', html: '<main>confirmar</main>', resumo: 'Botão maior', sobre: 4 },
    ])
    expect(r.descartes).toEqual(['tela repetida: Escolher horário'])
  })

  it('arquivo citado e não entregue vira descarte', () => {
    const resposta = ler({ mensagem: 'x', propostas: { telas: [TELA] } })
    const r = telasDaConversa({ resposta, arquivos: {}, telasExistentes: [] })
    expect(r.novas).toEqual([])
    expect(r.descartes).toEqual(['arquivo não entregue: saida/telas/escolher-horario.html'])
  })

  it('arquivos da saída: só caminhos de saida/, até 8, cada um até o limite da tela', () => {
    expect(
      arquivosDaSaidaSchema.safeParse({ 'saida/diagramas/fluxo.html': '<svg/>' }).success,
    ).toBe(true)
    expect(arquivosDaSaidaSchema.safeParse({ 'saida/x/../a.html': 'a' }).success).toBe(false)
    expect(
      arquivosDaSaidaSchema.safeParse({ 'saida/telas/a.html': 'a'.repeat(250_001) }).success,
    ).toBe(false)
    // o HTML do Archify é maior que o de uma tela (as fontes e o visualizador vêm embutidos)
    expect(
      arquivosDaSaidaSchema.safeParse({ 'saida/diagramas/a.html': 'a'.repeat(900_000) }).success,
    ).toBe(true)
    expect(
      arquivosDaSaidaSchema.safeParse({
        'saida/diagramas/a.html': 'a'.repeat(LIMITE_DO_DIAGRAMA + 1),
      }).success,
    ).toBe(false)
    const nove = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`saida/telas/t-${i}.html`, 'a']),
    )
    expect(arquivosDaSaidaSchema.safeParse(nove).success).toBe(false)
  })
})

describe('respostaDoDesenhoSchema (E8a)', () => {
  const valida = {
    mensagem: 'Fiz a v4 da tela 2.',
    resumo: 'Campo convênio, botão maior',
    mudancas: [{ sinal: '+', texto: 'Campo "Convênio", opcional' }],
    html: '<main>v4</main>',
  }
  it('aceita a resposta com o HTML lido pelo worker', () => {
    expect(respostaDoDesenhoSchema.safeParse(valida).success).toBe(true)
  })
  it('sem mudancas → inválida', () => {
    expect(respostaDoDesenhoSchema.safeParse({ ...valida, mudancas: [] }).success).toBe(false)
    expect(respostaDoDesenhoSchema.safeParse({ ...valida, mudancas: undefined }).success).toBe(
      false,
    )
  })
  it('html vazio → inválida', () => {
    expect(respostaDoDesenhoSchema.safeParse({ ...valida, html: '' }).success).toBe(false)
  })
  it('sinal fora de + ~ - e mais de 8 mudanças → inválida', () => {
    expect(
      respostaDoDesenhoSchema.safeParse({ ...valida, mudancas: [{ sinal: '*', texto: 'x' }] })
        .success,
    ).toBe(false)
    const nove = Array.from({ length: 9 }, () => ({ sinal: '~', texto: 'x' }))
    expect(respostaDoDesenhoSchema.safeParse({ ...valida, mudancas: nove }).success).toBe(false)
  })
})

describe('respostaDaConsolidacaoSchema (E13a)', () => {
  const plano = () =>
    planoDoPrototipo({ repositorioId: U1, telas: [U2, U3, U1, U2], pendenciaId: U3 })

  it('o plano do protótipo passa', () => {
    expect(respostaDaConsolidacaoSchema.safeParse(plano()).success).toBe(true)
  })

  it('uma demanda com critérios passa', () => {
    const r = respostaDaConsolidacaoSchema.parse({
      tipo: 'uma',
      resumo: 'É pequeno.',
      criterios: ['O botão salva.'],
    })
    expect(r.tipo).toBe('uma')
  })

  it('uma demanda sem critério é inválida', () => {
    expect(
      respostaDaConsolidacaoSchema.safeParse({ tipo: 'uma', resumo: 'x', criterios: [] }).success,
    ).toBe(false)
  })

  it('plano com uma demanda só é inválido (mínimo 2)', () => {
    const p = plano()
    expect(
      respostaDaConsolidacaoSchema.safeParse({ ...p, demandas: p.demandas.slice(0, 1) }).success,
    ).toBe(false)
  })

  it('campo a mais na demanda é inválido', () => {
    const p = plano()
    const demandas = [{ ...p.demandas[0], extra: true }, ...p.demandas.slice(1)]
    expect(respostaDaConsolidacaoSchema.safeParse({ ...p, demandas }).success).toBe(false)
  })

  it('chave fora de d1..d8 é inválida', () => {
    const p = plano()
    const demandas = [{ ...p.demandas[0], chave: 'd9' }, ...p.demandas.slice(1)]
    expect(respostaDaConsolidacaoSchema.safeParse({ ...p, demandas }).success).toBe(false)
  })

  it('toca sem um campo é inválido', () => {
    const p = plano()
    const demandas = [
      { ...p.demandas[0], toca: { dados: 'nenhum', autorizacao: false, dependencias: false } },
      ...p.demandas.slice(1),
    ]
    expect(respostaDaConsolidacaoSchema.safeParse({ ...p, demandas }).success).toBe(false)
  })
})

describe('respostaDoEspecialistaSchema', () => {
  const lerEsp = (r: unknown) => respostaDoEspecialistaSchema.safeParse(r)
  it('resposta mínima vale com padrões vazios', () => {
    expect(lerEsp({ mensagem: 'Cuidado com o dado de saúde.' }).data).toEqual({
      mensagem: 'Cuidado com o dado de saúde.',
      ferramentasUsadas: [],
      propostas: { decisoes: [], pendencias: [] },
      achados: [],
      pedidosDeFerramenta: [],
    })
  })
  it('resposta do especialista com 4 decisões é inválida', () => {
    const decisoes = [1, 2, 3, 4].map((n) => ({ texto: `Decisão ${n}` }))
    expect(lerEsp({ mensagem: 'ok', propostas: { decisoes } }).success).toBe(false)
  })
  it('achado com gravidade desconhecida é inválido', () => {
    expect(
      lerEsp({ mensagem: 'ok', achados: [{ gravidade: 'critica', texto: 'x' }] }).success,
    ).toBe(false)
  })
  it('mensagem longa é cortada em 4000', () => {
    expect(lerEsp({ mensagem: 'a'.repeat(5000) }).data?.mensagem).toHaveLength(4000)
  })
})

describe('respostaDoParceiroSchema: especialista', () => {
  it('o parceiro pede um especialista do chip', () => {
    const r = respostaDoParceiroSchema.parse({
      mensagem: 'Vou chamar segurança.',
      especialista: { papel: 'seguranca', pergunta: 'O agendamento expõe dado de saúde?' },
    })
    expect(r.especialista).toEqual({
      papel: 'seguranca',
      pergunta: 'O agendamento expõe dado de saúde?',
    })
  })
  it("parceiro com especialista papel 'critico' ou 'auditoria' não chama ninguém", () => {
    // o crítico tem chip próprio e a auditoria (E17) só o dono pede, com a ferramenta ligada
    for (const papel of ['critico', 'auditoria']) {
      expect(
        ler({ mensagem: 'x', especialista: { papel, pergunta: 'Revise.' } }).especialista,
      ).toBe(undefined)
    }
  })
})
