/**
 * Reserva (lease) de uma execução por um worker. A geração cresce a cada reatribuição; resultado enviado por
 * uma geração que não é a atual é obsoleto e não muda o estado (worker que caiu e voltou).
 */

export interface Reserva {
  execucaoId: string
  workerId: string
  geracao: number
  expiraEm: string
}

/** Heartbeat a cada 30 s: quatro batidas perdidas vencem a reserva. */
export const DURACAO_DA_RESERVA_MS = 120_000

/** Aparelho portátil (o Mac de tampa fechada): a Fábrica espera este tempo, contado do último sinal. */
export const ESPERA_DO_PORTATIL_MS = 15 * 60_000

/**
 * Quanto tempo depois de vencida a reserva ainda é do worker: a reserva vence 120 s depois do último sinal, então
 * no portátil a folga completa os 15 min de espera. No aparelho fixo não há folga.
 */
export function folgaDaReserva(portatil: boolean): number {
  return portatil ? ESPERA_DO_PORTATIL_MS - DURACAO_DA_RESERVA_MS : 0
}

const expiracao = (agora: Date) => new Date(agora.getTime() + DURACAO_DA_RESERVA_MS).toISOString()

export function reservaVencida(r: Reserva, agora: Date): boolean {
  const fim = Date.parse(r.expiraEm)
  return Number.isNaN(fim) || agora.getTime() >= fim
}

export function renovar(
  r: Reserva,
  workerId: string,
  geracao: number,
  agora: Date,
): Reserva | null {
  if (r.workerId !== workerId || r.geracao !== geracao || reservaVencida(r, agora)) return null
  return { ...r, expiraEm: expiracao(agora) }
}

export function novaGeracao(
  anterior: Reserva | null,
  execucaoId: string,
  workerId: string,
  agora: Date,
): Reserva {
  return {
    execucaoId,
    workerId,
    geracao: (anterior?.geracao ?? 0) + 1,
    expiraEm: expiracao(agora),
  }
}

type Envio = { execucaoId: string; geracao: number }

const geracaoValida = (g: unknown) => typeof g === 'number' && Number.isInteger(g) && g >= 1

export function classificarEnvio(atual: Envio, envio: Envio): 'aceito' | 'obsoleto' {
  const aceito =
    geracaoValida(atual.geracao) &&
    envio.geracao === atual.geracao &&
    typeof atual.execucaoId === 'string' &&
    envio.execucaoId === atual.execucaoId
  return aceito ? 'aceito' : 'obsoleto'
}
