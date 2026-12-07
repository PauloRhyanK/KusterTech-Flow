/**
 * Visão das features: regras puras que dizem, para cada plano mestre aprovado, o que está no ar, rodando, esperando
 * o dono ou travado. Não lê banco; `visao-queries.ts` monta os dados e chama estas funções.
 */
import { TEXTO_DA_ESPERA } from '@/modules/demandas/apresentacao'
import { inicioDaEspera } from '@/modules/demandas/model'
import type { AndamentoDaFilha } from './plano-mestre'

export type SituacaoDaFilha =
  'no_ar' | 'travada' | 'espera_voce' | 'em_execucao' | 'nao_liberada' | 'encerrada'

export type GrupoDaVisao = 'atencao' | 'andamento' | 'no_ar'

/** O que a visão lê de cada demanda filha. `etapaRotulo` já resolvido a partir das etapas da demanda. */
export interface DemandaDaVisao {
  id: string
  titulo: string
  ordem: number
  liberadaEm: Date | null
  encerrada: string | null
  noArEm: Date | null
  espera: string | null
  esperaMotivo: string | null
  esperaDesde: Date | null
  atualizadaEm: Date
  falhasDoTeste: number
  etapaRotulo: string
}

export interface FilhaDaVisao {
  id: string
  ordem: number
  titulo: string
  href: string
  situacao: SituacaoDaFilha
  /** A frase que explica a situação ("Teste falhou · 3 falhas no teste", "Depois da 3 no ar"). */
  detalhe: string | null
  /** Desde quando está assim: espera, liberação ou ida ao ar. */
  desde: Date | null
}

export interface MotivoDaFeature {
  situacao: 'travada' | 'espera_voce' | 'em_execucao'
  texto: string
  desde: Date | null
}

export interface FeatureDaVisao {
  /** Id do plano mestre: identifica a linha (uma ideia com roteiro tem um plano aprovado por etapa). */
  planoId: string
  ideiaId: string
  /** Título da etapa do roteiro a que o plano pertence; `null` no plano da ideia sem roteiro. */
  etapa: string | null
  titulo: string
  projeto: string
  aprovadaEm: Date
  filhas: FilhaDaVisao[]
  situacao: SituacaoDaFilha
  noAr: number
  total: number
  motivo: MotivoDaFeature | null
  /** Só quando todas as filhas estão no ar: a data da última. */
  foiAoArEm: Date | null
}

const ESPERAS_QUE_TRAVAM = new Set(['travada', 'teste_falhou'])

export function situacaoDaFilha(d: DemandaDaVisao, andamento: AndamentoDaFilha): SituacaoDaFilha {
  if (d.noArEm !== null) return 'no_ar'
  if (d.encerrada !== null) return 'encerrada'
  if (d.espera !== null) return ESPERAS_QUE_TRAVAM.has(d.espera) ? 'travada' : 'espera_voce'
  if (andamento.tipo === 'espera_voce' || andamento.tipo === 'espera_pendencia')
    return 'espera_voce'
  if (d.liberadaEm !== null) return 'em_execucao'
  return 'nao_liberada'
}

function textoDaEspera(d: DemandaDaVisao): string {
  if (d.espera === 'concluir_etapa') return `Concluir ${d.etapaRotulo}`
  return TEXTO_DA_ESPERA[d.espera as keyof typeof TEXTO_DA_ESPERA] ?? d.espera ?? ''
}

function detalheDaFilha(
  d: DemandaDaVisao,
  situacao: SituacaoDaFilha,
  andamento: AndamentoDaFilha,
): string | null {
  switch (situacao) {
    case 'travada': {
      const base = d.esperaMotivo?.trim() || textoDaEspera(d)
      if (d.falhasDoTeste <= 0) return base
      return `${base} · ${d.falhasDoTeste} ${d.falhasDoTeste === 1 ? 'falha' : 'falhas'} no teste`
    }
    case 'espera_voce':
      return d.espera !== null ? textoDaEspera(d) : andamento.rotulo
    case 'em_execucao':
      return `Em ${d.etapaRotulo}`
    default:
      return andamento.rotulo
  }
}

function desdeDaFilha(d: DemandaDaVisao, situacao: SituacaoDaFilha): Date | null {
  if (situacao === 'no_ar') return d.noArEm
  if (situacao === 'travada' || situacao === 'espera_voce') {
    return inicioDaEspera({
      espera: d.espera,
      esperaDesde: d.esperaDesde,
      atualizadaEm: d.atualizadaEm,
    })
  }
  if (situacao === 'em_execucao') return d.liberadaEm
  return null
}

export function montarFilha(d: DemandaDaVisao, andamento: AndamentoDaFilha): FilhaDaVisao {
  const situacao = situacaoDaFilha(d, andamento)
  return {
    id: d.id,
    ordem: d.ordem,
    titulo: d.titulo,
    href: `/demandas/${d.id}`,
    situacao,
    detalhe: detalheDaFilha(d, situacao, andamento),
    desde: desdeDaFilha(d, situacao),
  }
}

/** Da mais urgente para a menos: a feature fica com a situação da sua pior filha. */
const PRIORIDADE: readonly SituacaoDaFilha[] = [
  'travada',
  'espera_voce',
  'em_execucao',
  'nao_liberada',
  'encerrada',
  'no_ar',
]

export function resumirFeature(
  filhas: readonly FilhaDaVisao[],
): Pick<FeatureDaVisao, 'situacao' | 'noAr' | 'total' | 'motivo' | 'foiAoArEm'> {
  const noAr = filhas.filter((f) => f.situacao === 'no_ar').length
  const situacao = PRIORIDADE.find((s) => filhas.some((f) => f.situacao === s)) ?? 'no_ar'
  const pior = filhas.find((f) => f.situacao === situacao)
  const motivo: MotivoDaFeature | null =
    pior && (situacao === 'travada' || situacao === 'espera_voce' || situacao === 'em_execucao')
      ? { situacao, texto: `d${pior.ordem}: ${pior.detalhe ?? ''}`, desde: pior.desde }
      : null
  const todasNoAr = filhas.length > 0 && noAr === filhas.length
  const datas = filhas.flatMap((f) => (f.desde ? [f.desde.getTime()] : []))
  return {
    situacao,
    noAr,
    total: filhas.length,
    motivo,
    foiAoArEm: todasNoAr && datas.length > 0 ? new Date(Math.max(...datas)) : null,
  }
}

export const DIAS_NO_AR_NA_TELA = 7

/** `null`: a feature não aparece (sem filhas, encerrada pela metade, ou no ar há mais de 7 dias). */
export function grupoDaFeature(f: FeatureDaVisao, agora: Date): GrupoDaVisao | null {
  if (f.total === 0) return null
  if (f.situacao === 'travada' || f.situacao === 'espera_voce') return 'atencao'
  if (f.situacao === 'em_execucao' || f.situacao === 'nao_liberada') return 'andamento'
  if (f.situacao === 'no_ar' && f.foiAoArEm !== null) {
    const limite = agora.getTime() - DIAS_NO_AR_NA_TELA * 86_400_000
    return f.foiAoArEm.getTime() >= limite ? 'no_ar' : null
  }
  return null
}

export interface ContadoresDaVisao {
  travadas: number
  esperandoVoce: number
  emAndamento: number
  noArRecente: number
}

/** Conta demandas, não features. Quem chama passa só as features que a tela mostra. */
export function contadores(features: readonly FeatureDaVisao[], agora: Date): ContadoresDaVisao {
  const filhas = features.flatMap((f) => f.filhas)
  const limite = agora.getTime() - DIAS_NO_AR_NA_TELA * 86_400_000
  return {
    travadas: filhas.filter((f) => f.situacao === 'travada').length,
    esperandoVoce: filhas.filter((f) => f.situacao === 'espera_voce').length,
    emAndamento: filhas.filter((f) => f.situacao === 'em_execucao').length,
    noArRecente: filhas.filter(
      (f) => f.situacao === 'no_ar' && f.desde !== null && f.desde.getTime() >= limite,
    ).length,
  }
}

export const MAX_FEATURES_NA_TELA = 50

const ORDEM_DO_GRUPO: Record<GrupoDaVisao, number> = { atencao: 0, andamento: 1, no_ar: 2 }

/** As que aparecem, por grupo e, dentro dele, a espera mais antiga primeiro; no máximo `max`. */
export function organizarFeatures(
  features: readonly FeatureDaVisao[],
  agora: Date,
  max: number = MAX_FEATURES_NA_TELA,
): { grupo: GrupoDaVisao; feature: FeatureDaVisao }[] {
  const tempo = (f: FeatureDaVisao) => f.motivo?.desde?.getTime() ?? Number.POSITIVE_INFINITY
  return features
    .flatMap((feature) => {
      const grupo = grupoDaFeature(feature, agora)
      return grupo === null ? [] : [{ grupo, feature }]
    })
    .sort(
      (a, b) =>
        ORDEM_DO_GRUPO[a.grupo] - ORDEM_DO_GRUPO[b.grupo] ||
        (tempo(a.feature) === tempo(b.feature)
          ? 0
          : tempo(a.feature) < tempo(b.feature)
            ? -1
            : 1) ||
        a.feature.titulo.localeCompare(b.feature.titulo, 'pt-BR') ||
        // dois planos da mesma ideia podem ter o mesmo título: a etapa e o id mantêm a ordem estável
        (a.feature.etapa ?? '').localeCompare(b.feature.etapa ?? '', 'pt-BR') ||
        (a.feature.planoId < b.feature.planoId
          ? -1
          : a.feature.planoId > b.feature.planoId
            ? 1
            : 0),
    )
    .slice(0, max)
}
