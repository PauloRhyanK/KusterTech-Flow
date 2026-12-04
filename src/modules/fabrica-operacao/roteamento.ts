import { lerModeloEscolhido } from './contas'
import type { FilaDeContas } from './fila'

/**
 * Quem executa cada tarefa (M5a): regra fixa sobre o tipo da tarefa, o perfil e o risco da triagem.
 * A matriz é versionada aqui; a primeira linha que casa vence. Cada execução registra o executor, a conta
 * e o modelo escolhidos. P3: quando a conta da regra está sem cota ou desligada, `decidir` usa outra
 * conta ligada do mesmo executor (mesmo modelo); se nenhuma serve, só implementação, leitura e desenho
 * vão para outro executor (D1). Toda troca volta registrada (`trocou`), nunca é silenciosa.
 * Fila de contas: com fila na demanda, `decidirPelaFila` escolhe a primeira conta livre dela. Sem fila, a conta
 * `api` (chave de API) nunca é escolhida, nem como reserva de D1.
 */

export type TipoDeTarefa =
  'implementacao' | 'leitura' | 'desenho' | 'verificar' | 'revisar' | 'planejar' | 'criticar'

export type Risco = 'baixo' | 'medio' | 'alto'

export type Executor = 'claude' | 'codex' | 'agy' | 'conteiner'

export interface Escolha {
  executor: Executor
  conta: string | null
  modelo: string | null
}

/** Conta de execução ligada no Flow e declarada por algum worker (usuário Unix na oficina). */
export interface ContaLigada {
  chave: string
  executor: Exclude<Executor, 'conteiner'>
  /** `assinatura` (cota do plano) ou `api` (chave de API, só entra pela fila da demanda/ideia). */
  tipo: 'assinatura' | 'api'
  /** Só vale em `tipo='api'`: a conta tem chave de API salva. Sem chave, a fila a pula. */
  temChave?: boolean
  ordem: number
  modeloPadrao: string
  modelos: readonly string[]
}

/** Tarefas que podem sair do executor da regra quando as contas dele acabam (D1); também as únicas em
 * que vale o modelo escolhido pelo dono (D2). */
export const PODE_TROCAR_DE_EXECUTOR: readonly TipoDeTarefa[] = [
  'implementacao',
  'leitura',
  'desenho',
]

/** `ocupada`: a chave de API já roda outra execução (ou turno) da mesma demanda. */
export type MotivoDaTroca = 'sem_cota' | 'desligada' | 'teto' | 'ocupada'

export type Decisao =
  | { escolha: Escolha; trocou: null }
  | { escolha: Escolha; trocou: { de: string; motivo: MotivoDaTroca } }

/** Só contas de assinatura: o roteamento sem fila nunca usa a chave de API. */
const deAssinatura = (contas: readonly ContaLigada[]) => contas.filter((c) => c.tipo !== 'api')

interface Linha {
  tarefa: TipoDeTarefa
  /** Sem risco: vale para qualquer risco. */
  risco?: readonly Risco[]
  escolha: Escolha
}

const CLAUDE = (modelo: 'opus' | 'sonnet'): Escolha => ({
  executor: 'claude',
  conta: 'fabrica',
  modelo,
})

export const MATRIZ: readonly Linha[] = [
  { tarefa: 'verificar', escolha: { executor: 'conteiner', conta: null, modelo: null } },
  { tarefa: 'planejar', escolha: CLAUDE('opus') },
  { tarefa: 'criticar', escolha: CLAUDE('sonnet') },
  { tarefa: 'revisar', escolha: CLAUDE('opus') },
  { tarefa: 'implementacao', risco: ['alto'], escolha: CLAUDE('opus') },
  { tarefa: 'implementacao', escolha: CLAUDE('sonnet') },
  { tarefa: 'desenho', escolha: CLAUDE('sonnet') },
  { tarefa: 'leitura', escolha: CLAUDE('sonnet') },
]

export function lerRisco(triagem: unknown): Risco {
  const r = (triagem as { risco?: unknown } | null)?.risco
  // sem risco declarado, o mais cuidadoso dos comuns
  return r === 'baixo' || r === 'medio' || r === 'alto' ? r : 'medio'
}

export function escolher(tarefa: TipoDeTarefa, risco: Risco): Escolha {
  const linha = MATRIZ.find((l) => l.tarefa === tarefa && (!l.risco || l.risco.includes(risco)))
  return linha ? linha.escolha : CLAUDE('sonnet')
}

/**
 * Quem roda a tarefa agora. `contas`: ligadas no Flow e declaradas por algum worker; `semCotaAte`: até
 * quando cada conta avisou que a cota acabou. A escolha do dono (D2) só vale para implementação, leitura e
 * desenho, nunca muda de executor nem de modelo (D3). Sem conta que sirva, a tarefa espera (null).
 */
export function decidir(
  tarefa: TipoDeTarefa,
  risco: Risco,
  contas: readonly ContaLigada[],
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
  escolhaDoDono: Escolha | null,
): Decisao | null {
  const doDono = escolhaDoDono !== null && PODE_TROCAR_DE_EXECUTOR.includes(tarefa)
  const base = doDono ? escolhaDoDono : escolher(tarefa, risco)
  if (base.executor === 'conteiner' || base.conta === null) return { escolha: base, trocou: null }

  const livre = (c: ContaLigada) => {
    const ate = semCotaAte.get(c.chave)
    return ate === undefined || ate <= agora
  }
  const ordenadas = deAssinatura(contas).sort((a, b) => a.ordem - b.ordem)
  const servem = ordenadas.filter(
    (c) =>
      c.executor === base.executor && (base.modelo === null || c.modelos.includes(base.modelo)),
  )
  const daRegra = servem.find((c) => c.chave === base.conta)
  if (daRegra && livre(daRegra)) return { escolha: base, trocou: null }

  const trocou = { de: base.conta, motivo: daRegra ? 'sem_cota' : 'desligada' } as const
  const mesmoExecutor = servem.find(livre)
  if (mesmoExecutor) return { escolha: { ...base, conta: mesmoExecutor.chave }, trocou }
  if (doDono || !PODE_TROCAR_DE_EXECUTOR.includes(tarefa)) return null

  const outra = ordenadas.find((c) => c.executor !== base.executor && livre(c))
  if (!outra) return null
  return {
    escolha: { executor: outra.executor, conta: outra.chave, modelo: outra.modeloPadrao },
    trocou,
  }
}

/**
 * Conta para um turno do Estúdio (E22): parceiro, especialista, consolidar, desenhar e crítico do plano usam o
 * `executor:modelo` escolhido (já validado contra as contas ligadas). Só contas do mesmo executor com o mesmo
 * modelo, ligadas e declaradas por algum worker, servem; a primeira livre pela ordem vence e, se não for a da
 * escolha, a troca volta registrada. Nunca outro executor: sem conta livre, espera até a primeira que volta da cota
 * (`espera`) ou, se nenhuma máquina declara uma conta que sirva, `espera: null`.
 * Fila de contas: com a fila da ideia (`fila`) do executor da escolha, quem decide é `decidirPelaFila`, só entre as
 * contas declaradas e, nas de assinatura, com o modelo do turno; a chave (`api`) leva o orçamento. Fila de outro
 * executor (especialista em outro executor) é ignorada. Sem fila, a chave nunca serve.
 */
export function decidirNoEstudio(
  escolha: Escolha,
  contas: readonly ContaLigada[],
  declaradas: ReadonlySet<string>,
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
  fila: ContextoDaFila | null = null,
):
  | {
      conta: string
      trocou: { de: string; motivo: MotivoDaTroca } | null
      orcamentoUsd: number | null
    }
  | { espera: Date | null; motivo?: MotivoDaTroca } {
  const daFila = fila === null ? [] : contas.filter((c) => fila.fila.contas.includes(c.chave))
  if (
    fila !== null &&
    fila.fila.contas.length > 0 &&
    daFila.every((c) => c.executor === escolha.executor)
  ) {
    const servem = contas.filter(
      (c) =>
        declaradas.has(c.chave) &&
        (c.tipo === 'api' || escolha.modelo === null || c.modelos.includes(escolha.modelo)),
    )
    // `leitura`: o modelo do turno vale (D2), como o `modeloEscolhido` da demanda
    const d = decidirPelaFila('leitura', 'medio', escolha, fila, servem, semCotaAte, agora)
    if ('espera' in d) return { espera: d.espera, motivo: d.motivo }
    return {
      conta: d.decisao.escolha.conta!,
      trocou: d.decisao.trocou,
      orcamentoUsd: d.orcamentoUsd,
    }
  }
  const servem = deAssinatura(contas)
    .sort((a, b) => a.ordem - b.ordem)
    .filter(
      (c) =>
        c.executor === escolha.executor &&
        declaradas.has(c.chave) &&
        (escolha.modelo === null || c.modelos.includes(escolha.modelo)),
    )
  const volta = (c: ContaLigada) => semCotaAte.get(c.chave)
  const livre = (c: ContaLigada) => {
    const ate = volta(c)
    return ate === undefined || ate <= agora
  }
  const conta = servem.find(livre)
  if (conta === undefined) {
    const voltas = servem.map(volta).filter((d): d is Date => d !== undefined)
    return {
      espera: voltas.length > 0 ? new Date(Math.min(...voltas.map((d) => d.getTime()))) : null,
    }
  }
  const prevista = escolha.conta
  if (prevista === null || conta.chave === prevista) {
    return { conta: conta.chave, trocou: null, orcamentoUsd: null }
  }
  const daEscolha = servem.find((c) => c.chave === prevista)
  return {
    conta: conta.chave,
    trocou: { de: prevista, motivo: daEscolha ? 'sem_cota' : 'desligada' },
    orcamentoUsd: null,
  }
}

/** O orçamento vai ao worker com 4 casas (a precisão do custo no banco), sem resto de ponto flutuante. */
export const emQuatroCasas = (usd: number) => Math.round(usd * 10_000) / 10_000

/** A fila da demanda (ou ideia), o que ela já gastou em cada chave de API e quais chaves estão em uso. */
export interface ContextoDaFila {
  fila: FilaDeContas
  /** Gasto em USD por conta de chave de API; conta sem gasto não aparece (vale zero). */
  gastos: ReadonlyMap<string, number>
  /**
   * Chaves com execução ou turno aberto da demanda: uma segunda tarefa na mesma chave levaria o mesmo orçamento
   * restante e estouraria o teto. A fila pula a chave ocupada como pula uma conta sem cota.
   */
  ocupadas: ReadonlySet<string>
}

/**
 * Provisório (Tarefa 4: os avisos passam a ser por conta): o gasto da chave `fabrica-api`, que os avisos de
 * troca e de teto ainda leem como um número só.
 */
export const gastoDaChave = (ctx: ContextoDaFila) => ctx.gastos.get('fabrica-api') ?? 0

/**
 * Quem roda a tarefa pela fila de contas do dono: a primeira conta livre, na ordem da fila. Assinatura livre =
 * ligada e declarada (está em `contas`) e sem `semCotaAte` futuro; a chave (`api`) também precisa de gasto
 * abaixo do teto (estrito). Implementação, leitura e desenho usam o modelo escolhido; as outras tarefas, o da
 * `MATRIZ` quando a conta o tem. Conta que não é a primeira da fila é troca registrada, com o motivo da primeira.
 * Cada chave tem o teto e o gasto dela; a chave já ocupada por outra execução da demanda (`ocupadas`) também é pulada (`ocupada`). Nenhuma livre:
 * espera até a primeira volta de cota conhecida (ou null), com o motivo da primeira conta da fila. Nunca sai da
 * fila nem do executor.
 * `verificar` ignora a fila (F4). Quem chama não passa fila vazia: ela segue o caminho sem fila.
 */
export function decidirPelaFila(
  tarefa: TipoDeTarefa,
  risco: Risco,
  modeloEscolhido: Escolha,
  ctx: ContextoDaFila,
  contas: readonly ContaLigada[],
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
):
  | { decisao: Decisao; orcamentoUsd: number | null }
  | { espera: Date | null; motivo: MotivoDaTroca } {
  if (tarefa === 'verificar') {
    return { decisao: { escolha: escolher(tarefa, risco), trocou: null }, orcamentoUsd: null }
  }
  const { contas: fila } = ctx.fila
  /** O que resta do teto da chave; sem teto, zero (não é livre). */
  const restanteDe = (chave: string) => {
    const teto = ctx.fila.tetos[chave]
    return teto === undefined ? 0 : teto - (ctx.gastos.get(chave) ?? 0)
  }
  const voltas: Date[] = []
  let primeira: MotivoDaTroca | null = null
  for (const chave of fila) {
    const conta = contas.find((c) => c.chave === chave && c.executor === modeloEscolhido.executor)
    const volta = semCotaAte.get(chave)
    const semCota = volta !== undefined && volta > agora
    if (semCota) voltas.push(volta)
    const motivo: MotivoDaTroca | null =
      conta === undefined
        ? 'desligada'
        : semCota
          ? 'sem_cota'
          : (conta.tipo === 'api' && conta.temChave !== true) ||
              (conta.tipo === 'assinatura' &&
                modeloEscolhido.modelo !== null &&
                !conta.modelos.includes(modeloEscolhido.modelo))
            ? 'desligada'
            : conta.tipo === 'api' && !(restanteDe(chave) > 0)
              ? 'teto'
              : conta.tipo === 'api' && ctx.ocupadas.has(chave)
                ? 'ocupada'
                : null
    if (motivo !== null) {
      primeira ??= motivo
      continue
    }
    const daMatriz = escolher(tarefa, risco).modelo
    const modelo =
      PODE_TROCAR_DE_EXECUTOR.includes(tarefa) ||
      daMatriz === null ||
      !conta!.modelos.includes(daMatriz)
        ? modeloEscolhido.modelo
        : daMatriz
    return {
      decisao: {
        escolha: { executor: conta!.executor, conta: chave, modelo },
        trocou: primeira === null ? null : { de: fila[0]!, motivo: primeira },
      },
      orcamentoUsd: conta!.tipo === 'api' ? emQuatroCasas(restanteDe(chave)) : null,
    }
  }
  return {
    espera: voltas.length > 0 ? new Date(Math.min(...voltas.map((d) => d.getTime()))) : null,
    // quem chama nunca passa fila vazia; se passar, nada serviu
    motivo: primeira ?? 'desligada',
  }
}

export interface Rotada {
  escolha: Escolha
  /** A conta que a regra queria: igual a `escolha.conta`, salvo troca por cota ou conta desligada. */
  contaPrevista: string | null
  /** O que resta do teto quando a conta é a chave de API (só pela fila); ausente ou null nas outras. */
  orcamentoUsd?: number | null
}

/**
 * A decisão vista por um worker (D6): ele só roda conta que declarou (`doWorker`). Se a regra escolheu
 * uma conta de outro worker, outra deste, do mesmo executor, com o mesmo modelo e com cota, serve. Isso
 * não é troca: as contas do mesmo executor trabalham juntas. Também não é troca a conta da regra estar
 * só fora do ar (ligada no Flow, mas sem worker que a declare agora). Sem conta que sirva, null.
 * Pela fila (`pelaFila`), só a conta decidida serve, e a troca é a que a fila registrou. Sem fila, a conta
 * `api` nunca serve.
 */
export function paraOWorker(
  decisao: Decisao | null,
  contas: readonly ContaLigada[],
  doWorker: ReadonlySet<string>,
  ligadas: ReadonlySet<string>,
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
  pelaFila: { orcamentoUsd: number | null } | null = null,
): Rotada | null {
  if (decisao === null) return null
  const { escolha, trocou } = decisao
  if (escolha.conta === null) return { escolha, contaPrevista: null }
  if (pelaFila !== null) {
    if (!doWorker.has(escolha.conta)) return null
    return {
      escolha,
      contaPrevista: trocou === null ? escolha.conta : trocou.de,
      orcamentoUsd: pelaFila.orcamentoUsd,
    }
  }
  const troca = trocou !== null && !(trocou.motivo === 'desligada' && ligadas.has(trocou.de))
  const prevista = (conta: string) => (troca ? trocou!.de : conta)
  const assinaturas = deAssinatura(contas)
  const ehApi = contas.some((c) => c.chave === escolha.conta && c.tipo === 'api')
  if (!ehApi && doWorker.has(escolha.conta)) {
    return { escolha, contaPrevista: prevista(escolha.conta) }
  }
  const aqui = assinaturas
    .sort((a, b) => a.ordem - b.ordem)
    .find(
      (c) =>
        doWorker.has(c.chave) &&
        c.executor === escolha.executor &&
        (escolha.modelo === null || c.modelos.includes(escolha.modelo)) &&
        (semCotaAte.get(c.chave)?.getTime() ?? 0) <= agora.getTime(),
    )
  if (aqui === undefined) return null
  return { escolha: { ...escolha, conta: aqui.chave }, contaPrevista: prevista(aqui.chave) }
}

/**
 * Quando a fila de agentes Claude volta: a hora da conta que volta primeiro, só se todas as contas Claude
 * de assinatura em uso estão sem cota (com uma livre, a fila anda). A chave de API não conta: sem fila, nunca
 * é usada. Sem conta Claude, null.
 */
export function voltaDaCotaClaude(
  contas: readonly ContaLigada[],
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
): Date | null {
  const claude = deAssinatura(contas).filter((c) => c.executor === 'claude')
  const voltas = claude
    .map((c) => semCotaAte.get(c.chave))
    .filter((d) => d !== undefined && d > agora)
  if (claude.length === 0 || voltas.length < claude.length) return null
  return new Date(Math.min(...voltas.map((d) => d!.getTime())))
}

/** As contas como o roteamento as vê para um worker (P3b, D6). */
export interface ContasDoWorker {
  /** Ligadas no Flow e declaradas por algum worker ativo. */
  todas: readonly ContaLigada[]
  /** As deste worker. */
  doWorker: ReadonlySet<string>
  /** Todas as ligadas no Flow, declaradas ou não. */
  ligadas: ReadonlySet<string>
}

/** O roteamento com a espera da fila: `esperaDaFila` só quando foi a fila que mandou esperar. */
export interface Roteamento {
  rotada: Rotada | null
  /**
   * `voltaEm`: a primeira volta de cota conhecida entre as contas da fila; null quando não há previsão.
   * `motivo`: por que a primeira conta da fila não serviu (sem cota, teto, ocupada ou desligada).
   */
  esperaDaFila: { voltaEm: Date | null; motivo: MotivoDaTroca } | null
}

/**
 * Quem roda a tarefa neste worker agora; null: espera. `modeloEscolhido`: o `executor:modelo` que o dono
 * escolheu na demanda (P3e); vale só para implementação, leitura e desenho (D2) e, sem conta ligada e
 * declarada que o tenha, a tarefa espera em vez de cair na regra (D3). `fila`: a fila de contas da demanda; com
 * contas nela (e tarefa que não é `verificar`), a decisão é a da fila. Sem fila, só contas de assinatura.
 */
export function rotear(
  tarefa: TipoDeTarefa,
  risco: Risco,
  contas: ContasDoWorker,
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
  modeloEscolhido: string | null,
  fila: ContextoDaFila | null = null,
): Rotada | null {
  return rotearNaFila(tarefa, risco, contas, semCotaAte, agora, modeloEscolhido, fila).rotada
}

/**
 * O mesmo que `rotear`, sem perder a hora em que a fila volta: quando a fila manda esperar (nenhuma conta dela
 * livre; a chave ocupada conta como não livre), `esperaDaFila` diz até quando e por quê.
 */
export function rotearNaFila(
  tarefa: TipoDeTarefa,
  risco: Risco,
  contas: ContasDoWorker,
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
  modeloEscolhido: string | null,
  fila: ContextoDaFila | null = null,
): Roteamento {
  // planejar, criticar e revisar são sempre do Claude (D1): com fila de outro executor, seguem a rota sem fila
  const filaVale =
    modeloEscolhido !== null &&
    (PODE_TROCAR_DE_EXECUTOR.includes(tarefa) || modeloEscolhido.startsWith('claude:'))
  if (fila !== null && fila.fila.contas.length > 0 && tarefa !== 'verificar' && filaVale) {
    const escolha = lerModeloEscolhido(modeloEscolhido, contas.todas)
    if (escolha === null) return { rotada: null, esperaDaFila: null }
    const d = decidirPelaFila(tarefa, risco, escolha, fila, contas.todas, semCotaAte, agora)
    if ('espera' in d) {
      return { rotada: null, esperaDaFila: { voltaEm: d.espera, motivo: d.motivo } }
    }
    const rotada = paraOWorker(
      d.decisao,
      contas.todas,
      contas.doWorker,
      contas.ligadas,
      semCotaAte,
      agora,
      { orcamentoUsd: d.orcamentoUsd },
    )
    return { rotada, esperaDaFila: null }
  }
  const assinaturas = deAssinatura(contas.todas)
  const vale = modeloEscolhido !== null && PODE_TROCAR_DE_EXECUTOR.includes(tarefa)
  const escolhaDoDono = vale ? lerModeloEscolhido(modeloEscolhido, assinaturas) : null
  if (vale && escolhaDoDono === null) return { rotada: null, esperaDaFila: null }
  const rotada = paraOWorker(
    decidir(tarefa, risco, assinaturas, semCotaAte, agora, escolhaDoDono),
    assinaturas,
    contas.doWorker,
    contas.ligadas,
    semCotaAte,
    agora,
  )
  return { rotada, esperaDaFila: null }
}
