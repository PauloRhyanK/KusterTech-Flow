import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import {
  LIMITE_DO_RESULTADO,
  receberResultadoDoWorker,
} from '@/modules/conhecimento/recepcao-do-worker'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'

export const dynamic = 'force-dynamic'

/** Transcrição, extração ou falha da tarefa de conhecimento. */
export async function POST(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('conhecimento')) return respostaDeApiNaoEncontrada()
  const { id } = await contexto.params
  const { status, corpo } = await receberResultadoDoWorker(
    id,
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_RESULTADO),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
}
