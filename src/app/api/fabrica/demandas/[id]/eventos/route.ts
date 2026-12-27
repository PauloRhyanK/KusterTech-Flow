import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { LIMITE_DO_CORPO_DO_EVENTO, versaoDoContrato } from '@/modules/demandas/contrato'
import { lerTextoComLimite, receberEventoDaFabrica } from '@/modules/demandas/recepcao-fabrica'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('demandas')) return respostaDeApiNaoEncontrada()
  const { id } = await contexto.params
  const { status, corpo } = await receberEventoDaFabrica(
    request.headers.get('authorization'),
    id,
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_CORPO_DO_EVENTO),
    },
    versaoDoContrato(request.headers.get('x-fabrica-contrato')),
  )
  return NextResponse.json(corpo, { status })
}
