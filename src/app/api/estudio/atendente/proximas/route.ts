import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import { proximasDoAtendente } from '@/modules/estudio/atendente-service'
import { LIMITE_DO_CORPO_DO_WORKER } from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/** Espera longa do atendente do Estúdio: as mensagens novas das ideias na sessão ao vivo, em até 25 s. */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const authorization = request.headers.get('authorization')
  const { status, corpo } = await proximasDoAtendente(
    {
      authorization,
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_CORPO_DO_WORKER),
    },
    request.headers.get('x-fabrica-contas'),
    new Date(),
  )
  return NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
}
