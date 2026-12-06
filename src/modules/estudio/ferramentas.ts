/**
 * Catálogo das ferramentas do Estúdio (D4): as mesmas dos perfis `parceiro` e `especialista` em
 * `fabrica/toolkit/manifesto.json` (lá com hífen, aqui com sublinhado), conferido por teste. Ferramenta nova =
 * uma linha no manifesto + uma aqui + o adaptador no worker; "Como vamos trabalhar" lê este catálogo.
 * Pesquisa na web e navegador ficam em `FERRAMENTAS_DO_BOTAO`: não têm modo, são um botão por ideia ("Liberar
 * pesquisa e navegador", decisão 8 de 30/11).
 */
import type { EscopoDaIdeia, ModoDaFerramenta, NomeDaFerramenta } from './model'

export interface FerramentaDoParceiro {
  nome: NomeDaFerramenta
  rotulo: string
  ajuda: string
  modoPadrao: ModoDaFerramenta
  /** Aparece em "Como vamos trabalhar" (Auto/Manual/Não). `ler_projeto` liga pelo escopo. */
  naConfiguracao: boolean
  /** Os perfis do manifesto: `parceiro` usa no turno; só `especialista` liga um papel de especialista. */
  perfis: readonly PerfilDaFerramenta[]
  /** Os modos que o dono pode escolher; sem ele, os três. */
  modos?: readonly ModoDaFerramenta[]
}

export type PerfilDaFerramenta = 'parceiro' | 'especialista'

/** Pesquisa e navegador: só depois do botão "Liberar pesquisa e navegador" da ideia (chips da tela 3, E17). */
export const FERRAMENTAS_DO_BOTAO = [
  { nome: 'pesquisa_web', rotulo: 'Pesquisar na web', perfis: ['parceiro', 'especialista'] },
  { nome: 'navegador', rotulo: 'Abrir site', perfis: ['parceiro', 'especialista'] },
] as const satisfies readonly {
  nome: string
  rotulo: string
  perfis: readonly PerfilDaFerramenta[]
}[]

export const FERRAMENTAS_DO_PARCEIRO: readonly FerramentaDoParceiro[] = [
  {
    nome: 'conhecimento',
    rotulo: 'Base de conhecimento',
    ajuda: 'Regras e reuniões do cliente',
    modoPadrao: 'auto',
    naConfiguracao: true,
    perfis: ['parceiro', 'especialista'],
  },
  {
    nome: 'demandas_parecidas',
    rotulo: 'Demandas parecidas',
    ajuda: '"Já existe algo assim?"',
    modoPadrao: 'auto',
    naConfiguracao: true,
    perfis: ['parceiro', 'especialista'],
  },
  {
    nome: 'ler_projeto',
    rotulo: 'Ler o projeto',
    ajuda: 'Código, só leitura',
    modoPadrao: 'auto',
    naConfiguracao: false,
    perfis: ['parceiro', 'especialista'],
  },
  {
    // pacote de especificação anexado: o Flow lê o arquivo; só entra no turno com pacote ativo (`temPacote`)
    nome: 'ler_material',
    rotulo: 'Ler o material',
    ajuda: 'Arquivos do pacote anexado',
    modoPadrao: 'auto',
    naConfiguracao: false,
    perfis: ['parceiro', 'especialista'],
  },
  {
    // E9: o agente escreve telas e diagramas em saida/ (Archify, quando instalado); o worker lê com limite
    nome: 'diagramas_e_telas',
    rotulo: 'Diagramas e Canvas',
    ajuda: 'Archify, telas e protótipos',
    modoPadrao: 'auto',
    naConfiguracao: true,
    perfis: ['parceiro'],
  },
  {
    // E17: o especialista "Auditoria de segurança" lê a cópia só leitura do projeto; nunca sozinha (sem `auto`)
    nome: 'auditoria_seguranca',
    rotulo: 'Auditoria de segurança',
    ajuda: 'Revisão do código do projeto',
    modoPadrao: 'manual',
    naConfiguracao: true,
    perfis: ['especialista'],
    modos: ['manual', 'nao'],
  },
]

export const MODOS_DA_FERRAMENTA = [
  'auto',
  'manual',
  'nao',
] as const satisfies readonly ModoDaFerramenta[]

export const ehModoDaFerramenta = (v: unknown): v is ModoDaFerramenta =>
  (MODOS_DA_FERRAMENTA as readonly unknown[]).includes(v)

/** O modo vale para a ferramenta (a auditoria não aceita `auto`). */
export function modoAceito(nome: NomeDaFerramenta, modo: ModoDaFerramenta): boolean {
  const f = FERRAMENTAS_DO_PARCEIRO.find((x) => x.nome === nome)
  return f !== undefined && (f.modos ?? MODOS_DA_FERRAMENTA).includes(modo)
}

export const ehFerramentaDaConfiguracao = (v: string): v is NomeDaFerramenta =>
  FERRAMENTAS_DO_PARCEIRO.some((f) => f.naConfiguracao && f.nome === v)

/** O que está guardado na ideia (JSON), completado com o padrão de cada ferramenta. */
export function modosDasFerramentas(v: unknown): Record<NomeDaFerramenta, ModoDaFerramenta> {
  const guardado =
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const modos = {} as Record<NomeDaFerramenta, ModoDaFerramenta>
  for (const f of FERRAMENTAS_DO_PARCEIRO) {
    const m = guardado[f.nome]
    modos[f.nome] = ehModoDaFerramenta(m) && modoAceito(f.nome, m) ? m : f.modoPadrao
  }
  return modos
}

/**
 * Ferramentas que o parceiro pode usar neste turno: `auto` sempre, `manual` só quando a mensagem do dono
 * veio do chip da ferramenta, `nao` nunca. `ler_projeto` exige um projeto marcado no escopo e `ler_material`, um pacote ativo. Só as do perfil
 * `parceiro` (a auditoria é um especialista, nunca uma ferramenta do turno).
 */
export function ferramentasLiberadas(
  i: {
    ferramentas: Record<NomeDaFerramenta, ModoDaFerramenta>
    escopo: EscopoDaIdeia
    /** A ideia tem pacote de especificação ativo (`ler_material`). */
    temPacote?: boolean
  },
  pedidasPeloDono: readonly NomeDaFerramenta[],
): NomeDaFerramenta[] {
  return FERRAMENTAS_DO_PARCEIRO.filter((f) => {
    if (!f.perfis.includes('parceiro')) return false
    if (f.nome === 'ler_projeto' && i.escopo.projetos.length === 0) return false
    if (f.nome === 'ler_material' && i.temPacote !== true) return false
    const modo = i.ferramentas[f.nome]
    return modo === 'auto' || (modo === 'manual' && pedidasPeloDono.includes(f.nome))
  }).map((f) => f.nome)
}

// ---------------------------------------------------------------- medida (E21)

/** Teto do tempo de uma chamada (10 min): número do worker é de fora; acima disso é cortado. */
export const MAX_MS_DA_FERRAMENTA = 10 * 60_000
/** Usos de cada ferramenta do CLI por turno (o mesmo `MAX_USOS_POR_FERRAMENTA` do adaptador do worker). */
export const MAX_USOS_DO_CLI = 50
const MAX_NOMES_DO_CLI = 20

/** As ferramentas do navegador que o worker libera (`NAVEGADOR_PERMITIDO` de `estudio.py`, conferido por teste). */
export const NAVEGADOR_DO_CLI = [
  'browser_navigate',
  'browser_navigate_back',
  'browser_snapshot',
  'browser_click',
  'browser_hover',
  'browser_type',
  'browser_press_key',
  'browser_select_option',
  'browser_take_screenshot',
  'browser_wait_for',
  'browser_tabs',
  'browser_resize',
  'browser_close',
] as const

const DA_WEB = ['WebSearch', 'WebFetch']
const DO_NAVEGADOR = /^mcp__[A-Za-z0-9-]{1,40}__([a-z_]{1,40})$/

function nomeDoCliConhecido(nome: string): boolean {
  if (DA_WEB.includes(nome)) return true
  const m = DO_NAVEGADOR.exec(nome)
  return m !== null && (NAVEGADOR_DO_CLI as readonly string[]).includes(m[1]!)
}

/** Tempo medido de uma chamada: inteiro de 0 ao teto; negativo, NaN ou fora de número = sem medida (`null`). */
export function msDaFerramenta(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null
  return Math.min(Math.round(v), MAX_MS_DA_FERRAMENTA)
}

/**
 * Uso das ferramentas do CLI que o worker contou no turno (E21): só nomes conhecidos (web e navegador liberado),
 * contagem inteira de 1 a 50 (acima, cortada), até 20 nomes. O resto é descartado sem derrubar o turno.
 */
export function lerFerramentasDoCli(v: unknown): Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  const lido: Record<string, number> = {}
  for (const [nome, n] of Object.entries(v)) {
    if (Object.keys(lido).length >= MAX_NOMES_DO_CLI) break
    if (!nomeDoCliConhecido(nome)) continue
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) continue
    lido[nome] = Math.min(n, MAX_USOS_DO_CLI)
  }
  return lido
}
