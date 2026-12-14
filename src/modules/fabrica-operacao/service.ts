/**
 * Estado operacional da Fábrica 2.0 no Postgres do Flow: planos aprovados, etapas, execuções com reserva e
 * eventos idempotentes. As decisões são as funções puras de `etapas.ts`, `reserva.ts` e `agenda.ts`; aqui só
 * se lê, trava e grava.
 */
import { MOTIVO_ORCAMENTO, MOTIVO_PARTE_QUE_NAO_SAI } from './orcamento'
import type { PacoteDoAtendimento } from '@/modules/decidir/atendente-v2'
import { randomBytes, randomUUID } from 'node:crypto'
import { conferirMudanca, mudancaSchema, situacaoDaEtapa, type Andamento } from './mudanca'
import { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { chaveDosSegredos, cifrarSegredo, MENSAGEM_SEM_CHAVE } from '@/lib/segredos'
import { jsonCanonico } from '@/modules/demandas/transicoes'
import { conferirReutilizacao } from '@/modules/conhecimento/model'
import { itensVisiveis } from '@/modules/conhecimento/service'
import { hashDoTokenDaFabrica } from '@/modules/fabrica/model'
import { proximaTentativa, proximaTentativaDeAmbiente } from './agenda'
import { MAX_FALHAS_DE_AMBIENTE, ehFalhaDeAmbiente } from './falhas'
import {
  podeComecarExecucao,
  SINAL_DE_WORKER_VIVO_MS,
  temContaParaTrabalhar,
  tetoDeCorrecoesDeSessao,
} from './reserva-de-gates'
import {
  avisoSaiUmaVez,
  jaFoiAvisado,
  novosAvisos,
  type AvisoDaChave,
  type NovoAviso,
} from './avisos-da-chave'
import { POLITICA_DA_FILA_MECANICA } from './fila-do-main'
import { proximaTarefaDeGate, revisaoSoDeDefeitos, verificacaoSemVeredito } from './gates-da-etapa'
import { guardarArquivo, registrarEventoNa } from '@/modules/demandas/service'
import { telasDaDemanda } from '@/modules/estudio/telas-da-demanda'
import type { AprovadaNoTeste } from './contrato-do-planejamento'
import {
  admitir,
  aplicarDecisaoDoDesenho,
  aplicarResultado,
  etapasElegiveis,
  levaPedido,
  TETO_SEM_ORCAMENTO,
  ehSemPrQueRefaz,
  pedidoDaTentativaSemPr,
  rodaNoAgente,
  type Etapa,
  type EstadoDaEtapa,
  type ResultadoDaExecucao,
  type TipoDaEtapa,
  MOTIVO_DEPENDIA_DA_DESCARTADA,
  MOTIVO_DESCARTADA_PELO_DONO,
} from './etapas'
import {
  REVISOES_PENDENTES,
  avisosDoPlano,
  etapasDaAprovacao,
  lerEtapasDoPlano,
  hashDoPlano,
  mudancaDaEtapa,
  mudancaMaterial,
  validarPlano,
  type DefinicaoDaEtapa,
} from './plano'
import { DURACAO_DA_RESERVA_MS, classificarEnvio, folgaDaReserva } from './reserva'
import type { PacoteDoTurno } from './planejamento'
import type {
  PacoteDaConversa,
  PacoteDoDesenho,
  PacoteDoEspecialista,
} from '@/modules/estudio/turno'
import type { PacoteDaConsolidacao, PacoteDaCritica } from '@/modules/estudio/turno-plano-mestre'
import type { PacoteDoDetalhamento } from '@/modules/estudio/turno-da-etapa'
import { PREFIXO_DO_TOKEN_DO_APARELHO, PREFIXO_DO_TOKEN_DO_WORKER, lerCredencial } from './tokens'
import {
  chaveDoLoginVencido,
  contasDeCadaWorker,
  lerContasDeclaradas,
  MODELOS,
  passosDoLoginVencido,
  tituloDoLoginVencido,
} from './contas'
import { avisarVarios, resolverAviso } from '@/modules/avisos/service'
import { vagasLivres } from './vagas'
import {
  contextoDaChave,
  finalDaChave,
  normalizarChaveDaApi,
  validarEdicao,
} from './edicao-da-conta'
import { contasLigadas } from './contas-do-banco'
import { lerTetosDoBanco } from './fila'
import {
  lerRisco,
  rotearNaFila,
  type ContaLigada,
  type ContextoDaFila,
  type Rotada,
  type Roteamento,
  type Executor,
  type TipoDeTarefa,
} from './roteamento'
import { chaveDaResposta, comChave } from './chave-para-o-worker'
import {
  contaTemTarefaAberta,
  contasOcupadasNaDemanda,
  ehContaDaChave,
  gastoPorContaDaDemanda,
} from './gasto-na-chave'
import { perfilDaEtapa } from './toolkit'
import type { PacoteDaAnalise } from './analise'

type Tx = Prisma.TransactionClient

export type EtapaDoPlano = DefinicaoDaEtapa

export interface TarefaParaWorker {
  execucaoId: string
  etapaId: string
  geracao: number
  /** `reconciliar`: a reserva anterior venceu; confira sessão, commits e PR antes de repetir qualquer efeito. */
  tipo: 'executar' | 'reconciliar'
  /** `executar` a etapa, ou um gate do PR no `sha`: `verificar` (contêiner) e `revisar` (revisão cega). */
  finalidade:
    | Finalidade
    | 'planejar'
    | 'criticar'
    | 'testar'
    | 'conversar'
    | 'desenhar'
    | 'especialista'
    | 'consolidar'
    | 'criticar_plano'
    | 'detalhar_etapa'
    | 'atender'
    | 'analisar_pedido'
  sha: string | null
  /** Só na tarefa `revisar`: a partir da terceira rodada, a revisão só reprova por defeito. */
  soDefeitos?: boolean
  verificacao: string
  /** Globs dos arquivos da etapa (F1 da esteira): o worker recusa o que sair deles antes do push. */
  arquivos?: string[]
  /** Motivos do gate quando a etapa volta para correção. */
  correcao: string | null
  etapaChave: string
  tipoDaEtapa: TipoDaEtapa
  instrucoes: string
  papel: string
  repo: string
  prUrl: string | null
  /** F2b: a branch do PR de sessão (etapa externa); sem ela, a da Fábrica (`fabrica/<id[:8]>`). */
  branch?: string
  expiraEm: string
  /** Só nos turnos de planejamento (`planejar`/`criticar`): o que o agente precisa ler. */
  planejamento?: PacoteDoTurno
  /** Só no turno `atender` (D8): a demanda, a trava, as ações válidas e o fim da conversa do Decidir. */
  atendimento?: PacoteDoAtendimento
  /** Só no turno `analisar_pedido` (F4): o pedido do usuário, o relato e as regras conhecidas. */
  analise?: PacoteDaAnalise
  /** Só no turno `conversar` do Estúdio: o pacote da conversa (memória, escopo e ferramentas). */
  conversa?: PacoteDaConversa
  /** Só no turno `especialista` do Estúdio (E12): a conversa, o papel e a pergunta. */
  especialista?: PacoteDoEspecialista
  /** Só no turno `desenhar` do Estúdio (E8a): o pacote e o HTML da versão base (vai em `tela.html`). */
  desenho?: { pacote: PacoteDoDesenho; html: string }
  /** Só no turno `consolidar` do plano mestre (E13a): o pacote da consolidação. */
  consolidacao?: PacoteDaConsolidacao
  /** Só no turno `criticar_plano` do plano mestre (E15a): o pacote do crítico. */
  criticaDoPlano?: PacoteDaCritica
  /** Só no turno `detalhar_etapa` do roteiro (pacotes grandes): o pacote do detalhamento da etapa. */
  detalhamento?: PacoteDoDetalhamento
  /** Modelo escolhido pela regra (M5a); o worker recusa modelo fora da lista dele. */
  modelo?: string | null
  /** Conta e executor da execução (P3): o worker roda o agente dessa conta e recusa conta que não tem. */
  conta?: string | null
  executor?: Executor | null
  /** Só no teste no navegador (M5b): as telas que o worker abre. */
  /** `ambiente`: o worker sobe o commit num ambiente temporário (o projeto tem `qa` na config). */
  qa?: {
    rotas: { rota: string; conferir: string; tela?: string }[]
    ambiente?: true
    /** Telas aprovadas para a comparação visual (E20): a rota `indice` contra esta versão (HTML de fora). */
    aprovadas?: AprovadaNoTeste[]
  }
  /**
   * Só na etapa de implementação de demanda com telas aprovadas no Estúdio (E10): o worker baixa cada uma
   * (`/execucoes/<id>/telas/<versaoId>`) para `.fabrica-telas/<arquivo>`, fora do commit.
   */
  telas?: { versaoId: string; nome: string; numero: number; arquivo: string }[]
  /**
   * Só na etapa que roda na chave de API: quanto resta do teto da demanda em US$ (teto − gasto). Nas outras
   * contas, null.
   */
  orcamentoUsd?: number | null
  /** Só na tarefa de conta de API: a chave aberta, nunca gravada nem registrada. Nas outras contas, ausente. */
  chaveApi?: string
}

/** Até quando cada conta está sem cota, pelo último `limite_de_uso` de execução ou turno (M5a). */
export async function semCotaAte(tx: Tx | typeof db, agora: Date): Promise<Map<string, Date>> {
  const desde = new Date(agora.getTime() - 6 * 60 * 60_000)
  const [execucoes, turnos] = await Promise.all([
    tx.execucaoOperacional.findMany({
      where: {
        encerradaEm: { gte: desde },
        resultado: { path: ['tipo'], equals: 'limite_de_uso' },
      },
      select: { conta: true, encerradaEm: true, resultado: true },
    }),
    tx.turnoDePlanejamento.findMany({
      where: {
        encerradoEm: { gte: desde },
        resultado: { path: ['tipo'], equals: 'limite_de_uso' },
      },
      select: { conta: true, encerradoEm: true, resultado: true },
    }),
  ])
  const mapa = new Map<string, Date>()
  for (const l of [
    ...execucoes.map((e) => ({ conta: e.conta, em: e.encerradaEm!, resultado: e.resultado })),
    ...turnos.map((t) => ({ conta: t.conta, em: t.encerradoEm!, resultado: t.resultado })),
  ]) {
    const ate = proximaTentativa(l.resultado as ResultadoDaExecucao, 1, l.em)
    const conta = l.conta ?? 'fabrica'
    if (ate !== null && ate > agora && (mapa.get(conta)?.getTime() ?? 0) < ate.getTime()) {
      mapa.set(conta, ate)
    }
  }
  return mapa
}

/** Por quanto tempo as contas que um worker declarou valem para os outros (uma execução dura até 1 h). */
const VALIDADE_DAS_CONTAS_MS = 2 * 60 * 60_000

/** O que o worker declarou em `X-Fabrica-Contas`; sem cabeçalho (worker antigo), só a principal. */
function contasDoRegistro(registro: unknown): string[] {
  const contas = (registro as { contas?: unknown } | null)?.contas
  return Array.isArray(contas)
    ? contas.filter((c): c is string => typeof c === 'string')
    : ['fabrica']
}

/**
 * Guarda as contas com login conferido que o worker declarou neste pedido (P3). `isolamento` (`X-Fabrica-Isolamento`):
 * `caixa` é o agente em contêiner, com o login do aparelho servindo a todos os workers dele.
 */
export async function registrarContas(
  workerId: string,
  cabecalho: string | null,
  agora: Date,
  isolamento: string | null = null,
): Promise<void> {
  const contas = cabecalho === null ? null : [...lerContasDeclaradas(cabecalho)]
  await db.workerDaFabrica.update({
    where: { id: workerId },
    data: {
      contas: { contas, em: agora.toISOString(), compartilha: isolamento?.trim() === 'caixa' },
    },
  })
}

/**
 * Guarda (até 10, só contas que existem) as contas com login vencido que o worker declarou (`X-Fabrica-Login-Vencido`;
 * sem o cabeçalho, nenhuma). I1: um aviso por conta e dia em São Paulo, qualquer que seja o worker; a conta só volta
 * (aviso resolvido) depois de 2 h sem nenhum worker dizer que venceu e sem nenhum worker não revogado com ela na
 * coluna. O cabeçalho sumir não resolve: o kit tira a conta a cada 30 min para tentar de novo.
 */
export async function registrarLoginVencido(
  workerId: string,
  cabecalho: string | null,
  agora: Date,
): Promise<void> {
  const worker = await db.workerDaFabrica.findUnique({
    where: { id: workerId },
    select: { loginVencido: true },
  })
  if (worker === null) return
  const contas = await db.contaDeExecucao.findMany({
    select: {
      chave: true,
      rotulo: true,
      executor: true,
      tipo: true,
      loginVencidoVistoEm: true,
      atualizadaEm: true,
    },
  })
  const porChave = new Map(contas.map((c) => [c.chave, c]))
  // só contas que existem no Flow (qualquer estado) e no máximo 10: o cabeçalho vem de fora
  const novas = [...lerContasDeclaradas(cabecalho)]
    .filter((c) => porChave.has(c))
    .slice(0, 10)
    .sort()
  const passos = passosDoLoginVencido(
    contas.map((c) => ({ chave: c.chave, vistoVencidoEm: c.loginVencidoVistoEm })),
    novas,
    agora,
  )
  await avisarVarios(
    passos.avisar.map((chave) => ({
      chave: chaveDoLoginVencido(chave, agora),
      titulo: tituloDoLoginVencido(porChave.get(chave)!),
      projeto: null,
      href: '/fabrica/cotas',
    })),
    agora,
  )
  // a marca vem depois do aviso: se ele falhar, o pedido seguinte tenta de novo (a chave do dia não repete).
  // `atualizadaEm` fica como estava: é a data da configuração do dono, não do que o worker viu.
  for (const chave of passos.marcar) {
    await db.contaDeExecucao.update({
      where: { chave },
      data: { loginVencidoVistoEm: agora, atualizadaEm: porChave.get(chave)!.atualizadaEm },
    })
  }
  if (passos.talvezResolver.length > 0) {
    const workers = await db.workerDaFabrica.findMany({
      where: { revogadoEm: null },
      select: { id: true, loginVencido: true },
    })
    const nasColunas = new Set(workers.flatMap((w) => (w.id === workerId ? novas : w.loginVencido)))
    for (const c of passos.talvezResolver) {
      if (nasColunas.has(c.chave)) continue
      // só quem limpa a marca que leu resolve: outro worker pode ter visto a conta vencida agora mesmo
      const { count } = await db.contaDeExecucao.updateMany({
        where: { chave: c.chave, loginVencidoVistoEm: c.vistoVencidoEm },
        data: { loginVencidoVistoEm: null, atualizadaEm: porChave.get(c.chave)!.atualizadaEm },
      })
      if (count === 1) await resolverAviso(chaveDoLoginVencido(c.chave, c.vistoVencidoEm!), agora)
    }
  }
  // por último: se um aviso falhar, a coluna fica como estava e o próximo pedido tenta de novo (idempotente)
  if (worker.loginVencido.join(',') !== novas.join(',')) {
    await db.workerDaFabrica.update({ where: { id: workerId }, data: { loginVencido: novas } })
  }
}

export interface ContextoDeContas {
  /** Ligadas no Flow e declaradas por algum worker ativo: é com elas que a regra decide. */
  todas: ContaLigada[]
  /** As deste worker: ele só recebe tarefa de conta que tem. */
  doWorker: ReadonlySet<string>
  /** Todas as ligadas no Flow, declaradas ou não. */
  ligadas: ReadonlySet<string>
}

/**
 * Os workers que valem para as contas: não revogados, não pausados e com a declaração dentro da validade (o
 * próprio worker do pedido vale sempre). Do mais antigo para o mais novo. Regra única do roteamento e das vagas.
 */
async function workersVivos(tx: Tx | typeof db, workerId: string, agora: Date) {
  const workers = await tx.workerDaFabrica.findMany({
    where: { revogadoEm: null, pausado: false },
    select: { id: true, contas: true, ultimoSinalEm: true },
    // o nome desempata dois workers criados no mesmo milissegundo: sem ele, "o mais antigo" mudava de uma
    // leitura para outra (e dois testes de integração falhavam de vez em quando)
    orderBy: [{ criadoEm: 'asc' }, { nome: 'asc' }],
  })
  const desde = agora.getTime() - VALIDADE_DAS_CONTAS_MS
  return workers.filter((w) => {
    const emTexto = (w.contas as { em?: unknown } | null)?.em
    const em = typeof emTexto === 'string' ? new Date(emTexto) : w.ultimoSinalEm
    return w.id === workerId || (em !== null && em.getTime() >= desde)
  })
}

export async function contextoDeContas(
  tx: Tx | typeof db,
  workerId: string,
  agora: Date,
): Promise<ContextoDeContas> {
  const [linhas, vivos] = await Promise.all([contasLigadas(tx), workersVivos(tx, workerId, agora)])
  // cada conta de usuário Unix é de um worker só; o login da caixa serve a todos os workers do aparelho
  const registros = vivos.map((w) => {
    const registro = w.contas as { contas?: unknown; compartilha?: unknown } | null
    const explicita = Array.isArray(registro?.contas)
    return {
      id: w.id,
      contas: contasDoRegistro(w.contas),
      explicita,
      compartilha: explicita && registro?.compartilha === true,
    }
  })
  const declaradas = new Set(registros.flatMap((r) => r.contas))
  const minhas = contasDeCadaWorker(registros).get(workerId) ?? new Set<string>()
  const todas = linhas.filter((l) => declaradas.has(l.chave))
  return { todas, doWorker: minhas, ligadas: new Set(linhas.map((l) => l.chave)) }
}

/**
 * Quem roda a tarefa neste worker agora; null: espera (sem cota, ou a conta é de outro worker).
 * `modeloEscolhido`: o `executor:modelo` que o dono escolheu na demanda (P3e); vale só para a etapa
 * (D2) e, sem conta ligada e declarada que o tenha, a etapa espera em vez de trocar (D3). `fila`: a fila de
 * contas da demanda, com o gasto na chave; sem ela (ou vazia), como antes.
 */
export type Rota = (
  tarefa: TipoDeTarefa,
  triagem: unknown,
  modeloEscolhido?: string | null,
  fila?: ContextoDaFila | null,
) => Rotada | null

/** A mesma rota, com a hora em que a fila volta quando é ela que manda esperar. */
export type RotaNaFila = (
  tarefa: TipoDeTarefa,
  triagem: unknown,
  modeloEscolhido?: string | null,
  fila?: ContextoDaFila | null,
) => Roteamento

export function rotaNaFilaCom(
  contas: ContextoDeContas,
  semCota: ReadonlyMap<string, Date>,
  agora: Date,
): RotaNaFila {
  return (tarefa, triagem, modeloEscolhido = null, fila = null) =>
    rotearNaFila(tarefa, lerRisco(triagem), contas, semCota, agora, modeloEscolhido, fila)
}

export function rotaCom(
  contas: ContextoDeContas,
  semCota: ReadonlyMap<string, Date>,
  agora: Date,
): Rota {
  const naFila = rotaNaFilaCom(contas, semCota, agora)
  return (...args) => naFila(...args).rotada
}

/** A rota deste worker agora (com a espera da fila), com a cota e as contas lidas do banco. */
export async function rotaNaFilaDoWorker(
  tx: Tx,
  workerId: string,
  agora: Date,
): Promise<RotaNaFila> {
  const [contas, semCota] = await Promise.all([
    contextoDeContas(tx, workerId, agora),
    semCotaAte(tx, agora),
  ])
  return rotaNaFilaCom(contas, semCota, agora)
}

/** A rota deste worker agora, com a cota e as contas lidas do banco. */
export async function rotaDoWorker(tx: Tx, workerId: string, agora: Date): Promise<Rota> {
  const naFila = await rotaNaFilaDoWorker(tx, workerId, agora)
  return (...args) => naFila(...args).rotada
}

/**
 * A fila de contas da demanda como o roteamento a vê: o gasto na chave e se a chave já está em uso por outra
 * execução da demanda. Fila vazia: null (o caminho de antes).
 */
export async function filaDaDemanda(
  tx: Tx,
  demanda: { id: string; filaDeContas: string[]; tetosApiUsd: Prisma.JsonValue },
): Promise<ContextoDaFila | null> {
  if (demanda.filaDeContas.length === 0) return null
  const [gastos, ocupadas] = await Promise.all([
    gastoPorContaDaDemanda(tx, demanda.id),
    contasOcupadasNaDemanda(tx, demanda.id),
  ])
  return {
    fila: {
      contas: demanda.filaDeContas,
      tetos: lerTetosDoBanco(demanda.tetosApiUsd),
    },
    gastos,
    ocupadas,
  }
}

/** O tipo de cada conta de execução, para a regra dos avisos da chave. */
async function tiposDasContas(tx: Tx): Promise<(chave: string) => 'assinatura' | 'api'> {
  const linhas = await tx.contaDeExecucao.findMany({ select: { chave: true, tipo: true } })
  const mapa = new Map(linhas.map((l) => [l.chave, l.tipo]))
  return (chave) => (mapa.get(chave) === 'api' ? 'api' : 'assinatura')
}

/**
 * Grava avisos da chave na demanda. A linha da demanda fica travada: quem lê os avisos já gravados (os de uma
 * vez só) vê os de quem gravou antes. O acréscimo é feito no próprio banco, porque `custo_nao_informado` também
 * entra assim e o worker escreve em paralelo.
 */
export async function gravarAvisosDaChave(
  tx: Tx,
  demandaId: string,
  avisos: readonly NovoAviso[],
  agora: Date,
): Promise<void> {
  if (avisos.length === 0) return
  await tx.$queryRaw`SELECT "id" FROM "Demanda" WHERE "id" = ${demandaId} FOR UPDATE`
  const { avisosDaChave } = await tx.demanda.findUniqueOrThrow({
    where: { id: demandaId },
    select: { avisosDaChave: true },
  })
  const ja = (Array.isArray(avisosDaChave) ? avisosDaChave : []) as unknown as AvisoDaChave[]
  const novos: AvisoDaChave[] = []
  for (const a of avisos) {
    if (avisoSaiUmaVez(a.tipo) && jaFoiAvisado([...ja, ...novos], a)) continue
    novos.push({ ...a, em: agora.toISOString() })
  }
  if (novos.length === 0) return
  await tx.$executeRaw`
    UPDATE "Demanda" SET "avisosDaChave" = "avisosDaChave" || ${JSON.stringify(novos)}::jsonb
    WHERE "id" = ${demandaId}`
}

/** Os avisos já gravados na demanda e o teto de cada chave, para decidir o que ainda falta avisar. */
async function avisosDaDemanda(tx: Tx, demandaId: string) {
  const d = await tx.demanda.findUniqueOrThrow({
    where: { id: demandaId },
    select: { avisosDaChave: true, tetosApiUsd: true },
  })
  return {
    ja: (Array.isArray(d.avisosDaChave) ? d.avisosDaChave : []) as unknown as AvisoDaChave[],
    tetos: lerTetosDoBanco(d.tetosApiUsd),
  }
}

/**
 * A conta "atual" da demanda: a da última tarefa que seguiu a fila (F4): execução de etapa, gate `revisar` ou
 * turno de planejamento. `verificar` não segue a fila e roda em assinatura; contá-lo criaria avisos de ida e
 * volta que não aconteceram.
 */
export async function contaAtualDaDemanda(tx: Tx, demandaId: string): Promise<string | null> {
  const [execucao, turno] = await Promise.all([
    tx.execucaoOperacional.findFirst({
      where: {
        finalidade: { in: ['executar', 'revisar'] },
        conta: { not: null },
        etapa: { revisao: { plano: { demandaId } } },
      },
      orderBy: { iniciadaEm: 'desc' },
      select: { conta: true, iniciadaEm: true },
    }),
    tx.turnoDePlanejamento.findFirst({
      where: { demandaId, conta: { not: null } },
      orderBy: { iniciadoEm: 'desc' },
      select: { conta: true, iniciadoEm: true },
    }),
  ])
  if (execucao === null) return turno?.conta ?? null
  if (turno === null) return execucao.conta
  return turno.iniciadoEm > execucao.iniciadaEm ? turno.conta : execucao.conta
}

/**
 * A fila da demanda esperando por teto: o aviso `teto` sai (uma vez) para cada chave da fila que já chegou ao
 * teto dela, mesmo sem execução nova.
 */
export async function avisarTetoDaFila(
  tx: Tx,
  demandaId: string,
  ctx: ContextoDaFila,
  agora: Date,
): Promise<void> {
  const noTeto = ctx.fila.contas.filter((conta) => {
    const teto = ctx.fila.tetos[conta]
    return teto !== undefined && teto > 0 && (ctx.gastos.get(conta) ?? 0) >= teto
  })
  await gravarAvisosDaChave(
    tx,
    demandaId,
    noTeto.map((conta) => ({ tipo: 'teto' as const, conta })),
    agora,
  )
}

/**
 * Uma tarefa da demanda saiu pela fila na `conta`: avisa a troca entre assinatura e chave. O gasto não muda ao
 * rotear, então não há aviso de 80% nem de teto aqui. `contaAnterior` é lida antes de criar a tarefa nova.
 */
export async function avisarTrocaNaFila(
  tx: Tx,
  demandaId: string,
  contaAnterior: string | null,
  conta: string,
  agora: Date,
): Promise<void> {
  const { ja } = await avisosDaDemanda(tx, demandaId)
  const troca = novosAvisos(
    { contaAtual: contaAnterior },
    { contaAtual: conta },
    {},
    new Map(),
    await tiposDasContas(tx),
    ja,
  ).filter((a) => a.tipo === 'passou_para_chave' || a.tipo === 'voltou_para_assinatura')
  await gravarAvisosDaChave(tx, demandaId, troca, agora)
}

const triagemDe = (conteudo: unknown) => (conteudo as { triagem?: unknown } | null)?.triagem

export type Finalidade = 'executar' | 'verificar' | 'revisar'

/** Evidência de um gate no SHA exato. */
export type ResultadoDeGate =
  | { tipo: 'verificacao'; sha: string; codigo: number; saida?: string; shaBase?: string }
  | {
      tipo: 'revisao'
      sha: string
      veredito: { resultado: 'aprovado' | 'correcoes'; achados?: unknown; criterios?: unknown }
    }

export type ResultadoDoWorker = ResultadoDaExecucao | ResultadoDeGate

export interface EnvioDeResultado {
  idExterno: string
  execucaoId: string
  geracao: number
  resultado: ResultadoDoWorker
  /** Tokens que o agente usou (painel de Desempenho). */
  tokens?: number
  /** Custo em US$ que o executor informou; ausente quando a CLI não informa (`custoUsd` fica nulo). */
  custoUsd?: number
}

const EVIDENCIA_DA_FINALIDADE: Record<Exclude<Finalidade, 'executar'>, ResultadoDeGate['tipo']> = {
  verificar: 'verificacao',
  revisar: 'revisao',
}
/** Na 3ª falha técnica do mesmo gate no mesmo SHA, a etapa pede atenção. */
const MAX_FALHAS_DE_GATE = 3

/** Ocupam arquivos: em execução ou com PR aberto esperando os gates. */
const OCUPANDO: readonly EstadoDaEtapa[] = ['executando', 'aguardando_gates']
const TRAVA_DA_ADMISSAO = Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('fabrica-operacao-admissao'))`

/** Teto de gerações (execução original + reconciliações) antes de bloquear a etapa. */
const MAX_GERACOES = 5

const expiracao = (agora: Date) => new Date(agora.getTime() + DURACAO_DA_RESERVA_MS)

// ---------------------------------------------------------------- workers

export async function criarWorker(
  sujeito: Sujeito,
  nome: string,
): Promise<{ id: string; token: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const limpo = nome.trim()
  if (limpo === '' || limpo.length > 80) throw new ErroDeDominio('Nome do worker inválido.')
  const token = `${PREFIXO_DO_TOKEN_DO_WORKER}${randomBytes(32).toString('base64url')}`
  const criado = await db.workerDaFabrica.create({
    data: { nome: limpo, tokenHash: hashDoTokenDaFabrica(token), criadoPorId: sujeito.usuarioId },
    select: { id: true },
  })
  return { id: criado.id, token }
}

export async function revogarWorker(sujeito: Sujeito, id: string): Promise<void> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  await db.workerDaFabrica.updateMany({
    where: { id, revogadoEm: null },
    data: { revogadoEm: new Date() },
  })
}

const NOME_DO_APARELHO = /^[a-z][a-z0-9-]{0,30}$/

/**
 * Aparelho onde rodam workers (oficina, Mac, VPS). O token é um só por aparelho e aparece uma única vez; cada
 * worker dele manda `<token>.<vaga>`. `portatil`: some quando a tampa fecha, e a Fábrica espera por ele.
 */
export async function criarAparelho(
  sujeito: Sujeito,
  nome: string,
  portatil: boolean,
): Promise<{ id: string; token: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  if (!NOME_DO_APARELHO.test(nome)) {
    throw new ErroDeDominio('Nome do aparelho inválido: use letras minúsculas, números e hífen.')
  }
  if (await db.aparelhoDaFabrica.findUnique({ where: { nome }, select: { id: true } })) {
    throw new ErroDeDominio(`Já existe um aparelho "${nome}".`)
  }
  const token = `${PREFIXO_DO_TOKEN_DO_APARELHO}${randomBytes(32).toString('base64url')}`
  const criado = await db.aparelhoDaFabrica.create({
    data: {
      nome,
      portatil,
      tokenHash: hashDoTokenDaFabrica(token),
      criadoPorId: sujeito.usuarioId,
    },
    select: { id: true },
  })
  return { id: criado.id, token }
}

/** Revoga o aparelho e os workers dele: nenhum autentica mais. */
export async function revogarAparelho(sujeito: Sujeito, nome: string): Promise<void> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const aparelho = await db.aparelhoDaFabrica.findUnique({ where: { nome }, select: { id: true } })
  if (!aparelho) throw new ErroDeDominio(`O aparelho "${nome}" não existe.`)
  const agora = new Date()
  await db.$transaction([
    db.aparelhoDaFabrica.updateMany({
      where: { id: aparelho.id, revogadoEm: null },
      data: { revogadoEm: agora },
    }),
    db.workerDaFabrica.updateMany({
      where: { aparelhoId: aparelho.id, revogadoEm: null },
      data: { revogadoEm: agora },
    }),
  ])
}

/**
 * Liga ou desliga uma conta de execução (P3f). Recebe o estado que o dono quer, não um "alternar" às
 * cegas: dois cliques seguidos não se desfazem. A tarefa que já roda nela termina; as próximas seguem a regra.
 */
export async function alternarConta(
  sujeito: Sujeito,
  chave: string,
  ligada: boolean,
): Promise<{ rotulo: string; ligada: boolean }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const atual = await db.contaDeExecucao.findUnique({
    where: { chave },
    select: { rotulo: true, ligada: true, tipo: true, chaveApiCifrada: true },
  })
  if (!atual) throw new ErroDeDominio('Conta não encontrada.')
  if (atual.ligada === ligada) return { rotulo: atual.rotulo, ligada }
  if (ligada && atual.tipo === 'api' && atual.chaveApiCifrada === null) {
    throw new ErroDeDominio('Salve a chave antes de ligar.')
  }
  await db.contaDeExecucao.update({
    where: { chave },
    data: { ligada, atualizadaPorId: sujeito.usuarioId },
  })
  return { rotulo: atual.rotulo, ligada }
}

function eventoDaConta(
  chave: string,
  tipo: string,
  dados: Prisma.InputJsonValue,
): Prisma.EventoOperacionalUncheckedCreateInput {
  return {
    idExterno: randomUUID(),
    entidade: 'conta',
    entidadeId: chave,
    tipo,
    origem: 'painel',
    dados,
  }
}

/**
 * Guarda a chave de API da Anthropic, cifrada, na conta de API. A chave aberta não volta nem entra em
 * evento ou em mensagem de erro: só os 4 últimos caracteres.
 */
export async function salvarChaveDaApi(
  sujeito: Sujeito,
  conta: string,
  bruta: string,
): Promise<{ rotulo: string; final: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const atual = await db.contaDeExecucao.findUnique({
    where: { chave: conta },
    select: { rotulo: true, tipo: true },
  })
  if (!atual) throw new ErroDeDominio('Conta não encontrada.')
  if (atual.tipo !== 'api') throw new ErroDeDominio('Só a conta de API guarda chave.')
  const chave = normalizarChaveDaApi(bruta)
  if (chave === null) throw new ErroDeDominio('Chave da Anthropic inválida.')
  let segredos: Buffer | null
  try {
    segredos = chaveDosSegredos(process.env)
  } catch {
    segredos = null
  }
  if (segredos === null) throw new ErroDeDominio(MENSAGEM_SEM_CHAVE)
  const final = finalDaChave(chave)
  const agora = new Date()
  await db.$transaction([
    db.contaDeExecucao.update({
      where: { chave: conta },
      data: {
        chaveApiCifrada: cifrarSegredo(chave, contextoDaChave(conta), segredos),
        chaveApiFinal: final,
        chaveApiTrocadaEm: agora,
        chaveApiTrocadaPorId: sujeito.usuarioId,
        atualizadaPorId: sujeito.usuarioId,
      },
    }),
    db.eventoOperacional.create({
      data: {
        ...eventoDaConta(conta, 'chave_api_salva', { por: sujeito.usuarioId, final }),
        em: agora,
      },
    }),
  ])
  return { rotulo: atual.rotulo, final }
}

/** Apaga a chave de API e desliga a conta (conta de API sem chave não pode ficar ligada). */
export async function apagarChaveDaApi(
  sujeito: Sujeito,
  conta: string,
): Promise<{ rotulo: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const atual = await db.contaDeExecucao.findUnique({
    where: { chave: conta },
    select: { rotulo: true, tipo: true },
  })
  if (!atual) throw new ErroDeDominio('Conta não encontrada.')
  if (atual.tipo !== 'api') throw new ErroDeDominio('Só a conta de API guarda chave.')
  await db.$transaction([
    db.contaDeExecucao.update({
      where: { chave: conta },
      data: {
        chaveApiCifrada: null,
        chaveApiFinal: null,
        chaveApiTrocadaEm: null,
        chaveApiTrocadaPorId: null,
        ligada: false,
        atualizadaPorId: sujeito.usuarioId,
      },
    }),
    db.eventoOperacional.create({
      data: eventoDaConta(conta, 'chave_api_apagada', { por: sujeito.usuarioId }),
    }),
  ])
  return { rotulo: atual.rotulo }
}

export const SEM_VAGA = 'Sem vaga na oficina. Peça mais vagas.'
const TENTATIVAS_DA_VAGA = 5

/** A união das contas que os workers ativos declararam (mesma regra de `contextoDeContas`). */
export async function contasAnunciadas(
  tx: Tx | typeof db,
  agora: Date = new Date(),
): Promise<string[]> {
  const vivos = await workersVivos(tx, '', agora)
  return [...new Set(vivos.flatMap((w) => contasDoRegistro(w.contas)))]
}

/** Quantas vagas de chave de API a oficina anunciou e ainda não têm conta cadastrada. */
export async function contarVagasLivres(tx: Tx | typeof db = db): Promise<number> {
  const [anunciadas, linhas] = await Promise.all([
    contasAnunciadas(tx),
    tx.contaDeExecucao.findMany({ select: { chave: true } }),
  ])
  return vagasLivres(
    anunciadas,
    linhas.map((l) => l.chave),
  ).length
}

/** Repete a transação Serializable em conflito de concorrência (ou de chave, quando duas pegam a mesma vaga). */
async function serializavel<T>(fazer: (tx: Tx) => Promise<T>): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await db.$transaction(fazer, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      })
    } catch (e) {
      const conflito =
        e instanceof Prisma.PrismaClientKnownRequestError &&
        (e.code === 'P2034' || e.code === 'P2002')
      if (!conflito || tentativa >= TENTATIVAS_DA_VAGA) throw e
    }
  }
}

/**
 * Cadastra uma chave de API nova na primeira vaga livre que a oficina anunciou. A chave aberta não volta nem
 * entra em evento ou erro: só os 4 últimos caracteres.
 */
export async function adicionarChaveDaApi(
  sujeito: Sujeito,
  entrada: { rotulo: string; chave: string },
): Promise<{ conta: string; rotulo: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const rotulo = entrada.rotulo.trim()
  if (rotulo.length < 1 || rotulo.length > 40) {
    throw new ErroDeDominio('O nome da chave precisa ter de 1 a 40 caracteres.')
  }
  const chave = normalizarChaveDaApi(entrada.chave)
  if (chave === null) throw new ErroDeDominio('Chave da Anthropic inválida.')
  let segredos: Buffer | null
  try {
    segredos = chaveDosSegredos(process.env)
  } catch {
    segredos = null
  }
  if (segredos === null) throw new ErroDeDominio(MENSAGEM_SEM_CHAVE)
  const final = finalDaChave(chave)
  const modelos = Object.entries(MODELOS)
    .filter(([, m]) => m.executor === 'claude')
    .map(([valor]) => valor)
  return serializavel(async (tx) => {
    const [anunciadas, linhas] = await Promise.all([
      contasAnunciadas(tx),
      tx.contaDeExecucao.findMany({ select: { chave: true, ordem: true } }),
    ])
    const conta = vagasLivres(
      anunciadas,
      linhas.map((l) => l.chave),
    )[0]
    if (!conta) throw new ErroDeDominio(SEM_VAGA)
    const agora = new Date()
    await tx.contaDeExecucao.create({
      data: {
        chave: conta,
        rotulo,
        tipo: 'api',
        executor: 'claude',
        modelos,
        modeloPadrao: 'sonnet',
        ordem: linhas.reduce((m, l) => Math.max(m, l.ordem), 0) + 1,
        ligada: true,
        chaveApiCifrada: cifrarSegredo(chave, contextoDaChave(conta), segredos),
        chaveApiFinal: final,
        chaveApiTrocadaEm: agora,
        chaveApiTrocadaPorId: sujeito.usuarioId,
        atualizadaPorId: sujeito.usuarioId,
      },
    })
    await tx.eventoOperacional.create({
      data: {
        ...eventoDaConta(conta, 'conta_criada', { por: sujeito.usuarioId, final }),
        em: agora,
      },
    })
    return { conta, rotulo }
  })
}

/** Remove uma chave de API adicionada (nunca a original) que nenhuma demanda ou ideia aberta usa na fila. */
export async function removerContaDaApi(
  sujeito: Sujeito,
  conta: string,
): Promise<{ rotulo: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  if (conta === 'fabrica-api') {
    throw new ErroDeDominio('A chave de API original não pode ser removida.')
  }
  return serializavel(async (tx) => {
    const atual = await tx.contaDeExecucao.findUnique({
      where: { chave: conta },
      select: { rotulo: true, tipo: true },
    })
    if (!atual) throw new ErroDeDominio('Conta não encontrada.')
    if (atual.tipo !== 'api') throw new ErroDeDominio('Só a conta de API pode ser removida.')
    // aberta = demanda sem `encerrada` e ideia fora de `arquivada`, como os módulos demandas e estudio filtram
    const [demandas, ideias] = await Promise.all([
      tx.demanda.findMany({
        where: { filaDeContas: { has: conta }, encerrada: null },
        select: { titulo: true },
        orderBy: { criadaEm: 'asc' },
      }),
      tx.ideia.findMany({
        where: { filaDeContas: { has: conta }, estado: { not: 'arquivada' } },
        select: { titulo: true },
        orderBy: { criadaEm: 'asc' },
      }),
    ])
    const titulos = [...demandas, ...ideias].map((x) => x.titulo)
    if (titulos.length > 0) {
      throw new ErroDeDominio(`Em uso na fila de: ${titulos.slice(0, 3).join(', ')}.`)
    }
    if (await contaTemTarefaAberta(tx, conta)) {
      throw new ErroDeDominio(
        'A chave está rodando uma tarefa agora. Tente de novo quando ela terminar.',
      )
    }
    await tx.contaDeExecucao.delete({ where: { chave: conta } })
    await tx.eventoOperacional.create({
      data: eventoDaConta(conta, 'conta_removida', { por: sujeito.usuarioId }),
    })
    return { rotulo: atual.rotulo }
  })
}

/** Muda nome, modelos liberados e modelo padrão de uma conta, pelas regras de `validarEdicao`. */
export async function editarConta(
  sujeito: Sujeito,
  conta: string,
  entrada: { rotulo: string; modelos: string[]; modeloPadrao: string },
): Promise<{ rotulo: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const atual = await db.contaDeExecucao.findUnique({
    where: { chave: conta },
    select: { executor: true },
  })
  if (!atual) throw new ErroDeDominio('Conta não encontrada.')
  const r = validarEdicao(atual.executor, entrada)
  if (!r.ok) throw new ErroDeDominio(r.erro)
  const { rotulo, modelos, modeloPadrao } = r.valor
  await db.$transaction([
    db.contaDeExecucao.update({
      where: { chave: conta },
      data: { rotulo, modelos, modeloPadrao, atualizadaPorId: sujeito.usuarioId },
    }),
    db.eventoOperacional.create({
      data: eventoDaConta(conta, 'conta_editada', {
        por: sujeito.usuarioId,
        rotulo,
        modelos,
        modeloPadrao,
      }),
    }),
  ])
  return { rotulo }
}

/**
 * Troca a `ordem` da conta com a vizinha (acima = mais cedo na fila). Transação Serializable com nova
 * tentativa em conflito de concorrência, para nunca deixar ordem repetida. Na ponta não muda nada.
 */
export async function moverConta(
  sujeito: Sujeito,
  conta: string,
  direcao: 'acima' | 'abaixo',
): Promise<void> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const TENTATIVAS = 5
  for (let tentativa = 1; ; tentativa++) {
    try {
      await db.$transaction(
        async (tx) => {
          const todas = await tx.contaDeExecucao.findMany({
            orderBy: [{ ordem: 'asc' }, { chave: 'asc' }],
            select: { chave: true, ordem: true },
          })
          const i = todas.findIndex((c) => c.chave === conta)
          if (i < 0) throw new ErroDeDominio('Conta não encontrada.')
          const j = direcao === 'acima' ? i - 1 : i + 1
          const vizinha = todas[j]
          if (!vizinha) return
          const propria = todas[i]!
          // se as duas já têm a mesma ordem (dado antigo), a troca desempata pela posição na lista
          const [ordemPropria, ordemVizinha] =
            propria.ordem === vizinha.ordem
              ? direcao === 'acima'
                ? [propria.ordem, propria.ordem + 1]
                : [propria.ordem + 1, propria.ordem]
              : [vizinha.ordem, propria.ordem]
          await tx.contaDeExecucao.update({
            where: { chave: propria.chave },
            data: { ordem: ordemPropria, atualizadaPorId: sujeito.usuarioId },
          })
          await tx.contaDeExecucao.update({
            where: { chave: vizinha.chave },
            data: { ordem: ordemVizinha, atualizadaPorId: sujeito.usuarioId },
          })
          await tx.eventoOperacional.create({
            data: eventoDaConta(conta, 'conta_movida', { por: sujeito.usuarioId, direcao }),
          })
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      )
      return
    } catch (e) {
      const conflito = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034'
      if (!conflito || tentativa >= TENTATIVAS) throw e
    }
  }
}

/** O que o worker conferiu do toolkit no último pedido (para a Operação). */
export async function registrarToolkit(
  workerId: string,
  faltando: Readonly<Record<string, readonly string[]>> | null,
): Promise<void> {
  await db.workerDaFabrica.update({
    where: { id: workerId },
    data: { toolkit: faltando === null ? Prisma.DbNull : (faltando as Prisma.InputJsonValue) },
  })
}

/** Revogado ou pausado não autentica. Com o token do aparelho, o worker é o `<aparelho>-<vaga>` (criado na 1ª vez). */
export async function autenticarWorker(
  authorization: string | null,
): Promise<{ id: string } | null> {
  const credencial = lerCredencial(authorization)
  if (credencial === null) return null
  if (credencial.tipo === 'worker') {
    const w = await db.workerDaFabrica.findUnique({
      where: { tokenHash: hashDoTokenDaFabrica(credencial.token) },
      select: { id: true, revogadoEm: true, pausado: true },
    })
    return w && w.revogadoEm === null && !w.pausado ? { id: w.id } : null
  }
  const aparelho = await db.aparelhoDaFabrica.findUnique({
    where: { tokenHash: hashDoTokenDaFabrica(credencial.token) },
    select: { id: true, nome: true, revogadoEm: true, criadoPorId: true },
  })
  if (!aparelho || aparelho.revogadoEm !== null) return null
  const nome = `${aparelho.nome}-${credencial.vaga}`
  const select = { id: true, revogadoEm: true, pausado: true, aparelhoId: true } as const
  const criar = () =>
    db.workerDaFabrica.create({
      // o worker do aparelho não tem token próprio: o hash é de um valor que ninguém conhece
      data: {
        nome,
        tokenHash: hashDoTokenDaFabrica(randomBytes(32).toString('base64url')),
        criadoPorId: aparelho.criadoPorId,
        aparelhoId: aparelho.id,
      },
      select,
    })
  const w =
    (await db.workerDaFabrica.findUnique({ where: { nome }, select })) ??
    // dois primeiros pedidos da mesma vaga ao mesmo tempo: quem perde lê o que o outro criou
    (await criar().catch(() => db.workerDaFabrica.findUnique({ where: { nome }, select })))
  if (w === null) return null
  // um worker de token próprio com o mesmo nome não é deste aparelho
  return w.aparelhoId === aparelho.id && w.revogadoEm === null && !w.pausado ? { id: w.id } : null
}

// ---------------------------------------------------------------- planos

export interface PropostaDeRevisao {
  /** F3: `orcamento` quando a versão refaz a parte que estourou o orçamento. */
  motivo?: string
  demandaId: string
  conteudo: unknown
  /** Lidas pelo `etapasDoPlanoSchema`: só os campos da definição são gravados. */
  etapas: unknown
  origem: 'planejador' | 'dono'
  modeloPlanejador?: string | null
  /** Itens de conhecimento (id e versão) que o pacote do planejador trouxe (K1). */
  conhecimentoConsultado?: { itemId: string; versao: string }[]
}

export interface RevisaoProposta {
  revisaoId: string
  numero: number
  estado: 'invalida' | 'validada' | 'aprovada'
  hash: string
  problemas: string[]
  /** O que mudou de forma material em relação à revisão aprovada (vazio se não havia ou se herdou). */
  mudancas: string[]
  /** O que não reprova mas o dono precisa saber (E20: tela aprovada sem rota no teste no navegador). */
  avisos: string[]
}

/** Entradas de `conteudo.reutilizacao` sem `itemId`/`versao` em texto (o script do dono não passa pelo schema). */
function malformadas(conteudo: unknown): number {
  const lista = (conteudo as { reutilizacao?: unknown } | null)?.reutilizacao
  return Array.isArray(lista) ? lista.length - reutilizacaoCitada(conteudo).length : 0
}

/** `conteudo.reutilizacao` como lista de `{ itemId, versao }` (o resto da validação é do schema). */
function reutilizacaoCitada(conteudo: unknown): { itemId: string; versao: string }[] {
  const lista = (conteudo as { reutilizacao?: unknown } | null)?.reutilizacao
  if (!Array.isArray(lista)) return []
  return lista
    .filter(
      (r): r is { itemId: string; versao: string } =>
        typeof r === 'object' &&
        r !== null &&
        typeof (r as { itemId?: unknown }).itemId === 'string' &&
        typeof (r as { versao?: unknown }).versao === 'string',
    )
    .map((r) => ({ itemId: r.itemId, versao: r.versao }))
}

const travaDoPlano = (planoId: string) =>
  Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${'fabrica-plano:' + planoId}))`

async function demandaQueAceitaPlano(tx: Tx | typeof db, demandaId: string) {
  const demanda = await tx.demanda.findUnique({
    where: { id: demandaId },
    select: {
      motor: true,
      repositorioId: true,
      encerrada: true,
      entregueEm: true,
      temTela: true,
      telasAprovadas: true,
      projeto: { select: { repositorios: { select: { id: true } } } },
    },
  })
  if (!demanda) throw new ErroDeDominio('Demanda não encontrada.')
  if (demanda.motor === 'paperclip')
    throw new ErroDeDominio('A demanda está sob execução do Paperclip.')
  if (demanda.encerrada !== null || demanda.entregueEm !== null) {
    throw new ErroDeDominio(
      'A demanda já foi entregue ou encerrada; abra uma demanda nova para mudar.',
    )
  }
  if (demanda.repositorioId === null) throw new ErroDeDominio('A demanda não tem repositório.')
  const telas = await telasDaDemanda(tx, demanda.telasAprovadas)
  return {
    repositorioId: demanda.repositorioId,
    temTela: demanda.temTela,
    telasAprovadas: demanda.telasAprovadas.length > 0,
    telasDaDemanda: telas.map((t) => ({ telaId: t.telaId, nome: t.nome })),
    repositoriosDoProjeto: demanda.projeto.repositorios.map((r) => r.id),
  }
}

type LinhaDaDefinicao = Pick<
  Prisma.EtapaOperacionalGetPayload<object>,
  | 'chave'
  | 'tipo'
  | 'papel'
  | 'instrucoes'
  | 'verificacao'
  | 'repositorioId'
  | 'arquivos'
  | 'dependeDe'
  | 'prioridade'
>

const paraDefinicao = (l: LinhaDaDefinicao): DefinicaoDaEtapa => ({
  chave: l.chave,
  tipo: l.tipo as TipoDaEtapa,
  papel: l.papel,
  instrucoes: l.instrucoes,
  verificacao: l.verificacao,
  repositorioId: l.repositorioId,
  arquivos: l.arquivos,
  dependeDe: l.dependeDe,
  prioridade: l.prioridade,
})

/** A revisão aprovada vigente do plano, com as etapas dela (as do M3 não têm `etapasPropostas`). */
async function aprovadaVigente(tx: Tx, planoId: string) {
  return tx.revisaoDoPlano.findFirst({
    where: { planoId, aprovadaEm: { not: null } },
    orderBy: { numero: 'desc' },
    select: {
      id: true,
      numero: true,
      conteudo: true,
      aprovadaPorId: true,
      aprovadaPelaPolitica: true,
      politica: true,
      etapas: {
        select: {
          id: true,
          estado: true,
          motivo: true,
          chave: true,
          tipo: true,
          papel: true,
          instrucoes: true,
          verificacao: true,
          repositorioId: true,
          arquivos: true,
          dependeDe: true,
          prioridade: true,
        },
      },
    },
  })
}

const FINAIS_DA_ETAPA: readonly string[] = ['mergeada', 'concluida', 'cancelada']
const SEM_COMECAR: readonly string[] = ['pendente', 'bloqueada']

/**
 * Quem depende de uma parte que o dono descartou nunca ficaria elegível (a dependência precisa entrar): sai junto,
 * em cascata. Só quem ainda não começou: a etapa em execução ou nos gates segue. Vale ao descartar e ao aprovar
 * uma versão nova que repete a chave descartada.
 */
async function cancelarQuemDependeDasDescartadas(tx: Tx, revisaoId: string): Promise<void> {
  const daRevisao = await tx.etapaOperacional.findMany({
    where: { revisaoId },
    select: { id: true, chave: true, estado: true, motivo: true, dependeDe: true },
  })
  const fora = new Set(
    daRevisao
      .filter((x) => x.estado === 'cancelada' && x.motivo === MOTIVO_DESCARTADA_PELO_DONO)
      .map((x) => x.chave),
  )
  const ids: string[] = []
  for (let mudou = true; mudou;) {
    mudou = false
    for (const x of daRevisao) {
      if (fora.has(x.chave) || !SEM_COMECAR.includes(x.estado)) continue
      if (!x.dependeDe.some((d) => fora.has(d))) continue
      fora.add(x.chave)
      ids.push(x.id)
      mudou = true
    }
  }
  if (ids.length === 0) return
  await tx.etapaOperacional.updateMany({
    where: { id: { in: ids }, estado: { in: [...SEM_COMECAR] } },
    data: { estado: 'cancelada', motivo: MOTIVO_DEPENDIA_DA_DESCARTADA, proximaTentativaEm: null },
  })
  await tx.itemDaFila.updateMany({
    where: { etapaId: { in: ids }, estado: { in: ['aguardando', 'na_vez'] } },
    data: { estado: 'cancelado', motivo: MOTIVO_DEPENDIA_DA_DESCARTADA },
  })
}

/**
 * O dono descartou a etapa (F3, "Descartar" da parte que não sai): ela é cancelada e sai da fila do main (o
 * avaliador fecha o PR dela), e quem dependia dela e ainda não começou sai junto. Se todas terminaram e nenhum
 * código do plano aprovado entrou, a demanda é encerrada como descartada (o mesmo evento de "Encerrar a demanda"), na mesma transação.
 */
export async function descartarEtapa(
  tx: Tx,
  etapaId: string,
  agora: Date,
  /** Quem descartou (vai no evento da demanda quando ela é encerrada). */
  usuarioId?: string,
): Promise<void> {
  const e = await tx.etapaOperacional.findUnique({
    where: { id: etapaId },
    select: {
      estado: true,
      revisaoId: true,
      revisao: { select: { estado: true, plano: { select: { demandaId: true } } } },
    },
  })
  if (!e) throw new ErroDeDominio('Etapa não encontrada.')
  const { count } = await tx.etapaOperacional.updateMany({
    where: { id: etapaId, estado: e.estado, NOT: { estado: { in: [...FINAIS_DA_ETAPA] } } },
    data: { estado: 'cancelada', motivo: MOTIVO_DESCARTADA_PELO_DONO, proximaTentativaEm: null },
  })
  if (count === 0) throw new ErroDeDominio('Esta parte já terminou.')
  await tx.itemDaFila.updateMany({
    where: { etapaId, estado: { in: ['aguardando', 'na_vez'] } },
    data: { estado: 'cancelado', motivo: MOTIVO_DESCARTADA_PELO_DONO },
  })
  await cancelarQuemDependeDasDescartadas(tx, e.revisaoId)
  if (e.revisao.estado !== 'aprovada') return
  const irmas = await tx.etapaOperacional.findMany({
    where: { revisaoId: e.revisaoId },
    select: { estado: true },
  })
  const terminou = irmas.every((x) => FINAIS_DA_ETAPA.includes(x.estado))
  // só código mergeado segura a demanda aberta: com leitura ou desenho concluídos e o código descartado, não
  // sobra nada para publicar, e a demanda ficaria travada com o motivo da etapa que já saiu
  if (!terminou || irmas.some((x) => x.estado === 'mergeada')) return
  const r = await registrarEventoNa(tx, {
    demandaId: e.revisao.plano.demandaId,
    idExterno: `descartada:${etapaId}`,
    evento: { tipo: 'encerrada_pelo_paulo', dados: {}, ator: 'paulo' },
    origem: 'paulo',
    em: agora,
    ...(usuarioId ? { usuarioId } : {}),
  })
  if (r.resultado === 'recusado') throw new ErroDeDominio(r.motivo)
}

/** Qual política aprovou a revisão sem o dono (`RevisaoDoPlano.politica`). */
export type PoliticaDaAprovacao = 'vai_sozinho' | 'plano_mestre'
const ehPoliticaDaAprovacao = (v: string | null): v is PoliticaDaAprovacao =>
  v === 'vai_sozinho' || v === 'plano_mestre'

/**
 * Transforma as etapas propostas da revisão em etapas executáveis: a mesma definição da revisão anterior
 * passa para a nova (com execuções e PR); as anteriores que sobraram e ainda não começaram são canceladas.
 */
async function materializar(
  tx: Tx,
  revisao: { id: string; numero: number; etapas: EtapaDoPlano[] },
  anterior: Awaited<ReturnType<typeof aprovadaVigente>>,
  aprovacao: {
    aprovadaPorId: string | null
    aprovacaoHerdadaDe?: string
    politica: boolean
    /** Qual política aprovou (E14b); padrão `vai_sozinho`. */
    qual?: PoliticaDaAprovacao | null
  },
  agora: Date,
): Promise<void> {
  // a admissão não pode escolher uma etapa que esta aprovação vai cancelar ou mover
  await tx.$executeRaw(TRAVA_DA_ADMISSAO)
  const plano = etapasDaAprovacao(
    revisao.etapas,
    (anterior?.etapas ?? []).map((e) => ({
      id: e.id,
      definicao: paraDefinicao(e),
      estado: e.estado as EstadoDaEtapa,
    })),
  )
  const reaproveitadas = new Set<string>()
  // a parte que o dono descartou continua descartada numa versão nova que repete a chave (ajuste do plano que
  // não é sobre ela): a mesma linha passa adiante, cancelada. Para refazê-la, o plano usa outra chave.
  const descartadas = new Map(
    (anterior?.etapas ?? [])
      // só a que o dono descartou: a que saiu por depender dela nasce de novo da definição nova (e sai de novo,
      // logo abaixo, se ainda depender)
      .filter((e) => e.estado === 'cancelada' && e.motivo === MOTIVO_DESCARTADA_PELO_DONO)
      .map((e) => [e.chave, e.id]),
  )
  // F3: a aprovação que substitui uma parte estourada marca as etapas novas (o próximo estouro vai ao dono),
  // venha a versão do turno do orçamento ou do ajuste do crítico que veio depois
  const doOrcamento =
    anterior !== null &&
    (await tx.etapaOperacional.count({
      where: {
        revisaoId: anterior.id,
        estado: 'bloqueada',
        OR: [
          { motivo: { startsWith: MOTIVO_ORCAMENTO } },
          { motivo: { startsWith: MOTIVO_PARTE_QUE_NAO_SAI } },
        ],
      },
    })) > 0
  for (const [i, et] of revisao.etapas.entries()) {
    const id = plano[i]!.reaproveita
    if (id !== null) {
      reaproveitadas.add(id)
      // ajuste não material: a mesma linha (estado, execuções, PR) recebe o texto novo. O que a revisão
      // acrescentou ao alcance fica: o arquivo já está no PR, e sem ele a próxima correção o desfaria
      const ampliacoes = await tx.eventoOperacional.findMany({
        where: { entidade: 'etapa', entidadeId: id, tipo: 'gate_corrigir' },
        select: { dados: true },
      })
      const daRevisao = ampliacoes.flatMap((ev) => {
        const lista = (ev.dados as { alcanceAmpliado?: unknown } | null)?.alcanceAmpliado
        return Array.isArray(lista) ? lista.filter((a): a is string => typeof a === 'string') : []
      })
      await tx.etapaOperacional.update({
        where: { id },
        data: {
          revisaoId: revisao.id,
          instrucoes: et.instrucoes,
          prioridade: et.prioridade,
          dependeDe: et.dependeDe,
          arquivos: [...new Set([...et.arquivos, ...daRevisao])],
        },
      })
    } else if (descartadas.has(et.chave)) {
      const descartada = descartadas.get(et.chave)!
      reaproveitadas.add(descartada)
      await tx.etapaOperacional.update({
        where: { id: descartada },
        data: { revisaoId: revisao.id },
      })
    } else {
      await tx.etapaOperacional.create({
        data: {
          ...et,
          revisaoId: revisao.id,
          ...(doOrcamento ? { replanejadaPorOrcamento: true } : {}),
        },
      })
    }
  }
  if (anterior) {
    await tx.etapaOperacional.updateMany({
      where: { revisaoId: anterior.id, id: { notIn: [...reaproveitadas] }, estado: 'pendente' },
      data: { estado: 'cancelada', motivo: `substituída pela revisão ${revisao.numero}` },
    })
    // a parte que estourou o orçamento foi refeita (pela Fábrica, ou dividida a pedido do dono): a etapa
    // velha sai (o avaliador fecha o PR dela)
    await tx.etapaOperacional.updateMany({
      where: {
        revisaoId: anterior.id,
        id: { notIn: [...reaproveitadas] },
        estado: 'bloqueada',
        OR: [
          { motivo: { startsWith: MOTIVO_ORCAMENTO } },
          { motivo: { startsWith: MOTIVO_PARTE_QUE_NAO_SAI } },
        ],
      },
      data: { estado: 'cancelada', motivo: `refeita pela versão ${revisao.numero} do plano` },
    })
    await tx.revisaoDoPlano.update({ where: { id: anterior.id }, data: { estado: 'substituida' } })
  }
  if (descartadas.size > 0) await cancelarQuemDependeDasDescartadas(tx, revisao.id)
  await tx.revisaoDoPlano.update({
    where: { id: revisao.id },
    data: {
      estado: 'aprovada',
      aprovadaEm: agora,
      aprovadaPorId: aprovacao.aprovadaPorId,
      aprovacaoHerdadaDe: aprovacao.aprovacaoHerdadaDe ?? null,
      aprovadaPelaPolitica: aprovacao.politica,
      politica: aprovacao.politica ? (aprovacao.qual ?? 'vai_sozinho') : null,
    },
  })
}

/**
 * Grava uma nova revisão do plano já validada de forma determinística. Supera as revisões pendentes. Um
 * ajuste não material de um plano aprovado herda a aprovação; o resto espera crítica e/ou o dono.
 */
export async function proporRevisao(
  e: PropostaDeRevisao,
  agora: Date = new Date(),
): Promise<RevisaoProposta> {
  return db.$transaction((tx) => proporRevisaoNa(tx, e, agora))
}

/** `proporRevisao` dentro de uma transação de quem chama (o turno do planejador). */
/** Etapa pronta que o plano novo muda de forma material (sem uma etapa nova que refaz). */
async function prontasRedefinidas(
  tx: Tx,
  demandaId: string,
  novas: readonly DefinicaoDaEtapa[],
): Promise<string[]> {
  const aprovada = await tx.revisaoDoPlano.findFirst({
    where: { plano: { demandaId }, aprovadaEm: { not: null } },
    orderBy: { numero: 'desc' },
    select: { etapas: true },
  })
  const porChave = new Map(novas.map((n) => [n.chave, n]))
  return (aprovada?.etapas ?? [])
    .filter((x) => situacaoDaEtapa(x.estado as EstadoDaEtapa) === 'pronta')
    .filter((x) => {
      const nova = porChave.get(x.chave)
      return nova !== undefined && mudancaDaEtapa(paraDefinicao(x), nova).length > 0
    })
    .map(
      (x) =>
        `Mudança: "${x.chave}" já está pronta e o plano a redefine; mantenha-a e crie uma etapa nova que refaz.`,
    )
}

/** Situação de cada etapa da versão aprovada vigente; `null` sem plano aprovado. */
export async function andamentoDaDemanda(tx: Tx, demandaId: string): Promise<Andamento[] | null> {
  const aprovada = await tx.revisaoDoPlano.findFirst({
    where: { plano: { demandaId }, aprovadaEm: { not: null } },
    orderBy: { numero: 'desc' },
    select: { etapas: { select: { chave: true, estado: true }, orderBy: { criadaEm: 'asc' } } },
  })
  if (!aprovada) return null
  return aprovada.etapas.map((x) => ({
    chave: x.chave,
    situacao: situacaoDaEtapa(x.estado as EstadoDaEtapa),
  }))
}

export async function proporRevisaoNa(
  tx: Tx,
  e: PropostaDeRevisao,
  agora: Date,
): Promise<RevisaoProposta> {
  const lidas = lerEtapasDoPlano(e.etapas)
  const etapas: EtapaDoPlano[] = lidas.ok ? lidas.etapas : []
  const proposto = { conteudo: e.conteudo, etapas }
  const hash = hashDoPlano(proposto)
  const demanda = await demandaQueAceitaPlano(tx, e.demandaId)
  const contexto = {
    repositorioDaDemanda: demanda.repositorioId,
    repositoriosDoProjeto: demanda.repositoriosDoProjeto,
    origem: e.origem,
    temTela: demanda.temTela,
    telasAprovadas: demanda.telasAprovadas,
    telasDaDemanda: demanda.telasDaDemanda,
  }
  const problemas = lidas.ok ? validarPlano(proposto, contexto) : lidas.problemas
  const avisos = lidas.ok && e.origem === 'planejador' ? avisosDoPlano(proposto, contexto) : []
  // reaproveitamento citado: o item existe, esta demanda pode usá-lo e a versão é a do catálogo (AC05/AC16)
  const citados = reutilizacaoCitada(e.conteudo)
  if (citados.length > 0) {
    const visiveis = await itensVisiveis(
      tx,
      e.demandaId,
      citados.map((c) => c.itemId),
      agora,
    )
    problemas.push(...conferirReutilizacao(citados, visiveis))
  }
  if (malformadas(e.conteudo) > 0) {
    problemas.push('Reaproveitamento com item sem `itemId` ou `versao` em texto.')
  }
  // mudança no meio do caminho: com um plano aprovado, o planejador diz onde a mudança entra
  if (e.origem === 'planejador' && lidas.ok) {
    const andamento = await andamentoDaDemanda(tx, e.demandaId)
    if (andamento !== null) {
      const m = mudancaSchema.safeParse((e.conteudo as { mudanca?: unknown } | null)?.mudanca)
      if (!m.success) {
        problemas.push(
          'Com o plano já aprovado e em andamento, diga em `mudanca` onde a mudança entra (resumo e o efeito em cada etapa).',
        )
      } else {
        problemas.push(
          ...conferirMudanca(
            m.data,
            etapas.map((x) => x.chave),
            andamento,
          ),
        )
        problemas.push(...(await prontasRedefinidas(tx, e.demandaId, etapas)))
      }
    }
  }
  const plano = await tx.planoOperacional.upsert({
    where: { demandaId: e.demandaId },
    create: { demandaId: e.demandaId },
    update: {},
    select: { id: true },
  })
  await tx.$executeRaw(travaDoPlano(plano.id))
  await tx.revisaoDoPlano.updateMany({
    where: { planoId: plano.id, estado: { in: [...REVISOES_PENDENTES] } },
    data: { estado: 'substituida' },
  })
  const ultima = await tx.revisaoDoPlano.findFirst({
    where: { planoId: plano.id },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  const numero = (ultima?.numero ?? 0) + 1
  const revisao = await tx.revisaoDoPlano.create({
    data: {
      planoId: plano.id,
      numero,
      conteudo: e.conteudo as Prisma.InputJsonValue,
      etapasPropostas: etapas as unknown as Prisma.InputJsonValue,
      hash,
      criadaEm: agora,
      estado: problemas.length > 0 ? 'invalida' : 'validada',
      problemas: problemas.length > 0 ? problemas : Prisma.DbNull,
      modeloPlanejador: e.modeloPlanejador ?? null,
      conhecimentoConsultado: e.conhecimentoConsultado
        ? (e.conhecimentoConsultado as Prisma.InputJsonValue)
        : Prisma.DbNull,
      motivo: e.motivo ?? null,
    },
    select: { id: true },
  })
  const base = { revisaoId: revisao.id, numero, hash, problemas, avisos }
  if (problemas.length > 0) return { ...base, estado: 'invalida', mudancas: [] }

  const anterior = await aprovadaVigente(tx, plano.id)
  if (anterior === null) return { ...base, estado: 'validada', mudancas: [] }
  const mudancas = mudancaMaterial(
    { conteudo: anterior.conteudo, etapas: anterior.etapas.map(paraDefinicao) },
    proposto,
  )
  if (mudancas.length > 0) return { ...base, estado: 'validada', mudancas }
  await materializar(
    tx,
    { id: revisao.id, numero, etapas },
    anterior,
    {
      aprovadaPorId: anterior.aprovadaPorId,
      aprovacaoHerdadaDe: anterior.id,
      politica: anterior.aprovadaPelaPolitica,
      qual: ehPoliticaDaAprovacao(anterior.politica) ? anterior.politica : null,
    },
    agora,
  )
  await tx.demanda.update({ where: { id: e.demandaId }, data: { motor: 'v2' } })
  return { ...base, estado: 'aprovada', mudancas: [] }
}

/**
 * O dono aprova a versão exata que viu (o hash): só a última revisão do plano, já criticada (ou só validada,
 * quando o dono dispensa a crítica pelo script). Silêncio não aprova.
 */
export async function aprovarRevisao(
  sujeito: Sujeito,
  e: { revisaoId: string; hash: string; semCritica?: boolean },
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  await db.$transaction((tx) =>
    aprovarRevisaoNa(tx, e, { aprovadaPorId: sujeito.usuarioId, politica: false }, agora),
  )
}

/**
 * O dono escreveu algo que o planejador não leu quando fez esta versão? Compara com a última mensagem do
 * pacote do turno que a produziu (`ateSeq`), a mesma regra que chama o planejador de volta. Versão que não
 * veio de um turno (script do dono) não tem conversa para conferir.
 */
export async function pedidoNaoLidoPelaVersao(
  tx: Tx | typeof db,
  demandaId: string,
  revisaoId: string,
): Promise<boolean> {
  const turno = await tx.turnoDePlanejamento.findFirst({
    where: { revisaoId, finalidade: 'planejar' },
    select: { ateSeq: true },
  })
  if (turno === null) return false
  return (
    (await tx.mensagemDoPlanejamento.count({
      where: { demandaId, autor: 'dono', seq: { gt: turno.ateSeq ?? BigInt(0) } },
    })) > 0
  )
}

/**
 * Aprovação dentro de uma transação de quem chama: pelo dono (`aprovarRevisao`) ou pela política, no turno
 * do crítico ("vai sozinho" de baixo risco). As mesmas conferências valem para os dois.
 */
export async function aprovarRevisaoNa(
  tx: Tx,
  e: { revisaoId: string; hash: string; semCritica?: boolean },
  aprovacao: { aprovadaPorId: string | null; politica: boolean; qual?: PoliticaDaAprovacao },
  agora: Date,
): Promise<void> {
  const alvo = await tx.revisaoDoPlano.findUnique({
    where: { id: e.revisaoId },
    select: { planoId: true, plano: { select: { demandaId: true } } },
  })
  if (!alvo) throw new ErroDeDominio('Revisão do plano não encontrada.')
  await tx.$executeRaw(travaDoPlano(alvo.planoId))
  await demandaQueAceitaPlano(tx, alvo.plano.demandaId)
  const revisao = await tx.revisaoDoPlano.findUniqueOrThrow({
    where: { id: e.revisaoId },
    select: {
      id: true,
      numero: true,
      hash: true,
      estado: true,
      etapasPropostas: true,
      criadaEm: true,
    },
  })
  const ultima = await tx.revisaoDoPlano.findFirstOrThrow({
    where: { planoId: alvo.planoId },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  if (ultima.numero !== revisao.numero || revisao.hash !== e.hash) {
    throw new ErroDeDominio(`O plano mudou: veja a versão ${ultima.numero} antes de aprovar.`)
  }
  const aprovavel =
    revisao.estado === 'criticada' || (e.semCritica === true && revisao.estado === 'validada')
  if (!aprovavel) {
    throw new ErroDeDominio(
      revisao.estado === 'aprovada'
        ? 'Esta versão já está aprovada.'
        : `Esta versão ainda não pode ser aprovada (${revisao.estado}).`,
    )
  }
  // na conversa, o dono pediu ajuste depois desta versão: ela não é mais o que ele quer (o script dispensa)
  if (
    e.semCritica !== true &&
    (await pedidoNaoLidoPelaVersao(tx, alvo.plano.demandaId, revisao.id))
  ) {
    throw new ErroDeDominio('Você pediu um ajuste depois desta versão; espere a próxima.')
  }
  const anterior = await aprovadaVigente(tx, alvo.planoId)
  await materializar(
    tx,
    {
      id: revisao.id,
      numero: revisao.numero,
      etapas: revisao.etapasPropostas as unknown as EtapaDoPlano[],
    },
    anterior,
    aprovacao,
    agora,
  )
  await tx.demanda.update({ where: { id: alvo.plano.demandaId }, data: { motor: 'v2' } })
}

/**
 * Registra um plano já aprovado pelo dono fora da conversa (script do M3): propõe e aprova sem crítica. Um
 * ajuste não material herda a aprovação anterior.
 */
export async function registrarPlanoAprovado(
  sujeito: Sujeito,
  e: { demandaId: string; conteudo: unknown; etapas: unknown },
): Promise<{ revisaoId: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const r = await proporRevisao({ ...e, origem: 'dono' })
  if (r.estado === 'invalida') throw new ErroDeDominio(r.problemas.join(' '))
  if (r.estado === 'validada') {
    await aprovarRevisao(sujeito, { revisaoId: r.revisaoId, hash: r.hash, semCritica: true })
  }
  return { revisaoId: r.revisaoId }
}

// ---------------------------------------------------------------- tarefas

type LinhaDaEtapa = Prisma.EtapaOperacionalGetPayload<{
  include: { repositorio: { select: { nomeCompleto: true } } }
}>

function paraEtapa(l: LinhaDaEtapa): Etapa {
  return {
    id: l.id,
    tipo: l.tipo as TipoDaEtapa,
    repo: l.repositorio.nomeCompleto,
    arquivos: l.arquivos,
    dependeDe: l.dependeDe,
    prioridade: l.prioridade,
    criadaEm: l.criadaEm.toISOString(),
    estado: l.estado as EstadoDaEtapa,
    falhasTecnicas: l.falhasTecnicas,
    falhasDeAmbiente: l.falhasDeAmbiente,
    correcoes: l.correcoes,
    prUrl: l.prUrl,
    motivo: l.motivo,
    externa: l.externa,
  }
}

/** Etapas das revisões vigentes: a última revisão aprovada de cada plano. */
async function etapasVigentes(tx: Tx): Promise<LinhaDaEtapa[]> {
  const revisoes = await tx.revisaoDoPlano.findMany({
    // plano com revisão esperando validação, crítica ou o dono não admite nada (mudança material, AC02)
    where: {
      aprovadaEm: { not: null },
      // demanda encerrada (descartada, entregue) não recebe mais trabalho
      plano: {
        revisoes: { none: { estado: { in: [...REVISOES_PENDENTES] } } },
        demanda: { encerrada: null },
      },
    },
    orderBy: [{ planoId: 'asc' }, { numero: 'desc' }],
    distinct: ['planoId'],
    select: { id: true },
  })
  return tx.etapaOperacional.findMany({
    where: {
      revisaoId: { in: revisoes.map((r) => r.id) },
      // revisão sem nada pendente não tem o que oferecer
      revisao: { etapas: { some: { estado: 'pendente' } } },
    },
    include: { repositorio: { select: { nomeCompleto: true } } },
  })
}

/**
 * Quem ocupa arquivos, de qualquer revisão: uma revisão superada com PR aberto ainda muda o código. O PR de
 * sessão (externa, F2b) não ocupa: o escopo dele é o repositório inteiro, e a fila do main resolve o conflito.
 */
async function etapasOcupando(tx: Tx): Promise<LinhaDaEtapa[]> {
  return tx.etapaOperacional.findMany({
    where: { estado: { in: [...OCUPANDO] }, externa: false },
    include: { repositorio: { select: { nomeCompleto: true } } },
  })
}

/** Gates que rodam o agente ou o contêiner: o perfil de cada um. Reconciliar uma execução só lê o GitHub. */
const PERFIL_DO_GATE = { verificar: 'verificador', revisar: 'revisor' } as const

async function reatribuirVencida(
  tx: Tx,
  workerId: string,
  agora: Date,
  bloqueado: (perfil: string) => boolean,
  rota: Rota,
): Promise<TarefaParaWorker | null> {
  // perfil sem ferramenta, ou revisão sem conta (cota, ou nenhuma deste worker): pula para a próxima
  // vencida (verificar e reconciliar não usam cota)
  const semPerfil = (Object.keys(PERFIL_DO_GATE) as (keyof typeof PERFIL_DO_GATE)[]).filter(
    (f) => bloqueado(PERFIL_DO_GATE[f]) || (f === 'revisar' && rota('revisar', null) === null),
  )
  const vencida = await tx.execucaoOperacional.findFirst({
    where: {
      encerradaEm: null,
      // o portátil que dormiu tem 15 min para voltar antes de a tarefa passar adiante
      OR: [
        { reservaExpiraEm: { lte: new Date(agora.getTime() - folgaDaReserva(true)) } },
        { reservaExpiraEm: { lte: agora }, NOT: { worker: { aparelho: { portatil: true } } } },
        // o próprio portátil que reiniciou (perdeu a execução em curso) a recebe de volta sem esperar
        { reservaExpiraEm: { lte: agora }, workerId },
      ],
      ...(semPerfil.length > 0 ? { finalidade: { notIn: semPerfil } } : {}),
    },
    orderBy: { reservaExpiraEm: 'asc' },
    include: {
      etapa: {
        include: {
          repositorio: { select: { nomeCompleto: true } },
          revisao: { select: { conteudo: true } },
        },
      },
    },
  })
  if (!vencida) return null
  if (vencida.geracao >= MAX_GERACOES) {
    // ninguém conseguiu concluir nem reconciliar: para de oferecer e pede atenção
    await tx.execucaoOperacional.updateMany({
      where: { id: vencida.id, encerradaEm: null },
      data: { encerradaEm: agora, reservaExpiraEm: null },
    })
    // só mexe na etapa se ela ainda espera por esta execução
    await tx.etapaOperacional.updateMany({
      where: {
        id: vencida.etapaId,
        estado: vencida.finalidade === 'executar' ? 'executando' : 'aguardando_gates',
      },
      data: {
        estado: 'bloqueada',
        motivo: `reconciliação falhou ${vencida.geracao} vezes: conferir sessão, commits e PR`,
      },
    })
    return null
  }
  // revisão repetida segue a regra da revisão de novo, não a conta da vez anterior (reconciliar uma
  // execução não roda o agente; verificar roda no contêiner)
  const deNovo =
    vencida.finalidade === 'revisar'
      ? rota('revisar', triagemDe(vencida.etapa.revisao.conteudo))
      : null
  if (vencida.finalidade === 'revisar' && deNovo === null) return null
  // condicional: um resultado gravado entre a leitura e aqui encerra a execução e ela não reabre
  const { count } = await tx.execucaoOperacional.updateMany({
    where: {
      id: vencida.id,
      encerradaEm: null,
      geracao: vencida.geracao,
      reservaExpiraEm: { lte: agora },
    },
    data: {
      geracao: vencida.geracao + 1,
      workerId,
      reservaExpiraEm: expiracao(agora),
      ...(deNovo
        ? {
            executor: deNovo.escolha.executor,
            conta: deNovo.escolha.conta,
            contaPrevista: deNovo.contaPrevista,
            modelo: deNovo.escolha.modelo,
          }
        : {}),
    },
  })
  if (count === 0) return null
  const atualizada = await tx.execucaoOperacional.findUniqueOrThrow({ where: { id: vencida.id } })
  return {
    execucaoId: atualizada.id,
    etapaId: vencida.etapaId,
    geracao: atualizada.geracao,
    // verificar e revisar não têm efeito externo: repetir é seguro
    tipo: vencida.finalidade === 'executar' ? 'reconciliar' : 'executar',
    finalidade: vencida.finalidade as Finalidade,
    sha: vencida.sha,
    verificacao: vencida.etapa.verificacao,
    arquivos: vencida.etapa.arquivos,
    correcao:
      vencida.finalidade === 'executar' &&
      levaPedido({ ...vencida.etapa, tipo: vencida.etapa.tipo as TipoDaEtapa })
        ? vencida.etapa.pedidoDeCorrecao
        : null,
    etapaChave: vencida.etapa.chave,
    tipoDaEtapa: vencida.etapa.tipo as TipoDaEtapa,
    instrucoes: vencida.etapa.instrucoes,
    papel: vencida.papel,
    repo: vencida.etapa.repositorio.nomeCompleto,
    prUrl: vencida.etapa.prUrl,
    ...(vencida.etapa.branch ? { branch: vencida.etapa.branch } : {}),
    // a revisão que volta por reserva vencida leva o mesmo limite de rodadas
    ...(vencida.finalidade === 'revisar'
      ? { soDefeitos: await revisaoSoBarraDefeito(tx, vencida.etapaId) }
      : {}),
    expiraEm: atualizada.reservaExpiraEm!.toISOString(),
    modelo: atualizada.modelo,
    // reconciliar só lê o GitHub, não roda o agente: nenhuma conta (pode ser de outro worker)
    conta: vencida.finalidade === 'executar' ? null : atualizada.conta,
    executor: vencida.finalidade === 'executar' ? null : (atualizada.executor as Executor | null),
  }
}

/**
 * A tarefa `revisar` leva `soDefeitos`: quantas revisões desta etapa já pediram correções (em qualquer head, e
 * atravessando a retomada do dono e o reenvio do PR de sessão: o custo dessas rodadas já foi pago).
 */
async function revisaoSoBarraDefeito(tx: Tx, etapaId: string): Promise<boolean> {
  const rodadasComCorrecoes = await tx.execucaoOperacional.count({
    where: {
      etapaId,
      finalidade: 'revisar',
      resultado: { path: ['veredito', 'resultado'], equals: 'correcoes' },
    },
  })
  return revisaoSoDeDefeitos(rodadasComCorrecoes)
}

async function oferecerGate(
  tx: Tx,
  workerId: string,
  agora: Date,
  bloqueado: (perfil: string) => boolean,
  naFila: RotaNaFila,
): Promise<TarefaParaWorker | null> {
  const etapas = await tx.etapaOperacional.findMany({
    where: {
      estado: 'aguardando_gates',
      headSha: { not: null },
      OR: [{ proximaTentativaEm: null }, { proximaTentativaEm: { lte: agora } }],
      execucoes: { none: { encerradaEm: null } },
      revisao: {
        OR: [{ politica: null }, { politica: { not: POLITICA_DA_FILA_MECANICA } }],
        plano: { demanda: { encerrada: null } },
      },
    },
    orderBy: { atualizadaEm: 'asc' },
    include: {
      repositorio: { select: { nomeCompleto: true } },
      evidencias: { select: { tipo: true, sha: true, dados: true } },
      revisao: {
        select: {
          conteudo: true,
          plano: {
            select: {
              demanda: {
                select: { id: true, modeloEscolhido: true, filaDeContas: true, tetosApiUsd: true },
              },
            },
          },
        },
      },
    },
  })
  for (const etapa of etapas) {
    const head = etapa.headSha!
    const doHead = (tipo: string) => etapa.evidencias.find((e) => e.tipo === tipo && e.sha === head)
    const verificacao = doHead('verificacao')
    const finalidade = proximaTarefaDeGate({
      head,
      verificacao: verificacao ? (verificacao.dados as { codigo: number }) : null,
      revisao: doHead('revisao') ? {} : null,
    })
    if (finalidade === null || bloqueado(PERFIL_DO_GATE[finalidade])) continue
    // `revisar` segue a fila da demanda (F4), com o orçamento e a chave ocupada; `verificar` e a demanda sem
    // fila, como antes
    const demanda = etapa.revisao.plano.demanda
    const fila = finalidade === 'revisar' ? await filaDaDemanda(tx, demanda) : null
    const roteamento = fila
      ? naFila(finalidade, triagemDe(etapa.revisao.conteudo), demanda.modeloEscolhido, fila)
      : naFila(finalidade, triagemDe(etapa.revisao.conteudo))
    if (fila && roteamento.esperaDaFila?.motivo === 'teto') {
      await avisarTetoDaFila(tx, demanda.id, fila, agora)
    }
    const semChave = roteamento.rotada
    if (semChave === null) continue // sem conta com cota neste worker: espera
    // chave de API que não abre: como sem conta livre, a etapa espera
    const rotada = await comChave(semChave)
    if (rotada === null) continue
    const { escolha } = rotada
    const contaAnterior = fila ? await contaAtualDaDemanda(tx, demanda.id) : null
    const tentativas = await tx.execucaoOperacional.count({ where: { etapaId: etapa.id } })
    const soDefeitos = finalidade === 'revisar' ? await revisaoSoBarraDefeito(tx, etapa.id) : null
    const execucao = await tx.execucaoOperacional.create({
      data: {
        etapaId: etapa.id,
        tentativa: tentativas + 1,
        papel: finalidade === 'verificar' ? 'verificador' : 'revisor',
        finalidade,
        executor: escolha.executor,
        conta: escolha.conta,
        contaPrevista: rotada.contaPrevista,
        modelo: escolha.modelo,
        sha: head,
        workerId,
        geracao: 1,
        reservaExpiraEm: expiracao(agora),
        iniciadaEm: agora,
      },
    })
    if (fila && escolha.conta !== null) {
      await avisarTrocaNaFila(tx, demanda.id, contaAnterior, escolha.conta, agora)
    }
    return {
      execucaoId: execucao.id,
      etapaId: etapa.id,
      geracao: 1,
      tipo: 'executar',
      finalidade,
      sha: head,
      verificacao: etapa.verificacao,
      correcao: null,
      etapaChave: etapa.chave,
      tipoDaEtapa: etapa.tipo as TipoDaEtapa,
      instrucoes: etapa.instrucoes,
      papel: execucao.papel,
      repo: etapa.repositorio.nomeCompleto,
      prUrl: etapa.prUrl,
      ...(etapa.branch ? { branch: etapa.branch } : {}),
      ...(soDefeitos === null ? {} : { soDefeitos }),
      expiraEm: execucao.reservaExpiraEm!.toISOString(),
      modelo: escolha.modelo,
      conta: escolha.conta,
      executor: escolha.executor,
      orcamentoUsd: rotada.orcamentoUsd ?? null,
      ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
    }
  }
  return null
}

/** Espera depois de uma tarefa de gate cancelada (push durante o gate): o avaliador grava o head novo. */
const ESPERA_DO_GATE_CANCELADO_MS = 60_000

/** Resultado de uma tarefa de gate: guarda a evidência ou recua a etapa; nunca muda o estado dela. */
async function aplicarResultadoDeGate(
  tx: Tx,
  execucao: { id: string; etapaId: string; finalidade: string; sha: string | null },
  resultado: ResultadoDoWorker,
  agora: Date,
): Promise<void> {
  if (resultado.tipo === 'incerto') return // continua aberta para repetir
  const finalidade = execucao.finalidade as Exclude<Finalidade, 'executar'>
  const esperado = EVIDENCIA_DA_FINALIDADE[finalidade]
  const doTipo = resultado.tipo === 'verificacao' || resultado.tipo === 'revisao'
  const doSha = doTipo && resultado.tipo === esperado && resultado.sha === execucao.sha
  // tempo esgotado não julga o código: repete a verificação (com teto) em vez de pedir correção ao agente
  const semVeredito =
    resultado.tipo === 'verificacao' && doSha ? verificacaoSemVeredito(resultado) : null
  const evidencia = doSha && semVeredito === null
  // evidência de outro SHA ou de outro tipo é saída inválida e conta como falha
  const registrado: ResultadoDoWorker =
    semVeredito !== null
      ? { tipo: 'falha_tecnica', motivo: semVeredito }
      : doTipo && !evidencia
        ? { tipo: 'saida_invalida', motivo: `evidência que não é de ${finalidade} no SHA pedido` }
        : resultado
  await tx.execucaoOperacional.update({
    where: { id: execucao.id },
    data: {
      encerradaEm: agora,
      reservaExpiraEm: null,
      resultado: registrado as Prisma.InputJsonValue,
    },
  })
  if (evidencia) {
    await tx.evidenciaDaEtapa.createMany({
      data: [
        {
          etapaId: execucao.etapaId,
          tipo: esperado,
          sha: execucao.sha!,
          dados: (resultado.tipo === 'revisao'
            ? resultado.veredito
            : {
                codigo: resultado.codigo,
                ...(resultado.saida ? { saida: resultado.saida } : {}),
                ...(resultado.shaBase ? { shaBase: resultado.shaBase } : {}),
              }) as Prisma.InputJsonValue,
          execucaoId: execucao.id,
        },
      ],
      skipDuplicates: true,
    })
    // o gate rodou até o fim: a máquina voltou, a sequência de ambiente recomeça
    await tx.etapaOperacional.updateMany({
      where: { id: execucao.etapaId, falhasDeAmbiente: { gt: 0 } },
      data: { falhasDeAmbiente: 0 },
    })
    return
  }
  // a etapa só recua ou bloqueia se ainda espera por este gate neste SHA
  const daEtapa = { id: execucao.etapaId, estado: 'aguardando_gates', headSha: execucao.sha }
  if (registrado.tipo === 'cancelada') {
    await tx.etapaOperacional.updateMany({
      where: daEtapa,
      data: { proximaTentativaEm: new Date(agora.getTime() + ESPERA_DO_GATE_CANCELADO_MS) },
    })
    return
  }
  const motivo =
    'motivo' in registrado && registrado.tipo !== 'sem_pr'
      ? registrado.motivo
      : registrado.tipo === 'limite_de_uso'
        ? 'limite de uso'
        : `resultado inesperado para ${finalidade}: ${registrado.tipo}`
  const anteriores = await tx.execucaoOperacional.findMany({
    where: { etapaId: execucao.etapaId, finalidade, sha: execucao.sha, encerradaEm: { not: null } },
    select: { resultado: true },
  })
  if (ehFalhaDeAmbiente(registrado)) {
    // a máquina falhou, não o código (D2): espera crescente, sem contar para o teto do gate
    const etapa = await tx.etapaOperacional.findFirst({
      where: daEtapa,
      select: { falhasDeAmbiente: true },
    })
    if (!etapa) return
    const falhasDeAmbiente = etapa.falhasDeAmbiente + 1
    const nome = finalidade === 'verificar' ? 'verificação' : 'revisão'
    await tx.etapaOperacional.updateMany({
      where: daEtapa,
      data:
        falhasDeAmbiente >= MAX_FALHAS_DE_AMBIENTE
          ? {
              falhasDeAmbiente,
              estado: 'bloqueada',
              motivo: `a máquina falhou ${falhasDeAmbiente} vezes seguidas na ${nome}: ${motivo}`,
            }
          : {
              falhasDeAmbiente,
              motivo: `esperando a máquina: ${motivo}`,
              proximaTentativaEm: proximaTentativaDeAmbiente(falhasDeAmbiente, agora),
            },
    })
    return
  }
  const falhas = anteriores.filter((a) => {
    const t = (a.resultado as { tipo?: string } | null)?.tipo
    return (
      t !== esperado &&
      t !== 'cancelada' &&
      t !== 'limite_de_uso' &&
      !ehFalhaDeAmbiente(a.resultado as { tipo?: string } | null)
    )
  }).length
  if (registrado.tipo !== 'limite_de_uso' && falhas >= MAX_FALHAS_DE_GATE) {
    await tx.etapaOperacional.updateMany({
      where: daEtapa,
      data: {
        estado: 'bloqueada',
        motivo: `${finalidade === 'verificar' ? 'verificação' : 'revisão'} falhou ${falhas} vezes: ${motivo}`,
      },
    })
    return
  }
  const recuo =
    registrado.tipo === 'limite_de_uso' ? registrado : ({ tipo: 'falha_tecnica', motivo } as const)
  await tx.etapaOperacional.updateMany({
    where: daEtapa,
    data: { motivo, proximaTentativaEm: proximaTentativa(recuo, Math.max(falhas, 1), agora) },
  })
}

/**
 * Uma tarefa por chamada. Primeiro, uma execução com reserva vencida (para reconciliar); depois, uma etapa
 * elegível que não colide com nenhuma em curso. A admissão é serializada por trava de transação: dois
 * workers ao mesmo tempo nunca levam a mesma etapa.
 */
/**
 * A próxima tarefa para o worker. `bloqueado(perfil)`: o worker não tem as ferramentas daquele perfil
 * (toolkit do M4e); nenhuma tarefa desse perfil é oferecida a ele.
 */
/** Workers vivos e execuções longas em curso (as de PR de sessão à parte), para `reserva-de-gates.ts`. */
async function ocupacaoDaFrota(
  tx: Tx,
  agora: Date,
): Promise<{ vivos: number; emCurso: number; deSessao: number }> {
  const [comSinal, emCurso, deSessao] = await Promise.all([
    tx.workerDaFabrica.findMany({
      where: {
        revogadoEm: null,
        pausado: false,
        ultimoSinalEm: { gt: new Date(agora.getTime() - SINAL_DE_WORKER_VIVO_MS) },
      },
      select: { contas: true },
    }),
    tx.execucaoOperacional.count({
      where: { encerradaEm: null, finalidade: 'executar', reservaExpiraEm: { gt: agora } },
    }),
    tx.execucaoOperacional.count({
      where: {
        encerradaEm: null,
        finalidade: 'executar',
        reservaExpiraEm: { gt: agora },
        etapa: { externa: true },
      },
    }),
  ])
  // o worker com login vencido dá sinal mas não trabalha: não conta para a reserva nem para o teto
  const vivos = comSinal.filter((w) => temContaParaTrabalhar(w.contas)).length
  return { vivos, emCurso, deSessao }
}

export async function pegarTarefa(
  workerId: string,
  agora: Date,
  bloqueado: (perfil: string) => boolean = () => false,
): Promise<TarefaParaWorker | null> {
  return db.$transaction(async (tx) => {
    const worker = await tx.workerDaFabrica.findUnique({
      where: { id: workerId },
      select: { revogadoEm: true, pausado: true },
    })
    if (!worker || worker.revogadoEm !== null || worker.pausado) return null
    await tx.$executeRaw(TRAVA_DA_ADMISSAO)
    await tx.workerDaFabrica.update({ where: { id: workerId }, data: { ultimoSinalEm: agora } })

    const naFila = await rotaNaFilaDoWorker(tx, workerId, agora)
    const rota: Rota = (...args) => naFila(...args).rotada
    const reconciliar = await reatribuirVencida(tx, workerId, agora, bloqueado, rota)
    if (reconciliar) return reconciliar

    // gates primeiro: destravam merges e liberam a vaga das etapas
    const deGate = await oferecerGate(tx, workerId, agora, bloqueado, naFila)
    if (deGate) return deGate

    // a execução é longa: o último worker livre (os dois últimos, numa frota grande) fica para os gates
    const frota = await ocupacaoDaFrota(tx, agora)
    if (!podeComecarExecucao(frota.vivos, frota.emCurso)) return null
    // as correções de PR de sessão não tomam a frota inteira: as etapas das demandas têm a vez
    const sessaoNoTeto = frota.deSessao >= tetoDeCorrecoesDeSessao(frota.vivos)

    const linhas = await etapasVigentes(tx)
    const conteudos = new Map(
      (
        await tx.revisaoDoPlano.findMany({
          where: { id: { in: [...new Set(linhas.map((l) => l.revisaoId))] } },
          select: {
            id: true,
            conteudo: true,
            plano: {
              select: {
                demanda: {
                  select: {
                    id: true,
                    modeloEscolhido: true,
                    filaDeContas: true,
                    tetosApiUsd: true,
                  },
                },
              },
            },
          },
        })
      ).map((r) => [r.id, r]),
    )
    const filas = new Map<string, ContextoDaFila | null>()
    for (const { plano } of conteudos.values()) {
      if (!filas.has(plano.demanda.id))
        filas.set(plano.demanda.id, await filaDaDemanda(tx, plano.demanda))
    }
    // `esperaDaFila.voltaEm`: até quando a fila da demanda manda esperar (os avisos da Tarefa 9 a usam)
    const noTeto = new Set<string>() // demandas cuja fila espera por teto
    const roteamentoDa = (l: LinhaDaEtapa): Roteamento => {
      const r = conteudos.get(l.revisaoId)
      const roteamento = naFila(
        l.tipo as TipoDaEtapa,
        triagemDe(r?.conteudo),
        // o modelo forçado pelo dono na retomada vale antes do escolhido na demanda (D7)
        l.modeloForcado ?? r?.plano.demanda.modeloEscolhido ?? null,
        r ? (filas.get(r.plano.demanda.id) ?? null) : null,
      )
      // só o teto conta: a chave ocupada por outra etapa da demanda não é teto
      if (r && roteamento.esperaDaFila?.motivo === 'teto') noTeto.add(r.plano.demanda.id)
      return roteamento
    }
    const escolhaDa = (l: LinhaDaEtapa) => roteamentoDa(l).rotada
    const porRevisao = new Map<string, LinhaDaEtapa[]>()
    for (const l of linhas) porRevisao.set(l.revisaoId, [...(porRevisao.get(l.revisaoId) ?? []), l])
    const candidatas: Etapa[] = []
    for (const grupo of porRevisao.values()) {
      // dependências são chaves dentro da revisão; a regra pura trabalha com ids
      const idDaChave = new Map(grupo.map((l) => [l.chave, l.id]))
      const etapas = grupo.map((l) => ({
        ...paraEtapa(l),
        dependeDe: l.dependeDe.map((c) => idDaChave.get(c) ?? `ausente:${c}`),
      }))
      const elegiveis = new Set(etapasElegiveis(etapas))
      for (const [i, et] of etapas.entries()) {
        const espera = grupo[i]!.proximaTentativaEm
        const perfilOk = !bloqueado(perfilDaEtapa(grupo[i]!.papel)) && escolhaDa(grupo[i]!) !== null
        // F2b: no PR de uma sessão o agente roda quando há pedido (conflito com a base ou correção da revisão)
        const doAgente = rodaNoAgente(grupo[i]!)
        const semVaga = grupo[i]!.externa && sessaoNoTeto
        if (
          elegiveis.has(et.id) &&
          doAgente &&
          !semVaga &&
          perfilOk &&
          (espera === null || espera <= agora)
        ) {
          candidatas.push(et)
        }
      }
    }
    // a fila esperando por teto: o aviso sai mesmo sem execução nova
    for (const id of noTeto) await avisarTetoDaFila(tx, id, filas.get(id)!, agora)
    const ativas = (await etapasOcupando(tx)).map(paraEtapa)
    // uma etapa na chave de API que não abre espera (como sem conta livre); a próxima candidata tem a vez
    let restantes = candidatas
    let linha: LinhaDaEtapa
    let daChave: { chaveApi?: string }
    for (;;) {
      const [escolhida] = admitir(restantes, ativas, 1)
      if (escolhida === undefined) return null
      const achada = linhas.find((l) => l.id === escolhida)!
      const resposta = await chaveDaResposta(escolhaDa(achada)!.escolha.conta)
      if (resposta !== null) {
        linha = achada
        daChave = resposta
        break
      }
      restantes = restantes.filter((c) => c.id !== escolhida)
    }

    // só uma etapa ainda pendente vira execução (nunca uma cancelada por outra revisão)
    const tomada = await tx.etapaOperacional.updateMany({
      where: { id: linha.id, estado: 'pendente' },
      data: { estado: 'executando', motivo: null, proximaTentativaEm: null },
    })
    if (tomada.count === 0) return null
    const { escolha, contaPrevista, orcamentoUsd } = escolhaDa(linha)!
    const demandaDaLinha = conteudos.get(linha.revisaoId)!.plano.demanda.id
    const contaAnterior = filas.get(demandaDaLinha)
      ? await contaAtualDaDemanda(tx, demandaDaLinha)
      : null
    const tentativas = await tx.execucaoOperacional.count({ where: { etapaId: linha.id } })
    const execucao = await tx.execucaoOperacional.create({
      data: {
        etapaId: linha.id,
        tentativa: tentativas + 1,
        papel: linha.papel,
        executor: escolha.executor,
        conta: escolha.conta,
        contaPrevista,
        modelo: escolha.modelo,
        workerId,
        geracao: 1,
        reservaExpiraEm: expiracao(agora),
        iniciadaEm: agora,
      },
    })
    const filaDaLinha = filas.get(demandaDaLinha)
    if (escolha.conta !== null && filaDaLinha) {
      await avisarTrocaNaFila(tx, demandaDaLinha, contaAnterior, escolha.conta, agora)
    }
    return {
      execucaoId: execucao.id,
      etapaId: linha.id,
      geracao: 1,
      tipo: 'executar',
      finalidade: 'executar',
      sha: null,
      verificacao: linha.verificacao,
      arquivos: linha.arquivos,
      correcao: levaPedido({ ...linha, tipo: linha.tipo as TipoDaEtapa })
        ? linha.pedidoDeCorrecao
        : null,
      etapaChave: linha.chave,
      tipoDaEtapa: linha.tipo as TipoDaEtapa,
      instrucoes: linha.instrucoes,
      papel: linha.papel,
      repo: linha.repositorio.nomeCompleto,
      prUrl: linha.prUrl,
      // o PR de sessão em conflito: o agente resolve no ramo da sessão, nunca num `fabrica/<id>` novo
      ...(linha.branch ? { branch: linha.branch } : {}),
      expiraEm: execucao.reservaExpiraEm!.toISOString(),
      modelo: escolha.modelo,
      conta: escolha.conta,
      executor: escolha.executor,
      orcamentoUsd: orcamentoUsd ?? null,
      ...daChave,
    }
  })
}

/**
 * Heartbeat: renova só a reserva viva do mesmo worker e da mesma geração. O worker de aparelho portátil que voltou
 * dentro da espera (o Mac reaberto) retoma a reserva vencida, se ninguém a pegou (a geração é a mesma).
 */
export async function sinalizar(
  workerId: string,
  execucaoId: string,
  geracao: number,
  agora: Date,
): Promise<'renovado' | 'obsoleto'> {
  const worker = await db.workerDaFabrica.findUnique({
    where: { id: workerId },
    select: { aparelho: { select: { portatil: true } } },
  })
  const folga = folgaDaReserva(worker?.aparelho?.portatil === true)
  const { count } = await db.execucaoOperacional.updateMany({
    where: {
      id: execucaoId,
      workerId,
      geracao,
      encerradaEm: null,
      reservaExpiraEm: { gt: new Date(agora.getTime() - folga) },
    },
    data: { reservaExpiraEm: expiracao(agora) },
  })
  if (count === 0) return 'obsoleto'
  await db.workerDaFabrica.update({ where: { id: workerId }, data: { ultimoSinalEm: agora } })
  return 'renovado'
}

// ---------------------------------------------------------------- desenho

/** O HTML do desenho cabe aqui (o limite do corpo do envio é um pouco maior). */
export const LIMITE_DO_DESENHO = 250_000

export async function ehExecucaoDeDesenho(execucaoId: string): Promise<boolean> {
  return (
    (await db.execucaoOperacional.count({
      where: { id: execucaoId, etapa: { tipo: 'desenho' } },
    })) > 0
  )
}

/**
 * Guarda o HTML entregue por uma execução de desenho aberta deste worker como arquivo DESENHO da demanda
 * (o id do arquivo é o da execução: reenviar não duplica). A execução é encerrada depois, pelo resultado.
 */
export async function guardarDesenhoDaExecucao(
  workerId: string,
  execucaoId: string,
  html: string,
): Promise<{ arquivoId: string } | null> {
  const ex = await db.execucaoOperacional.findUnique({
    where: { id: execucaoId },
    select: {
      workerId: true,
      encerradaEm: true,
      etapa: {
        select: { tipo: true, revisao: { select: { plano: { select: { demandaId: true } } } } },
      },
    },
  })
  if (!ex || ex.workerId !== workerId || ex.encerradaEm !== null || ex.etapa.tipo !== 'desenho') {
    return null
  }
  const bytes = Buffer.from(html, 'utf8')
  if (bytes.byteLength === 0 || bytes.byteLength > LIMITE_DO_DESENHO) return null
  const r = await guardarArquivo({
    demandaId: ex.etapa.revisao.plano.demandaId,
    arquivoId: execucaoId,
    tipo: 'desenho',
    nome: 'desenho.html',
    conteudo: 'text/html',
    tamanhoDeclarado: bytes.byteLength,
    corpo: new Blob([bytes]).stream(),
    tela: null,
    enviadoPor: 'fabrica',
  })
  if (r.status !== 200 && r.status !== 201) {
    throw new ErroDeDominio(`O desenho não foi guardado (${r.status}).`)
  }
  return { arquivoId: execucaoId }
}

/**
 * O dono decidiu sobre o desenho (na página da demanda; a sincronização traz a decisão): aprova e libera
 * o código, ou volta para o agente com o pedido de ajuste.
 */
export async function decidirDesenhoDaEtapa(
  revisaoId: string,
  decisao: { tipo: 'aprovado' } | { tipo: 'ajuste'; texto: string },
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_ADMISSAO)
    const linha = await tx.etapaOperacional.findFirst({
      where: {
        revisaoId,
        tipo: 'desenho',
        estado: {
          in: decisao.tipo === 'aprovado' ? ['aguardando_dono', 'pendente'] : ['aguardando_dono'],
        },
      },
      include: { repositorio: { select: { nomeCompleto: true } } },
    })
    if (!linha) return false
    const nova = aplicarDecisaoDoDesenho(paraEtapa(linha), decisao)
    await tx.etapaOperacional.update({
      where: { id: linha.id },
      data: {
        estado: nova.estado,
        correcoes: nova.correcoes,
        motivo: nova.motivo,
        ...(decisao.tipo === 'ajuste' ? { pedidoDeCorrecao: decisao.texto.slice(0, 2000) } : {}),
      },
    })
    return true
  })
}

/**
 * A demanda recusou o `desenho_pronto` (arquivo apagado, versão fora de ordem): o desenho volta para o
 * agente como falha técnica; na 3ª, a etapa trava e o dono vê.
 */
export async function devolverDesenho(revisaoId: string, motivo: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_ADMISSAO)
    const linha = await tx.etapaOperacional.findFirst({
      where: { revisaoId, tipo: 'desenho', estado: 'aguardando_dono' },
      select: { id: true, falhasTecnicas: true },
    })
    if (!linha) return
    const falhas = linha.falhasTecnicas + 1
    await tx.etapaOperacional.update({
      where: { id: linha.id },
      data: {
        falhasTecnicas: falhas,
        estado: falhas >= TETO_SEM_ORCAMENTO ? 'bloqueada' : 'pendente',
        motivo: `a demanda recusou o desenho: ${motivo}`.slice(0, 300),
        arquivoId: null,
      },
    })
  })
}

// ---------------------------------------------------------------- resultados

const ehUnicoRepetido = (erro: unknown) =>
  erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002'

/** Custo gravado numa execução da chave: avisa se o gasto da demanda cruzou 80% do teto ou o teto. */
async function avisarGastoNaChave(
  tx: Tx,
  execucao: { etapaId: string; conta: string | null },
  custoUsd: number,
  agora: Date,
): Promise<void> {
  if (execucao.conta === null || !(await ehContaDaChave(tx, execucao.conta))) return
  const { revisao } = await tx.etapaOperacional.findUniqueOrThrow({
    where: { id: execucao.etapaId },
    select: { revisao: { select: { plano: { select: { demandaId: true } } } } },
  })
  const demandaId = revisao.plano.demandaId
  const { ja, tetos } = await avisosDaDemanda(tx, demandaId)
  const gastos = await gastoPorContaDaDemanda(tx, demandaId) // já inclui este custo
  const conta = execucao.conta
  const avisos = novosAvisos(
    { contaAtual: conta },
    { contaAtual: conta },
    tetos,
    gastos,
    await tiposDasContas(tx),
    ja,
  )
  await gravarAvisosDaChave(tx, demandaId, avisos, agora)
}

/**
 * O custo que o worker informou vai para a execução. Na chave de API, custo ausente fica nulo (conta como zero
 * no gasto) e a demanda ganha o aviso `custo_nao_informado`; `incerto` ainda não encerrou, então não avisa.
 * Reconciliar (execução de etapa na geração > 1) só lê o GitHub, sem rodar o agente: sem custo, sem aviso.
 */
async function registrarCusto(
  tx: Tx,
  execucao: {
    id: string
    etapaId: string
    conta: string | null
    finalidade: string
    geracao: number
  },
  envio: EnvioDeResultado,
  agora: Date,
): Promise<void> {
  if (envio.custoUsd !== undefined) {
    await tx.execucaoOperacional.update({
      where: { id: execucao.id },
      data: { custoUsd: envio.custoUsd },
    })
    await avisarGastoNaChave(tx, execucao, envio.custoUsd, agora)
    return
  }
  const reconciliou = execucao.finalidade === 'executar' && execucao.geracao > 1
  if (
    envio.resultado.tipo === 'incerto' ||
    reconciliou ||
    !(await ehContaDaChave(tx, execucao.conta))
  )
    return
  const { revisao } = await tx.etapaOperacional.findUniqueOrThrow({
    where: { id: execucao.etapaId },
    select: { revisao: { select: { plano: { select: { demandaId: true } } } } },
  })
  const aviso = JSON.stringify([{ tipo: 'custo_nao_informado', em: agora.toISOString() }])
  // acrescenta no próprio banco: dois resultados ao mesmo tempo não apagam o aviso um do outro
  await tx.$executeRaw`
    UPDATE "Demanda" SET "avisosDaChave" = "avisosDaChave" || ${aviso}::jsonb
    WHERE "id" = ${revisao.plano.demandaId}`
}

/**
 * Aplica o resultado de uma execução uma única vez. Mesmo `idExterno` com o mesmo conteúdo é `repetido`;
 * com outro conteúdo, `conflito`. Envio de outro worker, de geração antiga ou de execução encerrada é
 * `obsoleto` e não muda nada. `incerto` mantém a execução aberta para reconciliar.
 */
export async function receberResultado(
  workerId: string,
  envio: EnvioDeResultado,
  agora: Date,
): Promise<'aplicado' | 'repetido' | 'conflito' | 'obsoleto'> {
  const dados = { execucaoId: envio.execucaoId, geracao: envio.geracao, resultado: envio.resultado }
  const jaRecebido = async (tx: Tx | typeof db) => {
    const anterior = await tx.eventoOperacional.findUnique({
      where: { idExterno: envio.idExterno },
      select: { tipo: true, dados: true, origem: true },
    })
    if (!anterior) return null
    const mesmo =
      anterior.tipo === 'resultado' &&
      anterior.origem === `worker:${workerId}` &&
      jsonCanonico(anterior.dados) === jsonCanonico(dados)
    return mesmo ? 'repetido' : 'conflito'
  }
  try {
    return await db.$transaction(async (tx) => {
      const travadas = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "ExecucaoOperacional" WHERE "id" = ${envio.execucaoId} FOR UPDATE`
      // depois da trava: um reenvio simultâneo vê o evento que o primeiro gravou
      const anterior = await jaRecebido(tx)
      if (anterior !== null) return anterior
      if (travadas.length === 0) return 'obsoleto'
      const execucao = await tx.execucaoOperacional.findUniqueOrThrow({
        where: { id: envio.execucaoId },
      })
      if (
        execucao.encerradaEm !== null ||
        execucao.workerId !== workerId ||
        classificarEnvio({ execucaoId: execucao.id, geracao: execucao.geracao }, envio) ===
          'obsoleto'
      ) {
        return 'obsoleto'
      }
      await tx.$queryRaw`SELECT "id" FROM "EtapaOperacional" WHERE "id" = ${execucao.etapaId} FOR UPDATE`
      if (envio.tokens) {
        await tx.execucaoOperacional.update({
          where: { id: execucao.id },
          data: { tokens: envio.tokens },
        })
      }
      await registrarCusto(tx, execucao, envio, agora)
      const registrar = () =>
        tx.eventoOperacional.create({
          data: {
            idExterno: envio.idExterno,
            entidade: 'execucao',
            entidadeId: execucao.id,
            tipo: 'resultado',
            origem: `worker:${workerId}`,
            dados: dados as Prisma.InputJsonValue,
            em: agora,
          },
        })
      if (execucao.finalidade !== 'executar') {
        await aplicarResultadoDeGate(tx, execucao, envio.resultado, agora)
        await registrar()
        return 'aplicado'
      }
      const linha = await tx.etapaOperacional.findUniqueOrThrow({
        where: { id: execucao.etapaId },
        include: { repositorio: { select: { nomeCompleto: true } } },
      })
      // evidência de gate numa execução da etapa não faz sentido: é saída inválida
      const resultado: ResultadoDaExecucao =
        envio.resultado.tipo === 'verificacao' || envio.resultado.tipo === 'revisao'
          ? { tipo: 'saida_invalida', motivo: 'evidência de gate numa execução da etapa' }
          : envio.resultado
      const nova = aplicarResultado(paraEtapa(linha), resultado)
      if (resultado.tipo === 'sem_pr' && nova.estado === 'aguardando_gates' && linha.headSha) {
        // a correção não mudou nada: a verificação vermelha deste SHA sai, para rodar de novo (teste instável,
        // máquina carregada) em vez de pedir outra vez a mesma correção sobre o mesmo código
        const vermelhas = await tx.evidenciaDaEtapa.findMany({
          where: { etapaId: linha.id, tipo: 'verificacao', sha: linha.headSha },
          select: { id: true, dados: true },
        })
        const ids = vermelhas
          .filter((v) => (v.dados as { codigo?: unknown } | null)?.codigo !== 0)
          .map((v) => v.id)
        if (ids.length > 0) await tx.evidenciaDaEtapa.deleteMany({ where: { id: { in: ids } } })
      }
      const falhasDeAmbiente = nova.falhasDeAmbiente ?? 0
      const espera =
        nova.estado !== 'pendente'
          ? null
          : falhasDeAmbiente > linha.falhasDeAmbiente
            ? proximaTentativaDeAmbiente(falhasDeAmbiente, agora)
            : proximaTentativa(resultado, nova.falhasTecnicas, agora)
      await tx.etapaOperacional.update({
        where: { id: linha.id },
        data: {
          estado: nova.estado,
          falhasTecnicas: nova.falhasTecnicas,
          falhasDeAmbiente,
          correcoes: nova.correcoes,
          prUrl: nova.prUrl,
          motivo: nova.motivo,
          proximaTentativaEm: espera,
          // nada foi enviado (checagem rápida vermelha, arquivo fora da etapa): a próxima execução recebe o porquê
          ...(resultado.tipo === 'sem_pr' && ehSemPrQueRefaz(resultado.motivo)
            ? {
                pedidoDeCorrecao: pedidoDaTentativaSemPr(
                  linha.pedidoDeCorrecao,
                  resultado.motivo!,
                  resultado.resumo ?? null,
                ),
              }
            : {}),
          // desenho entregue: o arquivo da demanda que o dono vai aprovar
          ...(envio.resultado.tipo === 'desenho' && nova.estado === 'aguardando_dono'
            ? { arquivoId: envio.resultado.arquivoId }
            : {}),
        },
      })
      if (envio.resultado.tipo !== 'incerto') {
        await tx.execucaoOperacional.update({
          where: { id: execucao.id },
          data: {
            encerradaEm: agora,
            reservaExpiraEm: null,
            resultado: envio.resultado as Prisma.InputJsonValue,
          },
        })
      }
      await registrar()
      return 'aplicado'
    })
  } catch (erro) {
    // o mesmo idExterno gravado ao mesmo tempo por outro pedido: o índice único decide
    if (ehUnicoRepetido(erro)) return (await jaRecebido(db)) ?? 'conflito'
    throw erro
  }
}

/**
 * Etapas abertas de demanda encerrada (descartada, recusada, encerrada pelo dono) saem: senão o worker gasta horas
 * em trabalho descartado. A que está executando sai no ciclo depois de a execução terminar. O avaliador fecha o PR.
 */
export async function cancelarEtapasDeDemandasEncerradas(): Promise<number> {
  const alvo = await db.etapaOperacional.findMany({
    where: {
      estado: { in: ['pendente', 'aguardando_gates', 'bloqueada'] },
      execucoes: { none: { encerradaEm: null } },
      revisao: { plano: { demanda: { encerrada: { not: null } } } },
    },
    select: { id: true },
  })
  if (alvo.length === 0) return 0
  const ids = alvo.map((e) => e.id)
  return db.$transaction(async (tx) => {
    const { count } = await tx.etapaOperacional.updateMany({
      where: { id: { in: ids }, estado: { in: ['pendente', 'aguardando_gates', 'bloqueada'] } },
      data: { estado: 'cancelada', motivo: 'demanda encerrada', proximaTentativaEm: null },
    })
    await tx.itemDaFila.updateMany({
      where: { etapaId: { in: ids }, estado: { in: ['aguardando', 'na_vez'] } },
      data: { estado: 'cancelado', motivo: 'demanda encerrada' },
    })
    return count
  })
}
