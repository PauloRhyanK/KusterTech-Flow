/**
 * Textos do gasto do Estúdio (E21): a linha "Gasto até agora" do painel da ideia e as tabelas do Desempenho.
 * Falta de medida diz "sem medida", nunca zero (os tokens são por turno; o tempo é medido pelo Flow).
 */
import { formatarTokens } from '@/modules/fabrica-operacao/cotas'

export interface GastoDaIdeia {
  tempoMs: number
  tokens: number | null
  /** Turnos e execuções que não trouxeram tokens (contam juntos). */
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

/** "(2 turnos ou execuções sem medida)"; vazio sem nada faltando. Turnos e execuções contam juntos. */
function parteSemMedida(semMedida: number): string {
  if (semMedida <= 0) return ''
  return semMedida === 1
    ? ' (1 turno ou execução sem medida)'
    : ` (${semMedida} turnos ou execuções sem medida)`
}

/** "1,2 mi" | "640 mil (2 turnos ou execuções sem medida)" | "sem medida". */
export function textoDosTokens(tokens: number | null, semMedida: number): string {
  if (tokens === null) return 'sem medida'
  return `${formatarTokens(tokens)}${parteSemMedida(semMedida)}`
}

/** "1,2 mi tokens · 48 min" | "tokens sem medida · 6 min" | "sem medida" (nada medido ainda). */
export function textoDoGasto(g: GastoDaIdeia): string {
  if (g.tokens === null && g.tempoMs === 0) return 'sem medida'
  const tokens =
    g.tokens === null
      ? 'tokens sem medida'
      : `${formatarTokens(g.tokens)} tokens${parteSemMedida(g.semMedida)}`
  return `${tokens} · ${textoDoTempo(g.tempoMs)}`
}
