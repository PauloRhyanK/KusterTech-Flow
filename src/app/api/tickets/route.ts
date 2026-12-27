import { ESTADOS_NO_FIO } from '@/modules/triagem/contrato'
import { atender, responder, responderErro, UUID } from '@/modules/triagem/api'
import { lerCursor } from '@/modules/triagem/model'
import { listarTickets } from '@/modules/triagem/queries'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  return atender(request, async () => {
    const q = new URL(request.url).searchParams
    const [pedido, projeto, cursor] = [q.get('estado'), q.get('projeto'), q.get('cursor')]
    const estado = ESTADOS_NO_FIO.find((e) => e === pedido) ?? null
    if (pedido && !estado) return responderErro('pedido_invalido', 'Estado inválido.')
    if (projeto && !UUID.test(projeto)) return responderErro('pedido_invalido', 'Projeto inválido.')
    const depoisDe = cursor ? lerCursor(cursor) : null
    if (cursor && !depoisDe) return responderErro('pedido_invalido', 'Cursor inválido.')
    const lidoEm = new Date().toISOString()
    return responder({
      lidoEm,
      ...(await listarTickets({ estado, projeto: projeto || null, depoisDe })),
    })
  })
}
