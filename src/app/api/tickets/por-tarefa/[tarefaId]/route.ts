import { atender, responder, responderErro, UUID } from '@/modules/triagem/api'
import { ticketsDaTarefa } from '@/modules/triagem/queries'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ tarefaId: string }> },
): Promise<Response> {
  return atender(request, async () => {
    const { tarefaId } = await params
    if (!UUID.test(tarefaId)) return responderErro('pedido_invalido', 'Tarefa inválida.')
    const lidoEm = new Date().toISOString()
    return responder({ lidoEm, tickets: await ticketsDaTarefa(tarefaId) })
  })
}
