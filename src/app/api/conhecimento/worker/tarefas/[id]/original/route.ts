import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { entregarOriginalAoWorker } from '@/modules/conhecimento/recepcao-do-worker'

export const dynamic = 'force-dynamic'

/** O original da gravação, em streaming, só para o worker com a transcrição em curso. */
export async function GET(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('conhecimento')) return respostaDeApiNaoEncontrada()
  const { id } = await contexto.params
  const r = await entregarOriginalAoWorker(request.headers.get('authorization'), id)
  if (!('caminho' in r)) return NextResponse.json(r.corpo, { status: r.status })
  const corpo = Readable.toWeb(createReadStream(r.caminho)) as ReadableStream<Uint8Array>
  return new Response(corpo, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(r.tamanho),
      'Cache-Control': 'no-store',
    },
  })
}
