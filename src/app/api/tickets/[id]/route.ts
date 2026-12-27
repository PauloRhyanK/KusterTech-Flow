import {
  baseDoFlow,
  atender,
  responder,
  responderErro,
  tokenDosTickets,
  UUID,
} from '@/modules/triagem/api'
import { obterTicketNoFio } from '@/modules/triagem/queries'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return atender(request, async () => {
    const { id } = await params
    const agora = new Date()
    const ticket = UUID.test(id)
      ? await obterTicketNoFio(id, {
          base: baseDoFlow(request),
          segredo: tokenDosTickets()!,
          agora,
        })
      : null
    if (!ticket) return responderErro('nao_encontrado', 'Ticket não encontrado.')
    return responder({ lidoEm: agora.toISOString(), ticket })
  })
}
