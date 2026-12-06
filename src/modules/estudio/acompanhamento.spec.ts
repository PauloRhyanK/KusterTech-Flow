import { describe, expect, it } from 'vitest'
import {
  etapaAtual,
  etapasEntregues,
  resumirEspera,
  type EtapaNoAcompanhamento,
} from './acompanhamento'

const etapa = (
  chave: string,
  estado: string,
  extra: Partial<EtapaNoAcompanhamento> = {},
): EtapaNoAcompanhamento => ({ chave, tipo: 'implementacao', estado, prUrl: null, ...extra })

const ID = 'd-1'
const PAGINA = `/demandas/${ID}`

const base = {
  demandaId: ID,
  encerrada: false,
  trabalhando: false,
  pergunta: null as string | null,
  aprovar: null as { numero: number } | null,
  etapas: [] as EtapaNoAcompanhamento[],
}

describe('resumirEspera', () => {
  it('não espera nada do dono quando a Fábrica está na vez', () => {
    const r = resumirEspera({ ...base, etapas: [etapa('a', 'executando')] })
    expect(r.itens).toEqual([])
    expect(r.frase).toBe('Nada espera você agora. A Fábrica está trabalhando.')
  })

  it('lista a pergunta aberta primeiro e depois a versão a aprovar', () => {
    const r = resumirEspera({
      ...base,
      pergunta: 'Qual público?',
      aprovar: { numero: 2 },
    })
    expect(r.itens.map((i) => i.tipo)).toEqual(['pergunta', 'aprovar'])
    expect(r.itens[0]?.texto).toBe('Responder: Qual público?')
    expect(r.itens[1]?.texto).toBe('Aprovar a versão 2 do plano')
  })

  it('pede o desenho entregue e destaca etapa travada', () => {
    const r = resumirEspera({
      ...base,
      etapas: [etapa('tela', 'aguardando_dono', { tipo: 'desenho' }), etapa('api', 'bloqueada')],
    })
    expect(r.itens.map((i) => i.tipo)).toEqual(['desenho', 'travada'])
  })

  it('o desenho e a etapa travada levam à página da demanda; pergunta e aprovação são respondidas aqui', () => {
    const r = resumirEspera({
      ...base,
      pergunta: 'Qual público?',
      aprovar: { numero: 2 },
      etapas: [etapa('tela', 'aguardando_dono', { tipo: 'desenho' }), etapa('api', 'bloqueada')],
    })
    expect(r.itens.map((i) => [i.tipo, i.href])).toEqual([
      ['pergunta', null],
      ['aprovar', null],
      ['desenho', PAGINA],
      ['travada', PAGINA],
    ])
  })

  it('com tudo entregue, pede conferir a entrega na página da demanda', () => {
    const r = resumirEspera({
      ...base,
      etapas: [etapa('tela', 'concluida', { tipo: 'desenho' }), etapa('api', 'mergeada')],
    })
    expect(r.itens).toEqual([
      { tipo: 'entrega', texto: 'Conferir a entrega na página da demanda', href: PAGINA },
    ])
    expect(r.frase).toBe('Espera você: 1.')
  })

  it('não pede conferir a entrega enquanto há etapa por fazer', () => {
    const r = resumirEspera({
      ...base,
      etapas: [etapa('a', 'mergeada'), etapa('b', 'pendente')],
    })
    expect(r.itens).toEqual([])
  })

  it('com a Fábrica pensando, a pergunta e a aprovação antigas não contam', () => {
    const r = resumirEspera({ ...base, trabalhando: true, pergunta: 'x', aprovar: { numero: 1 } })
    expect(r.itens).toEqual([])
  })

  it('demanda encerrada não espera nada', () => {
    const r = resumirEspera({ ...base, encerrada: true, pergunta: 'x' })
    expect(r.itens).toEqual([])
    expect(r.frase).toBe('Demanda encerrada.')
  })

  it('sem etapas e sem pendência, diz que ainda está no plano', () => {
    expect(resumirEspera(base).frase).toBe('Nada espera você agora.')
  })
})

describe('etapasEntregues', () => {
  it('é verdade quando todas as etapas estão prontas (canceladas não contam)', () => {
    expect(etapasEntregues([etapa('a', 'mergeada'), etapa('b', 'cancelada')])).toBe(true)
    expect(etapasEntregues([etapa('a', 'concluida', { tipo: 'desenho' })])).toBe(true)
  })
  it('é falso sem etapas, só com canceladas ou com alguma por fazer', () => {
    expect(etapasEntregues([])).toBe(false)
    expect(etapasEntregues([etapa('a', 'cancelada')])).toBe(false)
    expect(etapasEntregues([etapa('a', 'mergeada'), etapa('b', 'executando')])).toBe(false)
  })
})

describe('etapaAtual', () => {
  it('é a primeira que não está pronta, preferindo a que está em curso', () => {
    const e = [etapa('a', 'mergeada'), etapa('b', 'pendente'), etapa('c', 'aguardando_gates')]
    expect(etapaAtual(e)?.chave).toBe('c')
  })
  it('sem em curso, a primeira pendente', () => {
    expect(etapaAtual([etapa('a', 'concluida'), etapa('b', 'pendente')])?.chave).toBe('b')
  })
  it('tudo pronto ou vazio: nenhuma', () => {
    expect(etapaAtual([etapa('a', 'mergeada')])).toBeNull()
    expect(etapaAtual([])).toBeNull()
  })
})
