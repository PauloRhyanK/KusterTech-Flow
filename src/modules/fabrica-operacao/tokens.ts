/** Token do worker da Fábrica 2.0: separado do token da fonte (`ff_`) para poder revogar um worker sozinho. */
export const PREFIXO_DO_TOKEN_DO_WORKER = 'fw_'
/** Token do aparelho: um por aparelho; cada worker dele manda `fa_<segredo>.<vaga>`. */
export const PREFIXO_DO_TOKEN_DO_APARELHO = 'fa_'
export const MAX_VAGAS_DO_APARELHO = 12

export type Credencial =
  { tipo: 'worker'; token: string } | { tipo: 'aparelho'; token: string; vaga: number }

/** `Bearer fw_…` (worker com token próprio) ou `Bearer fa_….<vaga>` (worker de um aparelho, vaga de 1 a 12). */
export function lerCredencial(authorization: string | null): Credencial | null {
  const valor = /^Bearer\s+(\S+)$/.exec(authorization ?? '')?.[1]
  if (!valor) return null
  if (valor.startsWith(PREFIXO_DO_TOKEN_DO_WORKER)) return { tipo: 'worker', token: valor }
  const m = /^(fa_[A-Za-z0-9_-]+)\.([1-9]\d?)$/.exec(valor)
  if (!m) return null
  const vaga = Number(m[2])
  return vaga <= MAX_VAGAS_DO_APARELHO ? { tipo: 'aparelho', token: m[1]!, vaga } : null
}

export function extrairTokenDoWorker(authorization: string | null): string | null {
  const c = lerCredencial(authorization)
  return c?.tipo === 'worker' ? c.token : null
}
