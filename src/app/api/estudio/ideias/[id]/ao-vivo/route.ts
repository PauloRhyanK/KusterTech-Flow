import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { respostaAoVivoDaIdeia, type AoVivoNaTela } from '@/modules/estudio/queries'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'no-store' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INTERVALO_MS = 1_000
const PING_MS = 15_000
/** O fluxo fecha sozinho; o `EventSource` do navegador reconecta e recebe o estado inteiro de novo. */
const DURACAO_MS = 5 * 60_000

const resposta = (status: number, corpo: object) =>
  NextResponse.json(corpo, { status, headers: SEM_CACHE })
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const evento = (a: AoVivoNaTela) => `event: ao-vivo\ndata: ${JSON.stringify(a)}\n\n`
/** O que faz a tela mudar: a versão (e a troca de resposta), o "sem sinal", o atendente e o interruptor. */
const chave = (a: AoVivoNaTela) =>
  JSON.stringify([
    a.versao,
    a.resposta?.iniciadaEm ?? null,
    a.resposta?.semSinal ?? null,
    a.atendenteNoAr,
    a.ligada,
  ])

/**
 * Andamento ao vivo da conversa (SSE): o estado inicial e, a cada 1 s, o novo quando ele muda; `: ping` a cada
 * 15 s. Autoriza como a página (sessão e acesso à ideia) e para de consultar quando o navegador desconecta.
 */
export async function GET(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, { erro: 'Sessão necessária.' })
  const { id } = await contexto.params
  if (!UUID.test(id)) return resposta(404, { erro: 'Ideia não encontrada.' })
  const sujeito = sessao.sujeito
  let inicial: AoVivoNaTela | null
  try {
    inicial = await respostaAoVivoDaIdeia(sujeito, id)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return resposta(403, { erro: 'Sem permissão.' })
    throw erro
  }
  if (inicial === null) return resposta(404, { erro: 'Ideia não encontrada.' })
  const primeiro = inicial

  const codificar = new TextEncoder()
  const sinal = request.signal
  let parado = false
  const corpo = new ReadableStream<Uint8Array>({
    start(controller) {
      const mandar = (texto: string) => {
        if (!parado) controller.enqueue(codificar.encode(texto))
      }
      const fechar = () => {
        if (parado) return
        parado = true
        try {
          controller.close()
        } catch {
          // já fechado pelo leitor
        }
      }
      if (sinal.aborted) return fechar()
      sinal.addEventListener('abort', fechar, { once: true })
      mandar(evento(primeiro))
      let ultima = chave(primeiro)
      const inicio = Date.now()
      let ultimoPing = inicio
      void (async () => {
        while (!parado) {
          await esperar(INTERVALO_MS)
          if (parado) break
          if (Date.now() - inicio >= DURACAO_MS) break
          try {
            const atual = await respostaAoVivoDaIdeia(sujeito, id)
            if (atual === null) break
            const k = chave(atual)
            if (k !== ultima) {
              ultima = k
              mandar(evento(atual))
            }
          } catch {
            break
          }
          if (Date.now() - ultimoPing >= PING_MS) {
            ultimoPing = Date.now()
            mandar(': ping\n\n')
          }
        }
        fechar()
      })()
    },
    cancel() {
      parado = true
    },
  })
  return new Response(corpo, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  })
}
