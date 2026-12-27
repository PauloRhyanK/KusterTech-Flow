import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import { eventosDoAtendente, LIMITE_DOS_EVENTOS } from '@/modules/estudio/atendente-service'

export const dynamic = 'force-dynamic'

/** Eventos da resposta em curso na sessão ao vivo (estado, texto, passos); responde se o dono pediu para parar. */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await eventosDoAtendente(
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DOS_EVENTOS),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
}
