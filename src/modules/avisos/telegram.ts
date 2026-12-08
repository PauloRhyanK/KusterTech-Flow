import { log } from '@/lib/log'

const PRAZO_MS = 10_000

export type ResultadoDoEnvio = 'enviado' | 'sem_configuracao' | 'falhou'

/**
 * Manda um texto curto pelo mesmo bot dos alertas das VPS (D84, exceção aprovada à D70). Token e chat só
 * no ambiente. Nunca lança e nunca registra o token nem a mensagem de erro (que pode conter a URL).
 */
export async function enviarTelegram(
  texto: string,
  deps: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<ResultadoDoEnvio> {
  const env = deps.env ?? process.env
  const token = env.FLOW_TELEGRAM_TOKEN
  const chat = env.FLOW_TELEGRAM_CHAT
  if (!token || !chat) return 'sem_configuracao'

  const buscar = deps.fetch ?? fetch
  const controle = new AbortController()
  const prazo = setTimeout(() => controle.abort(), PRAZO_MS)
  try {
    const resposta = await buscar(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: texto, disable_web_page_preview: true }),
      signal: controle.signal,
    })
    if (!resposta.ok) {
      log.warn({ status: resposta.status }, 'Telegram recusou o aviso do plantão')
      return 'falhou'
    }
    return 'enviado'
  } catch (erro) {
    log.warn(
      { erro: erro instanceof Error ? erro.name : 'desconhecido' },
      'Falha ao chamar o Telegram',
    )
    return 'falhou'
  } finally {
    clearTimeout(prazo)
  }
}
