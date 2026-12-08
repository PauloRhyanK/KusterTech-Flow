/**
 * Ciclo de vida da etapa (Fábrica 2.0): funções puras. Uma etapa de implementação tem no máximo um PR;
 * uma etapa de leitura (pesquisa, revisão, QA) nunca abre PR. Transição inválida devolve a mesma etapa.
 * Contadores só crescem: nenhuma transição os reinicia.
 */
import { MAX_FALHAS_DE_AMBIENTE, ehFalhaDeAmbiente } from './falhas'
import type { DecisaoDeGate } from './gates'
import { globsSobrepoem } from './globs'

export type EstadoDaEtapa =
  | 'pendente'
  | 'executando'
  | 'aguardando_gates'
  /** Etapa de desenho entregue: espera o dono aprovar ou pedir ajuste na página da demanda. */
  | 'aguardando_dono'
  | 'mergeada'
  | 'concluida'
  | 'bloqueada'
  | 'cancelada'

/** `desenho`: o agente desenha a tela num HTML; o dono aprova antes do código (sem PR). */
export type TipoDaEtapa = 'implementacao' | 'leitura' | 'desenho'

export interface Etapa {
  id: string
  tipo: TipoDaEtapa
  repo: string
  arquivos: string[]
  dependeDe: string[]
  prioridade: number
  criadaEm: string
  estado: EstadoDaEtapa
  falhasTecnicas: number
  /** Falhas de ambiente seguidas (D2): só medem a espera, não são teto; zeram com outro resultado. */
  falhasDeAmbiente?: number
  correcoes: number
  prUrl: string | null
  motivo: string | null
  /**
   * F2b: PR aberto por uma sessão. O agente roda nela para resolver o conflito com a base e para corrigir o que a
   * revisão pediu (até `MAX_CORRECOES_DA_SESSAO`); depois disso a reprovação a cancela e o PR volta para a sessão.
   */
  externa?: boolean
}

/** Por que a execução terminou sem PR (F1 da esteira); o worker antigo não manda e vale `sem_mudancas`. */
export const MOTIVOS_SEM_PR = [
  'sem_mudancas',
  'checagem_vermelha',
  'fora_do_escopo',
  'desenho_sem_arquivo',
  'nao_implementacao',
] as const
export type MotivoSemPr = (typeof MOTIVOS_SEM_PR)[number]

export const ROTULO_SEM_PR: Record<MotivoSemPr, string> = {
  sem_mudancas: 'o agente não mudou nada',
  checagem_vermelha: 'a checagem rápida ficou vermelha',
  fora_do_escopo: 'o agente mexeu em arquivos fora da etapa',
  desenho_sem_arquivo: 'o desenho não foi escrito',
  nao_implementacao: 'etapa sem código',
}

/** Começo do pedido que a tentativa sem PR deixa para a próxima execução (o `levaPedido` reconhece). */
export const PREFIXO_SEM_PR = 'A última tentativa não chegou ao PR'
const LIMITE_DO_PEDIDO = 4000

/** O pedido da próxima execução com o porquê da tentativa que não chegou ao PR; guarda o fim (o erro). */
export function pedidoDaTentativaSemPr(
  anterior: string | null,
  motivo: MotivoSemPr,
  resumo: string | null,
): string {
  const novo = `${PREFIXO_SEM_PR} (${ROTULO_SEM_PR[motivo]}):\n${resumo ?? ''}`.trimEnd()
  const texto = anterior ? `${anterior}\n\n${novo}` : novo
  if (texto.length <= LIMITE_DO_PEDIDO) return texto
  // o pedido de resolver o conflito abre o texto e nunca sai no corte: é ele que deixa o agente voltar ao PR de sessão
  if (ehPedidoDeConflito(anterior)) {
    const resto = LIMITE_DO_PEDIDO - PEDIDO_DO_CONFLITO.length - 2
    return `${PEDIDO_DO_CONFLITO}\n\n${texto.slice(texto.length - resto)}`
  }
  return texto.slice(texto.length - LIMITE_DO_PEDIDO)
}

/** Motivos em que nada foi enviado: a etapa refaz com o pedido, mesmo com PR aberto. */
export const ehSemPrQueRefaz = (motivo: MotivoSemPr | undefined) =>
  motivo === 'checagem_vermelha' || motivo === 'fora_do_escopo'

export type ResultadoDaExecucao =
  | { tipo: 'pr_aberto'; prUrl: string; semChecagem?: true }
  | { tipo: 'sem_pr'; motivo?: MotivoSemPr; resumo?: string }
  | { tipo: 'falha_tecnica'; motivo: string }
  | { tipo: 'limite_de_uso'; retornoEm: string | null }
  | { tipo: 'erro_de_configuracao'; motivo: string }
  | { tipo: 'saida_invalida'; motivo: string }
  | { tipo: 'cancelada' }
  | { tipo: 'incerto' }
  /** O HTML do desenho foi guardado como arquivo da demanda. */
  | { tipo: 'desenho'; arquivoId: string }

export interface Limites {
  maxCorrecoes: number
  maxFalhasTecnicas: number
}

/** F3 da esteira: viram contadores; o teto real é o orçamento por etapa (`orcamento.ts`). */
export const LIMITES_PADRAO: Readonly<Limites> = { maxCorrecoes: 50, maxFalhasTecnicas: 50 }

const PRONTAS: readonly EstadoDaEtapa[] = ['mergeada', 'concluida']

/** Pendentes cujas dependências existem e estão todas mergeadas ou concluídas. */
export function etapasElegiveis(etapas: Etapa[]): string[] {
  const contagem = new Map<string, number>()
  for (const e of etapas) contagem.set(e.id, (contagem.get(e.id) ?? 0) + 1)
  const unica = (id: string) => contagem.get(id) === 1 // id duplicado não é confiável
  const estados = new Map(etapas.filter((e) => unica(e.id)).map((e) => [e.id, e.estado]))
  return etapas
    .filter(
      (e) =>
        unica(e.id) &&
        e.estado === 'pendente' &&
        e.dependeDe.every((d) => PRONTAS.includes(estados.get(d) as EstadoDaEtapa)),
    )
    .map((e) => e.id)
}

export function iniciarExecucao(etapa: Etapa): Etapa {
  if (etapa.estado !== 'pendente') return etapa
  return { ...etapa, estado: 'executando', motivo: null }
}

/** Desenho e leitura ficam fora do orçamento (F3): o teto deles continua o de antes. */
export const TETO_SEM_ORCAMENTO = 3

function falhaTecnica(etapa: Etapa, motivo: string, limites: Limites): Etapa {
  const falhasTecnicas = etapa.falhasTecnicas + 1
  const teto =
    etapa.tipo === 'implementacao'
      ? limites.maxFalhasTecnicas
      : Math.min(limites.maxFalhasTecnicas, TETO_SEM_ORCAMENTO)
  return {
    ...etapa,
    falhasTecnicas,
    estado: falhasTecnicas >= teto ? 'bloqueada' : 'pendente',
    motivo,
  }
}

export function aplicarResultado(
  etapa: Etapa,
  r: ResultadoDaExecucao,
  limites: Limites = LIMITES_PADRAO,
): Etapa {
  if (etapa.estado !== 'executando' || typeof r !== 'object' || r === null) return etapa
  if (r.tipo === 'falha_tecnica' && ehFalhaDeAmbiente(r)) {
    // a máquina falhou, não o código: tenta de novo mais tarde, sem gastar o teto nem chamar o dono
    const falhasDeAmbiente = (etapa.falhasDeAmbiente ?? 0) + 1
    if (
      etapa.externa &&
      etapa.correcoes > 0 &&
      falhasDeAmbiente >= MAX_FALHAS_NA_CORRECAO_DA_SESSAO
    ) {
      // a correção do PR de sessão que não fecha por falha da máquina (prazo, rede) volta para a sessão: travar
      // levaria ao dono, que não tem o que decidir
      return reprovarExterna(
        { ...etapa, falhasDeAmbiente },
        `${COMECO_DA_DESISTENCIA} e a máquina falhou ${falhasDeAmbiente} vezes seguidas (${r.motivo})`,
      )
    }
    if (falhasDeAmbiente >= MAX_FALHAS_DE_AMBIENTE) {
      return {
        ...etapa,
        estado: 'bloqueada',
        falhasDeAmbiente,
        motivo: `a máquina falhou ${falhasDeAmbiente} vezes seguidas: ${r.motivo}`,
      }
    }
    return {
      ...etapa,
      estado: 'pendente',
      falhasDeAmbiente,
      motivo: `esperando a máquina: ${r.motivo}`,
    }
  }
  const nova = devolverASessao(aplicarResultadoDaExecucao(etapa, r, limites))
  // limite de uso, cancelamento e incerto não dizem nada sobre a máquina: a sequência continua
  const neutro = r.tipo === 'limite_de_uso' || r.tipo === 'cancelada' || r.tipo === 'incerto'
  return nova === etapa || neutro || !etapa.falhasDeAmbiente
    ? nova
    : { ...nova, falhasDeAmbiente: 0 }
}

/**
 * O PR de sessão que a Fábrica está corrigindo fica fora do orçamento das etapas: sem este teto, a correção que
 * não fecha (checagem vermelha, prazo, nada mudado) repetiria até o teto geral e iria ao dono. Aqui ela volta
 * para a sessão, com o que impediu.
 */
function devolverASessao(nova: Etapa): Etapa {
  if (!nova.externa || nova.correcoes === 0 || nova.estado !== 'pendente') return nova
  if (nova.falhasTecnicas < MAX_FALHAS_NA_CORRECAO_DA_SESSAO) return nova
  return reprovarExterna(
    nova,
    `${COMECO_DA_DESISTENCIA} ${nova.falhasTecnicas} vezes e não conseguiu (${nova.motivo ?? 'sem motivo'})`,
  )
}

/** Começo do motivo quando a Fábrica desiste de corrigir o PR de sessão (o comentário de saída depende dele). */
const COMECO_DA_DESISTENCIA = 'a Fábrica tentou corrigir'

/**
 * O comentário no PR de sessão que saiu da fila. Quando a Fábrica desistiu da correção, o que a revisão tinha
 * pedido vai junto, para a sessão saber o que falta (o motivo só diz o que impediu a correção).
 */
export const comentarioDaSaida = (motivos: string, pedido: string | null = null) =>
  `Saiu da fila: ${motivos}.${
    pedido?.trim() && motivos.startsWith(COMECO_DA_DESISTENCIA)
      ? ` O que a revisão pediu: ${pedido.trim()}.`
      : ''
  } Corrija e ponha o rótulo fila de novo.`

function aplicarResultadoDaExecucao(etapa: Etapa, r: ResultadoDaExecucao, limites: Limites): Etapa {
  if (etapa.tipo === 'desenho' && (r.tipo === 'pr_aberto' || r.tipo === 'sem_pr')) {
    // desenho nunca abre PR; sem o arquivo, é falha da execução
    return r.tipo === 'pr_aberto'
      ? { ...etapa, estado: 'bloqueada', motivo: 'etapa de desenho abriu PR' }
      : falhaTecnica(etapa, 'o desenho não foi escrito', limites)
  }
  switch (r.tipo) {
    case 'desenho':
      if (etapa.tipo !== 'desenho') {
        return {
          ...etapa,
          estado: 'bloqueada',
          motivo: 'desenho entregue numa etapa que não é de desenho',
        }
      }
      return { ...etapa, estado: 'aguardando_dono', motivo: null }
    case 'pr_aberto':
      if (etapa.tipo === 'leitura') {
        return { ...etapa, estado: 'bloqueada', motivo: 'etapa de leitura abriu PR' }
      }
      if (typeof r.prUrl !== 'string' || r.prUrl === '')
        return falhaTecnica(etapa, 'PR sem URL', limites)
      if (etapa.prUrl !== null && etapa.prUrl !== r.prUrl) {
        // uma etapa tem no máximo um PR: a correção continua no mesmo
        return { ...etapa, estado: 'bloqueada', motivo: `segundo PR na mesma etapa: ${r.prUrl}` }
      }
      return { ...etapa, estado: 'aguardando_gates', prUrl: r.prUrl, motivo: null }
    case 'sem_pr': {
      if (etapa.tipo === 'leitura') return { ...etapa, estado: 'concluida', motivo: null }
      if (ehSemPrQueRefaz(r.motivo)) {
        // nada foi enviado: o PR (se houver) ficou como estava; a etapa refaz com o pedido da tentativa
        const resumo = (r.resumo ?? '').trim().slice(0, 300)
        const rotulo = ROTULO_SEM_PR[r.motivo!]
        return falhaTecnica(etapa, resumo ? `${rotulo}: ${resumo}` : rotulo, limites)
      }
      if (etapa.prUrl !== null) {
        // a correção não mudou nada: o PR volta aos gates (o avaliador segue o head atual do GitHub). Se a
        // reprovação foi da verificação, o serviço apaga a vermelha e ela roda de novo; se foi da revisão, o
        // veredito fica e o gate pede outra correção. Conta como falha técnica: tem teto.
        const depois = falhaTecnica(etapa, 'a correção não mudou nada no PR', limites)
        return depois.estado === 'bloqueada' ? depois : { ...depois, estado: 'aguardando_gates' }
      }
      return falhaTecnica(etapa, 'execução terminou sem PR', limites)
    }
    case 'falha_tecnica':
    case 'saida_invalida':
      return falhaTecnica(etapa, r.motivo, limites)
    case 'limite_de_uso':
      return {
        ...etapa,
        estado: 'pendente',
        motivo: r.retornoEm ? `limite de uso até ${r.retornoEm}` : 'limite de uso',
      }
    case 'erro_de_configuracao':
      return { ...etapa, estado: 'bloqueada', motivo: r.motivo }
    case 'cancelada':
      return { ...etapa, estado: 'pendente', motivo: 'cancelada' }
    case 'incerto':
      return { ...etapa, motivo: 'reconciliar antes de repetir' }
    default:
      return etapa // tipo desconhecido vindo de fora
  }
}

/** Recusas do desenho antes de a demanda voltar para o dono planejar (o mesmo limite do Flow). */
export const MAX_AJUSTES_DO_DESENHO = 3

/**
 * O dono decidiu sobre o desenho na página da demanda: aprovado libera as etapas de código; ajuste volta
 * para o agente com o pedido (até 3; depois a etapa trava e a demanda volta para o planejamento).
 */
export function aplicarDecisaoDoDesenho(
  etapa: Etapa,
  decisao: { tipo: 'aprovado' } | { tipo: 'ajuste'; texto: string },
): Etapa {
  if (etapa.tipo !== 'desenho') return etapa
  // aprovado também vale para a etapa ainda pendente quando a demanda já passou do desenho
  if (decisao.tipo === 'aprovado') {
    return etapa.estado === 'aguardando_dono' || etapa.estado === 'pendente'
      ? { ...etapa, estado: 'concluida', motivo: null }
      : etapa
  }
  if (etapa.estado !== 'aguardando_dono') return etapa
  const correcoes = etapa.correcoes + 1
  if (correcoes >= MAX_AJUSTES_DO_DESENHO) {
    return {
      ...etapa,
      correcoes,
      estado: 'bloqueada',
      motivo: `desenho recusado ${MAX_AJUSTES_DO_DESENHO} vezes`,
    }
  }
  return {
    ...etapa,
    correcoes,
    estado: 'pendente',
    motivo: `ajuste pedido: ${decisao.texto}`.slice(0, 300),
  }
}

const MOTIVO_DA_CORRECAO_SEM_TEXTO = 'a revisão pediu correção sem dizer o motivo'

export function aplicarDecisaoDeGate(
  etapa: Etapa,
  decisao: DecisaoDeGate,
  motivos: string[],
  limites: Limites = LIMITES_PADRAO,
): Etapa {
  if (etapa.estado !== 'aguardando_gates') return etapa
  const texto = motivos.filter((m) => m.trim() !== '').join('; ')
  // a Fábrica corrige o PR da sessão no ramo dele; só depois do teto ele volta para a sessão
  if (etapa.externa && decisao === 'corrigir' && etapa.correcoes >= MAX_CORRECOES_DA_SESSAO)
    return reprovarExterna(etapa, texto)
  switch (decisao) {
    case 'aguardar':
      return etapa
    case 'mergear':
      return { ...etapa, motivo: 'merge solicitado' }
    case 'humano':
      return {
        ...etapa,
        estado: 'bloqueada',
        motivo: texto || 'a revisão pediu o dono sem dizer o motivo',
      }
    case 'corrigir':
      if (etapa.correcoes >= limites.maxCorrecoes) {
        return {
          ...etapa,
          estado: 'bloqueada',
          motivo: `escalar: ${texto || MOTIVO_DA_CORRECAO_SEM_TEXTO}`,
        }
      }
      return {
        ...etapa,
        estado: 'pendente',
        correcoes: etapa.correcoes + 1,
        // no PR de sessão cada correção pedida tem as suas três execuções: o que falhou antes (conflitos
        // resolvidos, correções anteriores) não conta contra esta
        ...(etapa.externa ? { falhasTecnicas: 0 } : {}),
        // sem texto a etapa externa ficaria pendente sem pedido: nenhum worker a pegaria
        motivo: texto || MOTIVO_DA_CORRECAO_SEM_TEXTO,
      }
    default:
      return etapa // decisão desconhecida vinda de fora
  }
}

/**
 * A execução leva o pedido gravado (`pedidoDeCorrecao`): depois de uma correção, numa etapa com PR (o conflito
 * com a base não gasta correção e a retomada zera as correções, mas o pedido continua valendo) e no desenho,
 * cujo pedido é sempre o ajuste do dono.
 */
export function levaPedido(
  e: Pick<Etapa, 'correcoes' | 'prUrl' | 'tipo'> & { pedidoDeCorrecao?: string | null },
): boolean {
  return (
    e.correcoes > 0 ||
    e.prUrl !== null ||
    e.tipo === 'desenho' ||
    (e.pedidoDeCorrecao?.startsWith(PREFIXO_DA_INSTRUCAO) ?? false) ||
    (e.pedidoDeCorrecao?.includes(PREFIXO_SEM_PR) ?? false)
  )
}

/** O começo do pedido que leva a instrução do dono ao retomar (D6): vai ao agente mesmo sem PR. */
export const PREFIXO_DA_INSTRUCAO = 'Instrução do dono ao retomar: '

/** O texto com que o Decidir retoma depois de mergear o PR da trava: registro, não instrução ao agente. */
export const textoDaRetomadaDoMerge = (numero: number) => `PR #${numero} mergeado pelo Flow.`
const RETOMADA_DO_MERGE = /^PR #\d+ mergeado pelo Flow\.$/
/** A retomada é o registro do merge pelo Decidir (o dono aprovou e a App mergeou). */
export const ehRetomadaDoMerge = (resposta: string | null | undefined) =>
  RETOMADA_DO_MERGE.test(resposta?.trim() ?? '')

/** F2b: o "Recusar" do cartão do PR de sessão retoma com este texto; a etapa externa sai da fila. */
export const RESPOSTA_DA_RECUSA_DA_SESSAO = 'Recusado pelo dono.'

/**
 * F2b: a etapa externa travada não volta ao agente quando o dono retoma. Com o merge feito pelo Decidir ela volta
 * aos gates (o avaliador confirma o merge); senão sai da fila como reprovada (comentário no PR, rótulo removido)
 * e a sessão pode corrigir e pôr o rótulo de novo.
 */
export function retomadaDaExterna(
  resposta: string | null | undefined,
): { estado: 'aguardando_gates'; motivo: null } | { estado: 'cancelada'; motivo: string } {
  if (ehRetomadaDoMerge(resposta)) return { estado: 'aguardando_gates', motivo: null }
  const porque =
    resposta?.trim() === RESPOSTA_DA_RECUSA_DA_SESSAO
      ? PORQUE_RECUSADA_PELO_DONO
      : 'o dono pediu nova tentativa'
  return { estado: 'cancelada', motivo: PREFIXO_DA_EXTERNA_REPROVADA + porque }
}

/** O pedido guardado é uma instrução do dono (D6), não o motivo de um gate. */
export const ehInstrucaoDoDono = (pedido: string | null) =>
  pedido?.startsWith(PREFIXO_DA_INSTRUCAO) ?? false

/**
 * O pedido da próxima tentativa quando o dono retoma com um texto (D6): a instrução e por que a etapa travou.
 * Sem texto (ou com o registro do merge), null.
 */
export function pedidoDaRetomada(
  resposta: string | null | undefined,
  motivo: string | null,
): string | null {
  const texto = resposta?.trim() ?? ''
  if (texto === '' || RETOMADA_DO_MERGE.test(texto)) return null
  const pedido = `${PREFIXO_DA_INSTRUCAO}${texto}${motivo ? `\n\nPor que a etapa travou: ${motivo}` : ''}`
  return pedido.length <= 2000
    ? pedido
    : `${pedido.slice(0, 1999).replace(/[\uD800-\uDBFF]$/, '')}…`
}

/** O pedido que vai ao agente quando o GitHub recusa o merge: o worker junta a base no branch antes de rodá-lo. */
export const PEDIDO_DO_CONFLITO =
  'o GitHub recusou o merge: o PR tem conflito com a base. O branch foi atualizado com a base; resolva os ' +
  'conflitos mantendo o que a base trouxe e o que esta etapa precisa.'

/**
 * Conflito com a base (ou regra do repositório) no merge: volta ao agente sem gastar correção (o código foi
 * aprovado; quem mudou foi a base). Conta como falha técnica: no teto trava para o dono. Vale também para o PR de
 * sessão (06/12/2026): o conflito é da Fábrica resolver no ramo da sessão, nunca do dono.
 */
export function aplicarConflitoComABase(etapa: Etapa, limites: Limites = LIMITES_PADRAO): Etapa {
  if (etapa.estado !== 'aguardando_gates') return etapa
  const falhasTecnicas = etapa.falhasTecnicas + 1
  if (falhasTecnicas >= limites.maxFalhasTecnicas) {
    return {
      ...etapa,
      falhasTecnicas,
      estado: 'bloqueada',
      motivo: `o GitHub recusou o merge ${falhasTecnicas} vezes (conflito com a base ou regra do repositório)`,
    }
  }
  return { ...etapa, falhasTecnicas, estado: 'pendente', motivo: PEDIDO_DO_CONFLITO }
}

/**
 * A etapa parada no Decidir cujo PR ficou em conflito com a base: volta ao agente para resolver (o dono nunca
 * resolve conflito, e o "Aprovar e mergear" num PR em conflito o GitHub recusa). Depois ela passa de novo pela
 * verificação e pela revisão; se ainda precisar do dono, volta ao Decidir já sem conflito. No teto de falhas
 * técnicas fica como está.
 */
export function devolverPorConflito(etapa: Etapa, limites: Limites = LIMITES_PADRAO): Etapa {
  if (etapa.estado !== 'bloqueada' || etapa.prUrl === null) return etapa
  const falhasTecnicas = etapa.falhasTecnicas + 1
  if (falhasTecnicas >= limites.maxFalhasTecnicas) return etapa
  return { ...etapa, falhasTecnicas, estado: 'pendente', motivo: PEDIDO_DO_CONFLITO }
}

/**
 * O pedido guardado é o de resolver o conflito com a base, mesmo com as tentativas sem PR acrescentadas depois
 * (`pedidoDaTentativaSemPr` mantém o começo).
 */
export const ehPedidoDeConflito = (pedido: string | null | undefined): boolean =>
  pedido?.startsWith(PEDIDO_DO_CONFLITO) ?? false

/**
 * Quantas vezes a Fábrica corrige o PR de uma sessão (o que a revisão pediu) antes de devolvê-lo a ela. Até
 * 07/12/2026 a primeira reprovação já devolvia, e o PR ficava parado com worker livre esperando a sessão.
 */
export const MAX_CORRECOES_DA_SESSAO = 3
/** Execuções da correção que podem falhar (sem entregar) antes de o PR voltar para a sessão. */
export const MAX_FALHAS_NA_CORRECAO_DA_SESSAO = 3

/**
 * O agente roda na etapa: sempre na da Fábrica; no PR de sessão, quando há o que fazer nele (o conflito com a
 * base ou a correção que a revisão pediu). Sem pedido, o PR de sessão só passa pelos gates.
 */
export const rodaNoAgente = (e: { externa: boolean; pedidoDeCorrecao: string | null }): boolean =>
  !e.externa || (e.pedidoDeCorrecao ?? '').trim() !== ''

/** Começo do motivo da etapa externa reprovada (o comentário no PR leva o resto). */
export const PREFIXO_DA_EXTERNA_REPROVADA = 'PR de sessão reprovado: '
const PORQUE_RECUSADA_PELO_DONO = 'recusado pelo dono'
/** O motivo da etapa externa cujo PR foi fechado sem merge (o avaliador grava). */
export const MOTIVO_DA_SESSAO_FECHADA = 'o PR de sessão foi fechado sem merge'

/** Quanto a demanda de um PR de sessão reprovado espera a sessão corrigir e pôr o rótulo de novo. */
export const ESPERA_DA_SESSAO_MS = 2 * 60 * 60 * 1000

/** O dono recusou ou o PR foi fechado: não há correção a esperar. */
const ehSaidaDefinitiva = (motivo: string | null): boolean =>
  motivo === PREFIXO_DA_EXTERNA_REPROVADA + PORQUE_RECUSADA_PELO_DONO ||
  motivo === MOTIVO_DA_SESSAO_FECHADA

/**
 * Demanda de PR de sessão cuja etapa (externa) saiu da fila: ficava aberta em "desenvolvida" para sempre, sem
 * cartão e sem nada rodando. Recusada pelo dono ou com o PR fechado, encerra na hora; reprovada pelos gates,
 * encerra depois de `ESPERA_DA_SESSAO_MS` sem a sessão voltar. Se o PR voltar depois, nasce uma demanda nova.
 */
export function sessaoQueSaiu(
  etapas: readonly {
    externa: boolean
    estado: string
    motivo: string | null
    atualizadaEm: Date
  }[],
  agora: Date,
): boolean {
  if (etapas.length === 0 || !etapas.every((e) => e.externa && e.estado === 'cancelada'))
    return false
  return etapas.every(
    (e) =>
      ehSaidaDefinitiva(e.motivo) ||
      agora.getTime() - e.atualizadaEm.getTime() >= ESPERA_DA_SESSAO_MS,
  )
}

/** Depois do teto de correções da Fábrica (ou recusada), a etapa externa sai (cancelada): a sessão corrige o próprio PR. */
function reprovarExterna(etapa: Etapa, motivos: string): Etapa {
  return { ...etapa, estado: 'cancelada', motivo: PREFIXO_DA_EXTERNA_REPROVADA + motivos }
}

/** O merge é um fato externo: só a confirmação (GitHub) move para `mergeada`. */
export function confirmarMerge(etapa: Etapa): Etapa {
  if (etapa.estado !== 'aguardando_gates') return etapa
  return { ...etapa, estado: 'mergeada', motivo: null }
}

type Ocupacao = Pick<Etapa, 'repo' | 'arquivos'> & { tipo?: TipoDaEtapa }

/** Só implementação mexe no repositório: desenho e leitura não ocupam vaga nem esperam por uma. */
const mexeNoRepositorio = (e: Ocupacao) => (e.tipo ?? 'implementacao') === 'implementacao'

export function colidem(a: Ocupacao, b: Ocupacao): boolean {
  if (!mexeNoRepositorio(a) || !mexeNoRepositorio(b)) return false
  if (a.repo.toLowerCase() !== b.repo.toLowerCase()) return false
  return escopo(a).some((x) => escopo(b).some((y) => globsSobrepoem(x, y)))
}

/** Sem arquivos declarados, a etapa vale pelo repositório inteiro. */
const escopo = (e: Pick<Etapa, 'arquivos'>) => (e.arquivos.length > 0 ? e.arquivos : ['**'])

const numero = (n: number) => (Number.isFinite(n) ? n : 0)

/** Ids a iniciar: prioridade maior primeiro, depois a mais antiga; nunca colide com quem já roda. */
export function admitir(candidatas: Etapa[], ativas: Etapa[], vagas: number): string[] {
  if (!Number.isFinite(vagas) || vagas <= 0) return []
  const ordem = [...candidatas].sort(
    (a, b) => numero(b.prioridade) - numero(a.prioridade) || a.criadaEm.localeCompare(b.criadaEm),
  )
  const ocupando = [...ativas]
  const admitidas: string[] = []
  for (const c of ordem) {
    if (admitidas.length >= vagas) break
    if (ocupando.some((o) => colidem(c, o))) continue
    admitidas.push(c.id)
    ocupando.push(c)
  }
  return admitidas
}

/** A etapa que o dono descartou e as que dependiam dela: saem do plano (a demanda segue com as outras). */
export const MOTIVO_DESCARTADA_PELO_DONO = 'descartada pelo dono'
export const MOTIVO_DEPENDIA_DA_DESCARTADA = 'dependia de parte descartada pelo dono'
export const ehEtapaDescartada = (e: { estado: string; motivo: string | null }) =>
  e.estado === 'cancelada' &&
  (e.motivo === MOTIVO_DESCARTADA_PELO_DONO || e.motivo === MOTIVO_DEPENDIA_DA_DESCARTADA)
