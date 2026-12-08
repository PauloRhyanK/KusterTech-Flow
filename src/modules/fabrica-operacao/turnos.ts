/**
 * A vez de quem, na conversa de planejamento (modo "Planejar comigo"): o planejador pergunta ou propõe o
 * plano, a validação determinística e o crítico conferem, e o dono responde ou aprova. Regra pura sobre uma
 * foto da conversa; o service lê, decide aqui e grava.
 */
import { normalizado } from '@/modules/conhecimento/extracao'
import {
  AVISO_DAS_FALHAS,
  AVISO_DO_CRITICO,
  AVISO_DO_PLANO_INVALIDO,
} from './avisos-do-planejamento'

export const MAX_PERGUNTAS = 12
/** Revisões seguidas do planejador sem o dono falar (inválidas ou com ajuste do crítico) antes de avisar. */
export const MAX_REVISOES_SEM_O_DONO = 3
export const MAX_FALHAS_SEGUIDAS = 3

export type EstadoDaRevisao =
  'rascunho' | 'invalida' | 'validada' | 'criticada' | 'aprovada' | 'substituida' | 'recusada'

export type NivelDaDemanda = 'planejar_comigo' | 'aprovar_desenho' | 'vai_sozinho'

export interface FotoDoPlanejamento {
  nivel: NivelDaDemanda
  encerrada: boolean
  ultimaMensagem: {
    autor: 'dono' | 'fabrica'
    tipo: 'resposta' | 'pergunta' | 'plano' | 'aviso'
    em: Date
  } | null
  /** Há mensagem do dono que nenhum turno do planejador leu ainda (chegou depois do pacote dele). */
  donoNaoLido: boolean
  /** F3: o plano aprovado tem uma etapa bloqueada por orçamento estourado (a Fábrica refaz a parte). */
  etapaEstourada: boolean
  /** Perguntas que a Fábrica já fez nesta conversa. */
  perguntasFeitas: number
  /** A última revisão do plano. */
  revisao: {
    id: string
    estado: EstadoDaRevisao
    criadaEm: Date
    critica: 'aprovado' | 'ajustar' | null
  } | null
  /** Revisões criadas depois da última mensagem do dono. */
  revisoesDesdeODono: number
  turnoEmCurso: boolean
  ultimoTurno: { falhou: boolean; em: Date; tentarDepoisDe: Date | null } | null
  /** Turnos que falharam seguidos, desde a última mensagem do dono. */
  falhasSeguidas: number
  /** Último aviso da Fábrica ao dono (para avisar uma vez só). */
  ultimoAvisoEm: Date | null
}

export type DecisaoDoTurno =
  | {
      tipo: 'planejar'
      motivo: 'inicio' | 'resposta' | 'plano_invalido' | 'ajuste_do_critico' | 'orcamento'
      podePerguntar: boolean
    }
  | { tipo: 'criticar'; revisaoId: string }
  | { tipo: 'avisar_dono'; texto: string }

export function proximoTurno(f: FotoDoPlanejamento, agora: Date): DecisaoDoTurno | null {
  if (f.encerrada || f.turnoEmCurso) return null
  const t = f.ultimoTurno

  // avisa uma vez: já houve aviso depois do que o motivou (última revisão ou último turno)
  const marco = Math.max(f.revisao?.criadaEm.getTime() ?? 0, t?.em.getTime() ?? 0)
  const avisar = (texto: string): DecisaoDoTurno | null =>
    f.ultimoAvisoEm !== null && f.ultimoAvisoEm.getTime() >= marco
      ? null
      : { tipo: 'avisar_dono', texto }

  if (f.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
    return avisar(AVISO_DAS_FALHAS)
  }
  if (t?.falhou && t.tentarDepoisDe !== null && t.tentarDepoisDe > agora) return null
  const podePerguntar = f.nivel === 'planejar_comigo' && f.perguntasFeitas < MAX_PERGUNTAS
  const planejar = (motivo: Extract<DecisaoDoTurno, { tipo: 'planejar' }>['motivo']) =>
    ({ tipo: 'planejar', motivo, podePerguntar }) as const

  if (f.donoNaoLido) return planejar('resposta')
  // pergunta sem resposta: a vez é do dono, seja qual for o estado do plano
  if (f.ultimaMensagem?.autor === 'fabrica' && f.ultimaMensagem.tipo === 'pergunta') return null
  if (f.revisao === null) return f.ultimaMensagem === null ? planejar('inicio') : null

  const esgotou = f.revisoesDesdeODono >= MAX_REVISOES_SEM_O_DONO
  switch (f.revisao.estado) {
    case 'invalida':
      return esgotou ? avisar(AVISO_DO_PLANO_INVALIDO) : planejar('plano_invalido')
    case 'validada':
      if (f.revisao.critica === null) return { tipo: 'criticar', revisaoId: f.revisao.id }
      return esgotou ? avisar(AVISO_DO_CRITICO) : planejar('ajuste_do_critico')
    case 'aprovada':
      // F3: a parte que estourou o orçamento é refeita uma vez pela Fábrica, sem o dono
      return f.etapaEstourada ? planejar('orcamento') : null
    default:
      return null
  }
}

/**
 * O estado da versão depois da crítica. Aprovada pelo crítico, espera o dono (ou a política). Reprovada, volta ao
 * planejador; mas no limite de versões sem o dono ela para de dar voltas e fica para ele aprovar assim mesmo ou
 * dizer o que mudar, com os apontamentos à vista.
 */
export function estadoDepoisDaCritica(
  veredito: 'aprovado' | 'ajustar',
  revisoesDesdeODono: number,
): 'criticada' | 'validada' {
  return veredito === 'aprovado' || revisoesDesdeODono >= MAX_REVISOES_SEM_O_DONO
    ? 'criticada'
    : 'validada'
}

/**
 * Política do crítico: só achado de gravidade alta pede outra versão. Médios e baixos não bloqueiam; ficam
 * na crítica como riscos que o dono vê ao aprovar. Vale o que os achados dizem, não o veredito do agente.
 */
export function vereditoDaCritica(c: {
  veredito: 'aprovado' | 'ajustar'
  achados: { gravidade: 'alta' | 'media' | 'baixa' }[]
}): 'aprovado' | 'ajustar' {
  return c.achados.some((a) => a.gravidade === 'alta') ? 'ajustar' : 'aprovado'
}

/**
 * Caminhos que nunca são "baixo risco", diga o planejador o que disser: dados, migrações, autorização,
 * dependências, automação do repositório e infraestrutura. Comparados sem diferenciar maiúsculas.
 */
/**
 * Sempre o dono, declare o plano mestre o que declarar: segredo, glob que pega tudo, o que verifica a própria
 * demanda (CI, configs de teste, lint e tipos) e o que controla a Fábrica, a autorização do Flow e a
 * infraestrutura (revisão do #381). Comparados sem diferenciar maiúsculas.
 */
export const SEMPRE_O_DONO: readonly RegExp[] = [
  /(^|\/)\.env/,
  /(^|\/)\.npmrc$/,
  /^\*\*?$/,
  /(^|\/)\.github\/workflows\//,
  /(^|\/)vitest[^/]*\.config\.[a-z]+$/,
  /(^|\/)\.?eslint[^/]*$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /(^|\/)playwright[^/]*\.config\.[a-z]+$/,
  /(^|\/)\.prettierrc[^/]*$/,
  /^fabrica\//,
  /(^|\/)src\/modules\/fabrica-operacao\/(gates[^/]*|avaliador|turnos)\.ts$/,
  /(^|\/)src\/middleware\.ts$/,
  /(^|\/)src\/lib\/(auth|autoriz)/,
  /(^|\/)\.husky\//,
  /(^|\/)caddyfile/,
  /(^|\/)docker-compose/,
  /(^|\/)scripts\/infra\//,
]

type Toca = {
  dados: 'nenhum' | 'so_leitura' | 'escrita' | 'migracao'
  autorizacao: boolean
  dependencias: boolean
  infra: boolean
}
const escreveDados = (t: Toca) => t.dados === 'escrita' || t.dados === 'migracao'
/** Sensíveis que o plano mestre pode liberar pelo `toca` aprovado (decisão 11). */
export const DECLARAVEIS: readonly { r: RegExp; pode: (t: Toca) => boolean }[] = [
  { r: /(^|\/)prisma\//, pode: escreveDados },
  { r: /(^|\/)migrations?\//, pode: escreveDados },
  { r: /\.sql$/, pode: escreveDados },
  { r: /(^|\/)auth/, pode: (t) => t.autorizacao },
  { r: /autoriz/, pode: (t) => t.autorizacao },
  { r: /(^|\/)package\.json$/, pode: (t) => t.dependencias },
  { r: /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/, pode: (t) => t.dependencias },
  { r: /(^|\/)dockerfile/, pode: (t) => t.infra },
  { r: /(^|\/)\.github\//, pode: (t) => t.infra },
  { r: /(^|\/)scripts\//, pode: (t) => t.infra },
  { r: /(^|\/)[^/]*\.config\.[a-z]+$/, pode: (t) => t.infra },
]

/**
 * Caminhos que nunca são "baixo risco", diga o planejador o que disser: cada um ou tem regra declarável no plano
 * mestre ou é sempre do dono (as duas listas formam esta; não se distanciam).
 */
export const SENSIVEIS: readonly RegExp[] = [...SEMPRE_O_DONO, ...DECLARAVEIS.map((d) => d.r)]
/** Arquivo (caminho real ou glob declarado) que nunca é de baixo risco. */
export const ehArquivoSensivel = (caminho: string): boolean =>
  SENSIVEIS.some((r) => r.test(caminho.toLowerCase()))

/**
 * Na aprovação pela política, só comandos de verificação conhecidos (o dono não viu o comando): scripts e testes
 * do próprio repositório, por pnpm, npm, npx vitest ou node num arquivo dele. D88: a lista cresceu para os
 * repositórios que não usam pnpm puro (`npm --prefix front run ...`, `corepack pnpm ...`), que iam todos ao dono.
 */
const ARGS = String.raw`(?: [\w./@:=-]+)*`
const PNPM_CONHECIDO = String.raw`(?:corepack )?pnpm (?:install --frozen-lockfile|test|lint|typecheck|format:check|exec vitest(?: run)?|test:integration|run [\w:-]+)${ARGS}`
const NPM_CONHECIDO = String.raw`npm (?:--prefix [\w./-]+ )?(?:test|ci|run [\w:-]+)${ARGS}`
const NPX_CONHECIDO = String.raw`npx vitest run${ARGS}`
/** Um arquivo do repositório (caminho relativo, sem `..`, nunca `-e`). */
const NODE_CONHECIDO = String.raw`node (?![/-])(?![^ ]*\.\.)[\w./@-]+\.(?:m?js|ts)${ARGS}`
/** Busca de texto só leitura num arquivo do repositório: padrão entre aspas simples, caminho relativo. */
const BUSCA_DE_TEXTO = String.raw`grep -q[FE]? '(?!-)[^'\n]*' (?![/-])(?![^ ]*\.\.)[\w./@-]+`
const PARTE = `(?:${PNPM_CONHECIDO}|${NPM_CONHECIDO}|${NPX_CONHECIDO}|${NODE_CONHECIDO}|${BUSCA_DE_TEXTO})`
const VERIFICACAO_DA_POLITICA = new RegExp(`^${PARTE}(?: && ${PARTE})*$`)

/** Os mesmos rótulos da tela; aqui para esta regra pura não depender da apresentação. */
const NOME_DO_NIVEL: Record<NivelDaDemanda, string> = {
  planejar_comigo: 'Planejar comigo',
  aprovar_desenho: 'Aprovar desenho',
  vai_sozinho: 'Vai sozinho',
}

interface PlanoParaAPolitica {
  nivel: NivelDaDemanda
  temTela: boolean
  conteudo: unknown
  critica: 'aprovado' | 'ajustar' | null
  /** Textos dos achados médios do crítico: ficam como risco na crítica, visíveis na demanda; não chamam o dono (D88). */
  achadosMedios: string[]
  /** Achados altos que o crítico manteve depois do limite de versões: o dono decide se aprova assim mesmo. */
  achadosAltos?: string[]
  etapas: { arquivos: string[]; verificacao: string; tipo: string }[]
  /** Conserto da rodada da noite (D92): só arquivo de `SEMPRE_O_DONO` chama o dono; o resto o revisor do PR confere. */
  daRodadaDaNoite?: boolean
}

/** Arquivo que é sempre do dono (segredo, o que controla a Fábrica, a autorização e a infraestrutura do Flow). */
export const ehSempreDoDono = (caminho: string): boolean =>
  SEMPRE_O_DONO.some((r) => r.test(caminho.toLowerCase()))

/**
 * Por que o plano precisa do dono, em português simples, um item por motivo. Lista vazia: a política aprova
 * sem ele. D88 (dono, 07/12/2026): motivo técnico não chama o dono, porque ele não tem como julgar e o plano
 * ficava horas parado (o conserto da rodada da noite esperou 7 h). Risco da triagem, achado médio do crítico e
 * arquivo sensível declarável (migração, dependência, config) deixaram de ser motivo: quem responde por eles é o
 * crítico, o revisor do PR e a rodada da noite. Continuam chamando o dono: tela, nível diferente de "Vai
 * sozinho", crítico que não aprovou, arquivo de `SEMPRE_O_DONO` e comando de verificação que não é do repositório.
 * A validação determinística (repositório da demanda, caminhos protegidos) já passou antes do crítico.
 */
export function motivosParaODono(e: PlanoParaAPolitica): string[] {
  const doDono = new Set(e.etapas.flatMap((et) => et.arquivos.filter(ehSempreDoDono)))
  const foraDaLista = new Set(
    e.etapas
      .filter((et) => et.tipo === 'implementacao')
      .map((et) => et.verificacao.trim())
      .filter((comando) => !VERIFICACAO_DA_POLITICA.test(comando)),
  )
  const motivoDoArquivo = [...doDono].map(
    (arquivo) => `O plano mexe em um arquivo que só você libera: ${arquivo}`,
  )
  // D92: a rodada vermelha é defeito do main; o conserto não espera o dono por crítico, comando ou nível
  if (e.daRodadaDaNoite) return motivoDoArquivo
  const motivos = [
    ...motivoDoArquivo,
    ...[...foraDaLista].map((comando) =>
      comando === ''
        ? 'Há uma etapa de implementação sem comando de verificação.'
        : `O comando de verificação não está na lista conhecida: “${comando}”`,
    ),
  ]
  if (e.temTela) motivos.push('A demanda tem tela.')
  if (e.nivel !== 'vai_sozinho') {
    motivos.push(`O nível da demanda é “${NOME_DO_NIVEL[e.nivel]}”, não “Vai sozinho”.`)
  }
  if (e.critica !== 'aprovado') {
    for (const texto of e.achadosAltos ?? []) {
      motivos.push(`O crítico ainda vê um problema: ${texto}`)
    }
    motivos.push(
      e.critica === 'ajustar'
        ? 'O crítico não aprovou o plano: pediu ajustes.'
        : 'O plano não foi aprovado pelo crítico: não há crítica.',
    )
  }
  return motivos
}

/** A política aprova sem o dono só quando não há motivo para chamá-lo. */
export function aprovavelPelaPolitica(e: PlanoParaAPolitica): boolean {
  return motivosParaODono(e).length === 0
}

// ---------------------------------------------------------------- filhas do plano mestre (E14b)

/** O escopo aprovado no plano mestre que a política das filhas confere (decisão 11). */
export interface EscopoDoPlanoMestre {
  pedidoDoCliente: boolean
  criterios: string[]
  repositorios: string[]
  toca: {
    dados: 'nenhum' | 'so_leitura' | 'escrita' | 'migracao'
    autorizacao: boolean
    dependencias: boolean
    infra: boolean
  }
}

/**
 * Glob largo demais para a política conferir: começa com `**` ou tem `**` sem pelo menos duas pastas fixas antes
 * (`**\/*`, `src/**`); `src/agenda/**` passa.
 */
export function globLargo(caminho: string): boolean {
  const i = caminho.indexOf('**')
  if (i < 0) return false
  const pastas = caminho.slice(0, i).split('/').filter(Boolean)
  return pastas.length < 2 || pastas.some((p) => p.includes('*'))
}

/**
 * Arquivo permitido pelo que o plano mestre declarou (decisão 11): o que não é sensível passa; o sensível só
 * quando cada regra que ele casa foi declarada no `toca` aprovado; `SEMPRE_O_DONO` e glob largo (`globLargo`) nunca.
 */
export function sensivelDeclarado(caminho: string, toca: EscopoDoPlanoMestre['toca']): boolean {
  const c = caminho.toLowerCase()
  if (globLargo(c)) return false
  if (SEMPRE_O_DONO.some((r) => r.test(c))) return false
  if (!ehArquivoSensivel(c)) return true
  const casadas = DECLARAVEIS.filter((d) => d.r.test(c))
  return casadas.length > 0 && casadas.every((d) => d.pode(toca))
}

const criteriosDoConteudo = (conteudo: unknown): string[] => {
  const c =
    typeof conteudo === 'object' && conteudo !== null
      ? (conteudo as { criterios?: unknown }).criterios
      : undefined
  return Array.isArray(c) ? c.filter((x): x is string => typeof x === 'string') : []
}

/**
 * Filha de plano mestre aprovado (decisão 3 de 30/11): a Fábrica aprova o plano dela sem o dono quando a ideia
 * não é pedido de cliente, o crítico da filha aprovou (sem `alta`; `media` fica como risco visível e **não**
 * impede), cada critério aprovado no plano mestre está nos critérios do plano (sem caixa nem acento), as etapas só
 * usam os repositórios aprovados, os arquivos sensíveis foram declarados no plano mestre e a verificação é da
 * lista conhecida. Fora disso, o dono decide como hoje. `aprovavelPelaPolitica` não muda.
 */
export function aprovavelPeloPlanoMestre(e: {
  planoMestre: EscopoDoPlanoMestre | null
  critica: 'aprovado' | 'ajustar' | null
  conteudo: unknown
  etapas: { arquivos: string[]; verificacao: string; tipo: string; repositorioId: string }[]
}): boolean {
  const pm = e.planoMestre
  if (pm === null || pm.pedidoDoCliente || e.critica !== 'aprovado') return false
  const doPlano = new Set(criteriosDoConteudo(e.conteudo).map(normalizado))
  if (!pm.criterios.every((c) => doPlano.has(normalizado(c)))) return false
  const repositorios = new Set(pm.repositorios)
  return e.etapas.every(
    (et) =>
      repositorios.has(et.repositorioId) &&
      et.arquivos.every((a) => sensivelDeclarado(a, pm.toca)) &&
      (et.tipo !== 'implementacao' || VERIFICACAO_DA_POLITICA.test(et.verificacao.trim())),
  )
}

const DADOS = ['nenhum', 'so_leitura', 'escrita', 'migracao'] as const

/** O `Demanda.escopoDoPlano` guardado na aprovação, lido de novo; fora do formato, nenhum (a política não aprova). */
export function lerEscopoDoPlano(v: unknown): {
  repositorios: string[]
  toca: EscopoDoPlanoMestre['toca']
  foraDoEscopo: string[]
  /** Gravado na aprovação; ausente, conta como pedido de cliente (vai ao dono). */
  pedidoDoCliente: boolean
} | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const t = (typeof o.toca === 'object' && o.toca !== null ? o.toca : {}) as Record<string, unknown>
  const textos = (x: unknown) =>
    Array.isArray(x) && x.every((i) => typeof i === 'string') ? (x as string[]) : null
  const repositorios = textos(o.repositorios)
  const dados = DADOS.find((d) => d === t.dados)
  const booleano = (x: unknown) => (typeof x === 'boolean' ? x : null)
  const [autorizacao, dependencias, infra] = [t.autorizacao, t.dependencias, t.infra].map(booleano)
  if (repositorios === null || dados === undefined) return null
  if (autorizacao === null || dependencias === null || infra === null) return null
  return {
    repositorios,
    toca: { dados, autorizacao: autorizacao!, dependencias: dependencias!, infra: infra! },
    foraDoEscopo: textos(o.foraDoEscopo) ?? [],
    pedidoDoCliente: typeof o.pedidoDoCliente === 'boolean' ? o.pedidoDoCliente : true,
  }
}
