/**
 * Textos do gasto do Estúdio (E21): a linha "Gasto até agora" do painel da ideia e as tabelas do Desempenho.
 * Falta de medida diz "sem medida", nunca zero (os tokens são por turno; o tempo é medido pelo Flow).
 */
import { formatarTokens } from '@/modules/fabrica-operacao/cotas'

export interface GastoDaIdeia {
  tempoMs: number
  tokens: number | null
  /** Turnos e execuções que não trouxeram tokens. */
  semMedida: number
}

/** "48 min" | "2 h 5 min" | "menos de 1 min" | "—" (sem tempo medido). */
export function textoDoTempo(ms: number | null): string {
  if (ms === null) return '—'
  const min = Math.round(ms / 60_000)
  if (min < 1) return 'menos de 1 min'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`
}

/** "1,2 mi" | "640 mil (2 sem medida)" | "sem medida". */
export function textoDosTokens(tokens: number | null, semMedida: number): string {
  if (tokens === null) return 'sem medida'
  const base = formatarTokens(tokens)
  return semMedida > 0 ? `${base} (${semMedida} sem medida)` : base
}

/** "1,2 mi tokens · 48 min" | "tokens sem medida · 6 min" | "sem medida" (nada medido ainda). */
export function textoDoGasto(g: GastoDaIdeia): string {
  if (g.tokens === null && g.tempoMs === 0) return 'sem medida'
  const parte =
    g.semMedida > 0 ? ` (${g.semMedida} ${g.semMedida === 1 ? 'turno' : 'turnos'} sem medida)` : ''
  const tokens =
    g.tokens === null ? 'tokens sem medida' : `${formatarTokens(g.tokens)} tokens${parte}`
  return `${tokens} · ${textoDoTempo(g.tempoMs)}`
}
