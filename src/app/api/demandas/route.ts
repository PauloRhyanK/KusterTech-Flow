import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { LIMITE_DO_CORPO_DA_DEMANDA } from '@/modules/demandas/contrato'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import { receberDemandaDaSessao } from '@/modules/demandas/recepcao-sessao'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('demandas')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await receberDemandaDaSessao(
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_CORPO_DA_DEMANDA),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status })
}
