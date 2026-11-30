import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { moduloAtivo } from '@/lib/modulos'
import { intervaloPedido } from '@/modules/conhecimento/model'
import { originalParaOuvir } from '@/modules/conhecimento/reunioes'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRIVADO = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }

/**
 * O áudio original de uma reunião, para ouvir o trecho citado (K2). Aceita `Range` (o navegador pula direto
 * para o minuto). Só quem lê a fonte; a recusa não diz se a reunião existe.
 */
export async function GET(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!moduloAtivo('conhecimento')) return respostaDeApiNaoEncontrada()
  const sessao = await obterSessao()
  if (!sessao) return NextResponse.json({ erro: 'Sessão necessária.' }, { status: 401 })
  const { id } = await contexto.params
  if (!UUID.test(id)) return NextResponse.json({ erro: 'Não encontrado.' }, { status: 404 })
  let original: Awaited<ReturnType<typeof originalParaOuvir>>
  try {
    original = await originalParaOuvir(sessao.sujeito, id)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) {
      return NextResponse.json({ erro: 'Não encontrado.' }, { status: 404 })
    }
    if (erro instanceof ErroDeDominio) {
      return NextResponse.json({ erro: erro.message }, { status: 410 })
    }
    throw erro
  }
  if (original.tamanho <= 0) {
    return NextResponse.json({ erro: 'O áudio desta reunião está vazio.' }, { status: 410 })
  }
  const intervalo = intervaloPedido(request.headers.get('range'), original.tamanho)
  if (intervalo === null) {
    return new Response(null, {
      status: 416,
      headers: { ...PRIVADO, 'Content-Range': `bytes */${original.tamanho}` },
    })
  }
  const { inicio, fim, parcial } = intervalo
  const corpo = Readable.toWeb(
    createReadStream(original.caminho, { start: inicio, end: fim }),
  ) as ReadableStream<Uint8Array>
  return new Response(corpo, {
    status: parcial ? 206 : 200,
    headers: {
      ...PRIVADO,
      'Content-Type': original.mime,
      'Content-Length': String(fim - inicio + 1),
      'Accept-Ranges': 'bytes',
      ...(parcial ? { 'Content-Range': `bytes ${inicio}-${fim}/${original.tamanho}` } : {}),
    },
  })
}
