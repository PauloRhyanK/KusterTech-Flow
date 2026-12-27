import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { consultarDemandaDaSessao } from '@/modules/demandas/recepcao-sessao'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('demandas')) return respostaDeApiNaoEncontrada()
  const { id } = await contexto.params
  const { status, corpo } = await consultarDemandaDaSessao(request.headers.get('authorization'), id)
  return NextResponse.json(corpo, { status })
}
