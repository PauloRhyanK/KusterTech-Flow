/**
 * A aba "Cotas" da Fábrica (P3f): um cartão por conta de execução, a faixa de aviso da Operação e a
 * etiqueta da execução que foi para outra conta. Regras puras, sem banco (desenho aprovado em
 * 2026-12-01-fabrica-p3-contas-e-cotas-desenho.html). A porcentagem oficial (D5) fica para depois.
 */

import { MODELOS } from './contas'

export type CatalogoDeModelos = Record<string, { valor: string; rotulo: string }[]>

/** Os modelos de `MODELOS` agrupados por executor, na ordem do catálogo. */
export function catalogoDeModelos(): CatalogoDeModelos {
  const catalogo: CatalogoDeModelos = {}
  for (const [valor, m] of Object.entries(MODELOS)) {
    ;(catalogo[m.executor] ??= []).push({ valor, rotulo: m.rotulo })
  }
  return catalogo
}

export interface ContaCadastrada {
  chave: string
  rotulo: string
  executor: string
  ordem: number
  ligada: boolean
  tipo: 'assinatura' | 'api'
  modelos: string[]
  modeloPadrao: string
  /** Só em `api`: os 4 últimos caracteres da chave (a chave cifrada nunca chega aqui). */
  chaveFinal: string | null
  chaveTrocadaEm: Date | null
  /** Nome de quem trocou a chave; nulo se o usuário não existe mais. */
  chaveTrocadaPor: string | null
}

/** Uma execução ou turno de planejamento, com a conta que rodou e a que a regra queria. */
export interface Medida {
  /** Nulo: execução de antes do P3, que só podia ser da principal. */
  conta: string | null
  contaPrevista: string | null
  tokens: number | null
  /** Gasto em US$ (conta de API); nulo em assinatura. */
  custoUsd: number | null
  iniciadaEm: Date
  encerradaEm: Date | null
}

export interface CartaoDeCota {
  chave: string
  rotulo: string
  executor: string
  tipo: 'assinatura' | 'api'
  ligada: boolean
  /** `sem_chave`: conta `api` sem chave, ligada ou não; vale antes dos outros estados. */
  estado: 'livre' | 'sem_cota' | 'sem_login' | 'desligada' | 'sem_chave'
  voltaEm: Date | null
  tokens5h: number
  tokens7d: number
  trocas7d: number
  modelos: string[]
  modeloPadrao: string
  /** Posição da conta na fila (1, 2, ...), para a folha de edição. */
  ordem: number
  /** Só em `api`. */
  chaveApi: { final: string; trocadaEm: Date; trocadaPor: string | null } | null
  /** Soma de `custoUsd` dos últimos 7 dias; nulo em assinatura. */
  gasto7dUsd: number | null
}

export interface FaixaDeAviso {
  tipo: 'atencao' | 'erro'
  texto: string
}

const H = 60 * 60_000
const CONTA_ANTIGA = 'fabrica'

/**
 * `declaradas`: contas que algum worker ativo declara com login conferido (o mesmo recorte do roteamento);
 * `semCotaAte`: até quando cada conta está sem cota.
 */
export function resumoDasCotas(
  contas: readonly ContaCadastrada[],
  medidas: readonly Medida[],
  semCotaAte: ReadonlyMap<string, Date>,
  declaradas: ReadonlySet<string>,
  agora: Date,
): CartaoDeCota[] {
  const desde5h = agora.getTime() - 5 * H
  const desde7d = agora.getTime() - 7 * 24 * H
  return [...contas]
    .sort((a, b) => a.ordem - b.ordem)
    .map((c) => {
      const minhas = medidas.filter((m) => (m.conta ?? CONTA_ANTIGA) === c.chave)
      const somaDesde = (desde: number) =>
        minhas
          .filter((m) => m.encerradaEm !== null && m.encerradaEm.getTime() >= desde)
          .reduce((s, m) => s + (m.tokens ?? 0), 0)
      const volta = semCotaAte.get(c.chave)
      const semCota = volta !== undefined && volta > agora
      const api = c.tipo === 'api'
      const chaveApi =
        api && c.chaveFinal !== null && c.chaveTrocadaEm !== null
          ? { final: c.chaveFinal, trocadaEm: c.chaveTrocadaEm, trocadaPor: c.chaveTrocadaPor }
          : null
      // sem chave vale antes de tudo; depois, conta de API vale como assinatura (o worker precisa declará-la)
      const estado: CartaoDeCota['estado'] =
        api && chaveApi === null
          ? 'sem_chave'
          : !c.ligada
            ? 'desligada'
            : !declaradas.has(c.chave)
              ? 'sem_login'
              : semCota
                ? 'sem_cota'
                : 'livre'
      return {
        chave: c.chave,
        rotulo: c.rotulo,
        executor: c.executor,
        tipo: c.tipo,
        ligada: c.ligada,
        estado,
        voltaEm: estado === 'sem_cota' ? volta! : null,
        tokens5h: somaDesde(desde5h),
        tokens7d: somaDesde(desde7d),
        trocas7d: minhas.filter(
          (m) =>
            m.contaPrevista !== null &&
            m.contaPrevista !== c.chave &&
            m.iniciadaEm.getTime() >= desde7d,
        ).length,
        modelos: c.modelos,
        modeloPadrao: c.modeloPadrao,
        ordem: c.ordem,
        chaveApi,
        gasto7dUsd: api
          ? minhas
              .filter((m) => m.iniciadaEm.getTime() >= desde7d)
              .reduce((s, m) => s + (m.custoUsd ?? 0), 0)
          : null,
      }
    })
}

const NOME_DO_EXECUTOR: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
}

/** Para onde a tarefa foi, visto de quem a regra queria: mesma ferramenta → "na reserva". */
function destino(executorPrevisto: string | undefined, executor: string | undefined): string {
  if (executor !== undefined && executor === executorPrevisto) return 'na reserva'
  return `no ${NOME_DO_EXECUTOR[executor ?? ''] ?? executor ?? 'outra conta'}`
}

const dia = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
const hora = (d: Date) =>
  d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  })

/** `19:00` no mesmo dia, `amanhã, 09:40` no seguinte, `03/12, 09:40` depois (horário de Brasília). */
export function quandoVolta(d: Date, agora: Date): string {
  if (dia(d) === dia(agora)) return hora(d)
  if (dia(d) === dia(new Date(agora.getTime() + 24 * H))) return `amanhã, ${hora(d)}`
  return `${dia(d).slice(0, 5)}, ${hora(d)}`
}

/** Faixa no topo da Operação e da aba Cotas; null enquanto nenhuma conta ligada está sem cota. */
export function faixaDeAviso(cartoes: readonly CartaoDeCota[], agora: Date): FaixaDeAviso | null {
  // conta sem chave não trabalha nem está "sem cota": fica fora da conta
  const ligadas = cartoes.filter((c) => c.ligada && c.estado !== 'sem_chave')
  const semCota = ligadas.filter((c) => c.estado === 'sem_cota')
  const livres = ligadas.filter((c) => c.estado === 'livre')
  if (semCota.length === 0) {
    // todas desligadas ou fora do ar: a fila para sem cota nenhuma acabar
    return cartoes.length > 0 && livres.length === 0
      ? { tipo: 'erro', texto: 'Nenhuma conta pode trabalhar agora. A fila espera.' }
      : null
  }
  if (livres.length === 0) {
    const volta = new Date(Math.min(...semCota.map((c) => c.voltaEm!.getTime())))
    const todas = ligadas.every((c) => c.estado === 'sem_cota')
    const quando = quandoVolta(volta, agora)
    const prefixo = quando.includes(',') ? 'volta' : 'volta às'
    return {
      tipo: 'erro',
      texto: `${todas ? 'Todas as contas estão sem cota' : 'Nenhuma conta livre agora'}. A fila espera e ${prefixo} ${quando}.`,
    }
  }
  const primeira = semCota[0]!
  const assume = livres.find((c) => c.executor === primeira.executor) ?? livres[0]!
  const quem =
    semCota.length === 1
      ? `${primeira.rotulo} sem cota até ${quandoVolta(primeira.voltaEm!, agora)}`
      : `${semCota
          .map((c) => c.rotulo)
          .join(', ')
          .replace(/, ([^,]*)$/, ' e $1')} sem cota`
  // outro executor só recebe o que pode trocar (implementação, leitura, desenho sem modelo escolhido)
  const rumo =
    assume.executor === primeira.executor
      ? `seguindo ${destino(primeira.executor, assume.executor)}`
      : `o que pode trocar segue ${destino(primeira.executor, assume.executor)}; o resto espera`
  return { tipo: 'atencao', texto: `${quem} — ${rumo}.` }
}

/** Etiqueta da execução que rodou em outra conta (`na reserva`, `no Codex`); null sem troca. */
export function etiquetaDaTroca(
  conta: string | null,
  contaPrevista: string | null,
  executores: ReadonlyMap<string, string>,
): string | null {
  if (conta === null || contaPrevista === null || conta === contaPrevista) return null
  return destino(executores.get(contaPrevista), executores.get(conta))
}

/** `96 mil`, `3,1 mi`: tokens arredondados para ler de relance. */
export function formatarTokens(n: number): string {
  if (n < 1000) return String(n)
  if (Math.round(n / 1000) < 1000) return `${Math.round(n / 1000)} mil`
  return `${(Math.round(n / 100_000) / 10).toLocaleString('pt-BR')} mi`
}
