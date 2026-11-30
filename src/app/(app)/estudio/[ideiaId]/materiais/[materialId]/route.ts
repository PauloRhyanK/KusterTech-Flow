import { NextResponse } from 'next/server'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { cabecalhosDoDiagrama } from '@/modules/estudio/desenhos'
import { obterDiagrama } from '@/modules/estudio/desenhos-queries'

const SEM_CACHE = { 'Cache-Control': 'private, no-store' }
const resposta = (status: number, erro: string) =>
  NextResponse.json({ erro }, { status, headers: SEM_CACHE })

// O diagrama da conversa (Archify) para abrir numa aba: origem opaca, sem rede (E9). Sessão, permissão e
// podeVerIdeia aqui: rota de arquivo não passa pelo layout.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ ideiaId: string; materialId: string }> },
): Promise<Response> {
  if (!moduloAtivo('estudio')) return resposta(404, 'Não encontrado.')
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, 'Sessão necessária.')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return resposta(403, 'Sem permissão.')
  const { ideiaId, materialId } = await params
  const html = await obterDiagrama(sessao.sujeito, ideiaId, materialId)
  if (html === null) return resposta(404, 'Não encontrado.')
  return new Response(html, { status: 200, headers: cabecalhosDoDiagrama() })
}
