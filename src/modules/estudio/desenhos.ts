/**
 * Desenhos da conversa (E9). O HTML de um diagrama (Archify ou HTML simples do parceiro) é conteúdo de fora:
 * só sai pela rota do material, numa origem opaca (`sandbox` sem `allow-same-origin`), sem rede, sem
 * formulário e sem `<base>`. Os scripts do próprio Archify rodam (ele precisa deles), mas não alcançam o Flow.
 */

export const CSP_DO_DIAGRAMA =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; " +
  "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; " +
  "form-action 'none'; base-uri 'none'; frame-ancestors 'self'"

export function cabecalhosDoDiagrama(): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CSP_DO_DIAGRAMA,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  }
}

export interface ResumoDoCanvas {
  telas: number
  aprovadas: number
  emRevisao: number
  /** A versão mais nova entre as telas ("Canvas · 4 telas · v3"); null sem versão. */
  versao: number | null
}
