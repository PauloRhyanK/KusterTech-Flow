import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { mesmaOrigem } from '@/lib/mesma-origem'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { pedirParada } from '@/modules/estudio/service'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'no-store' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const resposta = (status: number, corpo: object) =>
  NextResponse.json(corpo, { status, headers: SEM_CACHE })

/** "Parar" da sessão ao vivo: o atendente interrompe o passo atual; a sessão continua aberta. */
export async function POST(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, { erro: 'Sessão necessária.' })
  if (!mesmaOrigem(request.headers)) return resposta(403, { erro: 'Origem recusada.' })
  const { id } = await contexto.params
  if (!UUID.test(id)) return resposta(404, { erro: 'Ideia não encontrada.' })
  try {
    await pedirParada(sessao.sujeito, id)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return resposta(403, { erro: 'Sem permissão.' })
    if (erro instanceof ErroDeDominio) return resposta(404, { erro: 'Ideia não encontrada.' })
    throw erro
  }
  return new Response(null, { status: 204, headers: SEM_CACHE })
}
