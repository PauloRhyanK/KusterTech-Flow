import type { ComparacaoDaFonte, ExecucaoDaFonte } from '@/modules/github/fonte'

export type ModoDePublicacao = 'imediato' | 'lote'
export type EstadoDoPedido =
  | 'na_fila'
  | 'verificando'
  | 'publicando'
  | 'publicado'
  | 'recusado'
  | 'dispensado'
  | 'falhou'
  | 'cancelado'
export type SituacaoDaFila = 'normal' | 'consertando' | 'parado'
export type EstadoDoConserto = 'aberto' | 'em_curso' | 'com_pr' | 'resolvido' | 'desistiu'
/** Da cabeça em relação à base, como o `compare` do GitHub. */
export type Relacao = 'identico' | 'a_frente' | 'atras' | 'divergente'

export const LIMITE_SEM_FABRICA_MS = 30 * 60_000
export const TETO_DO_CONSERTO_MS = 60 * 60_000
export const FOLGA_DO_TETO_MS = 15 * 60_000
export const LIMITE_VERIFICANDO_MS = 30 * 60_000
export const ESPERA_PELA_EXECUCAO_MS = 10 * 60_000
export const HORA_DO_LOTE_PADRAO = '22:00'

const FUSO_DO_LOTE = 'America/Sao_Paulo'

export const MOTIVOS = {
  foraDeMain: 'o commit não está em main',
  jaNoAr: 'já está no ar',
  naoConfigurada: 'publicação não configurada',
  repetido: 'pedido repetido: igual a um pedido na fila',
  historicoReescrito: 'o commit no ar não está mais em main (histórico reescrito)',
  execucaoSumiu: 'a execução sumiu ou foi cancelada no GitHub',
  execucaoNaoEncontrada: 'a execução não foi encontrada depois do disparo',
  repositorioDesvinculado: 'o repositório saiu do projeto',
  semFabrica: 'a Fábrica não pegou o conserto em 30 min',
  teto: 'o conserto passou do teto de 1 h',
  desistiu: 'o agente não conseguiu consertar',
  prFechado: 'o PR do conserto foi fechado sem merge',
  falhouDeNovo: 'a publicação seguinte falhou de novo',
} as const

export function motivoDeBaseAntiga(n: number): string {
  return n <= 1
    ? 'base antiga: não contém a última publicação'
    : `base antiga: não contém as ${n} últimas publicações`
}

const RELACOES: Record<ComparacaoDaFonte['status'], Relacao> = {
  ahead: 'a_frente',
  behind: 'atras',
  identical: 'identico',
  diverged: 'divergente',
}

export function relacaoDoCompare(status: ComparacaoDaFonte['status']): Relacao {
  return RELACOES[status]
}

/** A execução disparada leva o commit inteiro no título (`run-name: publicar <commit>`); a lista vem da mais nova para a mais antiga. */
export function procurarExecucaoDoCommit(
  execucoes: readonly ExecucaoDaFonte[],
  commit: string,
): ExecucaoDaFonte | null {
  return execucoes.find((e) => e.titulo.split(/\s+/).includes(commit)) ?? null
}

export interface EntradaDaAvaliacao {
  commitNoAr: string | null
  noArEmMain: boolean
  /** De main em relação ao commit pedido: a_frente ou identico quer dizer que o commit está em main. */
  relacaoComMain: Relacao | 'desconhecido'
  /** Do commit pedido em relação ao que está no ar. */
  relacaoComNoAr: Relacao | null
  publicacoesAusentes: number
}

export type Avaliacao =
  | { resultado: 'aceito' }
  | { resultado: 'recusado' | 'dispensado'; motivo: string }
  /** Há algo no ar mas a comparação com ele não veio: não aceita nem publica; o pedido volta à verificação. */
  | { resultado: 'tentar_de_novo' }

export function avaliarPedido(e: EntradaDaAvaliacao): Avaliacao {
  if (e.relacaoComMain !== 'a_frente' && e.relacaoComMain !== 'identico') {
    return { resultado: 'recusado', motivo: MOTIVOS.foraDeMain }
  }
  if (e.commitNoAr === null) return { resultado: 'aceito' }
  if (!e.noArEmMain) return { resultado: 'recusado', motivo: MOTIVOS.historicoReescrito }
  switch (e.relacaoComNoAr) {
    case 'identico':
    case 'atras':
      return { resultado: 'dispensado', motivo: MOTIVOS.jaNoAr }
    case 'divergente':
      return { resultado: 'recusado', motivo: motivoDeBaseAntiga(e.publicacoesAusentes) }
    case 'a_frente':
      return { resultado: 'aceito' }
    default:
      return { resultado: 'tentar_de_novo' }
  }
}

/** Quantas das publicações (mais recente primeiro) o commit pedido não contém; nunca menos que 1. */
export function contarPublicacoesAusentes(
  publicados: readonly string[],
  ausentes: readonly string[],
): number {
  const faltam = new Set(ausentes)
  return Math.max(1, publicados.filter((c) => faltam.has(c)).length)
}

export function classificarChegada(e: {
  configurada: boolean
  commit: string | null
  commitNoAr: string | null
  pendentes: readonly { id: string; commit: string | null }[]
}):
  | { resultado: 'aceito' }
  | { resultado: 'recusado'; motivo: string }
  | { resultado: 'dispensado'; motivo: string; atendidoPorId: string | null } {
  if (!e.configurada) return { resultado: 'recusado', motivo: MOTIVOS.naoConfigurada }
  if (e.commit !== null && e.commit === e.commitNoAr) {
    return { resultado: 'dispensado', motivo: MOTIVOS.jaNoAr, atendidoPorId: null }
  }
  const igual = e.pendentes.find((p) => p.commit === e.commit)
  if (igual) {
    return { resultado: 'dispensado', motivo: MOTIVOS.repetido, atendidoPorId: igual.id }
  }
  return { resultado: 'aceito' }
}

/**
 * O commit que o pedido passa a ter com a cabeça de main deste ciclo, ou `null` se não muda.
 * Sem commit, ou pedido que segue main (chegou sem commit), vale a cabeça; commit escolhido por
 * quem pediu nunca muda.
 */
export function commitQueSegueMain(
  p: { commit: string | null; segueMain: boolean },
  cabeca: string,
): string | null {
  if (p.commit !== null && !p.segueMain) return null
  return p.commit === cabeca ? null : cabeca
}

const TRANSICOES: Record<EstadoDoPedido, readonly EstadoDoPedido[]> = {
  na_fila: ['verificando', 'recusado', 'dispensado', 'cancelado'],
  verificando: ['publicando', 'na_fila', 'recusado', 'dispensado'],
  publicando: ['publicado', 'falhou'],
  publicado: [],
  recusado: [],
  dispensado: [],
  falhou: [],
  cancelado: [],
}

export function podeTransicionar(de: EstadoDoPedido, para: EstadoDoPedido): boolean {
  return TRANSICOES[de].includes(para)
}

export interface PedidoNaFila {
  id: string
  commit: string | null
  modo: ModoDePublicacao
  origem: 'fonte' | 'usuario' | 'conserto'
  consertoId: string | null
  estado: 'na_fila' | 'verificando'
  criadoEm: Date
  /** O commit deste pedido passou no teste completo da rodada da noite: é o teto do lote. */
  testado?: boolean
  /** Nova tentativa de uma publicação que já estava saindo e falhou por rede: sai no horário dela. */
  novaTentativa?: boolean
}

export interface EntradaDaEscolha {
  pedidos: readonly PedidoNaFila[]
  publicandoAgora: boolean
  pausado: boolean
  pausaGeral: boolean
  automatico: boolean
  situacao: SituacaoDaFila
  consertoAbertoId: string | null
  horaDoLote: string
  ultimoLoteEm: Date | null
  agora: Date
  /** O repositório está na rodada da noite: o lote só sai com o pedido testado, nunca pelo relógio. */
  loteEsperaTeste?: boolean
}

export type Escolha =
  | { tipo: 'nada' }
  | { tipo: 'continuar'; id: string }
  | {
      tipo: 'publicar'
      ids: string[]
      obrigatorioId: string | null
      lote: Date | null
      /** Lote testado: publica este pedido e só o que o commit dele contém; o resto fica na fila. */
      tetoId?: string
    }

export function escolherProximo(e: EntradaDaEscolha): Escolha {
  const nada: Escolha = { tipo: 'nada' }
  if (e.publicandoAgora || e.pausado || e.pausaGeral || e.situacao === 'parado') return nada
  const emVerificacao = e.pedidos.find((p) => p.estado === 'verificando')
  if (emVerificacao) return { tipo: 'continuar', id: emVerificacao.id }

  const fila = e.pedidos
    .filter((p) => p.estado === 'na_fila')
    .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime())
  const ids = (ps: readonly PedidoNaFila[]) => ps.map((p) => p.id)

  if (e.situacao === 'consertando') {
    const doConserto = fila.find(
      (p) =>
        p.origem === 'conserto' &&
        e.consertoAbertoId !== null &&
        p.consertoId === e.consertoAbertoId,
    )
    if (!doConserto) return nada
    return { tipo: 'publicar', ids: ids(fila), obrigatorioId: doConserto.id, lote: null }
  }

  // Lote da noite: o teste completo passou neste commit. Sai a qualquer hora (a rodada pode terminar depois da
  // meia-noite) e publica só o que ele contém.
  const testado = e.automatico ? fila.filter((p) => p.testado === true).at(-1) : undefined
  if (testado) {
    return {
      tipo: 'publicar',
      ids: ids(fila),
      obrigatorioId: null,
      lote: e.agora,
      tetoId: testado.id,
    }
  }

  if (
    e.automatico &&
    e.loteEsperaTeste !== true &&
    fila.some((p) => p.modo === 'lote') &&
    loteVencido(e.horaDoLote, e.ultimoLoteEm, e.agora)
  ) {
    return {
      tipo: 'publicar',
      ids: ids(fila),
      obrigatorioId: null,
      lote: instanteDoLote(e.agora, e.horaDoLote),
    }
  }
  // "Publicar agora" e "Mudar para imediato": o pedido de usuário imediato publica a fila na hora. O pedido de
  // usuário em modo lote (o que a Fábrica cria em nome de quem aprovou o plano) espera o lote como os outros.
  if (fila.some((p) => p.origem === 'usuario' && p.modo === 'imediato')) {
    return { tipo: 'publicar', ids: ids(fila), obrigatorioId: null, lote: null }
  }
  if (e.automatico) {
    const imediatos = fila.filter((p) => p.modo === 'imediato')
    if (imediatos.length > 0) {
      return { tipo: 'publicar', ids: ids(imediatos), obrigatorioId: null, lote: null }
    }
  }
  // Fila manual: a nova tentativa repete um "Publicar agora" que falhou por rede e sai sozinha no horário dela, sem
  // levar o que chegou depois (isso espera o dono). Na automática ela é imediata e sai com os imediatos.
  const novasTentativas = fila.filter((p) => p.novaTentativa === true)
  if (novasTentativas.length > 0) {
    return { tipo: 'publicar', ids: ids(novasTentativas), obrigatorioId: null, lote: null }
  }
  return nada
}

/**
 * O pedido mais novo que contém o commit de uma nova tentativa a assume (a nova tentativa não é criada) só quando sai
 * tão cedo quanto ela: já está publicando, ou espera a vez por uma regra que o dispara na mesma volta (o imediato e o
 * testado da rodada na fila automática; o "Publicar agora" ou outra nova tentativa em qualquer fila). O que espera o
 * lote da noite, ou o dono na fila manual, não segura a publicação que já estava saindo.
 */
export function assumeANovaTentativa(
  p: Pick<PedidoNaFila, 'modo' | 'origem' | 'testado' | 'novaTentativa'> & { publicando: boolean },
  automatico: boolean,
): boolean {
  if (p.publicando) return true
  if (automatico && p.testado === true) return true
  if (p.modo !== 'imediato') return false
  return automatico || p.origem === 'usuario' || p.novaTentativa === true
}

function partesLocais(instante: Date) {
  const f = FORMATADOR_DO_LOTE
  const p: Record<string, number> = {}
  for (const parte of f.formatToParts(instante)) {
    if (parte.type !== 'literal') p[parte.type] = Number(parte.value)
  }
  return p as {
    year: number
    month: number
    day: number
    hour: number
    minute: number
    second: number
  }
}

const FORMATADOR_DO_LOTE = new Intl.DateTimeFormat('en-US', {
  timeZone: FUSO_DO_LOTE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
})

/** Instante, no dia local (São Paulo) de `agora`, em que o relógio local marca `hora`. */
export function instanteDoLote(agora: Date, hora: string): Date {
  const [h, m] = hora.split(':').map(Number)
  const dia = partesLocais(agora)
  const comoUtc = Date.UTC(dia.year, dia.month - 1, dia.day, h, m)
  let chute = comoUtc
  // O deslocamento do fuso vem do próprio fuso, não de um valor fixo.
  for (let i = 0; i < 2; i++) {
    const l = partesLocais(new Date(chute))
    const local = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute, l.second)
    chute -= local - comoUtc
  }
  return new Date(chute)
}

export function loteVencido(hora: string, ultimoLoteEm: Date | null, agora: Date): boolean {
  const instante = instanteDoLote(agora, hora)
  if (agora.getTime() < instante.getTime()) return false
  return ultimoLoteEm === null || ultimoLoteEm.getTime() < instante.getTime()
}

export function validarHoraDoLote(hora: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hora)
}

/**
 * `contem(a, b)`: o commit do pedido `a` contém o do pedido `b`.
 * O candidato é o pedido mais novo, trocado por qualquer outro que o contenha.
 */
export function escolherCandidato(
  ids: readonly string[],
  contem: (a: string, b: string) => boolean,
  obrigatorioId?: string | null,
): { candidatoId: string; atendidos: string[]; restantes: string[] } {
  const elegiveis =
    obrigatorioId == null
      ? [...ids]
      : ids.filter((id) => id === obrigatorioId || contem(id, obrigatorioId))
  let candidatoId = elegiveis.at(-1) ?? obrigatorioId
  if (candidatoId == null) throw new Error('escolherCandidato: nenhum pedido')
  let mudou = true
  while (mudou) {
    mudou = false
    for (const id of elegiveis) {
      if (id !== candidatoId && contem(id, candidatoId) && !contem(candidatoId, id)) {
        candidatoId = id
        mudou = true
      }
    }
  }
  const outros = ids.filter((id) => id !== candidatoId)
  return {
    candidatoId,
    atendidos: outros.filter((id) => contem(candidatoId, id)),
    restantes: outros.filter((id) => !contem(candidatoId, id)),
  }
}

/** Lote testado: o candidato é o teto (o commit que passou no teste completo) e só entra o que ele contém. */
export function escolherAbaixoDoTeto(
  ids: readonly string[],
  contem: (a: string, b: string) => boolean,
  tetoId: string,
): { candidatoId: string; atendidos: string[]; restantes: string[] } {
  const outros = ids.filter((id) => id !== tetoId)
  return {
    candidatoId: tetoId,
    atendidos: outros.filter((id) => contem(tetoId, id)),
    restantes: outros.filter((id) => !contem(tetoId, id)),
  }
}

export function resultadoDaExecucao(
  run: { status: string; conclusao: string | null } | null,
): 'andando' | 'sucesso' | 'falha' {
  if (run === null) return 'falha'
  if (run.status !== 'completed') return 'andando'
  return run.conclusao === 'success' ? 'sucesso' : 'falha'
}

/** Esperas antes de cada nova tentativa de uma publicação que falhou por rede: 2, 10 e 30 min. */
export const ESPERAS_DA_NOVA_TENTATIVA_MS: readonly number[] = [120_000, 600_000, 1_800_000]

const SINAIS_DE_FALHA_PASSAGEIRA: readonly RegExp[] = [
  /Connection timed out/i,
  /Connection (refused|reset)/i,
  /port 22\b/i,
  /kex_exchange_identification/i,
  /Could not resolve host/i,
  /Temporary failure in name resolution/i,
  /Broken pipe/i,
  /ETIMEDOUT/i,
  /ECONNRESET/i,
  /\b50[234]\b/,
]

/** O fim do log aponta rede ou servidor fora do ar, e não erro do código. Credencial recusada nunca é passageira. */
export function ehFalhaPassageira(trecho: string): boolean {
  if (/Permission denied/i.test(trecho)) return false
  return SINAIS_DE_FALHA_PASSAGEIRA.some((sinal) => sinal.test(trecho))
}

/** `tentativa` é quantas nova tentativas o pedido já é (0 = o pedido original). */
export function novaTentativa(e: {
  trecho: string
  tentativa: number
}): { esperaMs: number } | null {
  const esperaMs = ESPERAS_DA_NOVA_TENTATIVA_MS[e.tentativa]
  if (esperaMs === undefined || !ehFalhaPassageira(e.trecho)) return null
  return { esperaMs }
}

export function aposFalha(
  situacao: SituacaoDaFila,
  eraDoConserto: boolean,
):
  | { situacao: 'consertando'; abrirConserto: true }
  | { situacao: 'parado'; abrirConserto: false; motivo: string } {
  if (situacao === 'normal' && !eraDoConserto) {
    return { situacao: 'consertando', abrirConserto: true }
  }
  return { situacao: 'parado', abrirConserto: false, motivo: MOTIVOS.falhouDeNovo }
}

export function aplicarEstadoReportado(
  atual: EstadoDoConserto,
  reportado: 'em_curso' | 'com_pr' | 'desistiu',
): EstadoDoConserto | null {
  if (reportado === 'em_curso') return atual === 'aberto' ? 'em_curso' : null
  if (reportado === 'com_pr') return atual === 'aberto' || atual === 'em_curso' ? 'com_pr' : null
  return atual === 'aberto' || atual === 'em_curso' ? 'desistiu' : null
}

export function decidirConserto(e: {
  estado: EstadoDoConserto
  abertoEm: Date
  pegoEm: Date | null
  agora: Date
  pr: { estado: 'ABERTO' | 'FECHADO' | 'MERGEADO'; shaMerge: string | null } | null
}):
  | { acao: 'esperar' }
  | { acao: 'parar'; motivo: string }
  | { acao: 'publicar_correcao'; sha: string } {
  if (e.estado === 'desistiu') return { acao: 'parar', motivo: MOTIVOS.desistiu }
  if (e.estado === 'resolvido') return { acao: 'esperar' }
  if (e.estado === 'com_pr') {
    if (e.pr?.estado === 'MERGEADO' && e.pr.shaMerge) {
      return { acao: 'publicar_correcao', sha: e.pr.shaMerge }
    }
    if (e.pr?.estado === 'FECHADO') return { acao: 'parar', motivo: MOTIVOS.prFechado }
    return { acao: 'esperar' }
  }
  if (e.pegoEm === null) {
    return e.agora.getTime() - e.abertoEm.getTime() > LIMITE_SEM_FABRICA_MS
      ? { acao: 'parar', motivo: MOTIVOS.semFabrica }
      : { acao: 'esperar' }
  }
  return e.agora.getTime() - e.pegoEm.getTime() > TETO_DO_CONSERTO_MS + FOLGA_DO_TETO_MS
    ? { acao: 'parar', motivo: MOTIVOS.teto }
    : { acao: 'esperar' }
}

export function verificacaoAtrasada(desde: Date, agora: Date): boolean {
  return agora.getTime() - desde.getTime() > LIMITE_VERIFICANDO_MS
}

// ---------------------------------------------------------------------------------------------
// A versão no ar: o site diz qual commit está publicado (`versao.json`), e o Flow confere.

/** Quanto tempo, depois do workflow verde, o site tem para mostrar o commit publicado. */
export const LIMITE_DA_CONFERENCIA_MS = 3 * 60_000
const LIMITE_DA_URL_DA_VERSAO = 500
const COMMIT_COMPLETO = /^[0-9a-f]{40}$/

export type LeituraDaVersao =
  { tipo: 'lida'; commit: string } | { tipo: 'fora_do_ar'; detalhe: string } | { tipo: 'invalida' }

/** O corpo de `versao.json`: `{"commit": "<sha de 40 hex>"}`; o resto do objeto é ignorado. */
export function interpretarVersao(corpo: string): LeituraDaVersao {
  let json: unknown
  try {
    json = JSON.parse(corpo)
  } catch {
    return { tipo: 'invalida' }
  }
  const commit =
    json !== null && typeof json === 'object' ? (json as { commit?: unknown }).commit : null
  if (typeof commit !== 'string') return { tipo: 'invalida' }
  const normalizado = commit.trim().toLowerCase()
  return COMMIT_COMPLETO.test(normalizado)
    ? { tipo: 'lida', commit: normalizado }
    : { tipo: 'invalida' }
}

/** A URL com `nc=<aleatório>`: nenhum cache no caminho devolve a versão de ontem. */
export function urlSemCache(url: string, aleatorio: string): string {
  const alvo = new URL(url)
  alvo.searchParams.set('nc', aleatorio)
  return alvo.toString()
}

export function validarUrlDaVersao(
  texto: string,
): { ok: true; url: string | null } | { ok: false; erro: string } {
  const url = texto.trim()
  if (url === '') return { ok: true, url: null }
  const erro = {
    ok: false as const,
    erro: 'Informe o endereço completo da versão no ar, começando por https://, sem usuário nem senha.',
  }
  if (url.length > LIMITE_DA_URL_DA_VERSAO) return erro
  let alvo: URL
  try {
    alvo = new URL(url)
  } catch {
    return erro
  }
  if (alvo.protocol !== 'https:' || alvo.username !== '' || alvo.password !== '') return erro
  return { ok: true, url }
}

/**
 * O commit contra o qual um pedido é avaliado ("já está no ar", base antiga). Com a versão no ar
 * configurada, só vale o commit conferido no site: sem conferência, nada é dispensado.
 */
export function noArParaAvaliar(e: {
  urlDaVersao: string | null
  versaoNoAr: string | null
  ultimoPublicado: string | null
}): string | null {
  return e.urlDaVersao ? e.versaoNoAr : e.ultimoPublicado
}

const INICIO_DA_CONFERENCIA = 'o deploy terminou, mas'

/** O motivo é de uma publicação que terminou verde e não apareceu no site. */
export function falhouNaConferencia(motivo: string | null | undefined): boolean {
  return motivo?.startsWith(INICIO_DA_CONFERENCIA) ?? false
}

function motivoDaConferencia(commit: string, leitura: LeituraDaVersao): string {
  const inicio = INICIO_DA_CONFERENCIA
  switch (leitura.tipo) {
    case 'lida':
      return `${inicio} o site no ar mostra a versão ${leitura.commit.slice(0, 7)}, não ${commit.slice(0, 7)}`
    case 'fora_do_ar':
      return `${inicio} a versão no ar não respondeu (${leitura.detalhe})`
    case 'invalida':
      return `${inicio} a versão no ar não traz um commit válido`
  }
}

/**
 * Depois do workflow verde: o pedido só fica publicado quando o site mostra o commit dele, ou um
 * commit que o contém (`relacao`: do commit no site em relação ao pedido, como o `compare`). Até
 * `LIMITE_DA_CONFERENCIA_MS` o Flow lê de novo a cada ciclo; passado o prazo, a publicação falha
 * com o que o site mostrou por último.
 */
export function decidirConferencia(e: {
  commit: string
  leitura: LeituraDaVersao
  relacao: Relacao | 'desconhecido' | null
  desde: Date
  agora: Date
}): { acao: 'publicado'; noAr: string } | { acao: 'esperar' } | { acao: 'falhou'; motivo: string } {
  if (
    e.leitura.tipo === 'lida' &&
    (e.leitura.commit === e.commit || e.relacao === 'a_frente' || e.relacao === 'identico')
  ) {
    return { acao: 'publicado', noAr: e.leitura.commit }
  }
  if (e.agora.getTime() - e.desde.getTime() < LIMITE_DA_CONFERENCIA_MS) return { acao: 'esperar' }
  return { acao: 'falhou', motivo: motivoDaConferencia(e.commit, e.leitura) }
}

/** Mediana das últimas 5 durações (em ms, da mais antiga para a mais nova), em minutos arredondados. */
export function duracaoTipicaEmMin(duracoesMs: readonly number[]): number | null {
  const ultimas = duracoesMs.slice(-5).sort((a, b) => a - b)
  if (ultimas.length === 0) return null
  const meio = Math.floor(ultimas.length / 2)
  const mediana =
    ultimas.length % 2 === 1
      ? (ultimas[meio] ?? 0)
      : ((ultimas[meio - 1] ?? 0) + (ultimas[meio] ?? 0)) / 2
  return Math.round(mediana / 60_000)
}
