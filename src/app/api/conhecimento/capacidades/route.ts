import { z } from 'zod'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { buscarConhecimento } from '@/modules/conhecimento/busca'

const filtros = z.object({
  q: z.string().trim().min(1).max(300),
  projeto: z.uuid().nullable(),
  propostas: z.literal('1').nullable(),
})

export async function GET(request: Request): Promise<Response> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('conhecimento')) return new Response(null, { status: 404 })
  const sessao = await obterSessao()
  const headers = { 'Cache-Control': 'no-store' }
  if (!sessao) return new Response(null, { status: 401, headers })
  if (!autorizar(sessao.sujeito, 'conhecimento.ler')) {
    return new Response(null, { status: 403, headers })
  }
  const params = new URL(request.url).searchParams
  const lido = filtros.safeParse({
    q: params.get('q'),
    projeto: params.get('projeto'),
    propostas: params.get('propostas'),
  })
  if (!lido.success) return Response.json({ erro: 'Filtros inválidos.' }, { status: 400, headers })
  const { itens } = await buscarConhecimento(sessao.sujeito, lido.data.q, {
    somenteCapacidades: true,
    incluirPropostas: lido.data.propostas === '1',
    ...(lido.data.projeto ? { projetoId: lido.data.projeto } : {}),
  })
  return Response.json({ itens }, { headers })
}
