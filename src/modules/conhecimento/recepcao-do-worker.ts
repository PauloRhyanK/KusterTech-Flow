/**
 * Recepção HTTP do worker da Fábrica para o processamento das fontes (K2). O token `fw_` é a autorização,
 * como nas tarefas da Fábrica (`pegarConsertoDoWorker`); o corpo passa pelo esquema antes do serviço.
 */
import { z } from 'zod'
import { log } from '@/lib/log'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { lerCorpo } from '@/modules/fabrica-operacao/recepcao'
import { autenticarWorker } from '@/modules/fabrica-operacao/service'
import { resumirErroParaLog } from '@/modules/github/model'
import { resultadoDoWorkerSchema, TIPOS_DO_PEDIDO } from './extracao'
import {
  originalDaTarefa,
  pegarTarefaDeConhecimento,
  receberResultadoDeConhecimento,
} from './processamento'

type Saida = { status: number; corpo: object }

/** A transcrição de uma reunião longa (até 5000 fragmentos) cabe com folga. */
export const LIMITE_DO_RESULTADO = 2 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAO_AUTORIZADO = { status: 401, corpo: { erro: 'Não autorizado.' } }
const NAO_ENCONTRADA = { status: 404, corpo: { erro: 'Tarefa não encontrada.' } }
const pedidoSchema = z.strictObject({ tipos: z.array(z.enum(TIPOS_DO_PEDIDO)).min(1).max(3) })

function falhaInterna(erro: unknown, o: string): Saida {
  log.error({ erro: resumirErroParaLog(erro) }, `recepção do conhecimento falhou: ${o}`)
  return { status: 500, corpo: { erro: 'Falha interna.' } }
}

export async function pegarTarefaDoWorker(e: EntradaDaRecepcao, agora: Date): Promise<Saida> {
  try {
    if ((await autenticarWorker(e.authorization)) === null) return NAO_AUTORIZADO
    const lido = await lerCorpo(e, pedidoSchema)
    if ('erro' in lido) return lido.erro
    return {
      status: 200,
      corpo: { tarefa: await pegarTarefaDeConhecimento(lido.dados.tipos, agora) },
    }
  } catch (erro) {
    return falhaInterna(erro, 'tarefa')
  }
}

export async function entregarOriginalAoWorker(
  authorization: string | null,
  id: string,
): Promise<Saida | { status: 200; caminho: string; mime: string; tamanho: number }> {
  try {
    if ((await autenticarWorker(authorization)) === null) return NAO_AUTORIZADO
    if (!UUID.test(id)) return NAO_ENCONTRADA
    const o = await originalDaTarefa(id)
    return o ? { status: 200, ...o } : NAO_ENCONTRADA
  } catch (erro) {
    return falhaInterna(erro, 'original')
  }
}

export async function receberResultadoDoWorker(
  id: string,
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida> {
  try {
    if ((await autenticarWorker(e.authorization)) === null) return NAO_AUTORIZADO
    if (!UUID.test(id)) return NAO_ENCONTRADA
    const lido = await lerCorpo(e, resultadoDoWorkerSchema, LIMITE_DO_RESULTADO)
    if ('erro' in lido) return lido.erro
    const r = await receberResultadoDeConhecimento(id, lido.dados, agora)
    if (r === 'nao_encontrada') return NAO_ENCONTRADA
    if (r === 'invalido') return { status: 422, corpo: { erro: 'Corpo inválido.' } }
    if (r === 'obsoleto') return { status: 409, corpo: { resultado: r } }
    return { status: 200, corpo: { resultado: r } }
  } catch (erro) {
    return falhaInterna(erro, 'resultado')
  }
}
