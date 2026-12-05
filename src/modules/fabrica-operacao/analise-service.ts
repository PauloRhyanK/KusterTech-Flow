/**
 * F4 da esteira (decisão E2): a oferta e a gravação do turno `analisar_pedido`, dentro da transação dos turnos
 * (`pegarTurno`, `receberResultadoDoTurno`). As regras puras ficam em `analise.ts`.
 */
import { Prisma } from '@prisma/client'
import { termosDaBusca } from '@/modules/conhecimento/model'
import { buscarParaDemanda } from '@/modules/conhecimento/service'
import { registrarEventoNa } from '@/modules/demandas/service'
import { comChave } from './chave-para-o-worker'
import {
  FINALIDADE_DA_ANALISE,
  MAX_FALHAS_DA_ANALISE,
  lerAnalise,
  type PacoteDaAnalise,
} from './analise'
import { avisarTetoDaFila, filaDaDemanda, type RotaNaFila, type TarefaParaWorker } from './service'
import { expiracao } from './turnos-reserva'

type Tx = Prisma.TransactionClient

const REGRAS_NO_PACOTE = 10

/** Demanda de usuário do motor v2 esperando a análise (ainda sem `analiseDoPedido`). */
const esperandoAnalise = {
  motor: 'v2',
  origem: 'USUARIO',
  encerrada: null,
  espera: 'triagem',
  analiseDoPedido: { equals: Prisma.DbNull },
} satisfies Prisma.DemandaWhereInput

/** As falhas que contam para desistir: a cota da conta acabando não é falha da análise. */
async function falhasDaAnalise(tx: Tx, demandaId: string): Promise<number> {
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: { demandaId, finalidade: FINALIDADE_DA_ANALISE, falhou: true },
    select: { resultado: true },
  })
  return turnos.filter((t) => (t.resultado as { tipo?: unknown } | null)?.tipo !== 'limite_de_uso')
    .length
}

/** Na terceira falha a demanda vai ao Decidir sem a análise (o dono decide sem recomendação). */
async function desistir(tx: Tx, demandaId: string, agora: Date): Promise<void> {
  await tx.demanda.updateMany({
    where: { id: demandaId, ...esperandoAnalise },
    data: { analiseDoPedido: { falhou: true, em: agora.toISOString() } },
  })
}

async function pacoteDaAnalise(
  tx: Tx,
  demanda: { id: string; titulo: string; descricao: string | null; projeto: string },
  agora: Date,
): Promise<PacoteDaAnalise> {
  const relato = await tx.relato.findFirst({
    where: { demandaId: demanda.id },
    orderBy: { em: 'asc' },
    // nunca o autor nem o texto cru (pode trazer nomes): a `descricao` já vem limpa (`textoSemNomes`)
    select: { anexos: true },
  })
  const anexos = Array.isArray(relato?.anexos)
    ? (relato.anexos as { caminho?: unknown }[])
        .map((a) => a?.caminho)
        .filter((c): c is string => typeof c === 'string')
    : []
  const termos = termosDaBusca(`${demanda.titulo} ${demanda.descricao ?? ''}`)
  const regras = await buscarParaDemanda(tx, demanda.id, termos, agora, REGRAS_NO_PACOTE)
  return {
    titulo: demanda.titulo,
    descricao: demanda.descricao,
    relato: relato ? { anexos } : null,
    projeto: demanda.projeto,
    regrasConhecidas: regras.map((r) => ({ titulo: r.titulo, texto: r.resumo })),
  }
}

/**
 * A demanda de usuário mais antiga esperando a análise, se este worker pode analisar agora. Um turno por vez
 * por demanda; na terceira falha, a demanda vai ao Decidir sem a análise.
 */
export async function pegarAnalise(
  tx: Tx,
  workerId: string,
  agora: Date,
  rota: () => Promise<RotaNaFila>,
): Promise<TarefaParaWorker | null> {
  const esperando = await tx.demanda.findMany({
    where: esperandoAnalise,
    orderBy: { criadaEm: 'asc' },
    take: 10,
    select: {
      id: true,
      titulo: true,
      descricao: true,
      modeloEscolhido: true,
      filaDeContas: true,
      tetosApiUsd: true,
      projeto: { select: { nome: true } },
      repositorio: { select: { nomeCompleto: true } },
    },
  })
  for (const d of esperando) {
    const turnos = await tx.turnoDePlanejamento.findMany({
      where: { demandaId: d.id, finalidade: FINALIDADE_DA_ANALISE },
      orderBy: { iniciadoEm: 'desc' },
      select: { encerradoEm: true, tentarDepoisDe: true },
    })
    if (turnos.some((t) => t.encerradoEm === null)) continue // em curso
    // a reserva vencida não passa pelo `falhar`: a conta também é feita aqui
    if ((await falhasDaAnalise(tx, d.id)) >= MAX_FALHAS_DA_ANALISE) {
      await desistir(tx, d.id, agora)
      continue
    }
    const ultimo = turnos[0]
    if (ultimo?.tentarDepoisDe && ultimo.tentarDepoisDe > agora) continue
    // a rota do crítico (Claude Sonnet; com fila na demanda, a conta sai dela)
    const fila = await filaDaDemanda(tx, d)
    const roteamento = fila
      ? (await rota())('criticar', { risco: 'medio' }, d.modeloEscolhido, fila)
      : (await rota())('criticar', { risco: 'medio' })
    if (fila && roteamento.esperaDaFila?.motivo === 'teto') {
      await avisarTetoDaFila(tx, d.id, fila, agora)
    }
    if (roteamento.rotada === null) continue
    const rotada = await comChave(roteamento.rotada)
    if (rotada === null) continue
    const pacote = await pacoteDaAnalise(
      tx,
      { id: d.id, titulo: d.titulo, descricao: d.descricao, projeto: d.projeto.nome },
      agora,
    )
    const { escolha } = rotada
    const turno = await tx.turnoDePlanejamento.create({
      data: {
        demandaId: d.id,
        finalidade: FINALIDADE_DA_ANALISE,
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
      finalidade: FINALIDADE_DA_ANALISE,
      sha: null,
      verificacao: '',
      correcao: null,
      etapaChave: 'analise',
      tipoDaEtapa: 'leitura',
      instrucoes: '',
      papel: 'analista',
      repo: d.repositorio.nomeCompleto,
      prUrl: null,
      expiraEm: expiracao(agora).toISOString(),
      analise: pacote,
      modelo: escolha.modelo,
      conta: escolha.conta,
      executor: escolha.executor,
      orcamentoUsd: rotada.orcamentoUsd ?? null,
      ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
    }
  }
  return null
}

/**
 * Grava a análise na demanda. `bug_claro` tira a triagem (o planejamento começa); `pedido` deixa a demanda na
 * triagem e ela vira item no Decidir. Demanda que saiu da triagem no meio do turno: nada a gravar (o turno
 * vale). Formato errado: false.
 */
export async function aplicarDaAnalise(
  tx: Tx,
  turno: { id: string; demandaId: string | null },
  _modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  const lida = lerAnalise(saida)
  if (lida === null || turno.demandaId === null) return false
  const gravou = await tx.demanda.updateMany({
    where: { id: turno.demandaId, ...esperandoAnalise },
    data: { analiseDoPedido: { ...lida, em: agora.toISOString() } },
  })
  if (gravou.count === 0 || lida.classe !== 'bug_claro') return true
  const r = await registrarEventoNa(tx, {
    demandaId: turno.demandaId,
    idExterno: `triagem_bug_claro:${turno.id}`,
    evento: { tipo: 'triagem_bug_claro', dados: { analise: lida.analise }, ator: 'fabrica' },
    origem: 'fabrica',
    em: agora,
  })
  if (r.resultado === 'recusado') throw new Error(`triagem_bug_claro recusado: ${r.motivo}`)
  return true
}

/** Depois de uma falha do turno: na terceira, a demanda vai ao Decidir sem a análise. */
export async function depoisDaFalhaDaAnalise(
  tx: Tx,
  turno: { demandaId: string | null },
  agora: Date,
): Promise<void> {
  if (turno.demandaId === null) return
  if ((await falhasDaAnalise(tx, turno.demandaId)) >= MAX_FALHAS_DA_ANALISE) {
    await desistir(tx, turno.demandaId, agora)
  }
}
