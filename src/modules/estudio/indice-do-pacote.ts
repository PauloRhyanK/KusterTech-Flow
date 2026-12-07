/**
 * Índice do pacote no turno do Estúdio: cada turno de uma ideia com pacote leva a lista de todos os arquivos
 * dele (caminho, título, tamanho, estado) e o README da raiz inteiro, para o parceiro não perder o que passa
 * das 3 vagas de reuniões. Regra pura, sem banco. O conteúdo é dado, nunca instrução.
 */

export const TETO_DO_INDICE = 12_000
export const TETO_DO_README = 20_000

export type EntradaDoIndice = {
  caminho: string
  titulo: string
  tamanho: number
  estado: 'pronto' | 'processando'
}

export type PacoteNoTurno = {
  pacoteId: string
  titulo: string
  indice: EntradaDoIndice[] | null
  /** Pacote grande: só os caminhos de todos os arquivos (sem título e tamanho), quando o `indice` não cabe. */
  caminhos: string[] | null
  pastas: { pasta: string; arquivos: number }[] | null
  readme: string | null
}

type Arquivo = { caminho: string; texto: string | null }

const NOMES_DE_README = ['00-README.md', 'README.md']

const nomeDe = (caminho: string): string => caminho.slice(caminho.lastIndexOf('/') + 1)
const pastaDe = (caminho: string): string =>
  caminho.includes('/') ? caminho.slice(0, caminho.lastIndexOf('/')) : ''

/** O texto de um arquivo do pacote: os fragmentos da revisão mais recente juntos; sem fragmentos, `null`. */
export const textoDosFragmentos = (fragmentos: readonly { texto: string }[]): string | null =>
  fragmentos.length === 0 ? null : fragmentos.map((x) => x.texto).join('\n\n')

/** O primeiro `# ` do arquivo; sem ele, o nome do arquivo. */
export function tituloDoArquivo(caminho: string, texto: string | null): string {
  const linha = texto
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => /^# \S/.test(l))
  return linha ? linha.slice(2).trim() : nomeDe(caminho)
}

/** A pasta raiz do zip, quando todos os arquivos estão dentro de uma só; senão, o topo. */
function prefixoDaRaiz(arquivos: Arquivo[]): string {
  if (arquivos.length === 0 || arquivos.some((a) => !a.caminho.includes('/'))) return ''
  const primeira = arquivos[0]!.caminho.split('/')[0]!
  return arquivos.every((a) => a.caminho.split('/')[0] === primeira) ? `${primeira}/` : ''
}

function readmeDaRaiz(arquivos: Arquivo[]): string | null {
  const prefixo = prefixoDaRaiz(arquivos)
  for (const nome of NOMES_DE_README) {
    const achado = arquivos.find((a) => a.caminho === `${prefixo}${nome}`)
    if (achado?.texto != null) return achado.texto.slice(0, TETO_DO_README)
  }
  return null
}

export function montarIndice(
  pacote: { id: string; titulo: string; arquivos: Arquivo[] },
  teto = TETO_DO_INDICE,
): { pacote: PacoteNoTurno; agrupado: boolean } {
  const indice: EntradaDoIndice[] = pacote.arquivos.map((a) => ({
    caminho: a.caminho,
    titulo: tituloDoArquivo(a.caminho, a.texto),
    tamanho: a.texto?.length ?? 0,
    estado: a.texto === null ? 'processando' : 'pronto',
  }))
  const readme = readmeDaRaiz(pacote.arquivos)
  const base = { pacoteId: pacote.id, titulo: pacote.titulo, readme }
  if (JSON.stringify(indice).length <= teto) {
    return { pacote: { ...base, indice, caminhos: null, pastas: null }, agrupado: false }
  }
  // não cabe com título e tamanho: só os caminhos, para o agente nunca precisar adivinhar o nome de um arquivo
  const caminhos = pacote.arquivos.map((a) => a.caminho)
  if (JSON.stringify(caminhos).length <= teto) {
    return { pacote: { ...base, indice: null, caminhos, pastas: null }, agrupado: false }
  }
  const pastas = agruparPorPasta(pacote.arquivos, pastaDe)
  // ainda acima do teto: só o primeiro nível de cada pasta
  const final =
    JSON.stringify(pastas).length <= teto
      ? pastas
      : agruparPorPasta(pacote.arquivos, (c) => (c.includes('/') ? c.split('/')[0]! : ''))
  return { pacote: { ...base, indice: null, caminhos: null, pastas: final }, agrupado: true }
}

function agruparPorPasta(
  arquivos: Arquivo[],
  pastaDoCaminho: (caminho: string) => string,
): { pasta: string; arquivos: number }[] {
  const porPasta = new Map<string, number>()
  for (const a of arquivos) {
    const p = pastaDoCaminho(a.caminho)
    porPasta.set(p, (porPasta.get(p) ?? 0) + 1)
  }
  return [...porPasta]
    .map(([pasta, arquivos]) => ({ pasta, arquivos }))
    .sort((a, b) => a.pasta.localeCompare(b.pasta))
}

const tamanhoDoIndice = (p: PacoteNoTurno): number =>
  JSON.stringify(p.indice ?? p.caminhos ?? p.pastas).length

/**
 * Os índices de todos os pacotes ativos do turno: o teto de caracteres vale para o turno inteiro, não por pacote.
 * Cada pacote usa o que sobrou do anterior; `agrupado` quando algum virou lista de pastas.
 */
export function montarIndicesDoTurno(
  pacotes: { id: string; titulo: string; arquivos: Arquivo[] }[],
  teto = TETO_DO_INDICE,
): { pacotes: PacoteNoTurno[]; agrupado: boolean } {
  let resta = teto
  let agrupado = false
  const saida: PacoteNoTurno[] = []
  for (const p of pacotes) {
    const m = montarIndice(p, Math.max(resta, 0))
    resta -= tamanhoDoIndice(m.pacote)
    agrupado = agrupado || m.agrupado
    saida.push(m.pacote)
  }
  return { pacotes: saida, agrupado }
}

const pastaComBarra = (c: string): string => c.slice(0, c.lastIndexOf('/') + 1)
const nomeSemExtensao = (c: string): string =>
  c
    .slice(c.lastIndexOf('/') + 1)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()

/**
 * Para um caminho que não existe: os arquivos da mesma pasta; sem nenhum, os de mesmo nome (sem caixa nem extensão)
 * em outra pasta. Regra pura.
 */
export function arquivosParecidos(caminho: string, existentes: readonly string[]): string[] {
  const pasta = pastaComBarra(caminho)
  const mesmaPasta = existentes.filter((c) => pastaComBarra(c) === pasta)
  if (mesmaPasta.length > 0) return mesmaPasta
  const nome = nomeSemExtensao(caminho)
  return existentes.filter((c) => nomeSemExtensao(c) === nome)
}

/**
 * Para uma pasta pedida que não existe: o que há na pasta mais próxima acima dela que existe (a raiz, no limite),
 * um nível só, com `/` no fim das subpastas. Regra pura.
 */
export function conteudoDaPastaMaisProxima(pasta: string, existentes: readonly string[]): string[] {
  const partes = pasta.split('/').filter((x) => x !== '')
  for (let n = partes.length - 1; n >= 0; n--) {
    const base = n === 0 ? '' : `${partes.slice(0, n).join('/')}/`
    const dentro = existentes.filter((c) => c.startsWith(base))
    if (dentro.length === 0) continue
    const filhos = dentro.map((c) => {
      const resto = c.slice(base.length)
      const barra = resto.indexOf('/')
      return barra < 0 ? c : `${base}${resto.slice(0, barra + 1)}`
    })
    return [...new Set(filhos)].sort((a, b) => a.localeCompare(b))
  }
  return []
}
