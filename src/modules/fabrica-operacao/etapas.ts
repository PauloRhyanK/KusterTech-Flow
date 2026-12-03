/**
 * Ciclo de vida da etapa (Fábrica 2.0): funções puras. Uma etapa de implementação tem no máximo um PR;
 * uma etapa de leitura (pesquisa, revisão, QA) nunca abre PR. Transição inválida devolve a mesma etapa.
 * Contadores só crescem: nenhuma transição os reinicia.
 */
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
  correcoes: number
  prUrl: string | null
  motivo: string | null
}

export type ResultadoDaExecucao =
  | { tipo: 'pr_aberto'; prUrl: string }
  | { tipo: 'sem_pr' }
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

export const LIMITES_PADRAO: Readonly<Limites> = { maxCorrecoes: 2, maxFalhasTecnicas: 3 }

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

function falhaTecnica(etapa: Etapa, motivo: string, limites: Limites): Etapa {
  const falhasTecnicas = etapa.falhasTecnicas + 1
  return {
    ...etapa,
    falhasTecnicas,
    estado: falhasTecnicas >= limites.maxFalhasTecnicas ? 'bloqueada' : 'pendente',
    motivo,
  }
}

export function aplicarResultado(
  etapa: Etapa,
  r: ResultadoDaExecucao,
  limites: Limites = LIMITES_PADRAO,
): Etapa {
  if (etapa.estado !== 'executando' || typeof r !== 'object' || r === null) return etapa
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

export function aplicarDecisaoDeGate(
  etapa: Etapa,
  decisao: DecisaoDeGate,
  motivos: string[],
  limites: Limites = LIMITES_PADRAO,
): Etapa {
  if (etapa.estado !== 'aguardando_gates') return etapa
  const texto = motivos.join('; ')
  switch (decisao) {
    case 'aguardar':
      return etapa
    case 'mergear':
      return { ...etapa, motivo: 'merge solicitado' }
    case 'humano':
      return { ...etapa, estado: 'bloqueada', motivo: texto }
    case 'corrigir':
      if (etapa.correcoes >= limites.maxCorrecoes) {
        return { ...etapa, estado: 'bloqueada', motivo: `escalar: ${texto}` }
      }
      return { ...etapa, estado: 'pendente', correcoes: etapa.correcoes + 1, motivo: texto }
    default:
      return etapa // decisão desconhecida vinda de fora
  }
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
