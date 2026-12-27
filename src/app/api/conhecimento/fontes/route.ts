import { NextResponse } from 'next/server'
import { z } from 'zod'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { mesmaOrigem } from '@/lib/mesma-origem'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import { adicionarFonte, MIMES_DA_FONTE } from '@/modules/conhecimento/fontes'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'no-store' }
const resposta = (status: number, corpo: object) =>
  NextResponse.json(corpo, { status, headers: SEM_CACHE })

const metaSchema = z.object({
  titulo: z.string().trim().min(1).max(200),
  projetoId: z.uuid(),
  dataDoDocumento: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  classificacao: z.enum(['interna', 'confidencial', 'restrita']),
  consentimento: z.string().max(200).nullable().optional(),
})

/**
 * Envio de arquivo de fonte (até 200 MB, em streaming): o corpo é o arquivo; os dados vêm no cabeçalho
 * `x-fonte`. Mesma origem obrigatória (a sessão é por cookie).
 */
export async function POST(request: Request): Promise<Response> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('conhecimento')) return respostaDeApiNaoEncontrada()
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, { erro: 'Sessão necessária.' })
  if (!mesmaOrigem(request.headers)) return resposta(403, { erro: 'Origem recusada.' })
  let meta: z.infer<typeof metaSchema>
  try {
    meta = metaSchema.parse(JSON.parse(decodeURIComponent(request.headers.get('x-fonte') ?? '')))
  } catch {
    return resposta(400, { erro: 'Dados da fonte inválidos.' })
  }
  const mime = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  const genero = MIMES_DA_FONTE[mime]
  if (!genero) return resposta(415, { erro: 'Esse tipo de arquivo não é aceito como fonte.' })
  if (!request.body) return resposta(400, { erro: 'Arquivo vazio.' })
  try {
    const r = await adicionarFonte(sessao.sujeito, {
      titulo: meta.titulo,
      tipo: genero === 'texto' ? 'documento' : genero,
      projetoId: meta.projetoId,
      classificacao: meta.classificacao,
      dataDoDocumento: meta.dataDoDocumento ? new Date(`${meta.dataDoDocumento}T12:00:00Z`) : null,
      consentimento: meta.consentimento ?? null,
      arquivo: { nome: meta.titulo, mime, stream: request.body },
    })
    return resposta(201, r)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return resposta(403, { erro: 'Sem permissão.' })
    if (erro instanceof ErroDeDominio) return resposta(400, { erro: erro.message })
    throw erro
  }
}
