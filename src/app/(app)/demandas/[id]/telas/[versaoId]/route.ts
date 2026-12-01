import { NextResponse } from 'next/server'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { obterTelaDaDemandaParaExibir } from '@/modules/demandas/queries'
import { cabecalhosDaTela, htmlParaOVisualizador } from '@/modules/estudio/visualizador'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'private, no-store' }
const resposta = (status: number, erro: string) =>
  NextResponse.json({ erro }, { status, headers: SEM_CACHE })

// Uma tela do Estúdio que a demanda leva (E10), para o quadro da página. Rota não passa pelo layout: sessão
// e permissão aqui; só versão em `telasAprovadas` desta demanda. O HTML é conteúdo de fora: CSP sandbox sem
// scripts (o modo `ver` do visualizador) e sem `<meta http-equiv>`.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; versaoId: string }> },
): Promise<Response> {
  if (!moduloAtivo('demandas')) return resposta(404, 'Não encontrado.')
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, 'Sessão necessária.')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return resposta(403, 'Sem permissão.')
  const { id, versaoId } = await params
  const html = await obterTelaDaDemandaParaExibir(sessao.sujeito, id, versaoId)
  if (html === null) return resposta(404, 'Não encontrado.')
  return new Response(htmlParaOVisualizador(html, 'ver', ''), {
    status: 200,
    headers: cabecalhosDaTela('ver', ''),
  })
}
