import { NextResponse } from 'next/server'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { obterDiagrama } from '@/modules/estudio/canvas-queries'
import { cabecalhosDoDiagrama, semMetaHttpEquiv } from '@/modules/estudio/visualizador'

const SEM_CACHE = { 'Cache-Control': 'private, no-store' }
const resposta = (status: number, erro: string) =>
  NextResponse.json({ erro }, { status, headers: SEM_CACHE })

// O HTML do diagrama da conversa (Archify) para o iframe da página do material: origem opaca, sem rede, só
// embutido pelo Flow (E9). Sessão, permissão e podeVerIdeia aqui: rota de arquivo não passa pelo layout.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ ideiaId: string; materialId: string }> },
): Promise<Response> {
  if (!moduloAtivo('estudio')) return resposta(404, 'Não encontrado.')
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, 'Sessão necessária.')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return resposta(403, 'Sem permissão.')
  const { ideiaId, materialId } = await params
  const diagrama = await obterDiagrama(sessao.sujeito, ideiaId, materialId)
  if (diagrama === null) return resposta(404, 'Não encontrado.')
  // como nas telas: nenhuma `<meta http-equiv>` (refresh, CSP, cookie) sai do Flow
  return new Response(semMetaHttpEquiv(diagrama.html), {
    status: 200,
    headers: cabecalhosDoDiagrama(),
  })
}
