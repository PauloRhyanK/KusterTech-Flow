import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { receberCapturaDoTeste } from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/** O worker manda cada captura do teste no navegador (PNG), em fluxo, antes do resultado do turno. */
export async function POST(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { id } = await contexto.params
  const { status, corpo } = await receberCapturaDoTeste(
    request.headers.get('authorization'),
    id,
    new URL(request.url).searchParams,
    request.headers,
    request.body,
  )
  return NextResponse.json(corpo, { status })
}
