/**
 * O que a tela "Planejar comigo" mostra (desenho aprovado em 28/11,
 * docs/superpowers/specs/2026-11-28-planejar-comigo-desenho.html), a partir das mensagens, do turno em
 * curso e das revisões do plano. Função pura; a página só desenha.
 */
import type { EstadoDaRevisao } from './turnos'
import { avisoQuePara, type AvisoQuePara } from './avisos-do-planejamento'

export type PassoDaTrilha = 'entender' | 'decidir' | 'plano' | 'critica' | 'aprovar'
export const PASSOS: readonly PassoDaTrilha[] = [
  'entender',
  'decidir',
  'plano',
  'critica',
  'aprovar',
]

export interface MensagemLida {
  autor: 'dono' | 'fabrica'
  tipo: 'resposta' | 'pergunta' | 'plano' | 'aviso'
  texto: string
  opcao: string | null
  pergunta: {
    contexto: string
    opcoes: { rotulo: string; consequencia: string; recomendada: boolean }[]
    rascunho?: {
      objetivo?: string
      entregas?: string[]
      foraDoEscopo?: string[]
      fontes?: FonteUsada[]
    }
  } | null
}

export interface RevisaoLida {
  id: string
  numero: number
  estado: EstadoDaRevisao
  hash: string
  conteudo: unknown
  etapas: { chave: string; tipo: string }[]
  problemas: string[]
  critica: {
    veredito: 'aprovado' | 'ajustar'
    achados: { gravidade: string; texto: string }[]
  } | null
  aprovadaPelaPolitica: boolean
}

export interface EntradaDaTela {
  temTela: boolean
  /** Demanda entregue ou encerrada: só leitura, nada a esperar. */
  encerrada?: boolean
  /** O dono escreveu algo que a última versão não leu (mesma regra do servidor). */
  pedidoNaoLido?: boolean
  mensagens: MensagemLida[]
  turnoEmCurso: 'planejar' | 'criticar' | null
  /** A última revisão (de qualquer estado) e a última aprovada, se forem diferentes. */
  ultima: RevisaoLida | null
  aprovada: RevisaoLida | null
}

/** Uma fonte que o planejador citou (K2): a reunião e o minuto que sustentam um ponto. */
export interface FonteUsada {
  fonteId: string
  inicioSeg: number | null
  ponto: string
}

export interface PlanoNaTela {
  /** 0: ainda sem versão, só o rascunho que veio com as perguntas. */
  numero: number
  rascunho: boolean
  /** O plano ainda depende da pergunta aberta. */
  dependeDaResposta: boolean
  objetivo: string | null
  /** Com o plano em andamento: o resumo de onde a mudança entra. */
  mudanca: string | null
  entregas: string[]
  foraDoEscopo: string[]
  riscos: string[]
  etapas: { chave: string; tela: boolean }[]
  numeros: { etapas: number; horas: number | null; cota: string | null } | null
  critica: 'espera' | 'aprovada' | 'ajustar'
  achados: string[]
  problemas: string[]
  /** Reuniões e documentos citados, com o minuto. */
  fontes: FonteUsada[]
}

export interface Tela {
  passo: PassoDaTrilha | 'aprovado'
  encerrada: boolean
  /** Há um turno do planejador ou do crítico rodando agora. */
  trabalhando: boolean
  respondidas: { pergunta: string; resposta: string }[]
  pergunta: (MensagemLida & { pergunta: NonNullable<MensagemLida['pergunta']> }) | null
  ultimoAviso: string | null
  /** O aviso que para o planejamento até o dono responder; null quando o último aviso só informa. */
  avisoQuePara: AvisoQuePara | null
  pensando: boolean
  plano: PlanoNaTela | null
  /** O dono pode aprovar esta versão exata. */
  aprovar: { revisaoId: string; hash: string; numero: number } | null
  /** Plano já aprovado mudou: o que saiu e o que entrou nas entregas e no objetivo. */
  mudou: { aprovada: number; nova: number; saiu: string[]; entrou: string[] } | null
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {}
const textos = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
const texto = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** As fontes citadas, só as bem formadas (o conteúdo já passou pelo esquema, mas vem do banco como JSON). */
export function fontesUsadas(v: unknown): FonteUsada[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((f) => {
    const o = obj(f)
    if (typeof o.fonteId !== 'string' || typeof o.ponto !== 'string') return []
    const inicio = typeof o.inicioSeg === 'number' && o.inicioSeg >= 0 ? o.inicioSeg : null
    return [{ fonteId: o.fonteId, inicioSeg: inicio, ponto: o.ponto }]
  })
}

function planoNaTela(r: RevisaoLida): PlanoNaTela {
  const c = obj(r.conteudo)
  const est = obj(c.estimativa)
  return {
    numero: r.numero,
    rascunho: r.estado !== 'aprovada' && r.estado !== 'criticada',
    dependeDaResposta: false,
    objetivo: texto(c.objetivo),
    mudanca: texto(obj(c.mudanca).resumo),
    entregas: textos(c.entregas),
    foraDoEscopo: textos(c.foraDoEscopo),
    riscos: textos(c.riscos),
    etapas: r.etapas.map((e) => ({ chave: e.chave, tela: e.tipo === 'desenho' })),
    numeros:
      r.etapas.length > 0
        ? {
            etapas: r.etapas.length,
            horas: typeof est.horas === 'number' ? est.horas : null,
            cota: texto(est.cota),
          }
        : null,
    critica:
      r.critica === null ? 'espera' : r.critica.veredito === 'aprovado' ? 'aprovada' : 'ajustar',
    achados: (r.critica?.achados ?? []).map((a) => a.texto),
    problemas: r.problemas,
    fontes: fontesUsadas(c.fontes),
  }
}

const linhas = (r: RevisaoLida) => {
  const c = obj(r.conteudo)
  return [...(texto(c.objetivo) ? [texto(c.objetivo)!] : []), ...textos(c.entregas)]
}

export function montarTela(e: EntradaDaTela): Tela {
  // respondidas: cada pergunta seguida da resposta do dono
  const respondidas: Tela['respondidas'] = []
  for (const [i, m] of e.mensagens.entries()) {
    const resposta = e.mensagens[i + 1]
    if (m.tipo === 'pergunta' && resposta?.autor === 'dono') {
      respondidas.push({ pergunta: m.texto, resposta: resposta.opcao ?? resposta.texto })
    }
  }
  const ultimaMensagem = e.mensagens.at(-1) ?? null
  const pergunta =
    ultimaMensagem?.tipo === 'pergunta' && ultimaMensagem.pergunta !== null
      ? (ultimaMensagem as Tela['pergunta'])
      : null
  const ultimoAviso = ultimaMensagem?.tipo === 'aviso' ? ultimaMensagem.texto : null

  const ultima = e.ultima
  const rascunho = [...e.mensagens].reverse().find((m) => m.pergunta?.rascunho)?.pergunta?.rascunho
  const plano: PlanoNaTela | null = ultima
    ? planoNaTela(ultima)
    : rascunho
      ? {
          numero: 0,
          rascunho: true,
          dependeDaResposta: pergunta !== null,
          objetivo: rascunho.objetivo || null,
          mudanca: null,
          entregas: rascunho.entregas ?? [],
          foraDoEscopo: rascunho.foraDoEscopo ?? [],
          riscos: [],
          etapas: [],
          numeros: null,
          critica: 'espera',
          achados: [],
          problemas: [],
          fontes: fontesUsadas(rascunho.fontes),
        }
      : null
  // o dono pediu ajuste que esta versão não leu: ela não é mais o que ele quer aprovar
  const donoEsperando = ultimaMensagem?.autor === 'dono' || e.pedidoNaoLido === true
  const aprovar =
    ultima?.estado === 'criticada' && e.turnoEmCurso === null && !donoEsperando && !e.encerrada
      ? { revisaoId: ultima.id, hash: ultima.hash, numero: ultima.numero }
      : null

  // o aviso de mudança só aparece quando há uma versão nova para aprovar
  const mudou =
    e.aprovada && ultima && aprovar !== null && ultima.id !== e.aprovada.id
      ? {
          aprovada: e.aprovada.numero,
          nova: ultima.numero,
          saiu: linhas(e.aprovada).filter((l) => !linhas(ultima).includes(l)),
          entrou: linhas(ultima).filter((l) => !linhas(e.aprovada!).includes(l)),
        }
      : null

  let passo: Tela['passo']
  if (ultima?.estado === 'aprovada') passo = 'aprovado'
  else if (ultima?.estado === 'criticada') passo = 'aprovar'
  else if (e.turnoEmCurso === 'criticar' || ultima?.estado === 'validada') passo = 'critica'
  else if (ultima !== null) passo = 'plano'
  else if (respondidas.length > 0 || pergunta !== null) passo = 'decidir'
  else passo = 'entender'

  // a vez é da Fábrica sempre que não há pergunta, aviso nem versão esperando o dono
  const pensando =
    !e.encerrada &&
    (e.turnoEmCurso !== null ||
      (pergunta === null &&
        aprovar === null &&
        avisoQuePara(ultimoAviso) === null &&
        passo !== 'aprovado'))
  return {
    passo,
    encerrada: e.encerrada === true,
    trabalhando: e.turnoEmCurso !== null,
    respondidas,
    pergunta,
    ultimoAviso,
    avisoQuePara: avisoQuePara(ultimoAviso),
    pensando,
    plano,
    aprovar,
    mudou,
  }
}

export type EsperaDoDono =
  | {
      momento: 'pergunta'
      texto: string
      contexto: string
      opcoes: NonNullable<MensagemLida['pergunta']>['opcoes']
      desde: Date
    }
  | {
      momento: 'aprovar'
      numero: number
      objetivo: string | null | undefined
      /** Versão com mudança no meio do caminho: onde ela entra. */
      mudanca: string | null
      /** Por que a versão voltou para o dono em vez de seguir sozinha (motivos da política). */
      porQue: string[]
      desde: Date
    }
  | {
      /** O planejamento parou e avisou (falhas seguidas, versões inválidas, crítico insatisfeito). */
      momento: 'aviso'
      texto: string
      /** Os problemas da última versão, quando a conferência automática apontou algum. */
      contexto: string
      desde: Date
    }

/** O que a conversa espera do dono agora e desde quando; null quando não espera nada dele. */
export function esperaDoDono(
  tela: Tela,
  datas: { pergunta: Date | null; revisao: Date | null; aviso?: Date | null },
  /** Calculado por quem lê o banco (precisa das etapas e dos achados com gravidade). */
  porQue: string[] = [],
): EsperaDoDono | null {
  // `pensando` é a vez da Fábrica (inclui o turno em curso, quando a pergunta ainda está na tela)
  if (tela.encerrada || tela.pensando) return null
  if (tela.pergunta) {
    if (datas.pergunta === null) return null
    const { contexto, opcoes } = tela.pergunta.pergunta
    return {
      momento: 'pergunta',
      texto: tela.pergunta.texto,
      contexto,
      opcoes,
      desde: datas.pergunta,
    }
  }
  if (tela.aprovar === null || datas.revisao === null) {
    // só o aviso que para o planejamento espera o dono; o que só informa não entra
    if (tela.ultimoAviso === null || tela.avisoQuePara === null || !datas.aviso) return null
    const contexto =
      tela.avisoQuePara === 'invalido'
        ? (tela.plano?.problemas ?? [])
        : tela.avisoQuePara === 'critico'
          ? (tela.plano?.achados ?? [])
          : []
    return {
      momento: 'aviso',
      texto: tela.ultimoAviso,
      contexto: contexto.join('\n'),
      desde: datas.aviso,
    }
  }
  return {
    momento: 'aprovar',
    numero: tela.aprovar.numero,
    objetivo: tela.plano?.objetivo,
    mudanca: tela.plano?.mudanca ?? null,
    porQue,
    desde: datas.revisao,
  }
}
