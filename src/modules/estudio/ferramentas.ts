/**
 * Catálogo das ferramentas do parceiro (D4): as mesmas do perfil `parceiro` em `fabrica/toolkit/manifesto.json`
 * (lá com hífen, aqui com sublinhado), conferido por teste. Pesquisa na web e navegador não entram aqui: são
 * um botão por ideia ("Liberar pesquisa e navegador", decisão 8 de 30/11).
 */
import type { EscopoDaIdeia, ModoDaFerramenta, NomeDaFerramenta } from './model'

export interface FerramentaDoParceiro {
  nome: NomeDaFerramenta
  rotulo: string
  ajuda: string
  modoPadrao: ModoDaFerramenta
  /** Aparece em "Como vamos trabalhar" (Auto/Manual/Não). `ler_projeto` liga pelo escopo. */
  naConfiguracao: boolean
}

export const FERRAMENTAS_DO_PARCEIRO: readonly FerramentaDoParceiro[] = [
  {
    nome: 'conhecimento',
    rotulo: 'Base de conhecimento',
    ajuda: 'Regras e reuniões do cliente',
    modoPadrao: 'auto',
    naConfiguracao: true,
  },
  {
    nome: 'demandas_parecidas',
    rotulo: 'Demandas parecidas',
    ajuda: '"Já existe algo assim?"',
    modoPadrao: 'auto',
    naConfiguracao: true,
  },
  {
    nome: 'ler_projeto',
    rotulo: 'Ler o projeto',
    ajuda: 'Código, só leitura',
    modoPadrao: 'auto',
    naConfiguracao: false,
  },
  {
    // E9: o agente escreve telas e diagramas em saida/ (Archify, quando instalado); o worker lê com limite
    nome: 'diagramas_e_telas',
    rotulo: 'Diagramas e Canvas',
    ajuda: 'Archify, telas e protótipos',
    modoPadrao: 'auto',
    naConfiguracao: true,
  },
]

export const MODOS_DA_FERRAMENTA = [
  'auto',
  'manual',
  'nao',
] as const satisfies readonly ModoDaFerramenta[]

export const ehModoDaFerramenta = (v: unknown): v is ModoDaFerramenta =>
  (MODOS_DA_FERRAMENTA as readonly unknown[]).includes(v)

export const ehFerramentaDaConfiguracao = (v: string): v is NomeDaFerramenta =>
  FERRAMENTAS_DO_PARCEIRO.some((f) => f.naConfiguracao && f.nome === v)

/** O que está guardado na ideia (JSON), completado com o padrão de cada ferramenta. */
export function modosDasFerramentas(v: unknown): Record<NomeDaFerramenta, ModoDaFerramenta> {
  const guardado =
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const modos = {} as Record<NomeDaFerramenta, ModoDaFerramenta>
  for (const f of FERRAMENTAS_DO_PARCEIRO) {
    const m = guardado[f.nome]
    modos[f.nome] = ehModoDaFerramenta(m) ? m : f.modoPadrao
  }
  return modos
}

/**
 * Ferramentas que o parceiro pode usar neste turno: `auto` sempre, `manual` só quando a mensagem do dono
 * veio do chip da ferramenta, `nao` nunca. `ler_projeto` exige um projeto marcado no escopo.
 */
export function ferramentasLiberadas(
  i: { ferramentas: Record<NomeDaFerramenta, ModoDaFerramenta>; escopo: EscopoDaIdeia },
  pedidasPeloDono: readonly NomeDaFerramenta[],
): NomeDaFerramenta[] {
  return FERRAMENTAS_DO_PARCEIRO.filter((f) => {
    if (f.nome === 'ler_projeto' && i.escopo.projetos.length === 0) return false
    const modo = i.ferramentas[f.nome]
    return modo === 'auto' || (modo === 'manual' && pedidasPeloDono.includes(f.nome))
  }).map((f) => f.nome)
}
