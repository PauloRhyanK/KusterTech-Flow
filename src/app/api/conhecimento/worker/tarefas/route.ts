import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { pegarTarefaDoWorker } from '@/modules/conhecimento/recepcao-do-worker'
import { lerTextoComLimite } from '@/modules/demandas/recepcao-fabrica'
import { LIMITE_DO_CORPO_DO_WORKER } from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/** O worker pega a tarefa de conhecimento mais antiga dos tipos pedidos; `{ tarefa: null }` sem nenhuma. */
export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('conhecimento')) return respostaDeApiNaoEncontrada()
  const { status, corpo } = await pegarTarefaDoWorker(
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => lerTextoComLimite(request.body, LIMITE_DO_CORPO_DO_WORKER),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
}
