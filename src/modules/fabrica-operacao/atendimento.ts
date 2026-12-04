/**
 * O turno `atender` (D8 da spec das travas claras): o atendente de IA responde ao dono na conversa de uma demanda
 * do motor v2 no Decidir. A oferta e a gravação rodam dentro da transação dos turnos (`pegarTurno`,
 * `receberResultadoDoTurno`); as regras puras ficam em `decidir/atendente-v2.ts`.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import {
  MAX_FALHAS_DO_ATENDENTE,
  lerMotivoDoAtendimento,
  lerRespostaDoAtendente,
  motivoDoAtendimento,
  pacoteDoAtendimento,
} from '@/modules/decidir/atendente-v2'
import { respostasDoItem } from '@/modules/decidir/model'
import { localizarItem } from '@/modules/decidir/queries'
import { jsonCanonico } from '@/modules/demandas/transicoes'
import { comChave } from './chave-para-o-worker'
import { avisarTetoDaFila, filaDaDemanda, type RotaNaFila, type TarefaParaWorker } from './service'
import { expiracao } from './turnos-reserva'

type Tx = Prisma.TransactionClient

export const FINALIDADE_DO_ATENDIMENTO = 'atender'

const FALHOU =
  'O atendente da Fábrica não conseguiu responder agora. Use os botões do cartão ou escreva de novo.'

/**
 * A conversa mais antiga de demanda v2 esperando o atendente, se este worker pode atender agora. Um turno por
 * mensagem do dono; na terceira falha da mesma mensagem, o Flow avisa na conversa e encerra a espera.
 */
export async function pegarAtendimento(
  tx: Tx,
  workerId: string,
  agora: Date,
  rota: () => Promise<RotaNaFila>,
): Promise<TarefaParaWorker | null> {
  const esperando = await tx.conversa.findMany({
    where: {
      encerradaEm: null,
      aguardaAgenteDesde: { not: null },
      responderA: { not: null },
      demanda: { motor: 'v2', encerrada: null },
    },
    orderBy: [{ aguardaAgenteDesde: 'asc' }, { criadaEm: 'asc' }],
    select: { id: true, chave: true, responderA: true, demandaId: true },
    take: 20,
  })
  for (const c of esperando) {
    const motivo = motivoDoAtendimento(c.id, c.responderA!)
    const anteriores = await tx.turnoDePlanejamento.findMany({
      where: { finalidade: FINALIDADE_DO_ATENDIMENTO, motivo },
      orderBy: { iniciadoEm: 'desc' },
      select: { encerradoEm: true, falhou: true, tentarDepoisDe: true },
    })
    if (anteriores.some((t) => t.encerradoEm === null || !t.falhou)) continue // em curso ou respondida
    if (anteriores.length >= MAX_FALHAS_DO_ATENDENTE) {
      await desistir(tx, c.id, c.responderA!, agora)
      continue
    }
    const ultimo = anteriores[0]
    if (ultimo?.tentarDepoisDe && ultimo.tentarDepoisDe > agora) continue
    const l = await localizarItem(c.chave, agora)
    if (!l || c.demandaId === null) continue
    const demanda = await tx.demanda.findUniqueOrThrow({
      where: { id: c.demandaId },
      select: { id: true, modeloEscolhido: true, filaDeContas: true, tetosApiUsd: true },
    })
    // a rota do crítico (Claude Sonnet; com fila na demanda, a conta sai dela)
    const fila = await filaDaDemanda(tx, demanda)
    const roteamento = fila
      ? (await rota())('criticar', { risco: 'medio' }, demanda.modeloEscolhido, fila)
      : (await rota())('criticar', { risco: 'medio' })
    if (fila && roteamento.esperaDaFila?.motivo === 'teto') {
      await avisarTetoDaFila(tx, demanda.id, fila, agora)
    }
    if (roteamento.rotada === null) continue
    const rotada = await comChave(roteamento.rotada)
    if (rotada === null) continue
    const mensagens = await tx.mensagem.findMany({
      where: { conversaId: c.id },
      orderBy: { seq: 'desc' },
      take: 30,
      select: { autor: true, texto: true },
    })
    const pacote = pacoteDoAtendimento(l.item, mensagens.reverse())
    const { escolha } = rotada
    const turno = await tx.turnoDePlanejamento.create({
      data: {
        demandaId: demanda.id,
        finalidade: FINALIDADE_DO_ATENDIMENTO,
        motivo,
        modelo: escolha.modelo,
        conta: escolha.conta,
        contaPrevista: rotada.contaPrevista,
        workerId,
        reservaExpiraEm: expiracao(agora),
        iniciadoEm: agora,
      },
      select: { id: true },
    })
    return {
      execucaoId: turno.id,
      etapaId: turno.id,
      geracao: 1,
      tipo: 'executar',
      finalidade: 'atender',
      sha: null,
      verificacao: '',
      correcao: null,
      etapaChave: 'atendimento',
      tipoDaEtapa: 'leitura',
      instrucoes: '',
      papel: 'atendente',
      repo: l.item.repositorio,
      prUrl: null,
      expiraEm: expiracao(agora).toISOString(),
      atendimento: pacote,
      modelo: escolha.modelo,
      conta: escolha.conta,
      executor: escolha.executor,
      orcamentoUsd: rotada.orcamentoUsd ?? null,
      ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
    }
  }
  return null
}

/** Grava a mensagem na conversa e encerra a espera só se o dono não escreveu de novo. */
async function escrever(
  tx: Tx,
  conversaId: string,
  responderA: string,
  autor: 'AGENTE' | 'FLOW',
  texto: string,
  respostasRapidas: string[],
  agora: Date,
): Promise<void> {
  const id = randomUUID()
  await tx.mensagem.create({
    data: {
      id,
      conversaId,
      autor,
      texto,
      respostasRapidas,
      emRespostaA: responderA,
      impressao: jsonCanonico({ id, emRespostaA: responderA, texto, respostasRapidas }),
      criadaEm: agora,
    },
  })
  await tx.conversa.updateMany({
    where: { id: conversaId, responderA },
    data: { aguardaAgenteDesde: null, responderA: null },
  })
}

async function desistir(tx: Tx, conversaId: string, responderA: string, agora: Date) {
  await escrever(tx, conversaId, responderA, 'FLOW', FALHOU, [], agora)
}

/**
 * A resposta do agente vira a mensagem do atendente; a ação sugerida (só uma das ações do item) vira o botão
 * da mensagem. O item já resolvido ou a conversa encerrada: nada a escrever (o turno vale). Formato errado: false.
 */
export async function aplicarDoAtendente(
  tx: Tx,
  turno: { motivo: string | null },
  _modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  const alvo = lerMotivoDoAtendimento(turno.motivo)
  if (!alvo) return false
  const conversa = await tx.conversa.findUnique({
    where: { id: alvo.conversaId },
    select: { chave: true, encerradaEm: true },
  })
  const l = conversa && !conversa.encerradaEm ? await localizarItem(conversa.chave, agora) : null
  const acoes = l ? respostasDoItem(l.item) : []
  const lida = lerRespostaDoAtendente(saida, acoes)
  if (lida === null) return false
  if (!l) return true
  await escrever(
    tx,
    alvo.conversaId,
    alvo.responderA,
    'AGENTE',
    lida.mensagem,
    lida.acao ? [lida.acao.rotulo] : [],
    agora,
  )
  return true
}

/** Depois de uma falha do turno: na terceira da mesma mensagem, o Flow avisa e encerra a espera. */
export async function depoisDaFalhaDoAtendimento(
  tx: Tx,
  turno: { motivo: string | null },
  agora: Date,
): Promise<void> {
  const alvo = lerMotivoDoAtendimento(turno.motivo)
  if (!alvo) return
  const falhas = await tx.turnoDePlanejamento.count({
    where: { finalidade: FINALIDADE_DO_ATENDIMENTO, motivo: turno.motivo, falhou: true },
  })
  if (falhas >= MAX_FALHAS_DO_ATENDENTE) await desistir(tx, alvo.conversaId, alvo.responderA, agora)
}
