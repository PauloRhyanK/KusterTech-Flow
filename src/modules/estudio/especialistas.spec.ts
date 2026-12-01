import { describe, expect, it } from 'vitest'
import type { ContaLigada } from '@/modules/fabrica-operacao/roteamento'
import {
  MAX_PEDIDOS_ABERTOS_POR_IDEIA,
  MODELO_PADRAO_DO_ESPECIALISTA,
  PAPEIS,
  PAPEIS_DO_CHIP,
  ROTULO_DO_PAPEL,
  lerModeloDoEspecialista,
  modeloDoCritico,
  modeloDoCriticoDoPlano,
  rotuloDaFala,
  vezDoEspecialista,
} from './especialistas'

const AGORA = new Date('2026-12-01T12:00:00.000Z')
const antes = (min: number) => new Date(AGORA.getTime() - min * 60_000)
const depois = (min: number) => new Date(AGORA.getTime() + min * 60_000)

const conta = (o: Partial<ContaLigada> = {}): ContaLigada => ({
  chave: 'fabrica',
  executor: 'claude',
  ordem: 0,
  modeloPadrao: 'sonnet',
  modelos: ['opus', 'sonnet'],
  ...o,
})

describe('papéis', () => {
  it('o chip tem os quatro papéis; crítico e auditoria ficam fora', () => {
    expect(PAPEIS_DO_CHIP).toEqual(['seguranca', 'dados', 'interface', 'segunda_opiniao'])
    expect(PAPEIS).toContain('critico')
    expect(PAPEIS).toContain('auditoria')
  })
  it('cada papel tem rótulo', () => {
    expect(ROTULO_DO_PAPEL.seguranca).toBe('Especialista em segurança')
    expect(ROTULO_DO_PAPEL.segunda_opiniao).toBe('Segunda opinião')
    expect(ROTULO_DO_PAPEL.critico).toBe('Crítico')
    expect(ROTULO_DO_PAPEL.auditoria).toBe('Auditoria de segurança')
  })
  it('padrões', () => {
    expect(MODELO_PADRAO_DO_ESPECIALISTA).toBe('claude:sonnet')
    expect(MAX_PEDIDOS_ABERTOS_POR_IDEIA).toBe(3)
  })
})

describe('modeloDoCritico', () => {
  it('o outro modelo Claude do parceiro', () => {
    expect(modeloDoCritico('claude:opus')).toBe('claude:sonnet')
    expect(modeloDoCritico('claude:sonnet')).toBe('claude:opus')
  })
  it('parceiro fora do Claude → Sonnet', () => {
    expect(modeloDoCritico('codex:gpt-6.2-sol')).toBe('claude:sonnet')
    expect(modeloDoCritico('')).toBe('claude:sonnet')
  })
})

describe('modeloDoCriticoDoPlano', () => {
  it('o outro modelo do planejador que fez a revisão, não o parceiro de agora', () => {
    expect(modeloDoCriticoDoPlano('claude:sonnet', 'opus')).toBe('claude:sonnet')
    expect(modeloDoCriticoDoPlano('claude:opus', 'sonnet')).toBe('claude:opus')
    expect(modeloDoCriticoDoPlano('claude:opus', 'claude:sonnet')).toBe('claude:opus')
  })
  it('sem o modelo do planejador, pelo parceiro', () => {
    expect(modeloDoCriticoDoPlano('claude:sonnet', null)).toBe('claude:opus')
    expect(modeloDoCriticoDoPlano('claude:opus', '')).toBe('claude:sonnet')
  })
})

describe('lerModeloDoEspecialista', () => {
  it('Claude com conta ligada → escolha', () => {
    expect(lerModeloDoEspecialista('claude:sonnet', [conta()])).toEqual({
      executor: 'claude',
      conta: 'fabrica',
      modelo: 'sonnet',
    })
  })
  it('codex ligado → null (chega no E22)', () => {
    const codex = conta({ chave: 'codex-1', executor: 'codex', modelos: ['gpt-6.2-sol'] })
    expect(lerModeloDoEspecialista('codex:gpt-6.2-sol', [codex, conta()])).toBeNull()
  })
  it('sem conta Claude ligada → null', () => {
    expect(lerModeloDoEspecialista('claude:sonnet', [])).toBeNull()
  })
  it('haiku só com a conta que o tem', () => {
    expect(lerModeloDoEspecialista('claude:haiku', [conta()])).toBeNull()
    const comHaiku = conta({ chave: 'fabrica-2', ordem: 1, modelos: ['haiku'] })
    expect(lerModeloDoEspecialista('claude:haiku', [conta(), comHaiku])).toEqual({
      executor: 'claude',
      conta: 'fabrica-2',
      modelo: 'haiku',
    })
  })
  it('formato inválido → null', () => {
    expect(lerModeloDoEspecialista('sonnet', [conta()])).toBeNull()
  })
})

describe('rotuloDaFala', () => {
  it('segurança com Sonnet', () => {
    expect(rotuloDaFala({ papel: 'seguranca', modelo: 'claude:sonnet', contaTrocada: false })).toBe(
      'Especialista em segurança · Claude Sonnet · segunda opinião',
    )
  })
  it('modelo curto do turno vale como Claude', () => {
    expect(rotuloDaFala({ papel: 'dados', modelo: 'opus', contaTrocada: false })).toBe(
      'Especialista em dados · Claude Opus · segunda opinião',
    )
  })
  it('conta trocada avisa', () => {
    expect(rotuloDaFala({ papel: 'seguranca', modelo: 'sonnet', contaTrocada: true })).toBe(
      'Especialista em segurança · Claude Sonnet · segunda opinião · outra conta',
    )
  })
  it('segunda opinião e crítico não repetem "segunda opinião"', () => {
    expect(rotuloDaFala({ papel: 'segunda_opiniao', modelo: 'opus', contaTrocada: false })).toBe(
      'Segunda opinião · Claude Opus',
    )
    expect(rotuloDaFala({ papel: 'critico', modelo: 'sonnet', contaTrocada: false })).toBe(
      'Crítico · Claude Sonnet',
    )
  })
  it('sem modelo, só o papel', () => {
    expect(rotuloDaFala({ papel: 'interface', modelo: null, contaTrocada: false })).toBe(
      'Especialista em interface · segunda opinião',
    )
  })
})

describe('vezDoEspecialista', () => {
  const pedido = { id: 'p1', criadoEm: antes(5) }
  const f = (o: Partial<Parameters<typeof vezDoEspecialista>[0]> = {}) => ({
    ideiaExplorando: true,
    turnoEmCurso: false,
    pedidoAberto: pedido,
    ultimoTurno: null,
    falhasSeguidas: 0,
    ...o,
  })
  it('pedido aberto → especialista', () => {
    expect(vezDoEspecialista(f(), AGORA)).toEqual({ tipo: 'especialista', pedidoId: 'p1' })
  })
  it('sem pedido → null', () => {
    expect(vezDoEspecialista(f({ pedidoAberto: null }), AGORA)).toBeNull()
  })
  it('turno em curso → null', () => {
    expect(vezDoEspecialista(f({ turnoEmCurso: true }), AGORA)).toBeNull()
  })
  it('ideia fora de explorando → null', () => {
    expect(vezDoEspecialista(f({ ideiaExplorando: false }), AGORA)).toBeNull()
  })
  it('falha recente espera o recuo', () => {
    const ultimoTurno = { falhou: true, em: antes(1), tentarDepoisDe: depois(4) }
    expect(vezDoEspecialista(f({ ultimoTurno, falhasSeguidas: 1 }), AGORA)).toBeNull()
    const passou = { falhou: true, em: antes(10), tentarDepoisDe: antes(1) }
    expect(vezDoEspecialista(f({ ultimoTurno: passou, falhasSeguidas: 1 }), AGORA)).toEqual({
      tipo: 'especialista',
      pedidoId: 'p1',
    })
  })
  it('3 falhas seguidas → null', () => {
    expect(vezDoEspecialista(f({ falhasSeguidas: 3 }), AGORA)).toBeNull()
  })
})
