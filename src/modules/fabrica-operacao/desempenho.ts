/**
 * Painel de Desempenho (M5d, AC19; desenho aprovado em 29/11): como a Fábrica está trabalhando, por modelo
 * e tipo de tarefa, e quanto as tarefas esperam na fila (a medida que decide um segundo worker). Regra pura
 * sobre execuções e turnos já lidos.
 */

export type TipoNoPainel =
  | 'implementacao'
  | 'leitura'
  | 'desenho'
  | 'revisao'
  | 'verificacao'
  | 'planejamento'
  | 'critica'
  | 'teste'

export const ROTULO_DO_TIPO: Record<TipoNoPainel, string> = {
  implementacao: 'Implementação',
  leitura: 'Leitura',
  desenho: 'Desenho',
  revisao: 'Revisão',
  verificacao: 'Verificação',
  planejamento: 'Planejamento',
  critica: 'Crítica',
  teste: 'Teste no navegador',
}

export interface TarefaMedida {
  tipo: TipoNoPainel
  /** `opus`, `sonnet`, `playwright`, `conteiner` ou null (antes do registro do M5a). */
  modelo: string | null
  iniciadaEm: Date
  encerradaEm: Date
  /** Terminou bem: PR aberto, revisão aprovada, verificação verde, plano/pergunta aceitos, teste passou. */
  deuCerto: boolean
  falhaTecnica: boolean
  /** Correções que a etapa precisou (só implementação). */
  correcoes: number | null
  tokens: number | null
  /** Tempo na fila antes de começar (primeira execução da etapa), quando dá para medir. */
  esperaMs: number | null
}

export interface Desempenho {
  dias: number
  deuCerto: number | null
  pedidoAoArMs: number | null
  esperaMs: number | null
  ocupacao: number | null
  linhas: {
    modelo: string
    tipo: string
    quantas: number
    deuCerto: number
    correcoesPorEtapa: number | null
    falhasTecnicas: number
    tempoMs: number
    tokens: number | null
  }[]
  esperaPorDia: { dia: string; esperaMs: number | null }[]
  sugerirSegundoWorker: boolean
}

/** Espera mediana acima disto por 3 dias seguidos sugere um segundo worker. */
export const LIMITE_DA_ESPERA_MS = 15 * 60_000
const DIA_MS = 24 * 60 * 60_000

export function mediana(valores: readonly number[]): number | null {
  if (valores.length === 0) return null
  const v = [...valores].sort((a, b) => a - b)
  const m = Math.floor(v.length / 2)
  return v.length % 2 === 1 ? v[m]! : (v[m - 1]! + v[m]!) / 2
}

const NOME_DO_MODELO: Record<string, string> = {
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  playwright: 'Navegador',
  conteiner: 'Contêiner',
}

const diaEmBrasilia = (d: Date) =>
  d
    .toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short' })
    .replace('.', '')

/** Meia-noite de hoje em Brasília (UTC−3, sem horário de verão desde 2019). */
const FUSO_MS = 3 * 60 * 60_000
const inicioDoDia = (agora: Date) =>
  Math.floor((agora.getTime() - FUSO_MS) / DIA_MS) * DIA_MS + FUSO_MS

export function montarDesempenho(
  tarefas: readonly TarefaMedida[],
  demandasNoAr: readonly { criadaEm: Date; noArEm: Date }[],
  dias: number,
  agora: Date,
  /** Etapas prontas que ainda esperam (sem execução): desde quando esperam. */
  esperandoDesde: readonly Date[] = [],
): Desempenho {
  const inicio = agora.getTime() - dias * DIA_MS
  const doPeriodo = tarefas.filter((t) => t.encerradaEm.getTime() >= inicio)
  const abertas = esperandoDesde.map((d) => Math.max(0, agora.getTime() - d.getTime()))
  const proporcao = (ts: readonly TarefaMedida[]) =>
    ts.length === 0 ? null : ts.filter((t) => t.deuCerto).length / ts.length

  const grupos = new Map<string, TarefaMedida[]>()
  for (const t of doPeriodo) {
    const chave = `${t.modelo ?? ''}|${t.tipo}`
    grupos.set(chave, [...(grupos.get(chave) ?? []), t])
  }
  const linhas = [...grupos.entries()]
    .map(([chave, ts]) => {
      const [modelo, tipo] = chave.split('|') as [string, TipoNoPainel]
      const comCorrecao = ts.filter((t) => t.correcoes !== null)
      const tokens = ts.filter((t) => t.tokens !== null)
      return {
        modelo: modelo === '' ? 'Sem registro' : (NOME_DO_MODELO[modelo] ?? modelo),
        tipo: ROTULO_DO_TIPO[tipo],
        quantas: ts.length,
        deuCerto: proporcao(ts)!,
        correcoesPorEtapa:
          comCorrecao.length > 0
            ? comCorrecao.reduce((s, t) => s + t.correcoes!, 0) / comCorrecao.length
            : null,
        falhasTecnicas: ts.filter((t) => t.falhaTecnica).length,
        tempoMs: mediana(ts.map((t) => t.encerradaEm.getTime() - t.iniciadaEm.getTime()))!,
        tokens: tokens.length > 0 ? tokens.reduce((s, t) => s + t.tokens!, 0) : null,
      }
    })
    .sort((a, b) => b.quantas - a.quantas)

  // ocupação: tempo com alguma tarefa de agente ou navegador rodando, sobre o período
  const trabalhado = doPeriodo
    .filter((t) => t.tipo !== 'verificacao')
    .reduce((s, t) => s + (t.encerradaEm.getTime() - Math.max(inicio, t.iniciadaEm.getTime())), 0)

  const esperas = (ts: readonly TarefaMedida[]) =>
    ts.flatMap((t) => (t.esperaMs !== null ? [t.esperaMs] : []))
  // dias do calendário em Brasília; hoje inclui o que ainda está esperando
  const hoje = inicioDoDia(agora)
  const esperaPorDia = Array.from({ length: 7 }, (_, i) => {
    const comeco = hoje - (6 - i) * DIA_MS
    const doDia = tarefas.filter(
      (t) => t.iniciadaEm.getTime() >= comeco && t.iniciadaEm.getTime() < comeco + DIA_MS,
    )
    const valores = [...esperas(doDia), ...(i === 6 ? abertas : [])]
    return { dia: diaEmBrasilia(new Date(comeco + DIA_MS / 2)), esperaMs: mediana(valores) }
  })
  const ultimos3 = esperaPorDia.slice(-3)
  const noAr = demandasNoAr.filter((d) => d.noArEm.getTime() >= inicio)

  return {
    dias,
    deuCerto: proporcao(doPeriodo),
    pedidoAoArMs: mediana(noAr.map((d) => d.noArEm.getTime() - d.criadaEm.getTime())),
    esperaMs: mediana([...esperas(doPeriodo), ...abertas]),
    ocupacao: doPeriodo.length > 0 ? Math.min(1, trabalhado / (dias * DIA_MS)) : null,
    linhas,
    esperaPorDia,
    sugerirSegundoWorker: ultimos3.every(
      (d) => d.esperaMs !== null && d.esperaMs > LIMITE_DA_ESPERA_MS,
    ),
  }
}
