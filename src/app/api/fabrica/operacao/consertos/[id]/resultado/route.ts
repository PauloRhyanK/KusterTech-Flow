import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import {
  LIMITE_DO_CORPO_DO_WORKER,
  receberConsertoDoWorker,
} from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/** O que o worker fez com o conserto de publicação (`com_pr` ou `desistiu`). */
export async function POST(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { id } = await contexto.params
  const { status, corpo } = await receberConsertoDoWorker(
    id,
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_CORPO_DO_WORKER),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status })
}
