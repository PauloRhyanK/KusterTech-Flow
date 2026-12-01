/**
 * Métricas do Estúdio (E21, decisão 9 do P3): regras puras sobre turnos e execuções já lidos (e já filtrados
 * pelo que o leitor vê). Por ideia = turnos com `ideiaId` + turnos e execuções das demandas da ideia. Tempo =
 * soma de `encerrado − iniciado`; tokens = soma dos medidos (nulo nunca vira zero: conta em `semMedida`; sem
 * nenhum medido, `tokens` é `null`). Tokens são por turno: nenhuma ferramenta recebe tokens (Pergunta 7).
 */

export type ExecutorMedido = 'claude' | 'codex' | 'agy' | 'conteiner'

export interface TurnoMedido {
  id: string
  ideiaId: string | null
  demandaId: string | null
  finalidade: string
  executor: ExecutorMedido | null
  modelo: string | null
  tokens: number | null
  iniciadoEm: Date
  encerradoEm: Date
  /** Ferramentas do Flow: `ms` medido no servidor (mais a leitura no worker); `null` sem medida. */
  ferramentas: { nome: string; ms: number | null }[]
  /** Ferramentas do CLI (web, navegador) contadas pelo worker: só chamadas, sem tempo. */
  doCli: Record<string, number>
}

export interface ExecucaoMedida {
  id: string
  demandaId: string
  executor: string | null
  modelo: string | null
  tokens: number | null
  iniciadaEm: Date
  encerradaEm: Date
}

interface Soma {
  turnos: number
  tempoMs: number
  tokens: number | null
  semMedida: number
}

export interface MetricasDoEstudio {
  dias: 7 | 30
  /** Top 10 por tokens (sem medida por último). */
  porIdeia: {
    ideiaId: string
    titulo: string
    /** Turnos e execuções que contaram para a ideia. */
    turnos: number
    tempoMs: number
    tokens: number | null
    semMedida: number
    planejamentoMs: number
    execucaoMs: number
  }[]
  /** `executor:modelo`, como `codex:gpt-6.2-sol`. Execução conta aqui (e na ideia), nunca na finalidade. */
  porModelo: ({ modelo: string } & Soma)[]
  /** `tempoMs` nulo quando nenhuma chamada tem medida (CLI sempre); `semTempo` = chamadas sem medida. */
  porFerramenta: {
    nome: string
    chamadas: number
    tempoMs: number | null
    semTempo: number
    turnos: number
    origem: 'flow' | 'cli'
  }[]
  porFinalidade: ({ finalidade: string } & Soma)[]
}

const TOP_DE_IDEIAS = 10

export function rotuloDoModelo(executor: string | null, modelo: string | null): string {
  if (executor === null) return modelo ?? 'sem modelo'
  return `${executor}:${modelo ?? 'sem modelo'}`
}

const duracao = (de: Date, ate: Date) => Math.max(0, ate.getTime() - de.getTime())

const vazia = (): Soma => ({ turnos: 0, tempoMs: 0, tokens: null, semMedida: 0 })

function somar(s: Soma, ms: number, tokens: number | null): void {
  s.turnos += 1
  s.tempoMs += ms
  if (tokens === null) s.semMedida += 1
  else s.tokens = (s.tokens ?? 0) + tokens
}

function daChave<T>(m: Map<string, T>, chave: string, criar: () => T): T {
  let v = m.get(chave)
  if (v === undefined) {
    v = criar()
    m.set(chave, v)
  }
  return v
}

const porTempo = <T extends { tempoMs: number }>(a: T, b: T, ka: string, kb: string) =>
  b.tempoMs - a.tempoMs || ka.localeCompare(kb)

export function montarMetricasDoEstudio(
  e: {
    turnos: TurnoMedido[]
    execucoes: ExecucaoMedida[]
    ideiaDaDemanda: Map<string, string>
    titulos: Map<string, string>
  },
  dias: 7 | 30,
): MetricasDoEstudio {
  const ideias = new Map<string, Soma & { planejamentoMs: number; execucaoMs: number }>()
  const modelos = new Map<string, Soma>()
  const finalidades = new Map<string, Soma>()
  const ferramentas = new Map<
    string,
    { chamadas: number; tempoMs: number; medidas: number; semTempo: number; turnos: number }
  >()
  const ideiaDe = (ideiaId: string | null, demandaId: string | null): string | null => {
    const id = ideiaId ?? (demandaId === null ? null : (e.ideiaDaDemanda.get(demandaId) ?? null))
    return id !== null && e.titulos.has(id) ? id : null
  }
  const daIdeia = (id: string) =>
    daChave(ideias, id, () => ({ ...vazia(), planejamentoMs: 0, execucaoMs: 0 }))
  const ferramenta = (origem: 'flow' | 'cli', nome: string) =>
    daChave(ferramentas, `${origem}|${nome}`, () => ({
      chamadas: 0,
      tempoMs: 0,
      medidas: 0,
      semTempo: 0,
      turnos: 0,
    }))

  const vistos = new Set<string>()
  for (const t of e.turnos) {
    // o mesmo turno lido duas vezes (pela ideia e pela demanda da filha) conta uma vez
    if (vistos.has(t.id)) continue
    vistos.add(t.id)
    const ideiaId = ideiaDe(t.ideiaId, t.demandaId)
    if (ideiaId === null) continue
    const ms = duracao(t.iniciadoEm, t.encerradoEm)
    const ideia = daIdeia(ideiaId)
    somar(ideia, ms, t.tokens)
    ideia.planejamentoMs += ms
    somar(daChave(modelos, rotuloDoModelo(t.executor, t.modelo), vazia), ms, t.tokens)
    somar(daChave(finalidades, t.finalidade, vazia), ms, t.tokens)
    const usadas = new Set<string>()
    for (const c of t.ferramentas) {
      const f = ferramenta('flow', c.nome)
      f.chamadas += 1
      if (c.ms === null) f.semTempo += 1
      else {
        f.tempoMs += c.ms
        f.medidas += 1
      }
      usadas.add(`flow|${c.nome}`)
    }
    for (const [nome, n] of Object.entries(t.doCli)) {
      const f = ferramenta('cli', nome)
      f.chamadas += n
      f.semTempo += n
      usadas.add(`cli|${nome}`)
    }
    for (const chave of usadas) ferramentas.get(chave)!.turnos += 1
  }

  const vistas = new Set<string>()
  for (const x of e.execucoes) {
    if (vistas.has(x.id)) continue
    vistas.add(x.id)
    const ideiaId = ideiaDe(null, x.demandaId)
    if (ideiaId === null) continue
    const ms = duracao(x.iniciadaEm, x.encerradaEm)
    const ideia = daIdeia(ideiaId)
    somar(ideia, ms, x.tokens)
    ideia.execucaoMs += ms
    somar(daChave(modelos, rotuloDoModelo(x.executor, x.modelo), vazia), ms, x.tokens)
  }

  const porIdeia = [...ideias.entries()]
    .sort(
      ([ka, a], [kb, b]) =>
        (b.tokens ?? -1) - (a.tokens ?? -1) || b.tempoMs - a.tempoMs || ka.localeCompare(kb),
    )
    .slice(0, TOP_DE_IDEIAS)
    .map(([ideiaId, s]) => ({
      ideiaId,
      titulo: e.titulos.get(ideiaId)!,
      turnos: s.turnos,
      tempoMs: s.tempoMs,
      tokens: s.tokens,
      semMedida: s.semMedida,
      planejamentoMs: s.planejamentoMs,
      execucaoMs: s.execucaoMs,
    }))

  return {
    dias,
    porIdeia,
    porModelo: [...modelos.entries()]
      .sort(([ka, a], [kb, b]) => porTempo(a, b, ka, kb))
      .map(([modelo, s]) => ({ modelo, ...s })),
    porFerramenta: [...ferramentas.entries()]
      .map(([chave, f]) => {
        const [origem, nome] = chave.split('|') as ['flow' | 'cli', string]
        return {
          nome,
          chamadas: f.chamadas,
          tempoMs: f.medidas > 0 ? f.tempoMs : null,
          semTempo: f.semTempo,
          turnos: f.turnos,
          origem,
        }
      })
      .sort((a, b) => b.chamadas - a.chamadas || a.nome.localeCompare(b.nome)),
    porFinalidade: [...finalidades.entries()]
      .sort(([ka, a], [kb, b]) => porTempo(a, b, ka, kb))
      .map(([finalidade, s]) => ({ finalidade, ...s })),
  }
}
