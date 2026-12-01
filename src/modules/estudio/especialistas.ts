/**
 * Especialistas do Estúdio (P2, E12): papéis, rótulos, modelo padrão e a vez do turno `especialista`. Regras puras,
 * sem banco. O especialista só sugere (as propostas entram como propostas); responde com o modelo escolhido, nunca
 * trocado em silêncio: sem conta que sirva, o pedido espera.
 */
import { lerModeloEscolhido, rotuloDoModeloEscolhido } from '@/modules/fabrica-operacao/contas'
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

/** O outro modelo Claude do parceiro; parceiro fora do Claude → 'claude:sonnet'. */
export function modeloDoCritico(parceiro: string): string {
  if (parceiro === 'claude:sonnet') return 'claude:opus'
  return 'claude:sonnet'
}

/**
 * O crítico do plano mestre (E15a): o outro modelo Claude de quem **planejou** a revisão (`modeloPlanejador`, curto
 * como `opus` ou `claude:opus`); sem ele, o do parceiro. Nunca o mesmo modelo do planejador.
 */
export function modeloDoCriticoDoPlano(parceiro: string, planejador: string | null): string {
  if (planejador === null || planejador.trim() === '') return modeloDoCritico(parceiro)
  return modeloDoCritico(planejador.includes(':') ? planejador : `claude:${planejador}`)
}

/** Valor da folha → escolha; só executor 'claude' no P2 (os outros: null, "Chega no E22"). */
export function lerModeloDoEspecialista(
  valor: string,
  contas: readonly ContaLigada[],
): Escolha | null {
  if (!valor.startsWith('claude:')) return null
  return lerModeloEscolhido(valor, contas)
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
    const valor = e.modelo.includes(':') ? e.modelo : `claude:${e.modelo}`
    partes.push((rotuloDoModeloEscolhido(valor) ?? e.modelo).replace(' · ', ' '))
  }
  if (e.papel !== 'segunda_opiniao' && e.papel !== 'critico') partes.push('segunda opinião')
  if (e.contaTrocada) partes.push('outra conta')
  return partes.join(' · ')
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
