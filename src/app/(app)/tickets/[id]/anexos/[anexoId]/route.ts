import { NextResponse } from 'next/server'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { moduloAtivo } from '@/lib/modulos'
import { abrirAnexoDoRelato } from '@/modules/relatos/anexos'

const resposta = (status: number, erro: string) =>
  NextResponse.json({ erro }, { status, headers: { 'Cache-Control': 'private, no-store' } })

// O anexo do relato para a página do ticket. Sessão e permissão aqui: rota de arquivo não passa pelo layout.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; anexoId: string }> },
): Promise<Response> {
  if (!moduloAtivo('tickets')) return resposta(404, 'Não encontrado.')
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, 'Sessão necessária.')
  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) return resposta(403, 'Sem permissão.')
  const arquivo = await abrirAnexoDoRelato((await params).anexoId)
  if (!arquivo) return resposta(404, 'Não encontrado.')
  return new Response(arquivo.corpo, { status: 200, headers: arquivo.cabecalhos })
}
