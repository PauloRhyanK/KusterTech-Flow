import { NextResponse } from 'next/server'
import { z } from 'zod'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { mesmaOrigem } from '@/lib/mesma-origem'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { MIMES_DA_FONTE } from '@/modules/conhecimento/fontes'
import { anexarNaIdeia, IMAGEM_RECUSADA } from '@/modules/estudio/audio'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'no-store' }
const resposta = (status: number, corpo: object) =>
  NextResponse.json(corpo, { status, headers: SEM_CACHE })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const metaSchema = z.object({
  nome: z.string().trim().min(1).max(200),
  duracaoSeg: z.number().min(0).max(86_400).nullable(),
  gravadoNoEstudio: z.boolean(),
  consentimento: z.string().max(200).nullable(),
  comoMensagem: z.boolean(),
})

/**
 * Áudio ou documento de uma ideia do Estúdio (em streaming): o corpo é o arquivo; os dados vêm no cabeçalho
 * `x-material`. Mesma origem obrigatória (a sessão é por cookie).
 */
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
  let meta: z.infer<typeof metaSchema>
  try {
    meta = metaSchema.parse(JSON.parse(decodeURIComponent(request.headers.get('x-material') ?? '')))
  } catch {
    return resposta(400, { erro: 'Dados do arquivo inválidos.' })
  }
  const mime = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (mime.startsWith('image/')) return resposta(415, { erro: IMAGEM_RECUSADA })
  if (!MIMES_DA_FONTE[mime]) return resposta(415, { erro: 'Esse tipo de arquivo não é aceito.' })
  if (!request.body) return resposta(400, { erro: 'Arquivo vazio.' })
  try {
    const r = await anexarNaIdeia(sessao.sujeito, id, { ...meta, mime, stream: request.body })
    return resposta(201, r)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return resposta(403, { erro: 'Sem permissão.' })
    if (erro instanceof ErroDeDominio) return resposta(400, { erro: erro.message })
    throw erro
  }
}
