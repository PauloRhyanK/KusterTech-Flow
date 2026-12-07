// A chave de API vai ao worker só na resposta que entrega tarefa ou turno a uma conta de API. Nunca em log,
// evento, erro ou tela: quem falha aqui registra só a conta.
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import { chaveDosSegredos, decifrarSegredo } from '@/lib/segredos'
import { contextoDaChave } from './edicao-da-conta'
import type { Rotada } from './roteamento'

/** Quanto tempo um aviso de chave ilegível vale antes de repetir (o worker pergunta a cada poucos segundos). */
const REPETIR_EVENTO_MS = 10 * 60_000

type Leitura = { tipo: 'sem_chave_de_api' } | { tipo: 'espera' } | { tipo: 'chave'; chave: string }

async function registrarIlegivel(conta: string): Promise<void> {
  const desde = new Date(Date.now() - REPETIR_EVENTO_MS)
  const recente = await db.eventoOperacional.findFirst({
    where: { entidade: 'conta', entidadeId: conta, tipo: 'chave_api_ilegivel', em: { gte: desde } },
    select: { seq: true },
  })
  if (recente) return
  await db.eventoOperacional.create({
    data: {
      idExterno: randomUUID(),
      entidade: 'conta',
      entidadeId: conta,
      tipo: 'chave_api_ilegivel',
      origem: 'worker',
      dados: {},
    },
  })
}

async function ler(conta: string): Promise<Leitura> {
  const linha = await db.contaDeExecucao.findUnique({
    where: { chave: conta },
    select: { tipo: true, ligada: true, chaveApiCifrada: true },
  })
  if (!linha || linha.tipo !== 'api') return { tipo: 'sem_chave_de_api' }
  if (!linha.ligada || linha.chaveApiCifrada === null) return { tipo: 'espera' }
  try {
    const segredos = chaveDosSegredos()
    if (segredos === null) throw new Error('sem chave dos segredos')
    return {
      tipo: 'chave',
      chave: decifrarSegredo(linha.chaveApiCifrada, contextoDaChave(conta), segredos),
    }
  } catch {
    await registrarIlegivel(conta)
    return { tipo: 'espera' }
  }
}

/** A chave aberta da conta de API ligada, ou null (conta que não é de API, desligada, sem chave ou ilegível). */
export async function chaveParaOWorker(conta: string): Promise<string | null> {
  const l = await ler(conta)
  return l.tipo === 'chave' ? l.chave : null
}

/**
 * O campo `chaveApi` da resposta ao worker: `{}` quando a conta não é de API (nada muda), `{ chaveApi }` quando é
 * e a chave abre, e `null` quando é de API e a chave não está disponível: a tarefa não sai e espera.
 */
export async function chaveDaResposta(conta: string | null): Promise<{ chaveApi?: string } | null> {
  if (conta === null) return {}
  const l = await ler(conta)
  if (l.tipo === 'sem_chave_de_api') return {}
  return l.tipo === 'chave' ? { chaveApi: l.chave } : null
}

export type RotadaComChave = Rotada & { chaveApi?: string }

/** A escolha de conta com a chave dentro, só quando a conta é de API; null se a chave não abre (a tarefa espera). */
export async function comChave(rotada: Rotada): Promise<RotadaComChave | null> {
  const c = await chaveDaResposta(rotada.escolha.conta)
  return c === null ? null : { ...rotada, ...c }
}
