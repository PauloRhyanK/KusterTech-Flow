import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import { ferramentaDaSessao, LIMITE_DA_FERRAMENTA } from '@/modules/estudio/atendente-service'

export const dynamic = 'force-dynamic'

/** Uma chamada de ferramenta do agente na sessão ao vivo, conferida e aplicada na hora. */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await ferramentaDaSessao(
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DA_FERRAMENTA),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
}
