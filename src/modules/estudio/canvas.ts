/**
 * Regras puras do Canvas (P1): estados das versões, mapa das telas, navegação do protótipo, link do elemento do
 * Doop e o plano da sincronia. Sem DOM e sem banco: o HTML é lido por expressões sobre atributos.
 */
import { z } from 'zod'
import type { TomDeEstado } from '@/lib/ui/badge-de-estado'
import type { FrameNoDoop } from './doop'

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
export const MAX_NOME_DA_TELA = 120
export const MAX_TRILHA = 60

const SEM_JORNADA = 'Sem jornada'

/** Selo da tela no mapa (bolinha do protótipo). */
export function situacaoDaTela(versoes: readonly { numero: number; estado: EstadoDaVersao }[]): {
  bola: 'ok' | 'warn' | 'neutra'
  rotulo: string
  atual: number | null
  aprovada: number | null
} {
  // a vigente (decisão 14): uma `antiga` mais nova (feita sobre versão desatualizada) não é a atual
  const vigente = versaoVigente([...versoes].sort((a, b) => b.numero - a.numero))
  if (vigente === null) return { bola: 'neutra', rotulo: 'Rascunho', atual: null, aprovada: null }
  const atual = vigente.numero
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

/**
 * O HTML como dá para comparar com o que o Doop devolve: sem os `data-doop-id` que ele carimba, sem o
 * `<link data-doop-webfonts>` que ele injeta e sem diferença de espaços.
 */
export function htmlComparavel(html: string): string {
  return html
    .replace(/<link\b[^>]*\bdata-doop-webfonts\b[^>]*>/gi, '')
    .replace(/\sdata-doop-id\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><')
    .trim()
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

export interface TelaParaSincronia {
  id: string
  nome: string
  trilha: string
  largura: number
  altura: number
  externoId: string | null
  versaoExterna: string | null
  removidaNoDoop: boolean
  /** A versão vigente (`versaoVigente`: a proposta ou a aprovada mais nova), e a aprovada. */
  atual: { id: string; numero: number; versaoExterna: string | null } | null
  aprovada: { id: string; versaoExterna: string | null } | null
}

export type AcaoDaSincronia =
  | { tipo: 'criar_canvas' }
  | { tipo: 'criar_frame'; telaId: string }
  /** Frame vazio órfão (o POST criou, a resposta não chegou ao Flow) com o nome de uma tela sem frame. */
  | { tipo: 'vincular_frame'; telaId: string; frame: FrameNoDoop }
  | { tipo: 'trazer_tela_nova'; frame: FrameNoDoop }
  | { tipo: 'trazer_edicao'; telaId: string; frameId: string }
  | { tipo: 'enviar_versao'; telaId: string; versaoId: string; seVersao: string | null }
  | {
      tipo: 'espelhar_aprovacao'
      telaId: string
      frameId: string
      estado: 'ready_for_dev' | 'draft'
    }
  | { tipo: 'marcar_removida'; telaId: string }

const ORDEM_DAS_ACOES: Record<AcaoDaSincronia['tipo'], number> = {
  criar_canvas: 0,
  vincular_frame: 1,
  criar_frame: 1,
  trazer_tela_nova: 2,
  trazer_edicao: 2,
  enviar_versao: 3,
  espelhar_aprovacao: 4,
  marcar_removida: 5,
}

/**
 * O que a sincronia faz neste ciclo (decisão 7). O Flow manda: a aprovação do Doop é só espelho, e nenhuma
 * aprovação vem de lá. Uma tela recebe no máximo uma ação que muda a versão do frame por ciclo.
 */
export function planoDaSincronia(e: {
  canvas: { externoId: string | null }
  telas: readonly TelaParaSincronia[]
  /** null: o canvas ainda não existe no Doop. */
  doop: { frames: readonly FrameNoDoop[] } | null
}): AcaoDaSincronia[] {
  if (e.canvas.externoId === null) return [{ tipo: 'criar_canvas' }]
  if (e.doop === null) return []
  const frames = new Map(e.doop.frames.map((f) => [f.id, f]))
  const conhecidos = new Set(e.telas.flatMap((t) => (t.externoId ? [t.externoId] : [])))
  const acoes: AcaoDaSincronia[] = []
  const vinculadas = new Set<string>()

  for (const f of e.doop.frames) {
    if (conhecidos.has(f.id)) continue
    const orfaDe = f.vazio
      ? e.telas.find(
          (t) =>
            t.externoId === null &&
            !t.removidaNoDoop &&
            !vinculadas.has(t.id) &&
            t.nome === f.nome &&
            (t.trilha === '' || t.trilha === f.pagina),
        )
      : undefined
    if (orfaDe) {
      vinculadas.add(orfaDe.id)
      acoes.push({ tipo: 'vincular_frame', telaId: orfaDe.id, frame: f })
    } else {
      acoes.push({ tipo: 'trazer_tela_nova', frame: f })
    }
  }
  for (const t of e.telas) {
    if (t.removidaNoDoop || vinculadas.has(t.id)) continue
    if (t.externoId === null) {
      acoes.push({ tipo: 'criar_frame', telaId: t.id })
      continue
    }
    const f = frames.get(t.externoId)
    if (!f) {
      acoes.push({ tipo: 'marcar_removida', telaId: t.id })
      continue
    }
    if (f.versao === null || f.versao !== t.versaoExterna) {
      acoes.push({ tipo: 'trazer_edicao', telaId: t.id, frameId: f.id })
      continue
    }
    if (t.atual && t.atual.versaoExterna !== t.versaoExterna) {
      acoes.push({
        tipo: 'enviar_versao',
        telaId: t.id,
        versaoId: t.atual.id,
        seVersao: t.versaoExterna,
      })
      continue
    }
    const aprovadaNoDoop =
      t.aprovada !== null &&
      t.atual !== null &&
      t.aprovada.id === t.atual.id &&
      t.aprovada.versaoExterna === t.versaoExterna
    const desejado = aprovadaNoDoop ? 'ready_for_dev' : 'draft'
    if (desejado !== f.aprovacao) {
      acoes.push({ tipo: 'espelhar_aprovacao', telaId: t.id, frameId: f.id, estado: desejado })
    }
  }
  return acoes
    .map((a, i) => ({ a, i }))
    .sort((x, y) => ORDEM_DAS_ACOES[x.a.tipo] - ORDEM_DAS_ACOES[y.a.tipo] || x.i - y.i)
    .map(({ a }) => a)
}

/**
 * A versão vigente de uma tela (a mais nova primeiro na lista): a mais nova `proposta` ou `aprovada`. `antiga`,
 * `substituida` e `recusada` nunca são base de outra versão (decisão 14: a versão desatualizada do parceiro não
 * passa por cima da edição do dono). Sem nenhuma vigente, a mais nova não recusada.
 */
export function versaoVigente<V extends { numero: number; estado: string }>(
  versoes: readonly V[],
): V | null {
  return (
    versoes.find((v) => v.estado === 'proposta' || v.estado === 'aprovada') ??
    versoes.find((v) => v.estado !== 'recusada') ??
    null
  )
}

// ---------------------------------------------------------------- pedido de mudança e aprovação (E8)

/** O elemento escolhido numa tela: do visualizador próprio (seleção) ou do link do elemento do Doop. */
export const elementoSchema = z.strictObject({
  doopId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,80}$/)
    .nullable(),
  seletor: z.string().min(1).max(400),
  nome: z.string().min(1).max(60),
  texto: z.string().max(120),
})
export type ElementoDaTela = z.infer<typeof elementoSchema>

/** O pedido de mudança "Pedir ao parceiro" (tela 4). */
export function podePedirMudanca(e: {
  ideiaEstado: string
  versaoBaseEhAtual: boolean
  pedidoAbertoNaTela: boolean
  texto: string
}): { ok: true } | { ok: false; motivo: string } {
  if (e.ideiaEstado !== 'explorando')
    return { ok: false, motivo: 'Comece a conversa antes de pedir.' }
  if (!e.versaoBaseEhAtual) return { ok: false, motivo: 'Há uma versão mais nova desta tela.' }
  if (e.pedidoAbertoNaTela) {
    return { ok: false, motivo: 'Já há um pedido nesta tela; espere o parceiro.' }
  }
  if (e.texto.trim() === '') return { ok: false, motivo: 'Diga o que mudar.' }
  return { ok: true }
}

/** Só o dono aprova, no Flow, e só a proposta mais nova da tela (decisão 11). */
export function podeAprovar(e: {
  estado: EstadoDaVersao
  ehAMaisNova: boolean
}): { ok: true } | { ok: false; motivo: string } {
  if (e.estado !== 'proposta') {
    return { ok: false, motivo: 'Só uma versão proposta pode ser aprovada.' }
  }
  if (!e.ehAMaisNova) return { ok: false, motivo: 'Há uma versão mais nova desta tela.' }
  return { ok: true }
}

/**
 * Os estados que mudam ao aprovar: a nova aprovada, a aprovada anterior `substituida` e as propostas anteriores
 * `antiga`. Uma aprovada por tela (o índice parcial do banco garante o mesmo).
 */
export function efeitoDaAprovacao(
  versoes: readonly { id: string; estado: EstadoDaVersao }[],
  aprovarId: string,
): { id: string; estado: EstadoDaVersao }[] {
  const mudancas: { id: string; estado: EstadoDaVersao }[] = [{ id: aprovarId, estado: 'aprovada' }]
  for (const v of versoes) {
    if (v.id === aprovarId) continue
    if (v.estado === 'aprovada') mudancas.push({ id: v.id, estado: 'substituida' })
    else if (v.estado === 'proposta') mudancas.push({ id: v.id, estado: 'antiga' })
  }
  return mudancas
}

/** "Manter a v2": a proposta é recusada e a aprovada volta a ser a atual (a sincronia a leva ao Doop). */
export function efeitoDeManter(
  versoes: readonly { id: string; numero: number; estado: EstadoDaVersao }[],
  recusarId: string,
): { id: string; estado: EstadoDaVersao }[] {
  const v = versoes.find((x) => x.id === recusarId)
  return v?.estado === 'proposta' ? [{ id: v.id, estado: 'recusada' }] : []
}

// ---------------------------------------------------------------- comparar versões (E8b)

/** Cada elemento com `data-doop-id`: a tag de abertura (sem o id) e o texto logo depois dela. */
function elementosComId(html: string): Map<string, string> {
  const mapa = new Map<string, string>()
  foraDeScriptEComentario(html, (trecho) => {
    const re = /<([A-Za-z][\w-]*)([^>]*)>([^<]*)/g
    for (const m of trecho.matchAll(re)) {
      const id = /\sdata-doop-id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(m[2] ?? '')
      const valor = id ? (id[1] ?? id[2] ?? '') : ''
      if (!ID_DO_DOOP.test(valor) || mapa.has(valor)) continue
      const attrs = (m[2] ?? '').replace(id![0], '').replace(/\s+/g, ' ').trim()
      mapa.set(valor, `${m[1]!.toLowerCase()} ${attrs}|${(m[3] ?? '').replace(/\s+/g, ' ').trim()}`)
    }
    return trecho
  })
  return mapa
}

/**
 * As diferenças entre duas versões de uma tela, pelos `data-doop-id` (tela 5: "diferenças marcadas"): os ids de
 * `b` que não existem em `a` ou cuja tag ou texto mudou. Sem ids (HTML que nunca passou pelo Doop) não há o que
 * marcar e a lista de mudanças fala sozinha. No máximo 40 ids.
 */
export function diferencasEntreVersoes(htmlA: string, htmlB: string): string[] {
  const a = elementosComId(htmlA)
  const b = elementosComId(htmlB)
  return [...b.entries()]
    .filter(([id, conteudo]) => a.get(id) !== conteudo)
    .map(([id]) => id)
    .slice(0, 40)
}

/** O alerta da tela 5 quando a tela já tinha versão aprovada; o E10 passa as demandas que usam a tela. */
export function avisoDeTelaAprovada(e: {
  aprovada: number
  proposta: number
  demandas?: readonly string[]
}): string {
  const base = `Esta tela já estava aprovada na v${e.aprovada}. A v${e.proposta} só vale depois do seu ok`
  const d = e.demandas ?? []
  if (d.length === 0) return `${base}.`
  const lista = d.length === 1 ? `a demanda ${d[0]}` : `as demandas ${d.join(', ')}`
  return `${base}, e ${lista} ${d.length === 1 ? 'usa' : 'usam'} esta tela.`
}

// ---------------------------------------------------------------- telas na demanda (E10)

/**
 * A tela `n` do mapa pode ir para a demanda? Só com uma versão aprovada e nenhuma proposta mais nova esperando
 * o dono (antiga e recusada não contam). Leva sempre a aprovada.
 */
export function telaParaADemanda(
  n: number,
  versoes: readonly { id: string; numero: number; estado: string }[],
): { ok: true; versaoId: string; numero: number } | { ok: false; motivo: string } {
  const aprovada = versoes.find((v) => v.estado === 'aprovada')
  if (!aprovada) return { ok: false, motivo: `A tela ${n} ainda não foi aprovada.` }
  if (versoes.some((v) => v.estado === 'proposta' && v.numero > aprovada.numero)) {
    return { ok: false, motivo: `A tela ${n} tem uma versão esperando você.` }
  }
  return { ok: true, versaoId: aprovada.id, numero: aprovada.numero }
}

/** Marcos em que o código ainda não começou (`null`: etapa do dono, antes do código no modelo de hoje). */
const ANTES_DO_CODIGO: readonly (string | null)[] = [null, 'recebida', 'planejada', 'desenho']

/**
 * Quem usa a versão aprovada que acabou de ser substituída (Pergunta 4, padrão): as demandas abertas que
 * ainda não começaram o código trocam sozinhas para a nova; as que já começaram só são avisadas (o dono usa
 * "Mudar a demanda"). Encerradas não entram.
 */
export function demandasAfetadas(
  versaoAprovadaAntigaId: string,
  demandas: readonly {
    id: string
    titulo: string
    telasAprovadas: readonly string[]
    marco: string | null
    encerrada: string | null
  }[],
): { trocar: { id: string; titulo: string }[]; avisar: { id: string; titulo: string }[] } {
  const usam = demandas.filter(
    (d) => d.encerrada === null && d.telasAprovadas.includes(versaoAprovadaAntigaId),
  )
  const so = (d: { id: string; titulo: string }) => ({ id: d.id, titulo: d.titulo })
  return {
    trocar: usam.filter((d) => ANTES_DO_CODIGO.includes(d.marco)).map(so),
    avisar: usam.filter((d) => !ANTES_DO_CODIGO.includes(d.marco)).map(so),
  }
}

/**
 * O nome do arquivo da tela na pasta `.fabrica-telas/` do executor e no pacote do planejador: o número dela no
 * mapa do Canvas e o nome sem acento. Só `[a-z0-9-]`: nunca sai da pasta.
 */
export function arquivoDaTelaNaDemanda(posicao: number, nome: string): string {
  const slug = nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return slug === '' ? `tela-${posicao}.html` : `tela-${posicao}-${slug}.html`
}
