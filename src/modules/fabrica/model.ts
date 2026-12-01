import { createHash } from 'node:crypto'
import { FOLGA_DO_TETO_MS, TETO_DO_CONSERTO_MS } from '@/modules/fila-de-publicacao/model'
import type { ESTADOS_DA_FILA, ExecucaoV2, RetratoV1, RetratoV2 } from './contrato'

/** O v1 e o v2 têm os mesmos campos de plano que o painel e o Início leem. */
type QualquerRetrato = RetratoV1 | RetratoV2
type QualquerPlano = QualquerRetrato['planos'][number]

export const LIMITE_DO_CORPO_DO_RETRATO = 262_144
export const PREFIXO_DO_TOKEN_DA_FABRICA = 'ff_'
export const LIMITE_NOME_FONTE_DA_FABRICA = 80
const TOLERANCIA_DE_FUTURO_MS = 5 * 60_000
const LIMITE_DE_ATRASO_MS = 5 * 60_000

export function retratoDesatualizado(recebidoEm: Date, agora: Date): boolean {
  return agora.getTime() - recebidoEm.getTime() > LIMITE_DE_ATRASO_MS
}

export function minutosDeAtraso(recebidoEm: Date, agora: Date): number {
  return Math.max(0, Math.floor((agora.getTime() - recebidoEm.getTime()) / 60_000))
}

const LIMITE_SEM_NOTICIAS_MS = 15 * 60_000

export interface SinaisDaFabrica {
  /** O sinal mais recente dos workers ativos (nem revogados, nem pausados). */
  sinalDosWorkers: Date | null
  /** Quando o retrato antigo chegou pela última vez, por mais velho que seja. */
  recebidoEmDoLegado: Date | null
  /** Quando o conserto de publicação em curso foi pego. */
  consertoEmCursoDesde: Date | null
}

/** `desde` e `minutos` são nulos quando a Fábrica não tem nenhuma notícia datada. */
export type SemNoticias = { minutos: number; desde: Date } | { minutos: null; desde: null }

/**
 * A Fábrica está calada há mais de 15 min? Vale a notícia mais recente das duas fontes. O worker que
 * conserta uma publicação não dá sinal enquanto trabalha: até o teto do conserto (com a folga), não há aviso.
 */
export function semNoticiasDaFabrica(sinais: SinaisDaFabrica, agora: Date): SemNoticias | null {
  const { sinalDosWorkers, recebidoEmDoLegado, consertoEmCursoDesde } = sinais
  if (
    consertoEmCursoDesde !== null &&
    agora.getTime() - consertoEmCursoDesde.getTime() <= TETO_DO_CONSERTO_MS + FOLGA_DO_TETO_MS
  ) {
    return null
  }
  const datas = [sinalDosWorkers, recebidoEmDoLegado].filter((d): d is Date => d !== null)
  if (datas.length === 0) return { minutos: null, desde: null }
  const desde = new Date(Math.max(...datas.map((d) => d.getTime())))
  if (agora.getTime() - desde.getTime() <= LIMITE_SEM_NOTICIAS_MS) return null
  return { minutos: minutosDeAtraso(desde, agora), desde }
}

export function hashDoTokenDaFabrica(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function extrairTokenDaFabrica(authorization: string | null): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')
  return m?.[1] ?? null
}

export type DecisaoDeGravacao = 'gravar' | 'descartar' | 'futuro'

// Só o último retrato vale: um geradoEm mais antigo que o guardado é descartado, e um
// geradoEm mais de 5 min à frente do relógio da Central é recusado.
export function decidirGravacaoDoRetrato(
  guardadoGeradoEm: Date | null,
  novoGeradoEm: Date,
  agora: Date,
): DecisaoDeGravacao {
  if (novoGeradoEm.getTime() > agora.getTime() + TOLERANCIA_DE_FUTURO_MS) return 'futuro'
  if (guardadoGeradoEm !== null && novoGeradoEm < guardadoGeradoEm) return 'descartar'
  return 'gravar'
}

export function validarNomeDaFonteDaFabrica(
  nome: string,
): { ok: true; nome: string } | { ok: false; erro: string } {
  const aparado = nome.trim()
  if (aparado === '') return { ok: false, erro: 'O nome é obrigatório.' }
  if (aparado.length > LIMITE_NOME_FONTE_DA_FABRICA) {
    return {
      ok: false,
      erro: `O nome não pode ter mais de ${LIMITE_NOME_FONTE_DA_FABRICA} caracteres.`,
    }
  }
  return { ok: true, nome: aparado }
}

export interface ResumoDoPlano {
  id: string
  repo: string
  feature: string
  estado: (typeof ESTADOS_DA_FILA)[number]
  faseAtual: string | null
  indiceDaFase: number | null
  totalDeFases: number
  raias: {
    concluidas: number
    executando: number
    falharam: number
    planejadas: number
    total: number
  }
  decisoes: number
  pausado: string | null
}

export function resumirPlano(plano: QualquerPlano): ResumoDoPlano {
  const raias = { concluidas: 0, executando: 0, falharam: 0, planejadas: 0, total: 0 }
  for (const fase of plano.fases) {
    for (const raia of fase.raias) {
      raias.total += 1
      if (raia.estado === 'concluida') raias.concluidas += 1
      else if (raia.estado === 'executando') raias.executando += 1
      else if (raia.estado === 'falhou') raias.falharam += 1
      else raias.planejadas += 1
    }
  }
  const posicao = plano.fases.findIndex((fase) => fase.id === plano.faseAtual)
  return {
    id: plano.id,
    repo: plano.repo,
    feature: plano.feature,
    estado: plano.estado,
    faseAtual: plano.faseAtual,
    indiceDaFase: plano.faseAtual === null || posicao === -1 ? null : posicao + 1,
    totalDeFases: plano.fases.length,
    raias,
    decisoes: plano.decisoes.length,
    pausado: plano.pausado,
  }
}

const ORDEM_EM_CURSO: readonly ResumoDoPlano['estado'][] = [
  'ativo',
  'admitindo',
  'pausado',
  'aguardando',
]

// Só os planos que ainda estão andando, por estado e, dentro dele, por entrada na fila.
export function planosEmCurso(retrato: QualquerRetrato): ResumoDoPlano[] {
  return retrato.planos
    .filter((plano) => ORDEM_EM_CURSO.includes(plano.estado))
    .sort(
      (a, b) =>
        ORDEM_EM_CURSO.indexOf(a.estado) - ORDEM_EM_CURSO.indexOf(b.estado) ||
        Date.parse(a.entrouEm) - Date.parse(b.entrouEm),
    )
    .map(resumirPlano)
}

const NOME_DO_EXECUTOR: Record<string, string> = {
  'claude-code': 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
}

const CONTA_PRINCIPAL = 'claude-principal'

function rotuloDoPar(agente: string, conta: string | null | undefined): string {
  const nome = NOME_DO_EXECUTOR[agente] ?? agente
  const reserva = agente === 'claude-code' && conta && conta !== CONTA_PRINCIPAL
  return reserva ? `${nome} · reserva` : nome
}

/** "Claude", "Claude · reserva", "Codex" ou "Antigravity"; null quando a execução não informa o agente. */
export function rotuloDoExecutor(e: Pick<ExecucaoV2, 'agente' | 'conta'>): string | null {
  return e.agente ? rotuloDoPar(e.agente, e.conta) : null
}

/** Contas com prazo de esgotamento ainda no futuro, para a linha "Conta esgotada até HH:MM". */
export function contasEsgotadas(r: RetratoV2, agora: Date): { rotulo: string; ate: Date }[] {
  return (r.contas ?? []).flatMap((c) => {
    if (c.esgotadaAte === null) return []
    const ate = new Date(c.esgotadaAte)
    return ate.getTime() > agora.getTime() ? [{ rotulo: rotuloDoPar(c.agente, c.conta), ate }] : []
  })
}

const SEMANA_MS = 7 * 24 * 60 * 60 * 1000

/** Quantas arbitragens do retrato são dos últimos 7 dias ("A Fábrica resolveu N sem você"). */
export function resolvidasNaSemana(
  arbitragens: readonly { em: string }[] | undefined,
  agora: Date,
): number {
  const desde = agora.getTime() - SEMANA_MS
  return (arbitragens ?? []).filter((a) => Date.parse(a.em) > desde).length
}
