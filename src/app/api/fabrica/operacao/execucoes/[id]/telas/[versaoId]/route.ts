import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { telaDaExecucao } from '@/modules/fabrica-operacao/recepcao'

export const dynamic = 'force-dynamic'

/**
 * Uma tela aprovada no Estúdio para o worker da execução (E10): token `fw_`, execução aberta do próprio worker,
 * etapa de implementação e versão da demanda. O worker só grava o HTML em `.fabrica-telas/` (nunca no commit).
 */
export async function GET(
  request: Request,
  contexto: { params: Promise<{ id: string; versaoId: string }> },
): Promise<Response> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('fabrica-operacao')) return respostaDeApiNaoEncontrada()
  const { id, versaoId } = await contexto.params
  const r = await telaDaExecucao(request.headers.get('authorization'), id, versaoId, new Date())
  if (r.status !== 200 || r.html === undefined) {
    return NextResponse.json(r.corpo ?? { erro: 'Não encontrada.' }, {
      status: r.status,
      headers: { 'Cache-Control': 'no-store' },
    })
  }
  return new Response(r.html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  })
}
