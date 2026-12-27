// Endereço assinado do anexo (contrato C2): vale 5 minutos e só para aquele arquivo, sem sessão nem token no navegador.
import { createHmac, timingSafeEqual } from 'node:crypto'

export const VALIDADE_DO_ANEXO_MS = 5 * 60_000

const assinar = (anexoId: string, expira: number, segredo: string) =>
  createHmac('sha256', segredo).update(`flow:anexo:v1:${anexoId}:${expira}`).digest('hex')

export function urlAssinada(
  base: string,
  anexoId: string,
  segredo: string,
  agora: Date,
): { url: string; expiraEm: Date } {
  const expira = agora.getTime() + VALIDADE_DO_ANEXO_MS
  const q = new URLSearchParams({
    expira: String(expira),
    assinatura: assinar(anexoId, expira, segredo),
  })
  return { url: `${base}/api/tickets/anexos/${anexoId}?${q}`, expiraEm: new Date(expira) }
}

export function assinaturaVale(
  anexoId: string,
  q: { expira: string | null; assinatura: string | null },
  segredo: string,
  agora: Date,
): boolean {
  if (!q.expira || !/^\d{13}$/.test(q.expira) || !/^[0-9a-f]{64}$/.test(q.assinatura ?? '')) {
    return false
  }
  const expira = Number(q.expira)
  const certa = Buffer.from(assinar(anexoId, expira, segredo), 'hex')
  return timingSafeEqual(certa, Buffer.from(q.assinatura!, 'hex')) && agora.getTime() < expira
}
