/** Início opção A (D93, F0): montagem pura dos três blocos. Não lê banco; `inicio-a.ts` traz os dados. */
import { autorizar, type Sujeito } from '@/lib/auth/autorizar'
import { podeVerVisaoGlobal } from '@/modules/clientes/model'
import {
  classeDoItem,
  hrefDoItem,
  separarPilha,
  type ClasseDoItem,
  type ItemDaPilha,
} from '@/modules/decidir/model'
import { tituloDoLoginVencido } from '@/modules/fabrica-operacao/contas'
import type { CartaoDeCota } from '@/modules/fabrica-operacao/cotas'
import type { IdeiaNaCentral } from '@/modules/estudio/queries'
import type { FeatureDaVisao, SituacaoDaFilha } from '@/modules/estudio/visao'

/**
 * O Início A é de quem vê tudo e lê o desenvolvimento, com o Decidir ligado (sem ele, "nada espera você" não seria
 * verdade); os outros ficam com o Início de antes.
 */
export function usaInicioA(sujeito: Sujeito, decidirAtivo: boolean): boolean {
  return decidirAtivo && podeVerVisaoGlobal(sujeito) && autorizar(sujeito, 'desenvolvimento.ler')
}

export type SegmentoDoPlano = 'feito' | 'andando' | 'pendente'

export interface InicioA {
  /** A leitura da pilha do Decidir falhou: "nada espera você" não é verdade. */
  esperaVoceFalhou: boolean
  /** A leitura dos planos do Estúdio falhou. */
  planosFalhou: boolean
  esperaVoce: {
    id: string
    titulo: string
    classe: Exclude<ClasseDoItem, 'tecnico'>
    href: string
    projeto: string | null
    contexto: string
  }[]
  planos: {
    id: string
    titulo: string
    projeto: string
    noAr: number
    total: number
    fase: string
    emCurso: string | null
    segmentos: SegmentoDoPlano[]
  }[]
  conversando: { id: string; titulo: string; projeto: string | null }[]
  placar: {
    noArHoje: number
    plantaoResolveuHoje: number
    /** Leitura do contador falhou: a tela mostra "—", nunca um 0 falso. */
    noArHojeFalhou: boolean
    resolveuFalhou: boolean
    /** A pilha falhou: a lista do plantão não é confiável. */
    plantaoFalhou: boolean
    plantaoNaoConseguiu: { id: string; titulo: string; href: string }[]
    cotas: { conta: string; tokens7d: number; estado: string }[]
    /** A leitura das cotas falhou: a lista vazia não quer dizer "sem contas". */
    cotasFalhou: boolean
  }
}

export interface EntradaDoInicioA {
  /** Todos os itens da pilha; a classe decide quem vê (técnico vai ao plantão). */
  pilha: readonly ItemDaPilha[]
  features: readonly FeatureDaVisao[]
  ideias: readonly IdeiaNaCentral[]
  noArHoje: number
  plantaoResolveuHoje: number
  esperaVoceFalhou?: boolean
  planosFalhou?: boolean
  noArHojeFalhou?: boolean
  resolveuFalhou?: boolean
  cotas: readonly Pick<CartaoDeCota, 'rotulo' | 'tokens7d' | 'estado'>[]
  /** As contas que algum worker não revogado diz estar com o login vencido agora (I5). */
  loginVencido?: readonly { chave: string; rotulo: string; executor: string; tipo: string }[]
  loginVencidoFalhou?: boolean
  cotasFalhou?: boolean
}

const MAX_CONVERSANDO = 5

const SEGMENTO: Record<SituacaoDaFilha, SegmentoDoPlano> = {
  no_ar: 'feito',
  em_execucao: 'andando',
  travada: 'andando',
  espera_voce: 'andando',
  nao_liberada: 'pendente',
  encerrada: 'pendente',
}

const FASE: Partial<Record<SituacaoDaFilha, string>> = {
  em_execucao: 'construindo',
  travada: 'travada',
  espera_voce: 'esperando você',
  nao_liberada: 'na fila',
}

const DESTAQUE: readonly SituacaoDaFilha[] = [
  'travada',
  'espera_voce',
  'em_execucao',
  'nao_liberada',
]

function planoAndando(f: FeatureDaVisao): InicioA['planos'][number] {
  const destaque = DESTAQUE.map((s) => f.filhas.find((x) => x.situacao === s)).find(Boolean)
  return {
    id: f.planoId,
    titulo: f.titulo,
    projeto: f.projeto,
    noAr: f.noAr,
    total: f.total,
    fase: destaque ? (FASE[destaque.situacao] ?? '') : '',
    emCurso: destaque?.titulo ?? null,
    segmentos: f.filhas.map((x) => SEGMENTO[x.situacao]),
  }
}

export function montarInicioA(e: EntradaDoInicioA): InicioA {
  // a mesma separação do Decidir: o que ainda está em andamento (conserto da publicação) não é de ninguém
  const { doDono, doPlantao } = separarPilha(e.pilha)
  const esperaVoce: InicioA['esperaVoce'] = doDono.map((i) => ({
    id: i.chave,
    titulo: i.titulo,
    classe: classeDoItem(i) as Exclude<ClasseDoItem, 'tecnico'>,
    href: hrefDoItem(i),
    projeto: i.projeto,
    contexto: i.linha,
  }))
  const plantaoNaoConseguiu: InicioA['placar']['plantaoNaoConseguiu'] = [
    ...doPlantao.map((i) => ({ id: i.chave, titulo: i.titulo, href: hrefDoItem(i) })),
    // o login vencido some quando nenhum worker não revogado tem mais a conta na coluna
    ...(e.loginVencido ?? []).map((c) => ({
      id: `login-vencido:${c.chave}`,
      titulo: tituloDoLoginVencido(c),
      href: '/fabrica/cotas',
    })),
  ]

  // plano todo no ar ou encerrado não está "andando"
  const planos = e.features
    .filter((f) => f.situacao !== 'encerrada' && f.total > 0 && f.noAr < f.total)
    .map(planoAndando)

  const comPlano = new Set(e.features.map((f) => f.ideiaId))
  const conversando = e.ideias
    .filter((i) => (i.estado === 'explorando' || i.estado === 'rascunho') && !comPlano.has(i.id))
    .slice(0, MAX_CONVERSANDO)
    .map((i) => ({ id: i.id, titulo: i.titulo, projeto: i.projeto }))

  return {
    esperaVoceFalhou: e.esperaVoceFalhou ?? false,
    planosFalhou: e.planosFalhou ?? false,
    esperaVoce,
    planos,
    conversando,
    placar: {
      noArHoje: e.noArHoje,
      plantaoResolveuHoje: e.plantaoResolveuHoje,
      noArHojeFalhou: e.noArHojeFalhou ?? false,
      resolveuFalhou: e.resolveuFalhou ?? false,
      plantaoFalhou: (e.esperaVoceFalhou ?? false) || (e.loginVencidoFalhou ?? false),
      plantaoNaoConseguiu,
      cotas: e.cotas.map((c) => ({ conta: c.rotulo, tokens7d: c.tokens7d, estado: c.estado })),
      cotasFalhou: e.cotasFalhou ?? false,
    },
  }
}
