import { z } from 'zod'
import { moduloAtivo } from '@/lib/modulos'
import { conferirVinculoDoExecutor } from '@/modules/fabrica-operacao/paperclip-service'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ demanda: string; tarefa: string }> },
) {
  if (!moduloAtivo('fabrica-operacao')) return new Response(null, { status: 404 })
  const ids = z.object({ demanda: z.uuid(), tarefa: z.uuid() }).safeParse(await params)
  if (!ids.success) return new Response(null, { status: 404 })
  const { demanda, tarefa } = ids.data
  const status = await conferirVinculoDoExecutor(
    demanda,
    tarefa,
    request.headers.get('authorization'),
  )
  return Response.json({}, { status })
}
