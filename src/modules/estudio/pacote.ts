/**
 * Pacote de especificação do Estúdio: um zip ou vários arquivos soltos viram uma lista de arquivos aceitos e
 * a lista do que não entrou (com o motivo). Regra pura, sem banco. O conteúdo é dado, nunca instrução.
 */
import { unzipSync } from 'fflate'
import { confereAssinatura, ehTextoUtf8 } from './assinatura'

export const LIMITES_DO_PACOTE = {
  arquivos: 200,
  bytesTotais: 50 * 1024 * 1024,
  bytesPorArquivo: 10 * 1024 * 1024,
}

export type MimeDoPacote = 'text/markdown' | 'text/plain' | 'text/csv' | 'application/pdf'
export type ArquivoDoPacote = { caminho: string; mime: MimeDoPacote; bytes: Uint8Array }
export type NaoEntrou = {
  caminho: string
  motivo: 'tipo_nao_aceito' | 'caminho_invalido' | 'grande_demais'
}
export type LeituraDoPacote =
  | { ok: true; arquivos: ArquivoDoPacote[]; naoEntraram: NaoEntrou[] }
  | { ok: false; motivo: 'arquivos_demais' | 'grande_demais' | 'zip_invalido' | 'vazio' }

const MIME_POR_EXTENSAO: Record<string, MimeDoPacote> = {
  md: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  pdf: 'application/pdf',
}
const BYTES_DE_CONTROLE = /[\u0000-\u001f\u007f]/

type Entrada = { caminho: string; tamanho: number; link: boolean }
type Decisao =
  { aceitar: true; mime: MimeDoPacote } | { aceitar: false; motivo: NaoEntrou['motivo'] }

function caminhoInvalido(caminho: string): boolean {
  if (caminho === '' || BYTES_DE_CONTROLE.test(caminho)) return true
  if (caminho.startsWith('/') || caminho.includes('\\') || /^[a-z]:/i.test(caminho)) return true
  return caminho.split('/').some((p) => p === '' || p === '.' || p === '..')
}

/** `./docs/a.md` é `docs/a.md` (zips feitos com `zip -r pacote.zip ./`). */
const semPontoBarra = (caminho: string) => caminho.replace(/^(?:\.\/)+/, '')

/**
 * O tamanho declarado de uma entrada é possível para o que está comprimido? Deflate quase não expande (o guardado
 * tem o mesmo tamanho), e não comprime mais que ~1032:1. Um zip que mente no tamanho faria a descompactação gastar
 * CPU à toa (ou devolver menos que o arquivo): recusado antes de descompactar.
 */
export function tamanhoPossivel(comprimido: number, declarado: number): boolean {
  if (comprimido > declarado * 1.01 + 1024) return false
  if (declarado > 0 && comprimido === 0) return false
  return comprimido === 0 || declarado / comprimido <= 1100
}

const ehIgnorado = (caminho: string) =>
  caminho.split('/').some((p) => p === '__MACOSX' || p.startsWith('.'))

/** Decide, só pelo nome e pelo tamanho declarado, o que cada entrada vira. `undefined` = ignorada em silêncio. */
function decidir(entradas: Entrada[]): (Decisao | undefined)[] {
  const vistos = new Set<string>()
  return entradas.map((e) => {
    if (caminhoInvalido(e.caminho)) return { aceitar: false, motivo: 'caminho_invalido' }
    if (ehIgnorado(e.caminho)) return undefined
    const chave = e.caminho.toLowerCase()
    if (e.link || vistos.has(chave)) return { aceitar: false, motivo: 'caminho_invalido' }
    vistos.add(chave)
    const ponto = e.caminho.lastIndexOf('.')
    const mime = ponto > 0 ? MIME_POR_EXTENSAO[e.caminho.slice(ponto + 1).toLowerCase()] : undefined
    if (!mime) return { aceitar: false, motivo: 'tipo_nao_aceito' }
    if (e.tamanho > LIMITES_DO_PACOTE.bytesPorArquivo)
      return { aceitar: false, motivo: 'grande_demais' }
    return { aceitar: true, mime }
  })
}

/** Os bytes batem com o tipo da extensão? (texto: UTF-8 válido sem NUL; pdf: `%PDF-`) */
function bytesBatem(mime: MimeDoPacote, bytes: Uint8Array): boolean {
  if (!confereAssinatura(mime, bytes.subarray(0, 16))) return false
  return mime === 'application/pdf' || ehTextoUtf8(bytes)
}

function montar(entradas: Entrada[], obter: (i: number) => Uint8Array | undefined) {
  const decisoes = decidir(entradas)
  const arquivos: ArquivoDoPacote[] = []
  const naoEntraram: NaoEntrou[] = []
  decisoes.forEach((d, i) => {
    if (!d) return
    const caminho = entradas[i]!.caminho
    if (!d.aceitar) {
      naoEntraram.push({ caminho, motivo: d.motivo })
      return
    }
    const bytes = obter(i)
    if (!bytes || !bytesBatem(d.mime, bytes)) {
      naoEntraram.push({ caminho, motivo: 'tipo_nao_aceito' })
    } else if (bytes.length > LIMITES_DO_PACOTE.bytesPorArquivo) {
      naoEntraram.push({ caminho, motivo: 'grande_demais' })
    } else {
      arquivos.push({ caminho, mime: d.mime, bytes })
    }
  })
  return { arquivos, naoEntraram }
}

/** Limites do pacote inteiro, antes de descompactar qualquer coisa. */
function recusaDoPacote(entradas: Entrada[]): 'arquivos_demais' | 'grande_demais' | 'vazio' | null {
  const decisoes = decidir(entradas)
  const contam = entradas.filter((_, i) => decisoes[i] !== undefined)
  if (contam.length === 0) return 'vazio'
  if (contam.length > LIMITES_DO_PACOTE.arquivos) return 'arquivos_demais'
  const soma = contam.reduce((t, e) => t + e.tamanho, 0)
  return soma > LIMITES_DO_PACOTE.bytesTotais ? 'grande_demais' : null
}

/**
 * Links simbólicos do zip: o fflate não expõe os atributos externos, então lê-se o diretório central
 * (host Unix = 3 em "version made by"; tipo de arquivo nos 16 bits altos de `external attrs`).
 */
function linksDoZip(zip: Uint8Array): Set<string> {
  const links = new Set<string>()
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return links
  const total = v.getUint16(eocd + 10, true)
  let pos = v.getUint32(eocd + 16, true)
  const nomes = new TextDecoder()
  for (let n = 0; n < total && pos + 46 <= zip.length; n++) {
    if (v.getUint32(pos, true) !== 0x02014b50) break
    const host = v.getUint16(pos + 4, true) >>> 8
    const attrs = v.getUint32(pos + 38, true)
    const tamNome = v.getUint16(pos + 28, true)
    const extra = v.getUint16(pos + 30, true)
    const comentario = v.getUint16(pos + 32, true)
    if (host === 3 && ((attrs >>> 16) & 0o170000) === 0o120000) {
      links.add(nomes.decode(zip.subarray(pos + 46, pos + 46 + tamNome)))
    }
    pos += 46 + tamNome + extra + comentario
  }
  return links
}

export function lerZip(zip: Uint8Array): LeituraDoPacote {
  // 1ª passada: só lê o diretório (nada é descompactado) para conferir nomes e tamanhos declarados
  const entradas: Entrada[] = []
  let mente = false
  try {
    const links = linksDoZip(zip)
    unzipSync(zip, {
      filter: (f) => {
        if (f.name.endsWith('/')) return false
        if (!tamanhoPossivel(f.size, f.originalSize)) mente = true
        entradas.push({
          caminho: semPontoBarra(f.name),
          tamanho: f.originalSize,
          link: links.has(f.name),
        })
        return false
      },
    })
  } catch {
    return { ok: false, motivo: 'zip_invalido' }
  }
  if (mente) return { ok: false, motivo: 'zip_invalido' }
  const recusa = recusaDoPacote(entradas)
  if (recusa) return { ok: false, motivo: recusa }

  // 2ª passada: descompacta só o que passou nas regras (o filtro roda na mesma ordem da 1ª passada)
  const decisoes = decidir(entradas)
  const bytesPorIndice = new Map<number, Uint8Array>()
  try {
    let i = 0
    const aceitos = new Map<string, number>()
    const extraidos = unzipSync(zip, {
      filter: (f) => {
        if (f.name.endsWith('/')) return false
        const idx = i++
        const d = decisoes[idx]
        if (d?.aceitar && !aceitos.has(f.name)) {
          aceitos.set(f.name, idx)
          return true
        }
        return false
      },
    })
    let total = 0
    for (const [nome, idx] of aceitos) {
      const b = extraidos[nome]
      if (!b) continue
      // o descompactado tem de bater com o declarado (que já passou pelos limites)
      if (b.length !== entradas[idx]!.tamanho) return { ok: false, motivo: 'zip_invalido' }
      total += b.length
      if (total > LIMITES_DO_PACOTE.bytesTotais) return { ok: false, motivo: 'grande_demais' }
      bytesPorIndice.set(idx, b)
    }
  } catch {
    return { ok: false, motivo: 'zip_invalido' }
  }
  return { ok: true, ...montar(entradas, (i) => bytesPorIndice.get(i)) }
}

export function lerArquivosSoltos(
  arquivos: { nome: string; bytes: Uint8Array }[],
): LeituraDoPacote {
  const entradas: Entrada[] = arquivos.map((a) => ({
    caminho: semPontoBarra(a.nome),
    tamanho: a.bytes.length,
    link: false,
  }))
  const recusa = recusaDoPacote(entradas)
  if (recusa) return { ok: false, motivo: recusa }
  return { ok: true, ...montar(entradas, (i) => arquivos[i]!.bytes) }
}
