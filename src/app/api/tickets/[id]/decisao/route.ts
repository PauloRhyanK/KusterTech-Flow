import {
  baseDoFlow,
  atender,
  responder,
  responderErro,
  tokenDosTickets,
  UUID,
} from '@/modules/triagem/api'
import { decisaoSchema } from '@/modules/triagem/contrato'
import { obterTicketNoFio } from '@/modules/triagem/queries'
import { decidirTriagem } from '@/modules/triagem/service'

export const dynamic = 'force-dynamic'

const LIMITE_DO_CORPO = 16 * 1024

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return atender(request, async () => {
    const { id } = await params
    if (!UUID.test(id)) return responderErro('nao_encontrado', 'Ticket não encontrado.')

    let corpo: unknown
    try {
      const texto = await request.text()
      if (texto.length > LIMITE_DO_CORPO) throw new Error('corpo grande demais')
      corpo = JSON.parse(texto)
    } catch {
      return responderErro('pedido_invalido', 'JSON inválido.')
    }
    const decisao = decisaoSchema.safeParse(corpo)
    if (!decisao.success) {
      const campo = decisao.error.issues[0]?.path.join('.') || 'corpo'
      return responderErro('pedido_invalido', `Pedido inválido: ${campo}.`)
    }
    const agora = new Date()
    const r = await decidirTriagem(id, decisao.data, agora)
    if (!r.ok) return responderErro(r.codigo, r.mensagem)
    const ticket = await obterTicketNoFio(id, {
      base: baseDoFlow(request),
      segredo: tokenDosTickets()!,
      agora,
    })
    return responder({ lidoEm: agora.toISOString(), ticket })
  })
}
