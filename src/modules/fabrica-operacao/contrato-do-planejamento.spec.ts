import { describe, expect, test } from 'vitest'
import {
  cortado,
  LIMITE_DO_HTML_COMPARADO,
  MAX_TELAS_COMPARADAS,
  aprovadasParaOTeste,
  comparacoesDoResultado,
  historicoDasVersoes,
  semLinks,
  VERSOES_NO_HISTORICO,
  respostaDoCriticoSchema,
  respostaDoDonoSchema,
  respostaDoPlanejadorSchema,
} from './contrato-do-planejamento'

const pergunta = {
  tipo: 'pergunta',
  texto: 'Custo real ou estimado?',
  contexto: 'A assinatura é fixa.',
  opcoes: [
    { rotulo: 'Só o real', consequencia: 'Simples.' },
    { rotulo: 'Os dois', consequencia: 'Completo.', recomendada: true },
  ],
}

describe('respostaDoPlanejadorSchema', () => {
  test('pergunta com 2–3 opções e uma recomendada, que vem primeiro', () => {
    const r = respostaDoPlanejadorSchema.parse(pergunta)
    expect(r.tipo === 'pergunta' && r.opcoes[0]!.rotulo).toBe('Os dois')
  })

  test('sem recomendada, duas recomendadas ou opção demais é recusada', () => {
    const semRec = {
      ...pergunta,
      opcoes: pergunta.opcoes.map((o) => ({ ...o, recomendada: false })),
    }
    const duas = { ...pergunta, opcoes: pergunta.opcoes.map((o) => ({ ...o, recomendada: true })) }
    const quatro = {
      ...pergunta,
      opcoes: [...pergunta.opcoes, { rotulo: 'c' }, { rotulo: 'd' }],
    }
    for (const r of [semRec, duas, quatro]) {
      expect(respostaDoPlanejadorSchema.safeParse(r).success).toBe(false)
    }
  })

  test('caractere de controle e texto vazio são recusados', () => {
    expect(respostaDoPlanejadorSchema.safeParse({ ...pergunta, texto: 'a\u0007b' }).success).toBe(
      false,
    )
    expect(respostaDoPlanejadorSchema.safeParse({ ...pergunta, texto: '  ' }).success).toBe(false)
  })

  test('plano carrega conteúdo e etapas sem validar aqui (a validação do plano faz isso)', () => {
    const r = respostaDoPlanejadorSchema.parse({ tipo: 'plano', conteudo: { a: 1 }, etapas: [] })
    expect(r).toMatchObject({ tipo: 'plano', resumo: '' })
  })
})

describe('respostaDoCriticoSchema', () => {
  test('veredito com achados', () => {
    expect(
      respostaDoCriticoSchema.parse({
        veredito: 'ajustar',
        achados: [{ gravidade: 'alta', texto: 'Falta critério para o caso sem dado.' }],
      }).achados,
    ).toHaveLength(1)
    expect(respostaDoCriticoSchema.safeParse({ veredito: 'talvez' }).success).toBe(false)
  })

  test('achado longo ou achados demais são cortados, não recusados (a crítica boa não se perde)', () => {
    const r = respostaDoCriticoSchema.parse({
      veredito: 'ajustar',
      resumo: 'r'.repeat(900),
      achados: Array.from({ length: 25 }, () => ({ gravidade: 'alta', texto: 'x'.repeat(906) })),
    })
    expect(r.achados).toHaveLength(20)
    expect(r.achados[0]!.texto).toHaveLength(906)
    expect(r.resumo.length).toBeLessThanOrEqual(600)
    const muito = respostaDoCriticoSchema.parse({
      veredito: 'ajustar',
      achados: [{ gravidade: 'media', texto: 'y'.repeat(3000) }],
    })
    expect(muito.achados[0]!.texto.length).toBeLessThanOrEqual(1500)
  })
})

describe('respostaDoDonoSchema', () => {
  test('texto, opção ou os dois; vazio não', () => {
    expect(respostaDoDonoSchema.safeParse({ opcao: 'Os dois' }).success).toBe(true)
    expect(respostaDoDonoSchema.safeParse({ texto: 'Prefiro o real' }).success).toBe(true)
    expect(respostaDoDonoSchema.safeParse({ texto: ' ' }).success).toBe(false)
  })
  test('anexar uma reunião vale sozinho; id fora do formato não', () => {
    const fonteId = '6f1c2a3b-1111-4222-8333-944455556666'
    expect(respostaDoDonoSchema.safeParse({ fonteId }).success).toBe(true)
    expect(respostaDoDonoSchema.safeParse({ texto: 'Veja a reunião', fonteId }).success).toBe(true)
    expect(respostaDoDonoSchema.safeParse({ fonteId: 'x' }).success).toBe(false)
  })
})

describe('historicoDasVersoes', () => {
  const critica = (texto: string) => ({
    veredito: 'ajustar',
    resumo: 'falta algo',
    achados: [{ gravidade: 'media', texto }],
  })
  const versao = (numero: number, extra: { problemas?: unknown; critica?: unknown } = {}) => ({
    numero,
    estado: 'substituida',
    problemas: null,
    critica: null,
    ...extra,
  })

  test('traz as versões anteriores à atual, em ordem, com a crítica e os problemas de cada uma', () => {
    const h = historicoDasVersoes(
      [
        versao(3, { critica: critica('c3') }),
        versao(1, { problemas: ['objetivo grande demais'] }),
        versao(2, { critica: critica('c2') }),
      ],
      3,
    )
    expect(h).toEqual([
      { numero: 1, estado: 'substituida', problemas: ['objetivo grande demais'], critica: null },
      {
        numero: 2,
        estado: 'substituida',
        problemas: [],
        critica: {
          veredito: 'ajustar',
          resumo: 'falta algo',
          achados: [{ gravidade: 'media', texto: 'c2' }],
        },
      },
    ])
  })

  test('versão sem crítica nem problema não entra; crítica fora do formato vira nula', () => {
    const h = historicoDasVersoes(
      [versao(1), versao(2, { critica: { veredito: 'talvez' }, problemas: ['x'] }), versao(3)],
      3,
    )
    expect(h).toEqual([{ numero: 2, estado: 'substituida', problemas: ['x'], critica: null }])
  })

  test('guarda só as mais recentes', () => {
    const muitas = Array.from({ length: VERSOES_NO_HISTORICO + 3 }, (_, i) =>
      versao(i + 1, { critica: critica(`c${i + 1}`) }),
    )
    const h = historicoDasVersoes(muitas, VERSOES_NO_HISTORICO + 4)
    expect(h).toHaveLength(VERSOES_NO_HISTORICO)
    expect(h.at(-1)!.numero).toBe(VERSOES_NO_HISTORICO + 3)
  })

  test('sem versão atual, não há histórico', () => {
    expect(historicoDasVersoes([versao(1, { critica: critica('c') })], null)).toEqual([])
  })
})

describe('aprovadasParaOTeste (E20)', () => {
  const T = (n: number) => `0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a${String(n).padStart(2, '0')}`
  const V = (n: number) => `1c7a8b4f-2d3e-4f60-9bac-1d2e3f4a5b${String(n).padStart(2, '0')}`
  const vigente = (n: number, html = '<main>ok</main>') => ({
    telaId: T(n),
    versaoId: V(n),
    html,
  })

  test('rota sem tela não leva nada', () => {
    const r = aprovadasParaOTeste([{ rota: '/a', conferir: 'x' }], new Map(), new Set())
    expect(r).toEqual({ enviadas: [], pedidas: [] })
  })

  test('leva a versão aprovada vigente de cada rota com tela', () => {
    const r = aprovadasParaOTeste(
      [
        { rota: '/a', conferir: 'x', tela: T(1) },
        { rota: '/b', conferir: 'y' },
        { rota: '/c', conferir: 'z', tela: T(2) },
      ],
      new Map([
        [T(1), vigente(1)],
        [T(2), vigente(2)],
      ]),
      new Set([T(1), T(2)]),
    )
    expect(r.enviadas).toEqual([
      { indice: 0, ...vigente(1) },
      { indice: 2, ...vigente(2) },
    ])
    expect(r.pedidas).toEqual([
      { indice: 0, telaId: T(1), versaoId: V(1) },
      { indice: 2, telaId: T(2), versaoId: V(2) },
    ])
  })

  test('HTML acima de 200 KB fica de fora com motivo', () => {
    const grande = 'é'.repeat(LIMITE_DO_HTML_COMPARADO / 2 + 1) // 2 bytes cada em UTF-8
    const r = aprovadasParaOTeste(
      [{ rota: '/a', conferir: 'x', tela: T(1) }],
      new Map([[T(1), vigente(1, grande)]]),
      new Set([T(1)]),
    )
    expect(r.enviadas).toEqual([])
    expect(r.pedidas).toEqual([
      {
        indice: 0,
        telaId: T(1),
        versaoId: V(1),
        motivo: 'tela grande demais para comparar',
      },
    ])
  })

  test('no máximo 6 telas', () => {
    const n = MAX_TELAS_COMPARADAS + 2
    const rotas = Array.from({ length: n }, (_, i) => ({
      rota: `/r${i}`,
      conferir: 'x',
      tela: T(i),
    }))
    const r = aprovadasParaOTeste(
      rotas,
      new Map(rotas.map((_, i) => [T(i), vigente(i)])),
      new Set(rotas.map((_, i) => T(i))),
    )
    expect(r.enviadas).toHaveLength(MAX_TELAS_COMPARADAS)
    expect(r.pedidas.filter((p) => p.motivo !== undefined)).toEqual([
      { indice: 6, telaId: T(6), versaoId: V(6), motivo: 'mais de 6 telas no teste' },
      { indice: 7, telaId: T(7), versaoId: V(7), motivo: 'mais de 6 telas no teste' },
    ])
  })

  test('sem espaço para as imagens, nada vai e todas ficam com motivo', () => {
    const r = aprovadasParaOTeste(
      [{ rota: '/a', conferir: 'x', tela: T(1) }],
      new Map([[T(1), vigente(1)]]),
      new Set([T(1)]),
      { semEspaco: true },
    )
    expect(r.enviadas).toEqual([])
    expect(r.pedidas).toEqual([
      {
        indice: 0,
        telaId: T(1),
        versaoId: V(1),
        motivo: 'sem espaço para as imagens da comparação',
      },
    ])
  })

  test('tela sem versão aprovada ou fora da demanda fica de fora com motivo', () => {
    const r = aprovadasParaOTeste(
      [
        { rota: '/a', conferir: 'x', tela: T(1) },
        { rota: '/b', conferir: 'y', tela: T(2) },
      ],
      new Map([[T(2), vigente(2)]]),
      new Set([T(1)]),
    )
    expect(r.enviadas).toEqual([])
    expect(r.pedidas).toEqual([
      { indice: 0, telaId: T(1), versaoId: null, motivo: 'a tela não tem versão aprovada' },
      { indice: 1, telaId: T(2), versaoId: null, motivo: 'a tela não é mais da demanda' },
    ])
  })
})

describe('comparacoesDoResultado (E20)', () => {
  const T1 = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a01'
  const T2 = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a02'
  const V1 = '1c7a8b4f-2d3e-4f60-9bac-1d2e3f4a5b01'
  const V2 = '1c7a8b4f-2d3e-4f60-9bac-1d2e3f4a5b02'
  const ID = (n: number) => `2d8b9c50-3e4f-4071-8cbd-2e3f4a5b6c${String(n).padStart(2, '0')}`
  const pedidas = [
    { indice: 0, telaId: T1, versaoId: V1, rota: '/agenda' },
    { indice: 2, telaId: T2, versaoId: V2, rota: '/confirmar' },
  ]
  const pronta = {
    indice: 0,
    telaId: T1,
    versaoId: V1,
    estado: 'pronta',
    percentual: 3.2,
    regioes: [{ x: 1, y: 2, largura: 3, altura: 4 }],
    alturaAprovada: 900,
    alturaImplementada: 1400,
    alturaComparada: 900,
    implementadaId: ID(1),
    aprovadaId: ID(2),
    diferencaId: ID(3),
  }

  test('item que bate com a tarefa vira linha pronta; pedida sem resposta vira falhou', () => {
    const r = comparacoesDoResultado({ comparacoes: [pronta] }, pedidas)
    expect(r.descartadas).toBe(0)
    expect(r.linhas).toEqual([
      { ...pronta, rota: '/agenda', motivo: null },
      {
        indice: 2,
        telaId: T2,
        versaoId: V2,
        rota: '/confirmar',
        estado: 'falhou',
        motivo: 'o teste não devolveu a comparação',
      },
    ])
  })

  test('telaId ou versaoId diferente do que a tarefa mandou é descartado', () => {
    const r = comparacoesDoResultado(
      {
        comparacoes: [
          { ...pronta, telaId: T2 },
          { ...pronta, indice: 2, versaoId: V1 },
        ],
      },
      pedidas,
    )
    expect(r.descartadas).toBe(2)
    expect(r.linhas.every((l) => l.estado === 'falhou')).toBe(true)
  })

  test('comparação com erro vira falhou com o motivo', () => {
    const r = comparacoesDoResultado(
      {
        comparacoes: [
          { indice: 2, telaId: T2, versaoId: V2, estado: 'falhou', motivo: 'a tela não abriu' },
        ],
      },
      pedidas,
    )
    expect(r.linhas.find((l) => l.indice === 2)).toMatchObject({
      estado: 'falhou',
      motivo: 'a tela não abriu',
    })
  })

  test('larguras da captura comparada passam; worker antigo sem elas continua aceito', () => {
    const larga = { ...pronta, larguraComparada: 1280, larguraImplementada: 1600 }
    const r = comparacoesDoResultado({ comparacoes: [larga] }, pedidas)
    expect(r.descartadas).toBe(0)
    expect(r.linhas[0]).toMatchObject({ larguraComparada: 1280, larguraImplementada: 1600 })
    expect(comparacoesDoResultado({ comparacoes: [pronta] }, pedidas).descartadas).toBe(0)
  })

  test('fora do contrato é descartado: percentual acima de 100, mais de 20 regiões, campo a mais', () => {
    const regioes = Array.from({ length: 21 }, () => ({ x: 0, y: 0, largura: 1, altura: 1 }))
    for (const ruim of [
      { ...pronta, percentual: 101 },
      { ...pronta, regioes },
      { ...pronta, extra: 1 },
      { ...pronta, aprovadaId: 'x' },
      { ...pronta, alturaComparada: 6001 },
      { ...pronta, larguraComparada: 1281, larguraImplementada: 1600 },
      { ...pronta, larguraComparada: 0, larguraImplementada: 1600 },
    ]) {
      const r = comparacoesDoResultado({ comparacoes: [ruim] }, pedidas)
      expect(r.descartadas).toBe(1)
      expect(r.linhas.find((l) => l.indice === 0)?.estado).toBe('falhou')
    }
  })

  test('pedida que ficou de fora com motivo vira falhou com ele, mesmo sem resposta', () => {
    const r = comparacoesDoResultado({}, [
      {
        indice: 0,
        telaId: T1,
        versaoId: V1,
        rota: '/agenda',
        motivo: 'tela grande demais para comparar',
      },
    ])
    expect(r.linhas).toEqual([
      {
        indice: 0,
        telaId: T1,
        versaoId: V1,
        rota: '/agenda',
        estado: 'falhou',
        motivo: 'tela grande demais para comparar',
      },
    ])
  })

  test('sem pedidas não grava nada', () => {
    expect(comparacoesDoResultado({ comparacoes: [pronta] }, [])).toEqual({
      linhas: [],
      descartadas: 1,
    })
  })
})

describe('semLinks (E20)', () => {
  test('tira todo <link> (preconnect, dns-prefetch, folha de estilo), em qualquer caixa', () => {
    const html =
      '<head><link rel="preconnect" href="https://x.invalid"><LINK REL=dns-prefetch HREF=//y.invalid>' +
      "<link\nrel='stylesheet' href='a.css'/></head><main>ok</main>"
    expect(semLinks(html)).toBe('<head></head><main>ok</main>')
  })

  test('aspas com > dentro não deixam pedaço da tag', () => {
    expect(semLinks('<link href="a>b" rel=preconnect><p>x</p>')).toBe('<p>x</p>')
  })

  test('tag emendada depois de tirar uma também sai; <linkx> e texto ficam', () => {
    expect(semLinks('<li<link rel=x>nk rel=preconnect href=//z.invalid>')).toBe('')
    expect(semLinks('<linkx>link</linkx>')).toBe('<linkx>link</linkx>')
  })
})

describe('cortado', () => {
  test('não parte um caractere de dois códigos (emoji) ao meio', () => {
    const v = cortado(120).parse('a'.repeat(118) + '😀' + 'b'.repeat(10))
    expect(v.isWellFormed()).toBe(true)
    expect(v).toBe('a'.repeat(118) + '…')
  })
  test('preserva o começo e marca o corte', () => {
    const v = cortado(10).parse('começo do texto longo')
    expect(v).toBe('começo do…')
  })
})
