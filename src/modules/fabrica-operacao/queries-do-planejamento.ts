/** Leitura da conversa de planejamento para a tela "Planejar comigo". */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { pedidoNaoLidoPelaVersao } from './service'
import { montarTela, type MensagemLida, type RevisaoLida, type Tela } from './tela-do-planejamento'
import type { EstadoDaRevisao } from './turnos'

export interface TelaDoPlanejamento {
  demanda: { id: string; titulo: string; projeto: string; encerrada: boolean }
  tela: Tela
}

const selecaoDaRevisao = {
  id: true,
  numero: true,
  estado: true,
  hash: true,
  conteudo: true,
  etapasPropostas: true,
  problemas: true,
  critica: true,
  aprovadaPelaPolitica: true,
} as const

type LinhaDaRevisao = {
  id: string
  numero: number
  estado: string
  hash: string
  conteudo: unknown
  etapasPropostas: unknown
  problemas: unknown
  critica: unknown
  aprovadaPelaPolitica: boolean
}

function lerRevisao(r: LinhaDaRevisao | null): RevisaoLida | null {
  if (r === null) return null
  const etapas = Array.isArray(r.etapasPropostas)
    ? (r.etapasPropostas as { chave?: unknown; tipo?: unknown }[]).map((e) => ({
        chave: String(e.chave ?? ''),
        tipo: String(e.tipo ?? ''),
      }))
    : []
  return {
    id: r.id,
    numero: r.numero,
    estado: r.estado as EstadoDaRevisao,
    hash: r.hash,
    conteudo: r.conteudo,
    etapas,
    problemas: Array.isArray(r.problemas) ? (r.problemas as string[]) : [],
    critica: (r.critica as RevisaoLida['critica']) ?? null,
    aprovadaPelaPolitica: r.aprovadaPelaPolitica,
  }
}

export async function obterTelaDoPlanejamento(
  sujeito: Sujeito,
  demandaId: string,
): Promise<TelaDoPlanejamento | null> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const d = await db.demanda.findUnique({
    where: { id: demandaId },
    select: {
      id: true,
      titulo: true,
      motor: true,
      temTela: true,
      encerrada: true,
      entregueEm: true,
      projeto: { select: { nome: true } },
    },
  })
  if (!d || d.motor !== 'v2') return null
  const [mensagens, turno, ultima, aprovada] = await Promise.all([
    db.mensagemDoPlanejamento.findMany({
      where: { demandaId },
      orderBy: { seq: 'asc' },
      select: { autor: true, tipo: true, texto: true, opcao: true, pergunta: true },
    }),
    db.turnoDePlanejamento.findFirst({
      // reserva vencida (worker caiu) não conta como trabalho em curso
      where: {
        demandaId,
        encerradoEm: null,
        reservaExpiraEm: { gt: new Date() },
        finalidade: { in: ['planejar', 'criticar'] },
      },
      select: { finalidade: true },
    }),
    db.revisaoDoPlano.findFirst({
      where: { plano: { demandaId } },
      orderBy: { numero: 'desc' },
      select: selecaoDaRevisao,
    }),
    db.revisaoDoPlano.findFirst({
      where: { plano: { demandaId }, aprovadaEm: { not: null } },
      orderBy: { numero: 'desc' },
      select: selecaoDaRevisao,
    }),
  ])
  return {
    demanda: {
      id: d.id,
      titulo: d.titulo,
      projeto: d.projeto.nome,
      encerrada: d.encerrada !== null || d.entregueEm !== null,
    },
    tela: montarTela({
      temTela: d.temTela,
      encerrada: d.encerrada !== null || d.entregueEm !== null,
      pedidoNaoLido: ultima ? await pedidoNaoLidoPelaVersao(db, demandaId, ultima.id) : false,
      mensagens: mensagens as MensagemLida[],
      turnoEmCurso: (turno?.finalidade as 'planejar' | 'criticar' | undefined) ?? null,
      ultima: lerRevisao(ultima),
      aprovada: lerRevisao(aprovada),
    }),
  }
}
