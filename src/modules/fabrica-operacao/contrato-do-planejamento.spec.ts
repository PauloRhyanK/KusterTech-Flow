import { describe, expect, test } from 'vitest'
import {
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
})
