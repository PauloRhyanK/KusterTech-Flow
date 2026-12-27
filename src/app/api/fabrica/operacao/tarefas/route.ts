import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/** O worker pede uma tarefa; `{ tarefa: null }` quando não há trabalho. */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await pedirTarefa(
    request.headers.get('authorization'),
    new Date(),
    request.headers.get('x-fabrica-capacidades'),
    request.headers.get('x-fabrica-toolkit'),
    request.headers.get('x-fabrica-contas'),
    request.headers.get('x-fabrica-isolamento'),
    request.headers.get('x-fabrica-login-vencido'),
  )
  return NextResponse.json(corpo, { status })
}
