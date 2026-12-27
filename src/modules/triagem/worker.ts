// Tarefas do worker da triagem (D102, contrato C3): criar no painel a tarefa de cada ticket `a_criar` e ler de volta o
// status das ligadas. No máximo uma tarefa por ticket: corpo congelado antes do primeiro envio e chave permanente.
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { resumirErroParaLog } from '@/modules/github/model'
import type { SinalDoFio } from '@/modules/relatos/contrato'
import type { SugestaoDeTriagem } from './contrato'
import { pedidoDaTarefa, proximoEnvio, STATUS_ENCERRADOS, textoDaTarefa } from './model'
import {
  clienteDoPainel,
  type ClienteDoPainel,
  lerConfiguracaoDoPainel,
  type ResultadoDaCriacao,
} from './painel'
import { comATriagem, encaminharPendentes, mudarTriagem, TALVEZ_EXISTA } from './service'

const ENVIOS_POR_CICLO = 20
const LEITURAS_POR_CICLO = 40
const MIN = 60_000
/** Com as esperas de 1, 2, 4 e 8 min, dá uns 15 min para uma recusa passageira se resolver sozinha. */
const RECUSAS_ATE_A_REVISAO = 5
const RELER_ABERTA_MS = MIN
const RELER_ENCERRADA_MS = 15 * MIN

export interface DependenciasDaTriagem {
  env?: Readonly<Record<string, string | undefined>>
  cliente?: ClienteDoPainel
}

function obterPainel(
  d: DependenciasDaTriagem,
  tarefa: string,
): { cliente: ClienteDoPainel; urlDoFlow: string } | null {
  const lida = lerConfiguracaoDoPainel(d.env ?? process.env)
  if (!lida.ok) {
    log.warn({ tarefa, faltam: lida.faltam }, 'painel não configurado; tickets esperam')
    return null
  }
  return { cliente: d.cliente ?? clienteDoPainel(lida.config), urlDoFlow: lida.config.urlDoFlow }
}

type Preparado = { pedido: string; eraIncerto: boolean }

/** Congela o corpo (só na primeira vez) e marca o envio como incerto antes de sair: uma queda daqui em diante repete. */
async function preparar(
  relatoId: string,
  urlDoFlow: string,
  agora: Date,
): Promise<Preparado | null> {
  return comATriagem(relatoId, async (tx, t) => {
    if (t.estado !== 'A_CRIAR') return null
    // Só o pedido que pode ter chegado lá precisa repetir igual; os outros usam o projeto e o texto de agora.
    let pedido = t.pedidoIncerto ? t.pedido : null
    if (!pedido) {
      const { sistema, ...r } = await tx.relato.findUniqueOrThrow({
        where: { id: relatoId },
        include: { sistema: { select: { nome: true, projetoPaperclipId: true } } },
      })
      if (!sistema.projetoPaperclipId) {
        const detalhe = 'O sistema não está ligado a um projeto do painel.'
        await mudarTriagem(
          tx,
          relatoId,
          { estado: 'REVISAO', motivo: detalhe },
          { acao: 'revisao', detalhe, autor: null },
          agora,
        )
        return null
      }
      const sugestao = t.sugestao as SugestaoDeTriagem | null
      pedido = pedidoDaTarefa(
        relatoId,
        sistema.projetoPaperclipId,
        textoDaTarefa(
          { ...r, sinais: r.sinais as unknown as SinalDoFio[], sistemaNome: sistema.nome },
          { urlDoFlow, tarefaAnterior: sugestao?.tarefaId ?? null },
        ),
      )
    }
    await tx.triagemDoRelato.update({
      where: { relatoId },
      data: { pedido, pedidoIncerto: true },
    })
    return { pedido, eraIncerto: t.pedidoIncerto }
  })
}

const REMOVIDA =
  'A tarefa deste ticket foi removida no painel. Crie outra lá, se for o caso, e ligue o ticket a ela.'

/**
 * O ticket segue tentando sozinho, então o histórico ganha um evento só por pedido: o primeiro sem resposta. Não soma
 * versão, porque nada mudou para quem decide.
 */
async function registrarSemResposta(
  tx: Prisma.TransactionClient,
  relatoId: string,
  motivo: string,
  agora: Date,
): Promise<void> {
  const acao = 'sem-resposta'
  const inicio = await tx.eventoDaTriagem.findFirst({
    where: { relatoId, acao: { not: acao } },
    orderBy: { em: 'desc' },
    select: { em: true },
  })
  const jaTem = await tx.eventoDaTriagem.count({
    where: { relatoId, acao, ...(inicio ? { em: { gte: inicio.em } } : {}) },
  })
  if (jaTem > 0) return
  await tx.eventoDaTriagem.create({
    data: {
      relatoId,
      em: agora,
      acao,
      detalhe: `${motivo} O Flow continua tentando, sempre com o mesmo pedido.`,
    },
  })
}

async function gravarResultado(
  relatoId: string,
  p: Preparado,
  r: ResultadoDaCriacao,
  agora: Date,
): Promise<void> {
  await comATriagem(relatoId, async (tx, t) => {
    const revisar = (detalhe: string, dados: Prisma.TriagemDoRelatoUncheckedUpdateInput = {}) =>
      mudarTriagem(
        tx,
        relatoId,
        { ...dados, estado: 'REVISAO', tarefaId: null, motivo: detalhe },
        { acao: 'revisao', detalhe, autor: null },
        agora,
      )
    // Outro ciclo já resolveu este ticket: `a_criar` não aceita decisão de ninguém no meio.
    if (t.estado !== 'A_CRIAR') return
    if (r.tipo === 'criada') {
      if (t.tarefaCriadaRemovida && t.tarefaCriadaId === r.tarefaId) return revisar(REMOVIDA)
      await mudarTriagem(
        tx,
        relatoId,
        {
          tarefaCriadaId: r.tarefaId,
          ultimoErro: null,
          proximaTentativaEm: null,
          tarefaCriadaRemovida: false,
          estado: 'VINCULADO',
          tarefaId: r.tarefaId,
          // Só a leitura do ciclo diz o status: até lá, ninguém é avisado de nada.
          tarefaStatus: null,
          statusLidoEm: null,
          leituraTentadaEm: null,
          motivo: null,
        },
        { acao: 'tarefa-criada', detalhe: r.tarefaId, autor: null },
        agora,
      )
      return
    }
    const definitivo =
      r.tipo === 'recusada' || r.tipo === 'sem-acesso' || (r.tipo === 'tentar' && !r.incerto)
    // Recusado, repetir o mesmo corpo não adianta: ele é refeito. Se um envio anterior tiver criado a tarefa, a chave
    // é a mesma e o painel responde com ela ou com conflito, nunca com uma segunda.
    const incerteza = {
      pedidoIncerto: definitivo ? p.eraIncerto : true,
      ...(r.tipo === 'recusada' ? { pedido: null } : {}),
    }
    if (r.tipo === 'conflito') {
      return revisar('O painel já tem um pedido diferente para este ticket. Confira lá antes.')
    }
    if (r.tipo === 'recusada') return revisar(r.motivo, incerteza)
    const recusas = t.recusas + (r.tipo === 'sem-acesso' ? 1 : 0)
    if (r.tipo === 'sem-acesso' && recusas >= RECUSAS_ATE_A_REVISAO) {
      // O pedido que pode ter chegado lá continua congelado: mandar criar de novo repete o mesmo corpo e a mesma chave.
      const detalhe = [
        r.motivo,
        'Confira a chave do painel e mande criar de novo.',
        p.eraIncerto && !t.tarefaCriadaId && TALVEZ_EXISTA,
      ]
      return revisar(detalhe.filter(Boolean).join(' '), {
        ...incerteza,
        recusas,
        ultimoErro: r.motivo,
      })
    }
    if (r.tipo === 'tentar' && r.incerto) {
      await registrarSemResposta(tx, relatoId, r.motivo, agora)
    }
    await tx.triagemDoRelato.update({
      where: { relatoId },
      data: {
        ...incerteza,
        recusas,
        tentativas: { increment: 1 },
        proximaTentativaEm: proximoEnvio(t.tentativas, agora),
        ultimoErro: r.motivo,
      },
    })
  })
}

export async function criarTarefasDeBug(
  agora: Date,
  deps: DependenciasDaTriagem = {},
): Promise<{ criadas: number; revisao: number; adiadas: number }> {
  const resumo = { criadas: 0, revisao: await encaminharPendentes(agora), adiadas: 0 }
  const aCriar = await db.triagemDoRelato.findMany({
    where: {
      estado: 'A_CRIAR',
      OR: [{ proximaTentativaEm: null }, { proximaTentativaEm: { lte: agora } }],
    },
    orderBy: { atualizadaEm: 'asc' },
    take: ENVIOS_POR_CICLO,
    select: { relatoId: true },
  })
  const painel = aCriar.length > 0 ? obterPainel(deps, 'criar-tarefas-de-bug') : null
  if (painel) {
    for (const { relatoId } of aCriar) {
      try {
        const p = await preparar(relatoId, painel.urlDoFlow, agora)
        if (!p) {
          resumo.revisao++
          continue
        }
        const r = await painel.cliente.criarTarefa(relatoId, p.pedido)
        await gravarResultado(relatoId, p, r, agora)
        if (r.tipo === 'criada') resumo.criadas++
        else if (r.tipo === 'tentar' || r.tipo === 'sem-acesso') resumo.adiadas++
        else resumo.revisao++
        // Painel sem resposta: as outras esperam o próximo ciclo em vez de gastar o tempo todo em prazos vencidos.
        if (r.tipo === 'tentar' && r.incerto) break
      } catch (erro) {
        // Um ticket com defeito espera a vez dele sem segurar os outros.
        resumo.adiadas++
        log.error(
          { tarefa: 'criar-tarefas-de-bug', relatoId, erro: resumirErroParaLog(erro) },
          'falha ao criar a tarefa do ticket',
        )
        await comATriagem(relatoId, async (tx, t) => {
          if (t.estado !== 'A_CRIAR') return
          const motivo = 'Erro inesperado ao criar a tarefa.'
          await registrarSemResposta(tx, relatoId, motivo, agora)
          await tx.triagemDoRelato.update({
            where: { relatoId },
            data: {
              tentativas: { increment: 1 },
              proximaTentativaEm: new Date(agora.getTime() + 5 * MIN),
              ultimoErro: motivo,
            },
          })
        })
      }
    }
  }
  if (resumo.criadas + resumo.revisao + resumo.adiadas > 0) {
    log.info({ tarefa: 'criar-tarefas-de-bug', ...resumo }, 'tarefas dos tickets')
  }
  return resumo
}

async function marcarRemovida(relatoId: string, tarefaId: string, agora: Date): Promise<void> {
  await comATriagem(relatoId, async (tx, t) => {
    if (t.estado !== 'VINCULADO' || t.tarefaId !== tarefaId) return
    const detalhe = 'A tarefa ligada não existe mais no painel.'
    await mudarTriagem(
      tx,
      relatoId,
      {
        estado: 'REVISAO',
        tarefaId: null,
        tarefaStatus: null,
        statusLidoEm: null,
        motivo: detalhe,
        ...(t.tarefaCriadaId === tarefaId ? { tarefaCriadaRemovida: true } : {}),
      },
      { acao: 'tarefa-removida', detalhe: `${detalhe} Era ${tarefaId}.`, autor: null },
      agora,
    )
  })
}

/** Uma leitura por tarefa, da mais antiga; tickets ligados à mesma tarefa recebem o mesmo status. */
export async function lerStatusDasTarefas(
  agora: Date,
  deps: DependenciasDaTriagem = {},
): Promise<{ lidas: number; mudaram: number; removidas: number; falhas: number }> {
  const resumo = { lidas: 0, mudaram: 0, removidas: 0, falhas: 0 }
  const antes = (ms: number) => new Date(agora.getTime() - ms)
  const ligadas = await db.triagemDoRelato.findMany({
    distinct: ['tarefaId'],
    where: {
      estado: 'VINCULADO',
      tarefaId: { not: null },
      OR: [
        { leituraTentadaEm: null },
        { leituraTentadaEm: { lte: antes(RELER_ENCERRADA_MS) } },
        {
          leituraTentadaEm: { lte: antes(RELER_ABERTA_MS) },
          OR: [{ tarefaStatus: null }, { tarefaStatus: { notIn: [...STATUS_ENCERRADOS] } }],
        },
      ],
    },
    select: { tarefaId: true },
    orderBy: { leituraTentadaEm: { sort: 'asc', nulls: 'first' } },
    take: LEITURAS_POR_CICLO,
  })
  const painel = ligadas.length > 0 ? obterPainel(deps, 'ler-status-das-tarefas') : null
  if (!painel) return resumo
  for (const { tarefaId } of ligadas) {
    if (!tarefaId) continue
    const r = await painel.cliente.lerStatus(tarefaId)
    const destaTarefa = { estado: 'VINCULADO' as const, tarefaId }
    await db.triagemDoRelato.updateMany({ where: destaTarefa, data: { leituraTentadaEm: agora } })
    if (r.tipo === 'falhou') {
      resumo.falhas++
      log.warn({ tarefa: 'ler-status-das-tarefas', motivo: r.motivo }, 'status não lido')
      if (r.geral) break
      continue
    }
    resumo.lidas++
    const tickets = await db.triagemDoRelato.findMany({
      where: destaTarefa,
      select: { relatoId: true, tarefaStatus: true },
    })
    if (r.tipo === 'sumiu') {
      for (const t of tickets) await marcarRemovida(t.relatoId, tarefaId, agora)
      resumo.removidas++
      continue
    }
    if (tickets.some((t) => t.tarefaStatus !== r.status)) resumo.mudaram++
    // O status não muda a versão: quem está com o ticket aberto ainda pode decidir.
    await db.triagemDoRelato.updateMany({
      where: destaTarefa,
      data: { tarefaStatus: r.status, statusLidoEm: agora },
    })
    await db.triagemDoRelato.updateMany({
      where: { tarefaCriadaId: tarefaId, tarefaCriadaRemovida: true },
      data: { tarefaCriadaRemovida: false },
    })
  }
  if (resumo.mudaram + resumo.removidas + resumo.falhas > 0) {
    log.info({ tarefa: 'ler-status-das-tarefas', ...resumo }, 'status das tarefas')
  }
  return resumo
}
