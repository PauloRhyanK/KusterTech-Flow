import { NextResponse } from 'next/server'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { receberRetratoDaFabrica } from '@/modules/fabrica/recepcao'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<NextResponse> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  const { status, corpo } = await receberRetratoDaFabrica(
    {
      authorization: request.headers.get('authorization'),
      contentType: request.headers.get('content-type'),
      contentLength: request.headers.get('content-length'),
      corpo: () => request.text(),
    },
    new Date(),
  )
  return NextResponse.json(corpo, { status })
}
