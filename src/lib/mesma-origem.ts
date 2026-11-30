/**
 * A requisição veio de uma página do próprio Flow? Compara o host do `Origin` com o host público que o
 * proxy repassa (`x-forwarded-host`) ou, sem proxy, o `host`. `request.url` não serve: o Next o monta com
 * o endereço interno do servidor (0.0.0.0 atrás da Tailscale).
 */
export function mesmaOrigem(headers: Headers): boolean {
  const origem = headers.get('origin')
  if (!origem) return false
  let host: string
  try {
    host = new URL(origem).host
  } catch {
    return false
  }
  const publico = (headers.get('x-forwarded-host') ?? headers.get('host') ?? '')
    .split(',')[0]!
    .trim()
  return host !== '' && host === publico
}
