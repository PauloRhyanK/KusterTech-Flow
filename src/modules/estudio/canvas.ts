/**
 * Regras puras do Canvas (P1): estados das versões, mapa das telas, navegação do protótipo, link do elemento do
 * Doop e o plano da sincronia. Sem DOM e sem banco: o HTML é lido por expressões sobre atributos.
 */
import type { TomDeEstado } from '@/lib/ui/badge-de-estado'

export const ESTADOS_DA_VERSAO = [
  'proposta',
  'aprovada',
  'substituida',
  'recusada',
  'antiga',
] as const
export const AUTORES_DA_VERSAO = ['parceiro', 'dono_no_doop', 'conversa', 'importada'] as const
export type EstadoDaVersao = (typeof ESTADOS_DA_VERSAO)[number]
export type AutorDaVersao = (typeof AUTORES_DA_VERSAO)[number]
export const TAMANHOS_DE_TELA = {
  computador: { largura: 1440, altura: 900 },
  celular: { largura: 390, altura: 844 },
} as const
/** O mesmo `LIMITE_DO_DESENHO` de `fabrica-operacao/service.ts` (igualdade conferida na integração). */
export const LIMITE_DO_HTML_DA_TELA = 250_000

const SEM_JORNADA = 'Sem jornada'

/** Selo da tela no mapa (bolinha do protótipo). */
export function situacaoDaTela(versoes: readonly { numero: number; estado: EstadoDaVersao }[]): {
  bola: 'ok' | 'warn' | 'neutra'
  rotulo: string
  atual: number | null
  aprovada: number | null
} {
  const validas = versoes.filter((v) => v.estado !== 'recusada')
  if (validas.length === 0)
    return { bola: 'neutra', rotulo: 'Rascunho', atual: null, aprovada: null }
  const atual = Math.max(...validas.map((v) => v.numero))
  const aprovada = versoes.find((v) => v.estado === 'aprovada')?.numero ?? null
  if (aprovada !== null && aprovada === atual) {
    return { bola: 'ok', rotulo: `Aprovada v${aprovada}`, atual, aprovada }
  }
  return { bola: 'warn', rotulo: `v${atual} em revisão`, atual, aprovada }
}

export function rotuloDaVersao(estado: EstadoDaVersao): { texto: string; tom: TomDeEstado } {
  switch (estado) {
    case 'proposta':
      return { texto: 'Revisar', tom: 'atencao' }
    case 'aprovada':
      return { texto: 'Aprovada', tom: 'sucesso' }
    case 'recusada':
      return { texto: 'Recusada', tom: 'neutro' }
    case 'substituida':
    case 'antiga':
      return { texto: 'Antiga', tom: 'neutro' }
  }
}

export interface TelaNoMapa {
  id: string
  nome: string
  trilha: string
  ordem: number
}

/** Trilhas na ordem da menor `ordem`; trilha vazia vira "Sem jornada", sempre por último; n = 1..N no canvas. */
export function mapaDoCanvas(
  telas: readonly TelaNoMapa[],
): { trilha: string; telas: (TelaNoMapa & { n: number })[] }[] {
  const grupos = new Map<string, TelaNoMapa[]>()
  for (const t of [...telas].sort((a, b) => a.ordem - b.ordem)) {
    const chave = t.trilha.trim() === '' ? '' : t.trilha
    grupos.set(chave, [...(grupos.get(chave) ?? []), t])
  }
  const ordenados = [...grupos.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : 0))
  let n = 0
  return ordenados.map(([trilha, ts]) => ({
    trilha: trilha === '' ? SEM_JORNADA : trilha,
    telas: ts.map((t) => ({ ...t, n: ++n })),
  }))
}

/** Trechos de `<script>…</script>` e de comentário ficam como estão; o resto é reescrito por `f`. */
function foraDeScriptEComentario(html: string, f: (trecho: string) => string): string {
  const protegido = /<script\b[\s\S]*?<\/script\s*>|<!--[\s\S]*?-->/gi
  let saida = ''
  let desde = 0
  for (const m of html.matchAll(protegido)) {
    saida += f(html.slice(desde, m.index)) + m[0]
    desde = m.index + m[0].length
  }
  return saida + f(html.slice(desde))
}

function tagsDe(trecho: string, f: (tag: string) => string): string {
  return trecho.replace(/<[A-Za-z][^>]*>/g, f)
}

const ATRIBUTO_DATA_IR = /\sdata-ir\s*=\s*(?:"([^"]*)"|'([^']*)')/
const ATRIBUTO_ACAO = /\sdata-doop-action\s*=\s*(?:"([^"]*)"|'([^']*)')/

/** Troca data-ir="<telaId>" por data-doop-on/data-doop-action quando a tela-alvo tem externoId (decisão 8). */
export function normalizarNavegacao(html: string, externoDe: ReadonlyMap<string, string>): string {
  return foraDeScriptEComentario(html, (trecho) =>
    tagsDe(trecho, (tag) => {
      const m = ATRIBUTO_DATA_IR.exec(tag)
      if (!m) return tag
      const frame = externoDe.get(m[1] ?? m[2] ?? '')
      if (!frame || !/^[A-Za-z0-9_:-]+$/.test(frame)) return tag
      return tag.replace(m[0], ` data-doop-on="click" data-doop-action="navigate:${frame}"`)
    }),
  )
}

/** Alvos de navegação do HTML (data-ir e navigate:<frame>), para o modo navegar. */
export function alvosDeNavegacao(html: string): { telaId?: string; frameId?: string }[] {
  const alvos: { telaId?: string; frameId?: string }[] = []
  foraDeScriptEComentario(html, (trecho) =>
    tagsDe(trecho, (tag) => {
      const ir = ATRIBUTO_DATA_IR.exec(tag)
      if (ir) alvos.push({ telaId: ir[1] ?? ir[2] ?? '' })
      const acao = ATRIBUTO_ACAO.exec(tag)
      const valor = acao ? (acao[1] ?? acao[2] ?? '') : ''
      if (valor.startsWith('navigate:')) alvos.push({ frameId: valor.slice('navigate:'.length) })
      return tag
    }),
  )
  return alvos.filter((a) => (a.telaId ?? a.frameId ?? '') !== '')
}

const ID_DO_DOOP = /^[A-Za-z0-9_-]+$/

/** Link do elemento do Doop: /c/<canvas>?frame=<frame>&element=<id>, só da origem do DOOP_URL_PUBLICA. */
export function lerLinkDoElemento(
  link: string,
  origemDoDoop: string,
): { canvas: string; frame: string; elemento: string } | null {
  let url: URL
  let origem: string
  try {
    url = new URL(link.trim())
    origem = new URL(origemDoDoop).origin
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.origin !== origem) return null
  const caminho = /^\/c\/([^/]+)\/?$/.exec(url.pathname)
  const canvas = caminho?.[1] ?? ''
  const frame = url.searchParams.get('frame') ?? ''
  const elemento = url.searchParams.get('element') ?? ''
  if (![canvas, frame, elemento].every((v) => ID_DO_DOOP.test(v))) return null
  return { canvas, frame, elemento }
}
