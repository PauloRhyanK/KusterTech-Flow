/** Leituras da conversa de planejamento: a tela "Planejar comigo" e o que espera o dono. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import type { TipoDaEtapa } from './etapas'
import { afetadasPelaPendente, quadroDaMudanca, type MudancaNaTela } from './mudanca'
import { mudancaSchema, type DefinicaoDaEtapa } from './plano'
import { ehDaRodadaDaNoite } from './rodada-service'
import { andamentoDaDemanda, pedidoNaoLidoPelaVersao } from './service'
import {
  esperaDoDono,
  montarTela,
  type EsperaDoDono,
  type MensagemLida,
  type RevisaoLida,
  type Tela,
} from './tela-do-planejamento'
import { motivosParaODono, type EstadoDaRevisao, type NivelDaDemanda } from './turnos'

export interface TelaDoPlanejamento {
  demanda: { id: string; titulo: string; projeto: string; projetoId: string; encerrada: boolean }
  tela: Tela
  /** Reuniões que o dono anexou na conversa (K2), na ordem em que entraram, sem repetir. */
  anexadas: string[]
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
      projetoId: true,
      projeto: { select: { nome: true } },
    },
  })
  if (!d || d.motor !== 'v2') return null
  const encerrada = d.encerrada !== null || d.entregueEm !== null
  const comReuniao = await db.mensagemDoPlanejamento.findMany({
    where: { demandaId, fonteId: { not: null } },
    orderBy: { seq: 'asc' },
    select: { fonteId: true },
  })
  return {
    demanda: {
      id: d.id,
      titulo: d.titulo,
      projeto: d.projeto.nome,
      projetoId: d.projetoId,
      encerrada,
    },
    tela: await lerTela(demandaId, d.temTela, encerrada),
    anexadas: [...new Set(comReuniao.map((m) => m.fonteId!))],
  }
}

/** Lê o estado atual da conversa (mensagens, turno em curso e revisões) e monta a tela. */
async function lerTela(demandaId: string, temTela: boolean, encerrada: boolean): Promise<Tela> {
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
  return montarTela({
    temTela,
    encerrada,
    pedidoNaoLido: ultima ? await pedidoNaoLidoPelaVersao(db, demandaId, ultima.id) : false,
    mensagens: mensagens as MensagemLida[],
    turnoEmCurso: (turno?.finalidade as 'planejar' | 'criticar' | undefined) ?? null,
    ultima: lerRevisao(ultima),
    aprovada: lerRevisao(aprovada),
  })
}

export interface PlanejamentoEsperandoODono {
  demandaId: string
  titulo: string
  projeto: string
  repositorio: string
  espera: EsperaDoDono
}

/**
 * Por que a versão criticada voltou para o dono: os motivos da política, da revisão e da crítica gravadas. O conserto
 * da rodada da noite (D92) mostra só os motivos que a política ainda usa para ele, como em `aplicarDoCritico`.
 */
async function motivosDaRevisao(
  d: { id: string; nivel: string; temTela: boolean; planoMestreId: string | null },
  revisaoId: string,
): Promise<string[]> {
  const r = await db.revisaoDoPlano.findUnique({
    where: { id: revisaoId },
    select: { conteudo: true, etapasPropostas: true, critica: true },
  })
  if (r === null) return []
  const critica = r.critica as RevisaoLida['critica']
  const daRodadaDaNoite = d.planoMestreId === null && (await ehDaRodadaDaNoite(db, d.id))
  return motivosParaODono({
    daRodadaDaNoite,
    nivel: d.nivel.toLowerCase() as NivelDaDemanda,
    temTela: d.temTela,
    conteudo: r.conteudo,
    critica: critica?.veredito ?? null,
    achadosMedios: (critica?.achados ?? [])
      .filter((a) => a.gravidade === 'media')
      .map((a) => a.texto),
    achadosAltos: (critica?.achados ?? [])
      .filter((a) => a.gravidade === 'alta')
      .map((a) => a.texto),
    etapas: (r.etapasPropostas ?? []) as {
      arquivos: string[]
      verificacao: string
      tipo: string
    }[],
  })
}

/**
 * Conversas de planejamento paradas na vez do dono. Não recebe sujeito: é leitura interna do servidor,
 * de todos os projetos; quem a expuser a um usuário precisa autorizar antes.
 */
export async function planejamentosEsperandoODono(): Promise<PlanejamentoEsperandoODono[]> {
  // a última mensagem e a última revisão de todas as demandas vêm em lote, para o pré-filtro
  const demandas = await db.demanda.findMany({
    where: { motor: 'v2', encerrada: null, entregueEm: null, projeto: { arquivadoEm: null } },
    orderBy: { criadaEm: 'asc' },
    select: {
      id: true,
      titulo: true,
      temTela: true,
      nivel: true,
      planoMestreId: true,
      projeto: { select: { nome: true } },
      repositorio: { select: { nomeCompleto: true } },
      mensagensDoPlanejamento: {
        orderBy: { seq: 'desc' },
        take: 1,
        select: { tipo: true, criadaEm: true },
      },
      planoOperacional: {
        select: {
          revisoes: {
            orderBy: { numero: 'desc' },
            take: 1,
            select: { estado: true, criadaEm: true },
          },
        },
      },
    },
  })
  const esperando: PlanejamentoEsperandoODono[] = []
  for (const d of demandas) {
    const mensagem = d.mensagensDoPlanejamento[0]
    const revisao = d.planoOperacional?.revisoes[0]
    const naVezDoDono = mensagem?.tipo === 'pergunta' || mensagem?.tipo === 'aviso'
    if (!naVezDoDono && revisao?.estado !== 'criticada') continue
    const tela = await lerTela(d.id, d.temTela, false)
    const porQue = tela.aprovar === null ? [] : await motivosDaRevisao(d, tela.aprovar.revisaoId)
    const espera = esperaDoDono(
      tela,
      {
        pergunta: mensagem?.criadaEm ?? null,
        revisao: revisao?.criadaEm ?? null,
        aviso: mensagem?.tipo === 'aviso' ? mensagem.criadaEm : null,
      },
      porQue,
    )
    if (espera === null) continue
    esperando.push({
      demandaId: d.id,
      titulo: d.titulo,
      projeto: d.projeto.nome,
      repositorio: d.repositorio.nomeCompleto,
      espera,
    })
  }
  return esperando
}

/**
 * A mudança mais recente do plano para as telas ("onde entra"): a última versão com `conteudo.mudanca`,
 * conferida com o andamento. Some quando a demanda é entregue ou não há mudança.
 */
export async function obterMudancaDaDemanda(
  sujeito: Sujeito,
  demandaId: string,
): Promise<MudancaNaTela | null> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const d = await db.demanda.findUnique({
    where: { id: demandaId },
    select: { motor: true, encerrada: true, entregueEm: true, temTela: true },
  })
  if (!d || d.motor !== 'v2' || d.encerrada !== null || d.entregueEm !== null) return null
  // só a versão mais nova do plano: uma mudança antiga não fala por uma versão posterior
  const maisNova = await db.revisaoDoPlano.findFirst({
    where: { plano: { demandaId } },
    orderBy: { numero: 'desc' },
    select: { id: true },
  })
  const revisoes = await db.revisaoDoPlano.findMany({
    where: { plano: { demandaId }, estado: { in: ['validada', 'criticada', 'aprovada'] } },
    orderBy: { numero: 'desc' },
    take: 5,
    select: {
      id: true,
      numero: true,
      estado: true,
      hash: true,
      conteudo: true,
      etapasPropostas: true,
    },
  })
  const comMudanca = revisoes.find(
    (r) => mudancaSchema.safeParse((r.conteudo as { mudanca?: unknown } | null)?.mudanca).success,
  )
  if (!comMudanca || comMudanca.id !== maisNova?.id) return null
  const mudanca = mudancaSchema.parse((comMudanca.conteudo as { mudanca: unknown }).mudanca)
  const andamento = (await andamentoDaDemanda(db, demandaId)) ?? []
  const tela = await lerTela(demandaId, d.temTela, false)
  const pendente = comMudanca.estado !== 'aprovada'
  let seguradas = new Set<string>()
  if (pendente && Array.isArray(comMudanca.etapasPropostas)) {
    const aprovada = await db.revisaoDoPlano.findFirst({
      where: { plano: { demandaId }, aprovadaEm: { not: null } },
      orderBy: { numero: 'desc' },
      select: {
        etapas: {
          select: {
            chave: true,
            tipo: true,
            papel: true,
            instrucoes: true,
            verificacao: true,
            repositorioId: true,
            arquivos: true,
            dependeDe: true,
            prioridade: true,
          },
        },
      },
    })
    const emAndamento = new Set(
      andamento.filter((a) => a.situacao === 'em_andamento').map((a) => a.chave),
    )
    const afetadas = afetadasPelaPendente(
      (aprovada?.etapas ?? []).map((e) => ({ ...e, tipo: e.tipo as TipoDaEtapa })),
      comMudanca.etapasPropostas as unknown as DefinicaoDaEtapa[],
    )
    seguradas = new Set([...afetadas].filter((c) => emAndamento.has(c)))
  }
  return {
    numero: comMudanca.numero,
    pendente,
    // o botão segue a regra da tela do planejamento (turno rodando, pedido do dono não lido…)
    aprovar: pendente && tela.aprovar?.revisaoId === comMudanca.id ? tela.aprovar : null,
    quadro: quadroDaMudanca({ mudanca, andamento, seguradas }),
  }
}
