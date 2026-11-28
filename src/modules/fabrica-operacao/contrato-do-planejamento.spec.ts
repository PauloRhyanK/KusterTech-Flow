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
})

describe('respostaDoDonoSchema', () => {
  test('texto, opção ou os dois; vazio não', () => {
    expect(respostaDoDonoSchema.safeParse({ opcao: 'Os dois' }).success).toBe(true)
    expect(respostaDoDonoSchema.safeParse({ texto: 'Prefiro o real' }).success).toBe(true)
    expect(respostaDoDonoSchema.safeParse({ texto: ' ' }).success).toBe(false)
  })
})
