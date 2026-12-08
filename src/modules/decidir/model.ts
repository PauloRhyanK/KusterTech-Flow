import type { DetalheDaTrava, PlanoDaTriagem } from '@/modules/demandas/contrato'
import { MOTIVO_CONFERIR_TELAS } from '@/modules/demandas/model'
import {
  rotuloDoDesfecho,
  type Desfecho,
  type Espera,
  type Nivel,
  type Origem,
  type TipoDeDemanda,
} from '@/modules/demandas/model'
import { comecaComoConfiguracao } from '@/modules/fabrica-operacao/falhas'
import type { PlanejamentoEsperandoODono } from '@/modules/fabrica-operacao/queries-do-planejamento'
import type { EsperaDoDono } from '@/modules/fabrica-operacao/tela-do-planejamento'
import type { ConflitoDeReunioes, ReuniaoComPropostas } from '@/modules/conhecimento/reunioes'
import { formatarIdade } from '@/modules/inicio/model'
import { tituloDaDecisao } from './leitura'
import { ehTravaDePublicacao, motivoDaRessalva } from '@/modules/demandas/ressalva'
import { cartaoDaTrava, cartaoDaTravaDaDemanda, type CartaoDaTrava } from './trava'
import { cartaoDaTriagem, type CartaoDaTriagem } from './triagem'
import type { AnaliseGravada } from '@/modules/fabrica-operacao/analise'

export type TipoDeItem =
  | 'trava'
  | 'fim_de_fase'
  | 'decisao_da_fabrica'
  | 'desenho'
  | 'nao_classificada'
  | 'pedido'
  /** F4: o pedido de um usuário, com a análise da Fábrica (aceitar, ajustar ou recusar). */
  | 'triagem'
  | 'concluir_etapa'
  | 'publicacao'
  | 'planejamento'
  /** Uma etapa do roteiro do Estúdio parou e espera o dono (pacotes grandes, spec 3.5). */
  | 'etapa_parada'
  | 'conflito'
  | 'reuniao'

export const ORDEM_DOS_ITENS: readonly TipoDeItem[] = [
  'trava',
  'publicacao',
  'fim_de_fase',
  'decisao_da_fabrica',
  'planejamento',
  'etapa_parada',
  'conflito',
  'desenho',
  'nao_classificada',
  'triagem',
  'pedido',
  'reuniao',
  'concluir_etapa',
]

export interface DemandaEsperando {
  id: string
  titulo: string
  projeto: string
  repositorio: string
  tipo: TipoDeDemanda | null
  origem: Origem
  nivel: Nivel
  espera: Espera
  esperaMotivo: string | null
  /** O link do último `travada` (o PR da correção, quando há); só na espera `travada`. */
  urlDaTrava: string | null
  /** O desfecho do último `travada` (o orquestrador concluiu que não há plano); só na `travada`. */
  desfecho: Desfecho | null
  /** Os fatos do último `travada` do motor v2 (D3); sem eles, a trava antiga. */
  detalheDaTrava?: DetalheDaTrava | null
  esperaDesde: Date
  /** A demanda não tem `esperaDesde`: `esperaDesde` é o `atualizadaEm` (a chave do aviso não usa a data). */
  esperaDesdeEstimada?: boolean
  versaoDoDesenho: number
  etapaAtual: string
  rotuloDaEtapa: string
  descricao: string | null
  anexos: number
  triagem: {
    tamanho: string
    mexeEm: string
    motivo: string
    destino: string
    plano?: PlanoDaTriagem | null
  } | null
  /** F4: a análise do pedido de usuário (`Demanda.analiseDoPedido`, lida); `null` antes dela. */
  analiseDoPedido?: AnaliseGravada | null
}

export interface DecisaoDoRetrato {
  titulo: string
  url: string
  planoId: string
  repo: string
  feature: string
  faseAtual: string | null
  raias: { concluidas: number; total: number }
}

/** Um aviso da fila de publicação (falhou, parou, dispensou), com o projeto e o repositório. */
export interface AvisoDaPublicacaoNaPilha {
  id: string
  repositorioId: string
  titulo: string
  contexto: string
  href: string
  externo: boolean
  tom: 'erro' | 'atencao'
  desde: Date
  /** A fila não guardou desde quando: `desde` é o agora da leitura (a chave do aviso não usa a data). */
  desdeEstimado?: boolean
  projeto: string
  repositorio: string
}

/** Uma etapa do roteiro do Estúdio parada (spec 3.5), com o motivo já em português. */
export interface EtapaParadaNaPilha {
  etapaId: string
  ideiaId: string
  /** e1, e2…: a chave da etapa no roteiro. */
  chave: string
  titulo: string
  /** O título da ideia do roteiro. */
  ideia: string
  projeto: string | null
  motivo: string
  /** O código do motivo (`MOTIVOS_DA_PARADA`); sem ele, a etapa é do plantão. */
  motivoDaParada?: string
  desde: Date
}

export interface MarcaDaConversa {
  chave: string
  encerrada: boolean
  guardadaEm: Date | null
  adiadaAte: Date | null
  puladaEm: Date | null
}

export type RefDoItem =
  | {
      tipo: 'demanda'
      demandaId: string
      espera: Espera
      nivel: Nivel
      tipoDeDemanda: TipoDeDemanda | null
      versaoDoDesenho: number
      etapaAtual: string
      rotuloDaEtapa: string
      /** O PR da trava de correção (o Paulo pode mergear pelo cartão); `null` nas outras. */
      prDaTrava: number | null
      /** Duplicada ou já resolvida: o item só encerra (nunca retoma); `null` nas outras. */
      desfecho: Desfecho | null
      /** A trava de publicação: os botões publicam mesmo assim ou encerram. */
      travaDePublicacao?: boolean
      /** Projeto sem teste no navegador: a resposta é conferir as telas na página da demanda. */
      conferirTelas?: boolean
      /** A categoria da trava do motor v2 (`decisao` e `parte_que_nao_sai` são do dono; D93). */
      categoriaDaTrava?: string
    }
  | {
      tipo: 'issue'
      url: string
      repositorio: string
      numero: number
      planoId: string
      feature: string
    }
  | {
      tipo: 'publicacao'
      repositorioId: string
      avisoId: string
      tom: 'erro' | 'atencao'
    }
  | {
      tipo: 'planejamento'
      demandaId: string
      momento: EsperaDoDono['momento']
      /** A conversa "Planejar comigo", onde o item é respondido. */
      href: string
    }
  | {
      /** A etapa parada do roteiro: o motivo no cartão e o "Retomar" dele (`retomarEtapa`). */
      tipo: 'etapa'
      etapaId: string
      /** A ideia no Estúdio, onde o roteiro e a conversa estão. */
      href: string
      /** O código do motivo da parada (D93: decide se é do dono ou do plantão). */
      motivo?: string
    }
  | {
      /** Decisões e regras que saíram de uma reunião (K2): uma por vez, respondidas aqui. */
      tipo: 'reuniao'
      fonte: ReuniaoComPropostas['fonte']
      propostas: ReuniaoComPropostas['propostas']
    }
  | {
      /** Duas reuniões discordam (AC22): o dono escolhe qual vale. */
      tipo: 'conflito'
      relacaoId: string
      nova: ConflitoDeReunioes['nova']
      existente: ConflitoDeReunioes['existente']
    }

export interface ItemDaPilha {
  chave: string
  tipo: TipoDeItem
  titulo: string
  pergunta: string
  projeto: string | null
  repositorio: string
  linha: string
  desde: Date | null
  /** `desde` é uma estimativa que muda de uma leitura para outra: a chave do aviso do plantão não usa a data. */
  desdeEstimado?: true
  fatos: { rotulo: string; valor: string }[]
  relato: { resumo: string; href: string; externo: boolean } | null
  /** O que foi pedido, nas palavras de quem pediu (a descrição da demanda), antes de qualquer análise. */
  pedido?: string | null
  /** O plano curto da triagem para uma decisão de produto. */
  plano?: PlanoDaTriagem | null
  /** O contexto e as opções do planejamento; na aprovação, o objetivo do plano e nenhuma opção. */
  planejamento?: {
    contexto: string
    opcoes: Extract<EsperaDoDono, { momento: 'pergunta' }>['opcoes']
    /** Rótulo do contexto quando não é o padrão (mudança no meio do caminho). */
    rotulo?: string
  }
  /** O cartão por regra da trava do motor v2 (D4): pergunta, recomendação, ações e fatos. */
  trava?: CartaoDaTrava
  /** F4: a análise da Fábrica, a recomendação e as três respostas do pedido de usuário. */
  analiseDoPedido?: CartaoDaTriagem
  /** F4: a descrição inteira do pedido (o `pedido` do cartão é cortado); o "Ajustar e aceitar" parte dela. */
  pedidoCompleto?: string | null
  ref: RefDoItem
}

export const PERGUNTAS: Record<TipoDeItem, string> = {
  trava: 'Qual caminho seguimos?',
  fim_de_fase: 'Aprovo a fase e sigo para a próxima?',
  decisao_da_fabrica: '',
  desenho: 'O desenho está bom para seguir?',
  nao_classificada: 'Que tipo de demanda é esta, e para onde vai?',
  pedido: 'Fazemos isso agora, depois, ou não fazemos?',
  triagem: 'Um usuário pediu isto. Seguimos?',
  concluir_etapa: 'Posso marcar esta etapa como concluída?',
  publicacao: 'Confira o que aconteceu na tela Publicação.',
  planejamento: 'A Fábrica espera você na conversa de planejamento.',
  etapa_parada: 'A etapa parou. Resolva o motivo e retome.',
  reuniao: 'Isto foi decidido na reunião?',
  conflito: 'Qual das duas vale daqui para frente?',
}

const RESPOSTAS_DE_PEDIDO = [
  { chave: 'fila_de_agentes', rotulo: 'Fila de agentes' },
  { chave: 'urgente', rotulo: 'Fazer agora' },
  { chave: 'lote_da_noite', rotulo: 'Lote da noite' },
  { chave: 'guardar', rotulo: 'Guardar para depois' },
  { chave: 'recusar', rotulo: 'Não vamos fazer' },
] as const

export const RESPOSTAS_DO_FLOW: Record<TipoDeItem, readonly { chave: string; rotulo: string }[]> = {
  pedido: RESPOSTAS_DE_PEDIDO,
  nao_classificada: RESPOSTAS_DE_PEDIDO,
  // a ordem do item vem da recomendação (`analiseDoPedido.acoes`)
  triagem: cartaoDaTriagem({ falhou: true }).acoes,
  desenho: [
    { chave: 'aprovar_desenho', rotulo: 'Aprovar' },
    { chave: 'ajustar_desenho', rotulo: 'Pedir ajuste' },
  ],
  fim_de_fase: [
    { chave: 'aprovar_e_mergear', rotulo: 'Aprovar a fase' },
    { chave: 'pedir_mudanca', rotulo: 'Pedir mudança' },
  ],
  trava: [
    { chave: 'retomar', rotulo: 'Retomar' },
    { chave: 'entregar_parcial', rotulo: 'Entregar o que funciona' },
    { chave: 'encerrar', rotulo: 'Encerrar a demanda' },
  ],
  concluir_etapa: [{ chave: 'concluir', rotulo: 'Concluir' }],
  decisao_da_fabrica: [],
  // O aviso da publicação não fecha por aqui: some quando a fila volta a andar (ou em 24 h).
  publicacao: [],
  // Responde-se na própria conversa de planejamento.
  planejamento: [],
  // O "Retomar" fica no próprio cartão (sem conversa).
  etapa_parada: [],
  // Respondem-se no próprio cartão (sem conversa).
  reuniao: [],
  conflito: [],
}

const BOTOES_DA_TRAVA_DE_PUBLICACAO =
  'Publicar mesmo assim: coloca no ar agora, com o aviso acima ainda valendo. Encerrar sem publicar: a demanda é encerrada e nada vai ao ar.'

const RESPOSTAS_DA_TRAVA_DE_PUBLICACAO = [
  { chave: 'retomar', rotulo: 'Publicar mesmo assim' },
  { chave: 'encerrar', rotulo: 'Encerrar sem publicar' },
] as const

/** As respostas que só valem no teste que falhou (a trava comum não as mostra). */
const SO_NO_TESTE_QUE_FALHOU = ['entregar_parcial']

/** As respostas rápidas do item: "Entregar o que funciona" só na espera `teste_falhou`. */
export function respostasDoItem(
  item: Pick<ItemDaPilha, 'tipo' | 'ref' | 'trava' | 'analiseDoPedido'>,
): readonly { chave: string; rotulo: string }[] {
  if (item.tipo === 'trava' && item.ref.tipo === 'demanda' && item.ref.desfecho) {
    return [{ chave: 'encerrar', rotulo: `Encerrar como ${rotuloDoDesfecho(item.ref.desfecho)}` }]
  }
  // a trava v2 com cartão: as respostas são os botões dele (o rótulo na conversa é o do botão)
  if (item.trava) return item.trava.acoes
  // o pedido de usuário (F4): a recomendada primeiro
  if (item.analiseDoPedido) return item.analiseDoPedido.acoes
  // conferir as telas é na página da demanda (o "Tentar de novo" só travaria de novo)
  if (item.tipo === 'trava' && item.ref.tipo === 'demanda' && item.ref.conferirTelas) return []
  if (item.tipo === 'trava' && item.ref.tipo === 'demanda' && item.ref.travaDePublicacao) {
    return RESPOSTAS_DA_TRAVA_DE_PUBLICACAO
  }
  const testeFalhou = item.ref.tipo === 'demanda' && item.ref.espera === 'teste_falhou'
  return RESPOSTAS_DO_FLOW[item.tipo].filter(
    (r) => testeFalhou || !SO_NO_TESTE_QUE_FALHOU.includes(r.chave),
  )
}

const BOTOES_DO_TESTE_QUE_FALHOU =
  'Retomar: o teste roda outra vez no mesmo código (serve quando a falha foi passageira).\n' +
  'Entregar o que funciona: a demanda segue para a entrega como está, e o que faltou vira uma demanda nova.\n' +
  'Encerrar a demanda: ela fecha como está, sem correção.'

const CAMINHO_DA_DEMANDA =
  /(?<![\w/:.])\/demandas\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\w-])/g

/** O texto de uma mensagem em trechos; o caminho de uma demanda (`/demandas/<id>`) vira link. */
export function trechosComLink(texto: string): { texto: string; href?: string }[] {
  const trechos: { texto: string; href?: string }[] = []
  let desde = 0
  for (const m of texto.matchAll(CAMINHO_DA_DEMANDA)) {
    if (m.index > desde) trechos.push({ texto: texto.slice(desde, m.index) })
    trechos.push({ texto: m[0], href: m[0] })
    desde = m.index + m[0].length
  }
  if (desde < texto.length || trechos.length === 0) trechos.push({ texto: texto.slice(desde) })
  return trechos
}

const NAO_HA_PLANO = 'Não há plano a fazer.'

/** O que o orquestrador concluiu, com o caminho da outra demanda (vira link na conversa). */
function textoDoDesfecho(d: Desfecho): string {
  if (d.resultado === 'ja_resolvida') {
    return `O orquestrador concluiu que o que esta demanda pede já está resolvido no repositório. ${NAO_HA_PLANO}`
  }
  if (!d.de) {
    return `O orquestrador concluiu que esta demanda é duplicada de outra demanda. ${NAO_HA_PLANO}`
  }
  return (
    `O orquestrador concluiu que esta demanda é ${rotuloDoDesfecho(d)}: o que ela pede já está feito lá. ${NAO_HA_PLANO}\n\n` +
    `A outra demanda: /demandas/${d.de}`
  )
}

const PREFIXO_DA_ETAPA = /^A etapa "[^"]*" travou: /

/**
 * Erros de configuração do worker que não entram na classificação de `falhas.ts` (o worker já os marca com o
 * tipo `erro_de_configuracao`, que não chega ao motivo gravado). Só no começo do motivo.
 */
const COMECOS_DE_CONFIGURACAO: readonly RegExp[] = [
  // modelo recusado pelo Claude, Codex e Antigravity (vem o texto do próprio CLI)
  /^There's an issue with the selected model\b/,
  /^The '[^']*' model is not supported\b/,
  /^(invalid model selection|unknown model|model not specified)\b/i,
  // `.fabrica/config.json` do repositório
  /^a \.fabrica\/config\.json do commit está ilegível/,
  /^o (projeto|repositório) não tem `(qa|verificacao)` em \.fabrica\/config\.json/,
  /^config `qa` inválida/,
  /^(verificacaoDoPr|checagemRapida(\.\w+)?) inválid[ao] em \.fabrica\/config\.json/,
  /^modelo fora da lista do worker:/,
  // conta, executor e turno do Estúdio
  /^a conta \S+ (não está neste worker|está sem )/,
  /^o (executor \S+ não faz|Codex .*não roda o Estúdio|Antigravity não )/,
  /^(auditoria de segurança sem repositório|o turno desenhar veio sem a tela)/,
  // teste no navegador
  /^(sem endereço de QA para|credenciais do QA:|o usuário de QA não conseguiu entrar)/,
  /^a demanda está sem espaço para as capturas/,
]

/**
 * O motivo do motor em uma frase e o próximo passo; o desconhecido volta igual. Só para mostrar: o motivo
 * gravado não muda, porque outras regras o leem.
 */
export function explicarTrava(motivo: string): string {
  const m = motivo.trim().replace(PREFIXO_DA_ETAPA, '')
  const explicar = (frase: string, passo: string) => `${frase}\n\nPróximo passo: ${passo}`
  const escalada = /^escalar:\s*/.exec(m)
  if (escalada) {
    return explicar(
      `A Fábrica não conseguiu resolver sozinha: ${m.slice(escalada[0].length)}`,
      'diga o que mudar e retome, ou encerre a demanda.',
    )
  }
  if (m === 'resultado incerto') {
    return explicar(
      'A Fábrica não sabe se a execução terminou.',
      'confira se há PR ou commits e então retome.',
    )
  }
  if (m === 'execução terminou sem PR') {
    return explicar(
      'O agente terminou sem abrir um PR com a mudança.',
      'retome dizendo o que falta fazer, ou encerre a demanda.',
    )
  }
  const reconciliacao = /^reconciliação falhou (\d+) vezes/.exec(m)
  if (reconciliacao) {
    return explicar(
      `A Fábrica tentou ${reconciliacao[1]} vezes recuperar o resultado da execução e não conseguiu.`,
      'confira a sessão, os commits e o PR antes de retomar.',
    )
  }
  const configuracao = /^erro de configuração:?\s*/i.exec(m)
  if (configuracao || comecaComoConfiguracao(m) || COMECOS_DE_CONFIGURACAO.some((p) => p.test(m))) {
    const detalhe = m.slice(configuracao?.[0].length ?? 0)
    return explicar(
      `A Fábrica parou num erro de configuração${detalhe ? `: ${detalhe}` : '.'}`,
      'ajuste a configuração e retome.',
    )
  }
  return motivo
}

/**
 * O texto da trava no Decidir; no teste que falhou, diz o que cada botão faz; com desfecho, o que o
 * orquestrador concluiu.
 */
export function textoDaTrava(
  espera: Espera,
  motivo: string | null,
  desfecho: Desfecho | null = null,
): string {
  if (desfecho) return textoDoDesfecho(desfecho)
  const limpo = motivo?.trim() ?? ''
  if (espera === 'teste_falhou') {
    return `${limpo || 'O teste no navegador falhou.'}\n\n${BOTOES_DO_TESTE_QUE_FALHOU}`
  }
  if (limpo === MOTIVO_CONFERIR_TELAS) {
    return 'Este projeto ainda não tem teste no navegador. Abra a demanda, confira as telas e clique em “Conferi as telas, pode seguir”.'
  }
  if (ehTravaDePublicacao(limpo)) {
    return `${motivoDaRessalva(limpo)}\n\n${BOTOES_DA_TRAVA_DE_PUBLICACAO}`
  }
  return limpo ? explicarTrava(limpo) : 'A demanda está travada e espera você.'
}

export function chaveDaDemanda(id: string, espera: Espera, desde: Date): string {
  return `demanda:${id}:${espera}:${desde.getTime()}`
}

export function chaveDaIssue(url: string): string {
  return `issue:${url}`
}

export function chaveDaPublicacao(avisoId: string, desde: Date): string {
  return `publicacao:${avisoId}:${desde.getTime()}`
}

export function chaveDoPlanejamento(
  demandaId: string,
  momento: EsperaDoDono['momento'],
  desde: Date,
): string {
  return `planejamento:${demandaId}:${momento}:${desde.getTime()}`
}

export function chaveDaEtapaParada(etapaId: string, desde: Date): string {
  return `etapa:${etapaId}:${desde.getTime()}`
}

export function chaveDaReuniao(fonteId: string): string {
  return `reuniao:${fonteId}`
}

export function chaveDoConflito(relacaoId: string): string {
  return `conflito:${relacaoId}`
}

const CHAVE_DO_PLANEJAMENTO = /^planejamento:[^:\s]+:(pergunta|aprovar|aviso):\d+$/
const CHAVE_DA_PUBLICACAO = /^publicacao:[A-Za-z0-9-]+:\d+$/
const CHAVE_DA_ETAPA_PARADA = /^etapa:[A-Za-z0-9-]+:\d+$/

const URL_DE_ISSUE = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/issues\/([1-9][0-9]*)$/
const CHAVE_DE_DEMANDA =
  /^demanda:[^:\s]+:(decidir_destino|planejar_comigo|aprovar_desenho|concluir_etapa|travada|teste_falhou|triagem):\d+$/

export function chaveValida(chave: string): boolean {
  if (chave.startsWith('issue:')) return URL_DE_ISSUE.test(chave.slice('issue:'.length))
  if (chave.startsWith('publicacao:')) return CHAVE_DA_PUBLICACAO.test(chave)
  if (chave.startsWith('planejamento:')) return CHAVE_DO_PLANEJAMENTO.test(chave)
  if (chave.startsWith('etapa:')) return CHAVE_DA_ETAPA_PARADA.test(chave)
  return CHAVE_DE_DEMANDA.test(chave)
}

const URL_DE_PR = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/([1-9][0-9]*)$/

/** O número do PR que a trava cita, só se for do repositório da demanda. */
export function numeroDoPrDaTrava(url: string | null, repositorio: string): number | null {
  const m = URL_DE_PR.exec(url ?? '')
  if (!m || m[1]!.toLowerCase() !== repositorio.toLowerCase()) return null
  return Number(m[2])
}

/**
 * Os motivos de `travar_correcao` (fabrica/scripts/demandas.py, `MOTIVO_*CORRECAO*`) com o PR da
 * correção aberto para o Paulo mergear: depois do merge, a retomada leva a Fábrica a conferir o
 * PR mergeado e seguir. Nas outras travas (plano, desenho, teste) a retomada refaz o trabalho, então
 * nunca há merge pelo cartão. Mudou um motivo lá, muda aqui.
 */
const MOTIVOS_DA_CORRECAO_COM_PR = [
  'PR de correção sem CI: revise e faça o merge',
  'o PR da correção do teste está com o CI vermelho',
  'o CI da correção do teste não terminou em 2 h',
  'o GitHub recusou o merge da correção',
  'O revisor da Fábrica não conseguiu avaliar a correção, nem na segunda tentativa',
  'O revisor da Fábrica passou de 2 h sem avaliar a correção',
]
const PREFIXOS_DA_CORRECAO_COM_PR = [
  'o PR da correção mexe em caminho protegido: ',
  'O revisor da Fábrica reprovou a correção: ',
]

export function travaDeCorrecao(motivo: string | null): boolean {
  const m = (motivo ?? '').trim()
  return (
    MOTIVOS_DA_CORRECAO_COM_PR.includes(m) ||
    PREFIXOS_DA_CORRECAO_COM_PR.some((p) => m.startsWith(p))
  )
}

export function tipoDaDemanda(d: DemandaEsperando): TipoDeItem | null {
  switch (d.espera) {
    case 'travada':
    case 'teste_falhou':
      return 'trava'
    case 'aprovar_desenho':
      return 'desenho'
    case 'concluir_etapa':
      return 'concluir_etapa'
    case 'decidir_destino':
      return d.triagem !== null && d.tipo !== null ? 'pedido' : 'nao_classificada'
    case 'planejar_comigo':
      return null
    // a triagem só vira item depois da análise da Fábrica (ou da desistência dela) (F4)
    case 'triagem':
      return d.analiseDoPedido ? 'triagem' : null
  }
}

const FIM_DE_FASE =
  /^\[fábrica\] orquestrador: (aprovar fase|aprovar mudança de fase|PR do orquestrador precisa de aprovação)$/

export function tipoDaDecisao(titulo: string): 'fim_de_fase' | 'decisao_da_fabrica' {
  return FIM_DE_FASE.test(titulo) ? 'fim_de_fase' : 'decisao_da_fabrica'
}

const MAXIMO_DE_MOTIVOS = 5
const LIMITE_DO_MOTIVO = 200

/**
 * Por que a Fábrica pediu o Paulo: as linhas `- ` logo abaixo de `Motivos:` no corpo que o
 * despachante escreve (`_decidir_humano_orquestrador`). Só texto, até 5 de até 200 caracteres;
 * `restantes` conta o que ficou de fora.
 */
export function motivosDaIssue(corpo: string | null): { motivos: string[]; restantes: number } {
  const linhas = (corpo ?? '').split(/\r?\n/)
  const inicio = linhas.findIndex((l) => l.trim() === 'Motivos:')
  const todos: string[] = []
  if (inicio >= 0) {
    for (const linha of linhas.slice(inicio + 1)) {
      if (!linha.startsWith('-')) break
      const m = linha.slice(1).trim()
      if (m) todos.push(m)
    }
  }
  const motivos = todos
    .slice(0, MAXIMO_DE_MOTIVOS)
    .map((m) => (m.length > LIMITE_DO_MOTIVO ? m.slice(0, LIMITE_DO_MOTIVO - 1) + '…' : m))
  return { motivos, restantes: todos.length - motivos.length }
}

export const ROTULO_DO_TIPO: Record<TipoDeDemanda, string> = {
  defeito: 'Defeito',
  ideia: 'Ideia',
  ajuste: 'Ajuste',
  funcao_nova: 'Função nova',
}

const ROTULO_DA_ORIGEM: Record<Origem, string> = {
  flow: 'Flow',
  sessao: 'Sessão',
  fabrica: 'Fábrica',
  usuario: 'Usuário',
  glitchtip: 'GlitchTip',
}

/** O resumo diz só o que existe: "texto", "2 anexos", "texto e 1 anexo". */
function resumoDoRelato(d: DemandaEsperando): ItemDaPilha['relato'] {
  const partes: string[] = []
  if ((d.descricao ?? '').trim() !== '') partes.push('texto')
  if (d.anexos > 0) partes.push(d.anexos === 1 ? '1 anexo' : `${d.anexos} anexos`)
  if (partes.length === 0) return null
  return {
    resumo: `Relato original: ${partes.join(' e ')}`,
    href: `/demandas/${d.id}`,
    externo: false,
  }
}

const LIMITE_DO_PEDIDO = 1500

/** A descrição como foi escrita, cortada para caber no cartão; vazia vira `null`. */
export function pedidoDaDemanda(descricao: string | null): string | null {
  const t = (descricao ?? '').trim()
  if (t === '') return null
  return t.length <= LIMITE_DO_PEDIDO ? t : `${t.slice(0, LIMITE_DO_PEDIDO - 1).trimEnd()}…`
}

// A triagem grava a chave sem acento; a tela mostra a palavra.
const ROTULO_DO_TAMANHO: Record<string, string> = {
  pequeno: 'pequeno',
  medio: 'médio',
  grande: 'grande',
}

/**
 * Decidir só com negócio (F3): a trava da máquina ou da configuração é da manutenção (aparece na Saúde da
 * Fábrica), e o primeiro estouro do orçamento a Fábrica refaz sozinha. Nenhuma delas vira item.
 */
const CATEGORIAS_DA_MANUTENCAO: readonly string[] = ['ambiente', 'configuracao', 'orcamento']

export function travaDaManutencao(d: DemandaEsperando): boolean {
  return (
    d.espera === 'travada' &&
    !!d.detalheDaTrava &&
    // o teste no navegador esgotado ainda não tem linha na Saúde: fica no Decidir
    d.detalheDaTrava.tipoDaEtapa !== 'teste' &&
    CATEGORIAS_DA_MANUTENCAO.includes(d.detalheDaTrava.categoria)
  )
}

function itemDaDemanda(d: DemandaEsperando, tipo: TipoDeItem, agora: Date): ItemDaPilha {
  const triagem =
    d.triagem !== null
      ? [
          { rotulo: 'Tamanho', valor: ROTULO_DO_TAMANHO[d.triagem.tamanho] ?? d.triagem.tamanho },
          { rotulo: 'Mexe em', valor: d.triagem.mexeEm },
        ]
      : []
  const rotuloDoTipo = d.tipo ? ROTULO_DO_TIPO[d.tipo] : 'Sem tipo ainda'
  const travaDePublicacao = d.espera === 'travada' && ehTravaDePublicacao(d.esperaMotivo)
  const conferirTelas = d.espera === 'travada' && d.esperaMotivo === MOTIVO_CONFERIR_TELAS
  // as travas com botões próprios (desfecho, publicação, conferir telas) ficam como estão
  const comCartao = d.espera === 'travada' && !d.desfecho && !travaDePublicacao && !conferirTelas
  // a trava da demanda inteira (sem etapa) tem o cartão dela; os fatos da triagem velha não dizem nada ali
  const daDemanda =
    comCartao && !d.detalheDaTrava
      ? (cartaoDaTravaDaDemanda(d.esperaMotivo ?? '', d.titulo) ?? undefined)
      : undefined
  const trava =
    comCartao && d.detalheDaTrava ? cartaoDaTrava(d.detalheDaTrava, d.titulo) : daDemanda
  const fatos = daDemanda ? [] : triagem
  const analiseDoPedido =
    tipo === 'triagem' && d.analiseDoPedido ? cartaoDaTriagem(d.analiseDoPedido) : undefined
  return {
    chave: chaveDaDemanda(d.id, d.espera, d.esperaDesde),
    tipo,
    titulo: d.titulo,
    pergunta: trava?.pergunta ?? PERGUNTAS[tipo],
    ...(trava ? { trava } : {}),
    ...(analiseDoPedido ? { analiseDoPedido, pedidoCompleto: d.descricao } : {}),
    projeto: d.projeto,
    repositorio: d.repositorio,
    linha: `${rotuloDoTipo} · ${ROTULO_DA_ORIGEM[d.origem]} · ${formatarIdade(d.esperaDesde, agora)}`,
    desde: d.esperaDesde,
    ...(d.esperaDesdeEstimada ? { desdeEstimado: true as const } : {}),
    fatos,
    relato: resumoDoRelato(d),
    pedido: pedidoDaDemanda(d.descricao),
    plano: d.triagem?.plano ?? null,
    ref: {
      tipo: 'demanda',
      demandaId: d.id,
      espera: d.espera,
      nivel: d.nivel,
      tipoDeDemanda: d.tipo,
      versaoDoDesenho: d.versaoDoDesenho,
      etapaAtual: d.etapaAtual,
      rotuloDaEtapa: d.rotuloDaEtapa,
      prDaTrava:
        d.espera === 'travada' &&
        (travaDeCorrecao(d.esperaMotivo) || d.detalheDaTrava?.externa === true)
          ? numeroDoPrDaTrava(d.urlDaTrava, d.repositorio)
          : null,
      desfecho: d.espera === 'travada' ? d.desfecho : null,
      travaDePublicacao,
      conferirTelas,
      ...(d.detalheDaTrava ? { categoriaDaTrava: d.detalheDaTrava.categoria } : {}),
    },
  }
}

function itemDaDecisao(
  d: DecisaoDoRetrato,
  numero: number,
  nomeDoProjeto: (repo: string) => string | null,
): ItemDaPilha {
  const tipo = tipoDaDecisao(d.titulo)
  const fimDeFase = tipo === 'fim_de_fase'
  return {
    chave: chaveDaIssue(d.url),
    tipo,
    titulo: fimDeFase
      ? d.faseAtual
        ? `Fase ${d.faseAtual} concluída: ${d.feature}`
        : `Fim de fase: ${d.feature}`
      : tituloDaDecisao(d.titulo),
    pergunta: fimDeFase ? PERGUNTAS.fim_de_fase : tituloDaDecisao(d.titulo),
    projeto: nomeDoProjeto(d.repo),
    repositorio: d.repo,
    linha: `Fábrica · ${d.feature}`,
    desde: null,
    fatos: fimDeFase
      ? [{ rotulo: 'Raias', valor: `${d.raias.concluidas} de ${d.raias.total}` }]
      : [],
    relato: { resumo: 'Issue da Fábrica no GitHub', href: d.url, externo: true },
    ref: {
      tipo: 'issue',
      url: d.url,
      repositorio: d.repo,
      numero,
      planoId: d.planoId,
      feature: d.feature,
    },
  }
}

/** O que cada aviso pede do Paulo, pelo caso (o prefixo do id do aviso). */
function perguntaDaPublicacao(avisoId: string): string {
  if (avisoId.startsWith('parado-')) return 'Confira o servidor e retome a fila na tela Publicação.'
  if (avisoId.startsWith('falhou-')) {
    return 'Um agente está consertando. Confira o run se quiser saber o que quebrou.'
  }
  if (avisoId.startsWith('dispensado-')) {
    return 'Confira se o site mostra mesmo a versão que você espera.'
  }
  return PERGUNTAS.publicacao
}

function itemDaPublicacao(a: AvisoDaPublicacaoNaPilha, agora: Date): ItemDaPilha {
  return {
    chave: chaveDaPublicacao(a.id, a.desde),
    tipo: 'publicacao',
    titulo: a.titulo,
    pergunta: perguntaDaPublicacao(a.id),
    projeto: a.projeto,
    repositorio: a.repositorio,
    linha: `Publicação · ${formatarIdade(a.desde, agora)}`,
    desde: a.desde,
    ...(a.desdeEstimado ? { desdeEstimado: true as const } : {}),
    fatos: [],
    // O run do GitHub quando há; sem ele, a linha do repositório na tela Publicação.
    relato: {
      resumo: a.contexto,
      href: a.externo ? a.href : `/publicacao${a.href.startsWith('#') ? a.href : ''}`,
      externo: a.externo,
    },
    ref: { tipo: 'publicacao', repositorioId: a.repositorioId, avisoId: a.id, tom: a.tom },
  }
}

/** O objetivo e, abaixo, por que a versão voltou para o dono (sem lista quando não há motivo). */
function objetivoComMotivos(objetivo: string | null | undefined, porQue: string[]): string {
  const base = objetivo ?? ''
  if (porQue.length === 0) return base
  const lista = ['Por que voltou para você:', ...porQue.map((m) => `- ${m}`)].join('\n')
  return base === '' ? lista : `${base}\n\n${lista}`
}

function itemDoPlanejamento(p: PlanejamentoEsperandoODono, agora: Date): ItemDaPilha {
  const { espera } = p
  const naPergunta = espera.momento === 'pergunta'
  return {
    chave: chaveDoPlanejamento(p.demandaId, espera.momento, espera.desde),
    tipo: 'planejamento',
    titulo: p.titulo,
    pergunta:
      espera.momento !== 'aprovar'
        ? espera.texto
        : espera.mudanca
          ? `Mudança no plano: aprovo a versão ${espera.numero}?`
          : `Aprovo a versão ${espera.numero} do plano?`,
    projeto: p.projeto,
    repositorio: p.repositorio,
    linha: `Planejamento · ${formatarIdade(espera.desde, agora)}`,
    desde: espera.desde,
    fatos: [],
    relato: null,
    planejamento: naPergunta
      ? { contexto: espera.contexto, opcoes: espera.opcoes }
      : espera.momento === 'aviso'
        ? { contexto: espera.contexto, opcoes: [] }
        : espera.mudanca
          ? { contexto: espera.mudanca, opcoes: [], rotulo: 'ONDE ENTRA A MUDANÇA' }
          : { contexto: objetivoComMotivos(espera.objetivo, espera.porQue), opcoes: [] },
    ref: {
      tipo: 'planejamento',
      demandaId: p.demandaId,
      momento: espera.momento,
      href: `/fabrica/planejar/${p.demandaId}`,
    },
  }
}

function itemDaEtapaParada(e: EtapaParadaNaPilha, agora: Date): ItemDaPilha {
  return {
    chave: chaveDaEtapaParada(e.etapaId, e.desde),
    tipo: 'etapa_parada',
    titulo: `Etapa ${e.chave}: ${e.titulo}`,
    pergunta: PERGUNTAS.etapa_parada,
    projeto: e.projeto,
    repositorio: 'Estúdio',
    linha: `Estúdio · ${e.ideia} · ${formatarIdade(e.desde, agora)}`,
    desde: e.desde,
    fatos: [],
    relato: null,
    planejamento: { contexto: e.motivo, opcoes: [], rotulo: 'POR QUE PAROU' },
    ref: {
      tipo: 'etapa',
      etapaId: e.etapaId,
      href: `/estudio/${e.ideiaId}`,
      ...(e.motivoDaParada ? { motivo: e.motivoDaParada } : {}),
    },
  }
}

const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

/** "18/11" (no fuso da oficina). */
export function diaDaReuniao(data: Date): string {
  return DIA_E_MES.format(data)
}

function itemDaReuniao(r: ReuniaoComPropostas, agora: Date): ItemDaPilha {
  const n = r.propostas.length
  return {
    chave: chaveDaReuniao(r.fonte.id),
    tipo: 'reuniao',
    titulo: `Reunião de ${diaDaReuniao(r.fonte.data)}`,
    pergunta: PERGUNTAS.reuniao,
    projeto: r.fonte.projeto,
    repositorio: r.fonte.projeto ?? 'Conhecimento',
    linha: `${r.fonte.titulo} · ${n === 1 ? '1 proposta' : `${n} propostas`} · ${formatarIdade(r.fonte.data, agora)}`,
    desde: r.fonte.data,
    fatos: [],
    relato: null,
    ref: { tipo: 'reuniao', fonte: r.fonte, propostas: r.propostas },
  }
}

function itemDoConflito(c: ConflitoDeReunioes, agora: Date): ItemDaPilha {
  const projeto = c.nova.fonte?.projeto ?? c.existente.fonte?.projeto ?? null
  return {
    chave: chaveDoConflito(c.relacaoId),
    tipo: 'conflito',
    titulo: c.nova.titulo,
    pergunta: PERGUNTAS.conflito,
    projeto,
    repositorio: projeto ?? 'Conhecimento',
    linha: `Duas reuniões discordam · ${formatarIdade(c.desde, agora)}`,
    desde: c.desde,
    fatos: [],
    relato: null,
    ref: { tipo: 'conflito', relacaoId: c.relacaoId, nova: c.nova, existente: c.existente },
  }
}

/** D93: a quem cada item pertence. Só o que não é `tecnico` chega ao dono; o resto vai ao plantão. */
export type ClasseDoItem = 'negocio' | 'aprovar_plano' | 'conferir_tela' | 'tecnico'

const MOTIVOS_DA_ETAPA_DO_DONO: Record<string, ClasseDoItem> = {
  tela_nova: 'conferir_tela',
  divisoes_esgotadas: 'negocio',
  base_nao_foi_ao_ar: 'negocio',
  critico_esgotado: 'aprovar_plano',
  importantes_sem_decisao: 'aprovar_plano',
  pendencia_bloqueante: 'negocio',
}

export function classeDoItem(item: ItemDaPilha): ClasseDoItem {
  const ref = item.ref
  switch (item.tipo) {
    case 'trava':
      if (ref.tipo !== 'demanda') return 'tecnico'
      if (ref.conferirTelas) return 'conferir_tela'
      // o desfecho (duplicada, já resolvida) e o PR da trava ("Aprovar e mergear") são perguntas ao dono, qualquer que seja a categoria
      if (ref.desfecho || ref.prDaTrava !== null) return 'negocio'
      // a ressalva de publicação e as decisões de produto são do dono; o resto é do plantão
      if (ref.travaDePublicacao) return 'negocio'
      if (ref.categoriaDaTrava === 'decisao' || ref.categoriaDaTrava === 'parte_que_nao_sai') {
        return 'negocio'
      }
      // a trava da demanda inteira ("o pedido já está atendido?") e o desfecho (duplicada, já resolvida) são perguntas ao dono
      if (!ref.categoriaDaTrava && item.trava) return 'negocio'
      return 'tecnico'
    case 'fim_de_fase':
      return 'aprovar_plano'
    case 'desenho':
      return 'conferir_tela'
    case 'decisao_da_fabrica':
    case 'nao_classificada':
    case 'pedido':
    case 'triagem':
    case 'reuniao':
    case 'conflito':
      return 'negocio'
    case 'planejamento':
      if (ref.tipo !== 'planejamento') return 'tecnico'
      return ref.momento === 'aprovar'
        ? 'aprovar_plano'
        : ref.momento === 'pergunta'
          ? 'negocio'
          : 'tecnico'
    case 'etapa_parada':
      return (
        (ref.tipo === 'etapa' && ref.motivo && MOTIVOS_DA_ETAPA_DO_DONO[ref.motivo]) || 'tecnico'
      )
    case 'publicacao':
    case 'concluir_etapa':
      return 'tecnico'
  }
}

/** O link do Flow que o item já tem (o aviso do plantão manda o link interno, nunca o do GitHub). */
export function hrefDoItem(item: ItemDaPilha): string {
  const ref = item.ref
  if (ref.tipo === 'planejamento' || ref.tipo === 'etapa') return ref.href
  if (item.relato && !item.relato.externo) return item.relato.href
  if (ref.tipo === 'demanda') return `/demandas/${ref.demandaId}`
  if (ref.tipo === 'publicacao') return '/publicacao'
  // issue, reunião e conflito não têm página própria: o Decidir abre o item
  return `/decidir?item=${encodeURIComponent(item.chave)}`
}

/**
 * A chave do aviso do plantão (`item:<chave do item>`). Com a data estimada (a fonte não guardou desde quando), a
 * chave do item mudaria a cada leitura e o plantão avisaria a cada ciclo: a do aviso fica sem a data.
 */
export function chaveDoAvisoDoItem(item: ItemDaPilha): string {
  return `item:${item.desdeEstimado ? item.chave.replace(/:\d+$/, '') : item.chave}`
}

/** Avisos da publicação que ainda andam sozinhos: o conserto da Fábrica (`falhou-`) e o GitHub atrasado (`verificacao-`). */
const AVISOS_EM_ANDAMENTO = ['falhou-', 'verificacao-']

/**
 * D93: o que ainda está em andamento não é do dono nem do plantão (nada de aviso, nem "o plantão não conseguiu").
 * Pelo id do aviso, não pelo tom: `dispensado-` e `pr-do-conserto-` são técnicos. Se o conserto desiste ou para, o
 * aviso vira `parado-` ou `pr-do-conserto-` e vai ao plantão.
 */
export function emAndamento(item: ItemDaPilha): boolean {
  const ref = item.ref
  return ref.tipo === 'publicacao' && AVISOS_EM_ANDAMENTO.some((p) => ref.avisoId.startsWith(p))
}

export function separarPilha(itens: readonly ItemDaPilha[]): {
  doDono: ItemDaPilha[]
  doPlantao: ItemDaPilha[]
} {
  const doDono: ItemDaPilha[] = []
  const doPlantao: ItemDaPilha[] = []
  for (const i of itens) {
    if (emAndamento(i)) continue
    if (classeDoItem(i) === 'tecnico') doPlantao.push(i)
    else doDono.push(i)
  }
  return { doDono, doPlantao }
}

/** As travas da manutenção que o plantão avisa: máquina e configuração. O orçamento a Fábrica refaz sozinha. */
const MANUTENCAO_DO_PLANTAO: readonly string[] = ['ambiente', 'configuracao']

/**
 * D93: a trava da máquina ou da configuração não entra no Decidir (`travaDaManutencao`), mas também não some: o
 * item dela vai só ao plantão (aviso e "o plantão não conseguiu" no Início).
 */
export function travasDaManutencaoNoPlantao(
  demandas: readonly DemandaEsperando[],
  agora: Date,
): ItemDaPilha[] {
  const itens: ItemDaPilha[] = []
  for (const d of demandas) {
    if (!travaDaManutencao(d) || !MANUTENCAO_DO_PLANTAO.includes(d.detalheDaTrava!.categoria)) {
      continue
    }
    const tipo = tipoDaDemanda(d)
    if (tipo !== null) itens.push(itemDaDemanda(d, tipo, agora))
  }
  return itens
}

function pesoDoTom(item: ItemDaPilha): number {
  return item.ref.tipo === 'publicacao' && item.ref.tom === 'atencao' ? 1 : 0
}

export function montarPilha(e: {
  demandas: readonly DemandaEsperando[]
  decisoes: readonly DecisaoDoRetrato[]
  /** Os avisos da fila de publicação; sem o módulo, nenhum. */
  publicacoes?: readonly AvisoDaPublicacaoNaPilha[]
  /** As conversas de planejamento paradas na vez do dono. */
  planejamentos?: readonly PlanejamentoEsperandoODono[]
  /** Reuniões com decisões ou regras a confirmar (K2); sem o módulo do conhecimento, nenhuma. */
  reunioes?: readonly ReuniaoComPropostas[]
  /** Reuniões que discordam (AC22). */
  conflitos?: readonly ConflitoDeReunioes[]
  /** As etapas paradas dos roteiros do Estúdio; sem o módulo, nenhuma. */
  etapas?: readonly EtapaParadaNaPilha[]
  marcas: readonly MarcaDaConversa[]
  agora: Date
  nomeDoProjeto: (repo: string) => string | null
}): { itens: ItemDaPilha[]; guardados: ItemDaPilha[]; ocultos: ItemDaPilha[] } {
  const todos: ItemDaPilha[] = []
  for (const d of e.demandas) {
    const tipo = tipoDaDemanda(d)
    if (tipo !== null && !travaDaManutencao(d)) todos.push(itemDaDemanda(d, tipo, e.agora))
  }
  const vistas = new Set<string>()
  for (const d of e.decisoes) {
    const m = URL_DE_ISSUE.exec(d.url)
    if (!m || vistas.has(d.url)) continue
    vistas.add(d.url)
    todos.push(itemDaDecisao(d, Number(m[3]), e.nomeDoProjeto))
  }
  for (const a of e.publicacoes ?? []) todos.push(itemDaPublicacao(a, e.agora))
  for (const p of e.planejamentos ?? []) todos.push(itemDoPlanejamento(p, e.agora))
  for (const r of e.reunioes ?? [])
    if (r.propostas.length > 0) todos.push(itemDaReuniao(r, e.agora))
  for (const c of e.conflitos ?? []) todos.push(itemDoConflito(c, e.agora))
  for (const x of e.etapas ?? []) todos.push(itemDaEtapaParada(x, e.agora))

  const marcas = new Map(e.marcas.map((m) => [m.chave, m]))
  const itens: ItemDaPilha[] = []
  const guardados: ItemDaPilha[] = []
  const ocultos: ItemDaPilha[] = []
  // A demanda que já tem item aberto do dono (visível, adiado ou guardado) não aparece duas vezes; o técnico não esconde a pergunta do planejamento.
  const comItemDaDemanda = new Set(
    todos.flatMap((i) =>
      i.ref.tipo === 'demanda' && !marcas.get(i.chave)?.encerrada && classeDoItem(i) !== 'tecnico'
        ? [i.ref.demandaId]
        : [],
    ),
  )
  for (const item of todos) {
    const marca = marcas.get(item.chave)
    if (marca?.encerrada) continue
    if (item.ref.tipo === 'planejamento' && comItemDaDemanda.has(item.ref.demandaId)) {
      ocultos.push(item)
      continue
    }
    if (marca?.adiadaAte && marca.adiadaAte.getTime() > e.agora.getTime()) continue
    if (marca?.guardadaEm) guardados.push(item)
    else itens.push(item)
  }

  const puladaEm = (item: ItemDaPilha) => marcas.get(item.chave)?.puladaEm?.getTime() ?? null
  const comparar = (a: ItemDaPilha, b: ItemDaPilha): number => {
    const pa = puladaEm(a)
    const pb = puladaEm(b)
    if ((pa === null) !== (pb === null)) return pa === null ? -1 : 1
    if (pa !== null && pb !== null && pa !== pb) return pa - pb
    const porTipo = ORDEM_DOS_ITENS.indexOf(a.tipo) - ORDEM_DOS_ITENS.indexOf(b.tipo)
    if (porTipo !== 0) return porTipo
    // Entre os avisos da publicação, o que parou a fila vem antes do que só avisa.
    const porTom = pesoDoTom(a) - pesoDoTom(b)
    if (porTom !== 0) return porTom
    const da = a.desde?.getTime() ?? null
    const db = b.desde?.getTime() ?? null
    if (da !== db) {
      if (da === null) return 1
      if (db === null) return -1
      return da - db
    }
    return a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0
  }
  itens.sort(comparar)
  guardados.sort(comparar)
  ocultos.sort(comparar)
  return { itens, guardados, ocultos }
}

const DIA_DE_SP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })

/** 06:00 do dia seguinte em America/Sao_Paulo (UTC-3, sem horário de verão). */
export function amanhaAsSeis(agora: Date): Date {
  const [ano, mes, dia] = DIA_DE_SP.format(agora).split('-').map(Number)
  return new Date(Date.UTC(ano!, mes! - 1, dia! + 1, 9, 0, 0))
}
