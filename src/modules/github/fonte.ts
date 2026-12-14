import { z } from 'zod'
import { ErroDeIntegracao } from './erros'
import { criarFonteApp } from './fonte-app'
import { criarFonteFixtures } from './fonte-fixtures'
import { issuesReferenciadas, type CheckDaFonte } from './model'

export interface RefRepositorio {
  githubId: bigint
  instalacaoId: bigint
  nomeCompleto: string
}

export interface RepositorioDaFonte extends RefRepositorio {
  urlHtml: string
  privado: boolean
  arquivado: boolean
}

export interface IssueDaFonte {
  githubId: bigint
  numero: number
  titulo: string
  corpo: string | null
  estado: 'ABERTA' | 'FECHADA'
  autor: string | null
  responsaveis: string[]
  rotulos: string[]
  urlHtml: string
  criadaEm: Date
  atualizadaEm: Date
  fechadaEm: Date | null
}

export interface PullRequestDaFonte {
  githubId: bigint
  numero: number
  titulo: string
  estado: 'ABERTO' | 'FECHADO' | 'MERGEADO'
  rascunho: boolean
  autor: string | null
  urlHtml: string
  branch: string
  shaHead: string
  issuesReferenciadas: number[]
  atualizadoEm: Date
  mergeadoEm: Date | null
  shaMerge: string | null
  corpo: string | null
  criadoEm: Date | null
}

export interface DeploymentDaFonte {
  githubId: bigint
  sha: string
  ref: string
  ambiente: string
  criadoEm: Date
  status: { githubId: bigint; estado: string; criadoEm: Date } | null
}

export interface ComparacaoDaFonte {
  status: 'ahead' | 'behind' | 'identical' | 'diverged'
  commits: string[]
  truncada: boolean
}

export interface ExecucaoDaFonte {
  id: bigint
  status: string
  conclusao: string | null
  urlHtml: string
  titulo: string
  criadaEm: Date
  atualizadaEm: Date
}

export interface PullRequestParaMerge {
  /** Repositório base do PR (nunca o do fork de origem). */
  repositorio: string
  estado: 'ABERTO' | 'FECHADO' | 'MERGEADO'
  head: string
  base: string
  /** Caminhos novos e, nos renomeados, também os antigos. */
  arquivos: string[]
  urlHtml: string
  /**
   * O GitHub já calculou e o PR tem conflito com a base (`mergeable: false`, `mergeable_state: dirty`). Enquanto
   * ele calcula (`mergeable: null`), false: o merge e o avaliador descobrem o conflito na hora.
   */
  emConflito?: boolean
}

/** F2b: PR aberto com um rótulo (o `fila` das sessões). */
export interface EstadoDoPrNaFila {
  head: string
  base: string
  shaBase: string
  rascunho: boolean
  aprovado: boolean
  naFila: boolean
  integracao: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  ci: 'SUCCESS' | 'PENDING' | 'EXPECTED' | 'FAILURE' | 'ERROR' | null
}

export interface PrComRotulo {
  numero: number
  titulo: string
  corpo: string
  head: string
  /** A branch do head. */
  branch: string
  /** A branch base. */
  base: string
  urlHtml: string
  /** O head está no próprio repositório (não é fork): a Fábrica consegue buscar a branch. */
  doProprioRepositorio: boolean
  /** PR em rascunho: a fila espera ele sair do rascunho. */
  rascunho: boolean
}

export interface ComentarioDaFonte {
  id: bigint
  corpo: string
}

export type ResultadoDoMerge =
  { resultado: 'mergeado' } | { resultado: 'recusado'; motivo: 'head_mudou' | 'nao_mergeavel' }

export const TAMANHO_MAXIMO_ARQUIVO = 2_000_000

export interface FonteGitHub {
  readonly tipo: 'app' | 'fixtures'
  listarRepositorios(): Promise<RepositorioDaFonte[]>
  listarIssuesAtualizadas(repo: RefRepositorio, desde: Date | null): Promise<IssueDaFonte[]>
  listarPullRequestsAtualizados(
    repo: RefRepositorio,
    desde: Date | null,
  ): Promise<PullRequestDaFonte[]>
  listarChecks(repo: RefRepositorio, sha: string): Promise<CheckDaFonte[]>
  /** Deployments com `created_at >= desde`, cada um com o status mais recente. */
  listarDeployments(repo: RefRepositorio, desde: Date | null): Promise<DeploymentDaFonte[]>
  compararCommits(repo: RefRepositorio, base: string, cabeca: string): Promise<ComparacaoDaFonte>
  /** Texto do arquivo no branch padrão; `null` quando o arquivo não existe. */
  lerArquivo(repo: RefRepositorio, caminho: string): Promise<string | null>
  /**
   * Os bytes do arquivo num commit (`ref` é o sha completo); `null` quando não existe. Acima de
   * `TAMANHO_MAXIMO_ARQUIVO` lança `resposta-invalida`.
   */
  lerArquivoBinario(repo: RefRepositorio, caminho: string, ref: string): Promise<Uint8Array | null>
  lerCabecaDoBranchPadrao(repo: RefRepositorio): Promise<{ branch: string; sha: string }>
  /** Não idempotente: quem chama marca a tentativa antes e procura a execução antes de repetir. */
  dispararWorkflow(
    repo: RefRepositorio,
    workflow: string,
    ref: string,
    entradas: Record<string, string>,
  ): Promise<void>
  /** Execuções `workflow_dispatch` do workflow criadas desde `desde`, mais nova primeiro. */
  listarExecucoesDoWorkflow(
    repo: RefRepositorio,
    workflow: string,
    desde: Date,
  ): Promise<ExecucaoDaFonte[]>
  /** `null` quando a execução não existe mais (404). */
  lerExecucao(repo: RefRepositorio, id: bigint): Promise<ExecucaoDaFonte | null>
  /** Os últimos `limite` caracteres do log do primeiro job que falhou; '' sem job falho. */
  lerFimDoLog(repo: RefRepositorio, execucaoId: bigint, limite: number): Promise<string>
  /** Idempotente: reabrir uma issue já aberta devolve a issue. */
  reabrirIssue(repo: RefRepositorio, numero: number): Promise<IssueDaFonte>
  /** Não idempotente: quem chama não pode repetir depois de um resultado incerto. */
  criarIssue(
    repo: RefRepositorio,
    issue: { titulo: string; corpo: string },
  ): Promise<{ numero: number; githubId: bigint; urlHtml: string }>
  /** `null` quando a issue não existe (404). */
  lerIssue(repo: RefRepositorio, numero: number): Promise<IssueDaFonte | null>
  /** Todos os comentários da issue (paginados), mais antigo primeiro. */
  listarComentariosDaIssue(repo: RefRepositorio, numero: number): Promise<ComentarioDaFonte[]>
  /**
   * Comenta (salvo `jaComentado`) e fecha como concluída. Falha no fechamento depois do comentário
   * lança `ErroDeIntegracao` com `progresso.comentado`.
   */
  comentarEFecharIssue(
    repo: RefRepositorio,
    numero: number,
    comentario: string,
    opcoes: { jaComentado: boolean },
  ): Promise<{ comentado: true; fechada: boolean }>
  /** Lista de arquivos completa ou erro (`resposta-invalida`); `null` em 404. */
  lerPullRequestParaMerge(
    repo: RefRepositorio,
    numero: number,
  ): Promise<PullRequestParaMerge | null>
  /** GitHub mantém a autoridade sobre aprovação, merge e checks do SHA atual. */
  lerEstadoDoPrNaFila?(repo: RefRepositorio, numero: number): Promise<EstadoDoPrNaFila | null>
  lerProtecaoDaFila?(repo: RefRepositorio, branch: string): Promise<boolean>
  atualizarBranchDoPr?(repo: RefRepositorio, numero: number, head: string): Promise<boolean>
  solicitarMergeDaFila?(repo: RefRepositorio, numero: number, head: string): Promise<void>
  /** `null` quando o commit não tem nenhum status. */
  lerStatusCombinado(
    repo: RefRepositorio,
    sha: string,
  ): Promise<'success' | 'pending' | 'failure' | 'error' | null>
  /** Não idempotente: só com `sha` igual ao head conferido. */
  mergearPullRequest(repo: RefRepositorio, numero: number, head: string): Promise<ResultadoDoMerge>
  /** F2b: os PRs abertos com o rótulo (pela lista de issues, só as que são PR). */
  listarPrsComRotulo(repo: RefRepositorio, rotulo: string): Promise<PrComRotulo[]>
  /** F2b: tira o rótulo do PR; já sem ele (404) não é erro. */
  removerRotulo(repo: RefRepositorio, numero: number, rotulo: string): Promise<void>
  /** F2b: comenta no PR, sem fechar. */
  comentarNoPr(repo: RefRepositorio, numero: number, corpo: string): Promise<void>
  /** F2b: grava um status no commit (o selo `fabrica/fila` antes do merge pela fila). */
  gravarStatus(
    repo: RefRepositorio,
    sha: string,
    estado: 'success' | 'pending' | 'failure' | 'error',
    contexto: string,
    descricao: string,
  ): Promise<void>
}

const data = z.string().transform((s, ctx) => {
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) {
    ctx.addIssue({ code: 'custom', message: 'data inválida' })
    return z.NEVER
  }
  return d
})
const usuario = z.object({ login: z.string() }).nullish()

const esquemaRepositorio = z.object({
  id: z.number().int(),
  full_name: z.string(),
  html_url: z.string(),
  private: z.boolean(),
  archived: z.boolean().default(false),
})

const esquemaIssue = z.object({
  id: z.number().int(),
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  user: usuario,
  assignees: z.array(z.object({ login: z.string() })).nullish(),
  labels: z.array(z.union([z.string(), z.object({ name: z.string() })])).default([]),
  html_url: z.string(),
  created_at: data,
  updated_at: data,
  closed_at: data.nullish(),
  pull_request: z.unknown().optional(),
})

const esquemaIssueCriada = z.object({
  id: z.number().int(),
  number: z.number().int(),
  html_url: z.string().min(1),
})

export function mapearIssueCriada(bruto: unknown): {
  numero: number
  githubId: bigint
  urlHtml: string
} {
  const i = validar(esquemaIssueCriada, bruto)
  return { numero: i.number, githubId: BigInt(i.id), urlHtml: i.html_url }
}

const esquemaPullRequest = z.object({
  id: z.number().int(),
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean().default(false),
  user: usuario,
  html_url: z.string(),
  head: z.object({ ref: z.string(), sha: z.string() }),
  created_at: data.nullish(),
  updated_at: data,
  merged_at: data.nullish(),
  merge_commit_sha: z.string().nullish(),
})

const esquemaDeployment = z.object({
  id: z.number().int(),
  sha: z.string(),
  ref: z.string(),
  environment: z.string(),
  created_at: data,
})

const esquemaStatusDeDeployment = z.object({
  id: z.number().int(),
  state: z.string(),
  created_at: data,
})

const esquemaComparacao = z.object({
  status: z.enum(['ahead', 'behind', 'identical', 'diverged']),
  total_commits: z.number().int(),
  commits: z.array(z.object({ sha: z.string() })),
})

const esquemaExecucao = z.object({
  id: z.number().int(),
  status: z.string(),
  conclusion: z.string().nullish(),
  html_url: z.string(),
  display_title: z.string(),
  created_at: data,
  updated_at: data,
})

const esquemaPullParaMerge = z.object({
  state: z.enum(['open', 'closed']),
  merged: z.boolean().nullish(),
  merged_at: z.string().nullish(),
  html_url: z.string().min(1),
  changed_files: z.number().int().nonnegative(),
  head: z.object({ sha: z.string().min(1) }),
  base: z.object({ ref: z.string().min(1), repo: z.object({ full_name: z.string().min(1) }) }),
  mergeable: z.boolean().nullish(),
  mergeable_state: z.string().nullish(),
})

const esquemaPrComRotulo = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullish(),
  draft: z.boolean().nullish(),
  html_url: z.string().min(1),
  head: z.object({
    sha: z.string().min(1),
    ref: z.string().min(1),
    repo: z.object({ full_name: z.string().min(1) }).nullish(),
  }),
  base: z.object({ ref: z.string().min(1), repo: z.object({ full_name: z.string().min(1) }) }),
})

export function mapearPrComRotulo(bruto: unknown): PrComRotulo {
  const p = validar(esquemaPrComRotulo, bruto)
  return {
    numero: p.number,
    titulo: p.title,
    corpo: p.body ?? '',
    head: p.head.sha,
    branch: p.head.ref,
    base: p.base.ref,
    urlHtml: p.html_url,
    doProprioRepositorio:
      (p.head.repo?.full_name ?? '').toLowerCase() === p.base.repo.full_name.toLowerCase(),
    rascunho: p.draft === true,
  }
}

export const esquemaArquivoDoPull = z.object({
  filename: z.string().min(1),
  previous_filename: z.string().nullish(),
})

export function mapearPullParaMerge(
  bruto: unknown,
  arquivosBrutos: unknown[],
): PullRequestParaMerge {
  const p = validar(esquemaPullParaMerge, bruto)
  const itens = arquivosBrutos.map((a) => validar(esquemaArquivoDoPull, a))
  // Lista incompleta nunca passa: a guarda do merge precisa ver todos os caminhos.
  if (itens.length !== p.changed_files) {
    throw new ErroDeIntegracao('resposta-invalida')
  }
  const arquivos: string[] = []
  for (const a of itens) {
    arquivos.push(a.filename)
    if (a.previous_filename) {
      arquivos.push(a.previous_filename)
    }
  }
  const mergeado = p.merged === true || (p.merged_at ?? null) !== null
  return {
    repositorio: p.base.repo.full_name,
    estado: mergeado ? 'MERGEADO' : p.state === 'open' ? 'ABERTO' : 'FECHADO',
    head: p.head.sha,
    base: p.base.ref,
    arquivos,
    urlHtml: p.html_url,
    emConflito: p.mergeable === false && p.mergeable_state === 'dirty',
  }
}

const esquemaStatusCombinado = z.object({
  state: z.enum(['success', 'pending', 'failure', 'error']),
  total_count: z.number().int().nonnegative(),
})

export function mapearStatusCombinado(
  bruto: unknown,
): 'success' | 'pending' | 'failure' | 'error' | null {
  const s = validar(esquemaStatusCombinado, bruto)
  return s.total_count === 0 ? null : s.state
}

const esquemaCheck = z.object({ status: z.string(), conclusion: z.string().nullish() })

// Nunca repete o payload: a mensagem do ErroDeIntegracao é fixa.
function validar<T extends z.ZodType>(esquema: T, bruto: unknown): z.output<T> {
  const r = esquema.safeParse(bruto)
  if (!r.success) {
    throw new ErroDeIntegracao('resposta-invalida')
  }
  return r.data
}

export function mapearRepositorio(bruto: unknown, instalacaoId: bigint): RepositorioDaFonte {
  const r = validar(esquemaRepositorio, bruto)
  return {
    githubId: BigInt(r.id),
    instalacaoId,
    nomeCompleto: r.full_name,
    urlHtml: r.html_url,
    privado: r.private,
    arquivado: r.archived,
  }
}

export function mapearIssue(bruto: unknown): IssueDaFonte | null {
  const i = validar(esquemaIssue, bruto)
  if (i.pull_request !== undefined) {
    return null
  }
  return {
    githubId: BigInt(i.id),
    numero: i.number,
    titulo: i.title,
    corpo: i.body ?? null,
    estado: i.state === 'closed' ? 'FECHADA' : 'ABERTA',
    autor: i.user?.login ?? null,
    responsaveis: (i.assignees ?? []).map((u) => u.login),
    rotulos: i.labels.map((l) => (typeof l === 'string' ? l : l.name)),
    urlHtml: i.html_url,
    criadaEm: i.created_at,
    atualizadaEm: i.updated_at,
    fechadaEm: i.closed_at ?? null,
  }
}

export function mapearPullRequest(bruto: unknown): PullRequestDaFonte {
  const p = validar(esquemaPullRequest, bruto)
  const mergeadoEm = p.merged_at ?? null
  return {
    githubId: BigInt(p.id),
    numero: p.number,
    titulo: p.title,
    estado: mergeadoEm ? 'MERGEADO' : p.state === 'open' ? 'ABERTO' : 'FECHADO',
    rascunho: p.draft,
    autor: p.user?.login ?? null,
    urlHtml: p.html_url,
    branch: p.head.ref,
    shaHead: p.head.sha,
    issuesReferenciadas: issuesReferenciadas(p.body ?? null),
    atualizadoEm: p.updated_at,
    mergeadoEm,
    shaMerge: mergeadoEm ? (p.merge_commit_sha ?? null) : null,
    corpo: p.body ?? null,
    criadoEm: p.created_at ?? null,
  }
}

export function mapearDeployment(
  bruto: unknown,
  statusMaisRecente: unknown | null,
): DeploymentDaFonte {
  const d = validar(esquemaDeployment, bruto)
  const s =
    statusMaisRecente === null ? null : validar(esquemaStatusDeDeployment, statusMaisRecente)
  return {
    githubId: BigInt(d.id),
    sha: d.sha,
    ref: d.ref,
    ambiente: d.environment,
    criadoEm: d.created_at,
    status: s ? { githubId: BigInt(s.id), estado: s.state, criadoEm: s.created_at } : null,
  }
}

export function mapearComparacao(bruto: unknown): ComparacaoDaFonte {
  const c = validar(esquemaComparacao, bruto)
  return {
    status: c.status,
    commits: c.commits.map((x) => x.sha),
    truncada: c.total_commits > c.commits.length,
  }
}

export function mapearExecucao(bruto: unknown): ExecucaoDaFonte {
  const e = validar(esquemaExecucao, bruto)
  return {
    id: BigInt(e.id),
    status: e.status,
    conclusao: e.conclusion ?? null,
    urlHtml: e.html_url,
    titulo: e.display_title,
    criadaEm: e.created_at,
    atualizadaEm: e.updated_at,
  }
}

export function mapearCheck(bruto: unknown): CheckDaFonte {
  const c = validar(esquemaCheck, bruto)
  return { status: c.status, conclusao: c.conclusion ?? null }
}

export function obterFonteGitHub(
  env: Readonly<Record<string, string | undefined>>,
  fetchImpl: typeof fetch = fetch,
): FonteGitHub | null {
  const modo = env.GITHUB_FONTE || undefined // o Compose passa variável vazia quando não definida
  if (modo === 'fixtures') {
    return criarFonteFixtures()
  }
  if (modo !== undefined && modo !== 'app') {
    return null
  }
  const appId = env.GITHUB_APP_ID
  const chave = env.GITHUB_APP_PRIVATE_KEY
  if (!appId || !chave) {
    return null
  }
  return criarFonteApp(
    {
      appId,
      chavePrivada: chave.replaceAll('\\n', '\n'),
      apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
    },
    fetchImpl,
  )
}
