import { describe, expect, test } from 'vitest'
import {
  historicoDasVersoes,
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
