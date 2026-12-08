/**
 * Contas de execução (P3): leitura do cabeçalho `X-Fabrica-Contas` do worker e do modelo escolhido pelo
 * dono numa demanda (`executor:modelo`). Regras puras, sem banco.
 */
import type { ContaLigada, Escolha } from './roteamento'

/** Mesmo formato do usuário Unix aceito pelo auxiliar do agente na oficina. */
const CHAVE = /^[a-z][a-z0-9-]{0,31}$/
const MODELO_ESCOLHIDO = /^(claude|codex|agy):([A-Za-z0-9._-]{1,64})$/

/** Contas que o worker diz ter com login conferido. Sem cabeçalho: nenhuma (quem chama decide o padrão). */
export function lerContasDeclaradas(cabecalho: string | null): Set<string> {
  const contas = new Set<string>()
  for (const parte of (cabecalho ?? '').split(',')) {
    const chave = parte.trim()
    if (CHAVE.test(chave)) contas.add(chave)
  }
  return contas
}

/** 2 h sem nenhum worker dizer que o login da conta venceu: ela voltou e o aviso é resolvido. */
export const LOGIN_LIMPO_MS = 2 * 60 * 60 * 1000

/** Enquanto a conta segue vencida, a última vez vista é regravada no máximo uma vez por minuto. */
const MARCA_DO_LOGIN_MS = 60_000

const DIA_EM_SP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })

/**
 * Um aviso por conta e por dia em São Paulo, qualquer que seja o worker: o kit tira a conta do cabeçalho a cada
 * 30 min para tentar de novo, e cada worker diz o mesmo.
 */
export function chaveDoLoginVencido(conta: string, quando: Date): string {
  return `login-vencido:${conta}:${DIA_EM_SP.format(quando)}`
}

export interface LoginDaConta {
  chave: string
  /** Última vez que algum worker disse que o login venceu; `null`: nenhum aviso aberto. */
  vistoVencidoEm: Date | null
}

/**
 * O que um pedido de worker muda no login vencido das contas. `declaradas`: as que este worker diz vencidas agora.
 * - `avisar`: declarada e ainda não vista hoje (a chave do dia decide; o aviso repetido não manda nada);
 * - `marcar`: declarada; a marca é regravada no máximo uma vez por minuto (e sempre que o dia muda);
 * - `talvezResolver`: fora do cabeçalho e sem ninguém ver há 2 h. Quem chama ainda confere se algum worker não
 *   revogado tem a conta na coluna (worker parado com a conta vencida segura o aviso).
 */
export function passosDoLoginVencido(
  contas: readonly LoginDaConta[],
  declaradas: readonly string[],
  agora: Date,
): { avisar: string[]; marcar: string[]; talvezResolver: LoginDaConta[] } {
  const vistas = new Map(contas.map((c) => [c.chave, c.vistoVencidoEm]))
  const hoje = DIA_EM_SP.format(agora)
  const avisar: string[] = []
  const marcar: string[] = []
  for (const conta of declaradas) {
    const visto = vistas.get(conta) ?? null
    const outroDia = visto === null || DIA_EM_SP.format(visto) !== hoje
    if (outroDia) avisar.push(conta)
    if (outroDia || agora.getTime() - visto.getTime() >= MARCA_DO_LOGIN_MS) marcar.push(conta)
  }
  const talvezResolver = contas.filter(
    (c) =>
      c.vistoVencidoEm !== null &&
      !declaradas.includes(c.chave) &&
      agora.getTime() - c.vistoVencidoEm.getTime() >= LOGIN_LIMPO_MS,
  )
  return { avisar, marcar, talvezResolver }
}

/**
 * Título do aviso (e da linha no Início): o rótulo da conta, com o executor quando o rótulo não diz qual é; na conta
 * de API, é a chave que foi recusada.
 */
export function tituloDoLoginVencido(c: {
  rotulo: string
  executor: string
  tipo: string
}): string {
  if (c.tipo === 'api') return `Chave de API recusada na conta ${c.rotulo}`
  const executor = NOME_DO_EXECUTOR[c.executor as ContaLigada['executor']] ?? c.executor
  return c.rotulo.toLowerCase().includes(executor.toLowerCase())
    ? `Login vencido na conta ${c.rotulo}`
    : `Login do ${executor} vencido na conta ${c.rotulo}`
}

export interface ContasDeUmWorker {
  id: string
  contas: readonly string[]
  /** Mandou o cabeçalho `X-Fabrica-Contas` (o worker antigo, sem ele, não disputa conta). */
  explicita: boolean
  /** Agente na caixa (`X-Fabrica-Isolamento: caixa`): o login é do aparelho e serve a vários workers. */
  compartilha: boolean
}

/**
 * As contas de cada worker, com os workers do mais antigo para o mais novo. Na oficina o agente é um usuário Unix
 * e o auxiliar mata os processos dele: a conta declarada por dois fica com o mais antigo. Na caixa cada execução
 * tem os próprios processos, então o worker fica com todas as que declarou.
 */
export function contasDeCadaWorker(workers: readonly ContasDeUmWorker[]): Map<string, Set<string>> {
  const dona = new Map<string, string>()
  for (const w of workers) {
    if (w.explicita && !w.compartilha) for (const c of w.contas) if (!dona.has(c)) dona.set(c, w.id)
  }
  return new Map(
    workers.map((w) => [
      w.id,
      new Set(w.compartilha ? w.contas : w.contas.filter((c) => (dona.get(c) ?? w.id) === w.id)),
    ]),
  )
}

/**
 * `'codex:gpt-6.2-astra'` → a primeira conta ligada (pela ordem) daquele executor que tem o modelo.
 * Formato inválido, executor sem conta ligada ou modelo fora da lista → null.
 */
export function lerModeloEscolhido(valor: string, contas: readonly ContaLigada[]): Escolha | null {
  const m = MODELO_ESCOLHIDO.exec(valor)
  if (!m) return null
  const executor = m[1]!
  const modelo = m[2]!
  const conta = [...contas]
    .sort((a, b) => a.ordem - b.ordem)
    .find((c) => c.executor === executor && c.modelos.includes(modelo))
  return conta ? { executor: conta.executor, conta: conta.chave, modelo } : null
}

const NOME_DO_EXECUTOR: Record<ContaLigada['executor'], string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
}

/** Nome e nota de cada modelo liberado (D4); modelo novo sem nome aparece como veio. */
export const MODELOS: Record<
  string,
  { executor: ContaLigada['executor']; rotulo: string; nota: string }
> = {
  opus: { executor: 'claude', rotulo: 'Opus', nota: 'mais forte' },
  sonnet: { executor: 'claude', rotulo: 'Sonnet', nota: 'o de sempre' },
  haiku: { executor: 'claude', rotulo: 'Haiku', nota: 'leve' },
  'gpt-6.2-sol': { executor: 'codex', rotulo: 'GPT-6.2 Sol', nota: 'o de sempre' },
  'gpt-6.2-astra': { executor: 'codex', rotulo: 'GPT-6.2 Astra', nota: 'mais forte' },
  'gpt-6-luna': { executor: 'codex', rotulo: 'GPT-6 Luna', nota: 'leve' },
  'gemini-4-neon-high': { executor: 'agy', rotulo: 'Gemini 4 Neon', nota: 'o de sempre' },
  'gemini-4-carbon-high': { executor: 'agy', rotulo: 'Gemini 4 Carbon', nota: 'mais forte' },
  'gemini-3.8-flash-medium': { executor: 'agy', rotulo: 'Gemini 3.8 Flash', nota: 'leve' },
}

export interface GrupoDeModelos {
  executor: ContaLigada['executor']
  rotulo: string
  opcoes: { valor: string; rotulo: string; nota: string | null }[]
}

/** O campo "Quem faz o trabalho" (P3e): um grupo por executor com conta ligada, na ordem das contas. */
export function opcoesDeModelo(contas: readonly ContaLigada[]): GrupoDeModelos[] {
  const grupos: GrupoDeModelos[] = []
  for (const conta of [...contas].sort((a, b) => a.ordem - b.ordem)) {
    let grupo = grupos.find((g) => g.executor === conta.executor)
    if (!grupo) {
      grupo = { executor: conta.executor, rotulo: NOME_DO_EXECUTOR[conta.executor], opcoes: [] }
      grupos.push(grupo)
    }
    for (const modelo of conta.modelos) {
      const valor = `${conta.executor}:${modelo}`
      if (grupo.opcoes.some((o) => o.valor === valor)) continue
      grupo.opcoes.push({
        valor,
        rotulo: MODELOS[modelo]?.rotulo ?? modelo,
        nota: MODELOS[modelo]?.nota ?? null,
      })
    }
  }
  return grupos
}

/** `'codex:gpt-6.2-astra'` → `'Codex · GPT-6.2 Astra'`; formato inválido → null. */
export function rotuloDoModeloEscolhido(valor: string): string | null {
  const m = MODELO_ESCOLHIDO.exec(valor)
  if (!m) return null
  const executor = m[1] as ContaLigada['executor']
  const modelo = m[2]!
  return `${NOME_DO_EXECUTOR[executor]} · ${MODELOS[modelo]?.rotulo ?? modelo}`
}

export interface SituacaoDoModelo {
  rotulo: string
  /**
   * `livre`: pode trabalhar; `sem_cota`: todas as contas dele sem cota (até `voltaEm`); `desligado`: nenhuma
   * conta do executor ligada; `modelo_fora`: o executor está ligado, mas o modelo saiu da lista; `fora_do_ar`:
   * ligado, mas nenhum worker o declara agora (login caiu ou worker parado).
   */
  estado: 'livre' | 'sem_cota' | 'desligado' | 'modelo_fora' | 'fora_do_ar'
  voltaEm: Date | null
}

/**
 * Como está o modelo escolhido pelo dono (P3e), com o mesmo recorte do roteamento: contas ligadas no
 * Flow (`ligadas`) e, delas, as declaradas por algum worker (`declaradas`). Sem escolha, null.
 */
export function situacaoDoModeloEscolhido(
  valor: string | null,
  ligadas: readonly ContaLigada[],
  declaradas: ReadonlySet<string>,
  semCotaAte: ReadonlyMap<string, Date>,
  agora: Date,
  /** A fila de contas da demanda; vazia, a chave de API não conta (o roteamento sem fila nunca a usa). */
  fila: readonly string[] = [],
): SituacaoDoModelo | null {
  if (!valor) return null
  const rotulo = rotuloDoModeloEscolhido(valor)
  if (rotulo === null) return null
  const executor = valor.slice(0, valor.indexOf(':'))
  const modelo = valor.slice(valor.indexOf(':') + 1)
  const doExecutor = ligadas.filter(
    (c) => c.executor === executor && (fila.length > 0 || c.tipo !== 'api'),
  )
  if (doExecutor.length === 0) return { rotulo, estado: 'desligado', voltaEm: null }
  const comModelo = doExecutor.filter((c) => c.modelos.includes(modelo))
  if (comModelo.length === 0) return { rotulo, estado: 'modelo_fora', voltaEm: null }
  const noAr = comModelo.filter((c) => declaradas.has(c.chave))
  if (noAr.length === 0) return { rotulo, estado: 'fora_do_ar', voltaEm: null }
  const voltas = noAr
    .map((c) => semCotaAte.get(c.chave))
    .filter((d) => d !== undefined && d > agora)
  if (voltas.length < noAr.length) return { rotulo, estado: 'livre', voltaEm: null }
  return {
    rotulo,
    estado: 'sem_cota',
    voltaEm: new Date(Math.min(...voltas.map((d) => d!.getTime()))),
  }
}

/** Conta ligada com o rótulo que o dono vê (vem de `ContaDeExecucao.rotulo`). */
export type ContaParaAFila = ContaLigada & { rotulo?: string }

export interface OpcaoDaFila {
  chave: string
  rotulo: string
  tipo: 'assinatura' | 'api'
}

/**
 * O que pode entrar na fila de contas (campo "Contas, em ordem"): as contas do executor do modelo escolhido,
 * na ordem das contas. Com o `modelo`, a assinatura que não o tem fica de fora (a fila a recusaria); a chave
 * de API não depende da lista de modelos.
 */
export function opcoesDaFila(
  contas: readonly ContaParaAFila[],
  executor: ContaLigada['executor'],
  modelo?: string,
): OpcaoDaFila[] {
  return [...contas]
    .filter((c) => c.executor === executor)
    .filter((c) => modelo === undefined || c.tipo === 'api' || c.modelos.includes(modelo))
    .sort((a, b) => a.ordem - b.ordem)
    .map((c) => ({ chave: c.chave, rotulo: c.rotulo ?? c.chave, tipo: c.tipo }))
}

/**
 * O degrau acima na escada do modelo (D7 da spec das travas claras): o "mais forte" do mesmo executor na tabela
 * `MODELOS`. Sem modelo registrado, parte do padrão da implementação (`claude:sonnet`). Já no mais forte, modelo
 * desconhecido ou formato inválido: null.
 */
export function modeloMaisForte(atual: string | null): { valor: string; rotulo: string } | null {
  const m = MODELO_ESCOLHIDO.exec(atual ?? 'claude:sonnet')
  if (!m) return null
  const [, executor, modelo] = m
  if (!MODELOS[modelo!]) return null
  const forte = Object.entries(MODELOS).find(
    ([, v]) => v.executor === executor && v.nota === 'mais forte',
  )
  if (!forte || forte[0] === modelo) return null
  return { valor: `${executor}:${forte[0]}`, rotulo: forte[1].rotulo }
}
