import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { pegarConsertoDoWorker } from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/** O worker pega o conserto de publicação aberto mais antigo; `{ conserto: null }` sem nenhum. */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await pegarConsertoDoWorker(
    request.headers.get('authorization'),
    new Date(),
  )
  return NextResponse.json(corpo, { status })
}
