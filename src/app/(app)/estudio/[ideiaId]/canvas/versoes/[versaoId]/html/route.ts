import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { obterHtmlDaVersao } from '@/modules/estudio/canvas-queries'
import {
  cabecalhosDaTela,
  htmlParaOVisualizador,
  idsParaMarcar,
  marcarElementos,
  modoDoVisualizador,
} from '@/modules/estudio/visualizador'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'private, no-store' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const resposta = (status: number, erro: string) =>
  NextResponse.json({ erro }, { status, headers: SEM_CACHE })

// O HTML de uma versão de tela para o visualizador próprio (iframe sandbox). Rota não passa pelo layout:
// módulo, sessão, permissão e `podeVerIdeia` aqui. O HTML é conteúdo de fora: CSP sandbox, nonce por resposta.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ ideiaId: string; versaoId: string }> },
): Promise<Response> {
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, 'Sessão necessária.')
  const { ideiaId, versaoId } = await params
  if (!UUID.test(ideiaId) || !UUID.test(versaoId)) return resposta(404, 'Não encontrado.')
  let html: string | null
  try {
    html = await obterHtmlDaVersao(sessao.sujeito, ideiaId, versaoId)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return resposta(403, 'Sem permissão.')
    throw erro
  }
  if (html === null) return resposta(404, 'Não encontrado.')
  const busca = new URL(req.url).searchParams
  const modo = modoDoVisualizador(busca.get('modo'))
  const nonce = randomBytes(16).toString('base64')
  // o token do quadro (gerado pela página-mãe) volta em toda mensagem do script do Flow
  // comparar versões: as diferenças contornadas só com CSS (o modo `ver` não roda script)
  const marcado = modo === 'ver' ? marcarElementos(html, idsParaMarcar(busca.get('marcar'))) : html
  return new Response(htmlParaOVisualizador(marcado, modo, nonce, busca.get('t')), {
    status: 200,
    headers: cabecalhosDaTela(modo, nonce),
  })
}
