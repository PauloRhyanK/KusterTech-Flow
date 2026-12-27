import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import {
  LIMITE_DO_CORPO_DA_RODADA,
  receberRodadaDaNoite,
  rodadasVermelhas,
} from '@/modules/fabrica-operacao/rodada-service'

export const dynamic = 'force-dynamic'

/** O worker manda o resultado da rodada da noite (a suíte inteira sobre o main de um repositório). */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await receberRodadaDaNoite(
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_CORPO_DA_RODADA),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status })
}

/** As rodadas que ficaram vermelhas: o worker roda de novo as que já receberam commit novo. */
export async function GET(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await rodadasVermelhas(request.headers.get('authorization'))
  return NextResponse.json(corpo, { status })
}
