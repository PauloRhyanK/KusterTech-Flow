// Entrada da API de tickets (contrato C2): token próprio, erros no formato combinado e nada em cache.
import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import { resumirErroParaLog } from '@/modules/github/model'
import { type CodigoDeErro, STATUS_DO_ERRO } from './contrato'

const TAMANHO_MINIMO_DO_TOKEN = 32
const SEM_CACHE = { 'Cache-Control': 'private, no-store' }

/** Token curto ou ausente = API fechada. */
export function tokenDosTickets(): string | null {
  const token = process.env.FLOW_TOKEN_DOS_TICKETS?.trim() ?? ''
  return token.length >= TAMANHO_MINIMO_DO_TOKEN ? token : null
}

const resumo = (t: string) => createHash('sha256').update(t).digest()

export const responder = (corpo: object, status = 200) =>
  NextResponse.json(corpo, { status, headers: SEM_CACHE })

export const responderErro = (codigo: CodigoDeErro, mensagem: string) =>
  responder({ erro: { codigo, mensagem } }, STATUS_DO_ERRO[codigo])

/** Confere o token e responde; uma falha nossa sai como 503 no formato do contrato, sem detalhe. */
export async function atender(request: Request, fazer: () => Promise<Response>): Promise<Response> {
  const recusa = recusaDaApi(request)
  if (recusa) return recusa
  try {
    return await fazer()
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'falha na API de tickets')
    return responderErro('indisponivel', 'O Flow não conseguiu responder agora.')
  }
}

/** Null quando o pedido pode seguir. */
function recusaDaApi(request: Request): Response | null {
  if (!moduloAtivo('triagem')) return respostaDeApiNaoEncontrada()
  const token = tokenDosTickets()
  if (!token) log.warn('FLOW_TOKEN_DOS_TICKETS ausente ou curto: a API de tickets está fechada')
  const recebido = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  if (!token || !timingSafeEqual(resumo(token), resumo(recebido))) {
    return responderErro('nao_autorizado', 'Token inválido.')
  }
  return null
}

/** Endereço que o navegador alcança: o público, quando configurado; senão, o do próprio pedido. */
export function baseDoFlow(request: Request): string {
  const publica = URL.parse(process.env.FLOW_URL_PUBLICA?.trim() ?? '')
  return (publica ?? new URL(request.url)).origin
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
