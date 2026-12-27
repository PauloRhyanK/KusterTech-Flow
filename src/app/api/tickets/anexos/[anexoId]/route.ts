import { moduloAtivo } from '@/lib/modulos'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { abrirAnexoDoRelato } from '@/modules/relatos/anexos'
import { assinaturaVale } from '@/modules/triagem/assinatura'
import { responderErro, tokenDosTickets } from '@/modules/triagem/api'

export const dynamic = 'force-dynamic'

/** O navegador abre direto, sem token: vale a assinatura do endereço, por 5 minutos. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ anexoId: string }> },
): Promise<Response> {
  if (!moduloAtivo('triagem')) return respostaDeApiNaoEncontrada()
  const { anexoId } = await params
  const q = new URL(request.url).searchParams
  const segredo = tokenDosTickets()
  const assinatura = { expira: q.get('expira'), assinatura: q.get('assinatura') }
  if (!segredo || !assinaturaVale(anexoId, assinatura, segredo, new Date())) {
    return responderErro('nao_autorizado', 'Endereço vencido. Abra o ticket de novo.')
  }
  const arquivo = await abrirAnexoDoRelato(anexoId)
  if (!arquivo) return responderErro('nao_encontrado', 'Anexo não encontrado.')
  return new Response(arquivo.corpo, {
    status: 200,
    headers: { ...arquivo.cabecalhos, 'Referrer-Policy': 'no-referrer' },
  })
}
