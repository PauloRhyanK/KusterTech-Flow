/**
 * Especialistas do Estúdio (P2, E12): papéis, rótulos, modelo padrão e a vez do turno `especialista`. Regras puras,
 * sem banco. O especialista só sugere (as propostas entram como propostas); responde com o modelo escolhido, nunca
 * trocado em silêncio: sem conta que sirva, o pedido espera.
 */
import {
  lerModeloEscolhido,
  opcoesDeModelo,
  rotuloDoModeloEscolhido,
} from '@/modules/fabrica-operacao/contas'
import type { ContaLigada, Escolha } from '@/modules/fabrica-operacao/roteamento'
import { MAX_FALHAS_SEGUIDAS } from '@/modules/fabrica-operacao/turnos'
import type { FotoDaIdeia } from './model'

export const PAPEIS = [
  'seguranca',
  'dados',
  'interface',
  'segunda_opiniao',
  'critico',
  'auditoria',
] as const
export type Papel = (typeof PAPEIS)[number]

/** Papéis do chip "Especialista" (crítico tem chip próprio; auditoria só com a ferramenta ligada, E17). */
export const PAPEIS_DO_CHIP = ['seguranca', 'dados', 'interface', 'segunda_opiniao'] as const
export type PapelDoChip = (typeof PAPEIS_DO_CHIP)[number]

export const ehPapel = (v: unknown): v is Papel =>
  typeof v === 'string' && (PAPEIS as readonly string[]).includes(v)

export const ROTULO_DO_PAPEL: Record<Papel, string> = {
  seguranca: 'Especialista em segurança',
  dados: 'Especialista em dados',
  interface: 'Especialista em interface',
  segunda_opiniao: 'Segunda opinião',
  critico: 'Crítico',
  auditoria: 'Auditoria de segurança',
}

export const MODELO_PADRAO_DO_ESPECIALISTA = 'claude:sonnet'
/** Pedidos abertos (na fila ou em curso) por ideia; o parceiro e o dono contam juntos. */
export const MAX_PEDIDOS_ABERTOS_POR_IDEIA = 3

/** O outro modelo Claude do parceiro; parceiro Codex ou Antigravity → 'claude:sonnet' (outro executor, E22). */
export function modeloDoCritico(parceiro: string): string {
  if (parceiro === 'claude:sonnet') return 'claude:opus'
  return 'claude:sonnet'
}

/**
 * O crítico do plano mestre (E15a): o outro modelo Claude de quem **planejou** a revisão (`modeloPlanejador`, curto
 * como `opus` ou `claude:opus`); sem ele, o do parceiro. Nunca o mesmo modelo do planejador.
 */
export function modeloDoCriticoDoPlano(
  parceiro: string,
  planejador: string | null,
  /** O executor da conta do turno que planejou (E22); sem ele, o modelo curto é Claude. */
  executorDoPlanejador: string | null = null,
): string {
  if (planejador === null || planejador.trim() === '') return modeloDoCritico(parceiro)
  return modeloDoCritico(valorDoModelo(planejador, executorDoPlanejador)!)
}

/** Valor da folha → escolha, de qualquer executor com conta ligada (E22). */
export function lerModeloDoEspecialista(
  valor: string,
  contas: readonly ContaLigada[],
): Escolha | null {
  return lerModeloEscolhido(valor, contas)
}

/**
 * O `executor:modelo` de um turno: o turno guarda o modelo curto (`gpt-6.2-sol`) e a conta; o executor vem da
 * conta (`ContaDeExecucao`). Sem executor conhecido, o modelo curto é Claude (os turnos de antes do E22).
 */
export function valorDoModelo(modelo: string | null, executor: string | null): string | null {
  if (!modelo) return null
  if (modelo.includes(':')) return modelo
  return `${executor ?? 'claude'}:${modelo}`
}

/** `codex:gpt-6.2-sol` → "Codex GPT-6.2 Sol" (o "quem" da fala); formato inválido → null. */
export function nomeDoModelo(valor: string): string | null {
  return rotuloDoModeloEscolhido(valor)?.replace(' · ', ' ') ?? null
}

/**
 * "Especialista em segurança · Claude Sonnet · segunda opinião". O modelo vem do turno (curto, como `sonnet`, é
 * Claude no P2) ou da escolha (`claude:sonnet`). Segunda opinião e crítico não repetem "segunda opinião"; conta
 * trocada dentro do mesmo modelo acrescenta " · outra conta".
 */
export function rotuloDaFala(e: {
  papel: Papel
  modelo: string | null
  contaTrocada: boolean
}): string {
  const partes = [ROTULO_DO_PAPEL[e.papel]]
  if (e.modelo) {
    partes.push(nomeDoModelo(valorDoModelo(e.modelo, null)!) ?? e.modelo)
  }
  if (e.papel !== 'segunda_opiniao' && e.papel !== 'critico') partes.push('segunda opinião')
  if (e.contaTrocada) partes.push('outra conta')
  return partes.join(' · ')
}

const AJUDA_DO_PAPEL: Record<PapelDoChip | 'auditoria', { rotulo: string; ajuda: string }> = {
  seguranca: { rotulo: 'Segurança', ajuda: 'Dados, acesso, riscos' },
  dados: { rotulo: 'Dados', ajuda: 'Banco, relatórios' },
  interface: { rotulo: 'Interface', ajuda: 'Telas, uso no celular' },
  segunda_opiniao: { rotulo: 'Segunda opinião', ajuda: 'Revê a proposta toda' },
  auditoria: { rotulo: 'Auditoria de segurança', ajuda: 'Lê o código do projeto' },
}

export interface PapelNaFolha {
  valor: PapelDoChip | 'auditoria'
  rotulo: string
  ajuda: string
}

/** "Quem" da folha "Chamar especialista" (desenho 9 A): os quatro do chip e, quando pode rodar, a auditoria (E17). */
export function papeisDaFolha(auditoria: boolean): PapelNaFolha[] {
  const papeis: PapelNaFolha['valor'][] = [
    ...PAPEIS_DO_CHIP,
    ...(auditoria ? ['auditoria' as const] : []),
  ]
  return papeis.map((valor) => ({ valor, ...AJUDA_DO_PAPEL[valor] }))
}

export interface ModeloNaFolha {
  valor: string
  rotulo: string
  nota: string | null
  ligado: boolean
}

const NOTA_DO_CLAUDE: Record<string, string> = { sonnet: 'Padrão', opus: 'Mais cuidadoso' }
const DESLIGADOS: { executor: ContaLigada['executor']; rotulo: string }[] = [
  { executor: 'codex', rotulo: 'Codex · GPT' },
  { executor: 'agy', rotulo: 'Antigravity · Gemini' },
]
const maiuscula = (t: string | null) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : null)

/**
 * "Quem responde" (desenho 9 A): os modelos das contas ligadas (Claude primeiro, Sonnet marcado) e, para Codex e
 * Antigravity sem conta, um cartão desligado ("Conta desligada"). Todo cartão ligado passa em
 * `lerModeloDoEspecialista` com as mesmas contas.
 */
export function modelosDaFolha(contas: readonly ContaLigada[]): {
  opcoes: ModeloNaFolha[]
  padrao: string | null
} {
  const grupos = opcoesDeModelo(contas)
  const claude = (grupos.find((g) => g.executor === 'claude')?.opcoes ?? [])
    .map((o) => ({
      valor: o.valor,
      rotulo: `Claude · ${o.rotulo}`,
      nota: NOTA_DO_CLAUDE[o.valor.slice('claude:'.length)] ?? maiuscula(o.nota),
      ligado: true,
    }))
    .sort(
      (a, b) =>
        Number(b.valor === MODELO_PADRAO_DO_ESPECIALISTA) -
        Number(a.valor === MODELO_PADRAO_DO_ESPECIALISTA),
    )
  const outros = DESLIGADOS.flatMap(({ executor, rotulo }) => {
    const g = grupos.find((x) => x.executor === executor)
    if (!g || g.opcoes.length === 0) {
      return [{ valor: executor, rotulo, nota: 'Conta desligada', ligado: false }]
    }
    return g.opcoes.map((o) => ({
      valor: o.valor,
      rotulo: `${g.rotulo} · ${o.rotulo}`,
      nota: maiuscula(o.nota),
      ligado: true,
    }))
  })
  const opcoes = [...claude, ...outros]
  const ligados = opcoes.filter((o) => o.ligado)
  const padrao =
    ligados.find((o) => o.valor === MODELO_PADRAO_DO_ESPECIALISTA)?.valor ??
    ligados[0]?.valor ??
    null
  return { opcoes, padrao }
}

/** A linha de origem de um registro do painel que veio de especialista ou crítico ("especialista em segurança"). */
export function origemNoPainel(origem: Record<string, unknown>): string | null {
  const papel = origem.especialista
  if (!ehPapel(papel)) return null
  const r = ROTULO_DO_PAPEL[papel]
  return r.charAt(0).toLowerCase() + r.slice(1)
}

/**
 * A vez do especialista na ideia: depois do `desenhar` e antes do `conversar` (decisão 3). Mesma forma de
 * `vezDoDesenho`: falha recente espera o recuo; depois de 3 falhas seguidas o pedido já foi dado por falho.
 */
export function vezDoEspecialista(
  f: {
    ideiaExplorando: boolean
    turnoEmCurso: boolean
    pedidoAberto: { id: string; criadoEm: Date } | null
    ultimoTurno: FotoDaIdeia['ultimoTurno']
    falhasSeguidas: number
  },
  agora: Date,
): { tipo: 'especialista'; pedidoId: string } | null {
  if (!f.ideiaExplorando || f.turnoEmCurso || f.pedidoAberto === null) return null
  if (f.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) return null
  const t = f.ultimoTurno
  if (t?.falhou && t.tentarDepoisDe !== null && t.tentarDepoisDe > agora) return null
  return { tipo: 'especialista', pedidoId: f.pedidoAberto.id }
}

const SEGREDO_OMITIDO = '[segredo omitido]'
/** Bloco PEM (até o fim, ou até o fim do texto quando cortado). */
const PEM = /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g
/** Prefixos de chave conhecidos (OpenAI/Anthropic, GitHub, Doppler, Fireworks e afins). */
const COM_PREFIXO = /\b(?:sk-|ghp_|gho_|ghs_|ghu_|github_pat_|dpk_|fw_|fd_)[A-Za-z0-9_-]{8,}/g
/** Sequência longa sem espaço nem barra, com letra e número: tem cara de token. */
const LONGO = /[A-Za-z0-9_+-]{32,}={0,2}/g
/** Ids do Flow (uuid) aparecem em refs e pedidos: não são segredo. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A auditoria (E17) cita arquivo e linha, nunca o valor de um segredo; se o agente copiar um mesmo assim, o Flow
 * mascara antes de gravar (mensagem e propostas ficam na conversa, que outros leem).
 */
export function mascararSegredos(texto: string): string {
  return texto
    .replace(PEM, SEGREDO_OMITIDO)
    .replace(COM_PREFIXO, SEGREDO_OMITIDO)
    .replace(LONGO, (s) =>
      /\d/.test(s) && /[A-Za-z]/.test(s) && !UUID.test(s) ? SEGREDO_OMITIDO : s,
    )
}

/**
 * Campos que são ids, refs, caminhos ou o HTML de uma tela (conferidos pelo Flow), nunca texto livre: não se mascaram.
 * O HTML de tela fica de fora porque imagem `data:` em base64 tem cara de token.
 */
const SEM_MASCARA = new Set([
  'ref',
  'refs',
  'projetoId',
  'caminhos',
  'ferramenta',
  'nome',
  'html',
  'arquivo',
])

/**
 * Cada texto livre de uma resposta do Estúdio, mascarado (`mascararSegredos`); a forma não muda. Vale para toda
 * resposta (conversa, especialista, consolidar, crítico e desenhar; revisão do #384): o agente pode ler um segredo
 * no código do projeto e copiá-lo; a conversa e o plano são lidos por outros.
 */
export function mascararTextos(v: unknown): unknown {
  if (typeof v === 'string') return mascararSegredos(v)
  if (Array.isArray(v)) return v.map(mascararTextos)
  if (typeof v === 'object' && v !== null) {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, SEM_MASCARA.has(k) ? x : mascararTextos(x)]),
    )
  }
  return v
}
