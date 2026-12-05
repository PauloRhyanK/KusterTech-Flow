/**
 * Orçamento por etapa (F3 da esteira): um teto de execuções e horas. No primeiro estouro a Fábrica refaz o plano
 * da parte sozinha; no segundo, o dono decide (dividir, adiar, descartar). Regras puras.
 */
import type { EstadoDaEtapa, TipoDaEtapa } from './etapas'
import { ehFalhaDeAmbiente } from './falhas'

export type Orcamento = { execucoes: number; horas: number }
export const ORCAMENTO_PADRAO: Orcamento = { execucoes: 8, horas: 6 }

export const MOTIVO_ORCAMENTO = 'orçamento estourado:'
export const MOTIVO_PARTE_QUE_NAO_SAI = 'parte que não sai:'

const FAIXA = { execucoes: [2, 50], horas: [1, 48] } as const
const PAUSAS = new Set(['limite_de_uso', 'cancelada', 'incerto'])
const CONTAM = new Set(['executar', 'verificar'])
const TERMINAIS = new Set<EstadoDaEtapa>(['mergeada', 'concluida', 'cancelada', 'aguardando_dono'])

const inteiroNaFaixa = (v: unknown, [min, max]: readonly [number, number]) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** O `orcamento` do `.fabrica/config.json`; inválido ou fora da faixa vale o padrão. */
export function orcamentoDaConfig(texto: string | null): Orcamento {
  let dados: unknown
  try {
    dados = JSON.parse(texto ?? '')
  } catch {
    return ORCAMENTO_PADRAO
  }
  const o = (dados as { orcamento?: unknown } | null)?.orcamento as
    { execucoes?: unknown; horas?: unknown } | undefined
  if (!o || typeof o !== 'object') return ORCAMENTO_PADRAO
  if (!inteiroNaFaixa(o.execucoes, FAIXA.execucoes) || !inteiroNaFaixa(o.horas, FAIXA.horas)) {
    return ORCAMENTO_PADRAO
  }
  return { execucoes: o.execucoes as number, horas: o.horas as number }
}

export type ExecucaoMedida = {
  finalidade: string
  iniciadaEm: Date
  encerradaEm: Date | null
  resultado: unknown
}

/** Execuções e horas que contam para o orçamento (executar e verificar encerradas, sem pausa nem máquina). */
export function medirExecucoes(execs: readonly ExecucaoMedida[]): {
  execucoes: number
  horas: number
} {
  let execucoes = 0
  let ms = 0
  for (const e of execs) {
    if (!CONTAM.has(e.finalidade) || e.encerradaEm === null) continue
    const r = e.resultado as { tipo?: unknown } | null
    if (typeof r?.tipo === 'string' && PAUSAS.has(r.tipo)) continue
    if (ehFalhaDeAmbiente(r as { tipo?: unknown; motivo?: unknown } | null)) continue
    // verificação que passou não é tentativa gasta (a fila do main reverifica quando o main anda)
    if (
      e.finalidade === 'verificar' &&
      (r as { tipo?: unknown; codigo?: unknown } | null)?.tipo === 'verificacao' &&
      (r as { codigo?: unknown }).codigo === 0
    )
      continue
    execucoes++
    ms += e.encerradaEm.getTime() - e.iniciadaEm.getTime()
  }
  return { execucoes, horas: ms / 3_600_000 }
}

export type EtapaNoOrcamento = {
  tipo: TipoDaEtapa
  estado: EstadoDaEtapa
  replanejadaPorOrcamento: boolean
  motivo: string | null
}

export function decidirOrcamento(
  e: EtapaNoOrcamento,
  medida: { execucoes: number; horas: number },
  orcamento: Orcamento,
): null | { estado: 'bloqueada'; motivo: string } {
  if (e.tipo !== 'implementacao' || TERMINAIS.has(e.estado) || e.estado === 'bloqueada') return null
  if (medida.execucoes < orcamento.execucoes && medida.horas < orcamento.horas) return null
  const horas = (Math.round(medida.horas * 10) / 10).toFixed(1)
  return {
    estado: 'bloqueada',
    motivo: e.replanejadaPorOrcamento
      ? `${MOTIVO_PARTE_QUE_NAO_SAI} ${medida.execucoes} execuções em ${horas} h depois de refazer o plano`
      : `${MOTIVO_ORCAMENTO} ${medida.execucoes} execuções em ${horas} h; a Fábrica vai refazer o plano desta parte`,
  }
}
