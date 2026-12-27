// Escritas da triagem (D102). Toda mudança passa pela trava da linha e confere o estado de novo; mudança de estado soma
// 1 na versão, para que uma tela atrasada receba "versão antiga" em vez de decidir por cima.
import type { Prisma, TriagemDoRelato } from '@prisma/client'
import { db } from '@/lib/db'
import { MENSAGEM_AUTOMATICA } from '@/modules/relatos/model'
import {
  acoesDisponiveis,
  type CodigoDeErro,
  type DecisaoDaTriagem,
  type SugestaoDeTriagem,
} from './contrato'
import {
  aplicarDecisao,
  avisadoEm,
  destinoDaSugestao,
  modoDoBugClaro,
  paraOEstadoDoFio,
} from './model'

type Tx = Prisma.TransactionClient
const TRANSACAO = { maxWait: 15_000, timeout: 15_000 }

/** Junto com o relato, na mesma transação: relato gravado sem triagem não existe. */
export async function abrirTriagem(tx: Tx, relatoId: string, agora: Date): Promise<void> {
  await tx.triagemDoRelato.create({ data: { relatoId, criadaEm: agora } })
}

/** Roda `fazer` com a linha travada; ela some da vista (null) quando o relato não tem triagem. */
export async function comATriagem<T>(
  relatoId: string,
  fazer: (tx: Tx, t: TriagemDoRelato) => Promise<T>,
): Promise<T | null> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "TriagemDoRelato" WHERE "relatoId" = ${relatoId} FOR UPDATE`
    const t = await tx.triagemDoRelato.findUnique({ where: { relatoId } })
    return t && fazer(tx, t)
  }, TRANSACAO)
}

/** Muda o estado, soma a versão e registra no histórico. */
export async function mudarTriagem(
  tx: Tx,
  relatoId: string,
  dados: Prisma.TriagemDoRelatoUncheckedUpdateInput,
  evento: { acao: string; detalhe: string; autor: { id: string; nome: string } | null },
  agora: Date,
): Promise<void> {
  await tx.triagemDoRelato.update({
    where: { relatoId },
    data: { ...dados, versao: { increment: 1 } },
  })
  await tx.eventoDaTriagem.create({
    data: {
      relatoId,
      em: agora,
      autorId: evento.autor?.id,
      autorNome: evento.autor?.nome,
      acao: evento.acao,
      detalhe: evento.detalhe,
    },
  })
}

export const TALVEZ_EXISTA =
  'Um pedido já tinha saído sem resposta: confira no painel se sobrou uma tarefa deste ticket.'

export type ResultadoDaDecisao =
  { ok: true } | { ok: false; codigo: Exclude<CodigoDeErro, 'nao_autorizado'>; mensagem: string }

const recusar = (
  codigo: Exclude<CodigoDeErro, 'nao_autorizado'>,
  mensagem: string,
): ResultadoDaDecisao => ({ ok: false, codigo, mensagem })

/**
 * A decisão de uma pessoa, vinda do painel (contrato C2). Criar tarefa só marca `a_criar`: quem cria é o worker (C3).
 * A mensagem só vai a quem relatou na ação `avisar`; nas outras é nota interna do histórico.
 */
export async function decidirTriagem(
  relatoId: string,
  d: DecisaoDaTriagem,
  agora: Date,
): Promise<ResultadoDaDecisao> {
  const r = await comATriagem(relatoId, async (tx, t): Promise<ResultadoDaDecisao> => {
    if (t.versao !== d.versao) return recusar('versao_antiga', 'O ticket mudou; recarregue.')
    const { sistema, envios } = await tx.relato.findUniqueOrThrow({
      where: { id: relatoId },
      select: {
        sistema: { select: { projetoPaperclipId: true, estado: true } },
        envios: { where: { estado: 'entregue' } },
      },
    })
    const cabem = acoesDisponiveis({
      estado: paraOEstadoDoFio(t.estado),
      tarefa: t.tarefaId ? { id: t.tarefaId, status: null, statusLidoEm: null } : null,
      avisadoEm: avisadoEm(envios)?.toISOString() ?? null,
    })
    if (!cabem.includes(d.acao)) {
      return recusar('acao_indisponivel', 'Esta ação não cabe no estado atual do ticket.')
    }
    if (d.acao === 'criar-tarefa' && !sistema.projetoPaperclipId) {
      return recusar(
        'acao_indisponivel',
        'O sistema deste ticket ainda não está ligado a um projeto do painel.',
      )
    }
    const mensagem = d.mensagem?.trim() ?? ''
    if (d.acao === 'avisar') {
      if (sistema.estado === 'REVOGADO') {
        return recusar('acao_indisponivel', 'O sistema deste ticket foi revogado.')
      }
      // Um aviso descartado nunca chegou: ele volta para a fila com a mensagem de agora.
      const envio = {
        mensagem: mensagem || MENSAGEM_AUTOMATICA.entregue,
        origem: 'painel',
        situacao: 'PENDENTE' as const,
        tentativas: 0,
        ultimoErro: null,
        proximaTentativaEm: agora,
        criadoEm: agora,
      }
      await tx.envioDeAndamento.upsert({
        where: { relatoId_estado: { relatoId, estado: 'entregue' } },
        create: { ...envio, relatoId, estado: 'entregue' },
        update: envio,
      })
    }
    const novo = aplicarDecisao(t, d)
    // Um pedido saiu e ninguém sabe se a tarefa nasceu: quem decide outra coisa precisa saber que pode sobrar uma lá.
    const talvezExista =
      (d.acao === 'vincular' || d.acao === 'sem-tarefa') && t.pedidoIncerto && !t.tarefaCriadaId
    await mudarTriagem(
      tx,
      relatoId,
      {
        estado: novo.estado,
        tarefaId: novo.tarefaId,
        ...(novo.tarefaId === t.tarefaId
          ? {}
          : { tarefaStatus: null, statusLidoEm: null, leituraTentadaEm: null }),
        motivo: talvezExista ? TALVEZ_EXISTA : null,
        ...(novo.estado === 'A_CRIAR'
          ? { tentativas: 0, recusas: 0, proximaTentativaEm: null, ultimoErro: null }
          : {}),
      },
      {
        acao: d.acao,
        detalhe: [mensagem, talvezExista && TALVEZ_EXISTA].filter(Boolean).join(' '),
        autor: d.autor,
      },
      agora,
    )
    return { ok: true }
  })
  if (r) return r
  return (await db.relato.count({ where: { id: relatoId } })) > 0
    ? recusar('acao_indisponivel', 'Este relato é só para consulta.')
    : recusar('nao_encontrado', 'Ticket não encontrado.')
}

const SEM_CLASSIFICADOR = 'Sem triagem automática: uma pessoa decide.'

/** Enquanto não há classificador, o ticket que chega vai direto para a fila de revisão. Nada se perde nem espera. */
export async function encaminharPendentes(agora: Date): Promise<number> {
  // Relato gravado por uma versão anterior do Flow, que não conhece a triagem: entra na fila agora.
  const semTriagem = await db.relato.findMany({
    where: { resultado: 'SEGUE', triagem: null },
    take: 200,
    select: { id: true },
  })
  if (semTriagem.length > 0) {
    await db.triagemDoRelato.createMany({
      data: semTriagem.map((r) => ({ relatoId: r.id, criadaEm: agora })),
      skipDuplicates: true,
    })
  }
  const pendentes = await db.triagemDoRelato.findMany({
    where: { estado: 'PENDENTE' },
    orderBy: { criadaEm: 'asc' },
    take: 200,
    select: { relatoId: true },
  })
  let mudou = 0
  for (const { relatoId } of pendentes) {
    const foi = await comATriagem(relatoId, async (tx, t) => {
      if (t.estado !== 'PENDENTE') return false
      await mudarTriagem(
        tx,
        relatoId,
        { estado: 'REVISAO', motivo: SEM_CLASSIFICADOR },
        { acao: 'revisao', detalhe: SEM_CLASSIFICADOR, autor: null },
        agora,
      )
      return true
    })
    if (foi) mudou++
  }
  return mudou
}

/**
 * Grava a sugestão de um classificador e decide o destino (regras 1.4). Por padrão tudo espera uma pessoa; com
 * `FLOW_TRIAGEM_BUG_CLARO=automatico`, só o bug claro vira tarefa sozinho. A tarefa sugerida precisa ser de um ticket
 * do mesmo projeto do painel: um id inventado é descartado e o relato fica como incerto.
 */
export async function aplicarSugestao(
  relatoId: string,
  sugerida: SugestaoDeTriagem,
  agora: Date,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<boolean> {
  const foi = await comATriagem(relatoId, async (tx, t) => {
    if (t.estado !== 'PENDENTE') return false
    const r = await tx.relato.findUniqueOrThrow({
      where: { id: relatoId },
      select: {
        texto: true,
        transcricao: true,
        sistema: { select: { projetoPaperclipId: true } },
      },
    })
    const projeto = r.sistema.projetoPaperclipId
    const candidata =
      sugerida.veredito === 'duplicado' && sugerida.tarefaId && projeto
        ? await tx.triagemDoRelato.findFirst({
            where: {
              tarefaId: sugerida.tarefaId,
              relatoId: { not: relatoId },
              relato: { sistema: { projetoPaperclipId: projeto } },
            },
            select: { tarefaId: true, tarefaStatus: true },
          })
        : null
    const sugestao: SugestaoDeTriagem = {
      veredito: sugerida.veredito === 'duplicado' && !candidata ? 'incerto' : sugerida.veredito,
      motivo: sugerida.motivo.slice(0, 500),
      tarefaId: candidata?.tarefaId ?? null,
    }
    const destino = destinoDaSugestao(sugestao, {
      modo: modoDoBugClaro(env),
      temProjeto: projeto !== null,
      temTexto: !!(r.texto?.trim() || r.transcricao?.trim()),
      statusDaSugerida: candidata?.tarefaStatus ?? null,
    })
    await mudarTriagem(
      tx,
      relatoId,
      {
        estado: destino.estado,
        motivo: destino.motivo,
        veredito: sugestao.veredito,
        sugestao,
      },
      { acao: 'sugestao', detalhe: sugestao.motivo, autor: null },
      agora,
    )
    return true
  })
  return foi ?? false
}
