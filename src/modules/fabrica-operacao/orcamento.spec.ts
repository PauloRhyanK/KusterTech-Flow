import { describe, expect, test } from 'vitest'
import {
  MOTIVO_ORCAMENTO,
  MOTIVO_PARTE_QUE_NAO_SAI,
  ORCAMENTO_PADRAO,
  decidirOrcamento,
  medirExecucoes,
  orcamentoDaConfig,
} from './orcamento'

const t0 = new Date('2026-12-05T10:00:00Z')
const depois = (min: number) => new Date(t0.getTime() + min * 60_000)
const exec = (finalidade: string, min: number, resultado: unknown = { tipo: 'pr_aberto' }) => ({
  finalidade,
  iniciadaEm: t0,
  encerradaEm: depois(min),
  resultado,
})

describe('medirExecucoes', () => {
  test('conta executar e verificar encerradas; ignora revisão, pausas e ambiente', () => {
    const m = medirExecucoes([
      exec('executar', 30),
      exec('verificar', 30, { tipo: 'verificacao', codigo: 1 }),
      exec('revisar', 60, { tipo: 'revisao' }),
      exec('executar', 60, { tipo: 'limite_de_uso' }),
      exec('executar', 60, { tipo: 'cancelada' }),
      exec('verificar', 60, {
        tipo: 'falha_tecnica',
        motivo: 'a verificação estourou o tempo (código 124)',
      }),
      { finalidade: 'executar', iniciadaEm: t0, encerradaEm: null, resultado: null },
    ])
    expect(m).toEqual({ execucoes: 2, horas: 1 })
  })
})

describe('medirExecucoes: verificação que passou não conta (revisão da F3)', () => {
  test('reverificação verde (main andou na fila) não gasta orçamento', () => {
    const m = medirExecucoes([
      exec('verificar', 30, { tipo: 'verificacao', codigo: 0 }),
      exec('verificar', 30, { tipo: 'verificacao', codigo: 0 }),
      exec('verificar', 30, { tipo: 'verificacao', codigo: 1 }),
    ])
    expect(m).toEqual({ execucoes: 1, horas: 0.5 })
  })
})

describe('decidirOrcamento', () => {
  const etapa = {
    tipo: 'implementacao' as const,
    estado: 'pendente' as const,
    replanejadaPorOrcamento: false,
    motivo: null,
  }

  test('dentro do orçamento não faz nada', () => {
    expect(decidirOrcamento(etapa, { execucoes: 7, horas: 5.9 }, ORCAMENTO_PADRAO)).toBeNull()
  })

  test('estoura por execuções e por horas com o primeiro motivo', () => {
    expect(decidirOrcamento(etapa, { execucoes: 8, horas: 2 }, ORCAMENTO_PADRAO)).toEqual({
      estado: 'bloqueada',
      motivo:
        'orçamento estourado: 8 execuções em 2.0 h; a Fábrica vai refazer o plano desta parte',
    })
    expect(
      decidirOrcamento(etapa, { execucoes: 3, horas: 6.04 }, ORCAMENTO_PADRAO)?.motivo,
    ).toMatch(/^orçamento estourado: 3 execuções em 6\.0 h/)
  })

  test('etapa já refeita recebe o segundo motivo', () => {
    expect(
      decidirOrcamento(
        { ...etapa, replanejadaPorOrcamento: true },
        { execucoes: 9, horas: 1.25 },
        ORCAMENTO_PADRAO,
      )?.motivo,
    ).toBe('parte que não sai: 9 execuções em 1.3 h depois de refazer o plano')
  })

  test('desenho, leitura, estados terminais e já bloqueadas pelo orçamento ficam de fora', () => {
    const muito = { execucoes: 99, horas: 99 }
    expect(decidirOrcamento({ ...etapa, tipo: 'desenho' }, muito, ORCAMENTO_PADRAO)).toBeNull()
    expect(decidirOrcamento({ ...etapa, tipo: 'leitura' }, muito, ORCAMENTO_PADRAO)).toBeNull()
    for (const estado of ['mergeada', 'concluida', 'cancelada', 'aguardando_dono'] as const) {
      expect(decidirOrcamento({ ...etapa, estado }, muito, ORCAMENTO_PADRAO)).toBeNull()
    }
    for (const motivo of [`${MOTIVO_ORCAMENTO} x`, `${MOTIVO_PARTE_QUE_NAO_SAI} x`]) {
      expect(
        decidirOrcamento({ ...etapa, estado: 'bloqueada', motivo }, muito, ORCAMENTO_PADRAO),
      ).toBeNull()
    }
    // bloqueada por outro motivo (o dono decide) também não muda
    expect(
      decidirOrcamento(
        { ...etapa, estado: 'bloqueada', motivo: 'humano' },
        muito,
        ORCAMENTO_PADRAO,
      ),
    ).toBeNull()
  })
})

describe('orcamentoDaConfig', () => {
  test('valores válidos valem; inválidos e fora da faixa caem no padrão', () => {
    expect(orcamentoDaConfig('{"orcamento": {"execucoes": 12, "horas": 10}}')).toEqual({
      execucoes: 12,
      horas: 10,
    })
    expect(orcamentoDaConfig('{"orcamento": {"execucoes": 1, "horas": 100}}')).toEqual(
      ORCAMENTO_PADRAO,
    )
    expect(orcamentoDaConfig('{"orcamento": {"execucoes": "8"}}')).toEqual(ORCAMENTO_PADRAO)
    expect(orcamentoDaConfig('quebrado')).toEqual(ORCAMENTO_PADRAO)
    expect(orcamentoDaConfig(null)).toEqual(ORCAMENTO_PADRAO)
  })
})
