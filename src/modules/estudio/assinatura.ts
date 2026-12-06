/**
 * Os primeiros bytes do arquivo batem com o tipo declarado? O navegador declara o `content-type`; aqui ele é
 * conferido contra a assinatura do formato antes de o arquivo virar fonte (o conteúdo nunca é executado).
 */
export const BYTES_DA_ASSINATURA = 16

const comeca = (b: Uint8Array, sinal: number[], em = 0) =>
  b.length >= em + sinal.length && sinal.every((v, i) => b[em + i] === v)
const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0))

const EBML = [0x1a, 0x45, 0xdf, 0xa3]
const ehEbml = (b: Uint8Array) => comeca(b, EBML)
const ehOgg = (b: Uint8Array) => comeca(b, ascii('OggS'))
const ehWav = (b: Uint8Array) => comeca(b, ascii('RIFF')) && comeca(b, ascii('WAVE'), 8)
const ehIsoBmff = (b: Uint8Array) => comeca(b, ascii('ftyp'), 4)
const ehAdts = (b: Uint8Array) => b.length >= 2 && b[0] === 0xff && (b[1]! & 0xf6) === 0xf0
const ehMp3 = (b: Uint8Array) =>
  comeca(b, ascii('ID3')) || (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)
const ehPdf = (b: Uint8Array) => comeca(b, ascii('%PDF-'))
const ehTexto = (b: Uint8Array) => b.length > 0 && !b.includes(0)

const REGRAS: Record<string, (b: Uint8Array) => boolean> = {
  'text/plain': ehTexto,
  'text/markdown': ehTexto,
  'text/csv': ehTexto,
  'application/pdf': ehPdf,
  'audio/webm': ehEbml,
  'video/webm': ehEbml,
  'audio/ogg': ehOgg,
  'audio/wav': ehWav,
  'audio/x-wav': ehWav,
  'audio/wave': ehWav,
  'audio/mpeg': ehMp3,
  'audio/mp3': ehMp3,
  'audio/mp4': ehIsoBmff,
  'audio/x-m4a': ehIsoBmff,
  'audio/m4a': ehIsoBmff,
  'video/mp4': ehIsoBmff,
  'video/quicktime': ehIsoBmff,
  'audio/aac': (b) => ehAdts(b) || ehIsoBmff(b),
}

export function confereAssinatura(mime: string, inicio: Uint8Array): boolean {
  const regra = REGRAS[mime]
  return regra !== undefined && regra(inicio)
}

/** O arquivo inteiro é texto UTF-8 válido, sem byte NUL? (a assinatura só olha o começo) */
export function ehTextoUtf8(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

/**
 * Lê o começo do stream (até `BYTES_DA_ASSINATURA`) e devolve esses bytes e um stream novo, inteiro, para
 * quem vem depois (o arquivo continua em streaming).
 */
export async function espiar(
  stream: ReadableStream<Uint8Array>,
): Promise<{ inicio: Uint8Array; stream: ReadableStream<Uint8Array> }> {
  const leitor = stream.getReader()
  const lidos: Uint8Array[] = []
  let total = 0
  let fim = false
  while (total < BYTES_DA_ASSINATURA) {
    const r = await leitor.read()
    if (r.done) {
      fim = true
      break
    }
    lidos.push(r.value)
    total += r.value.length
  }
  const inicio = new Uint8Array(total)
  let pos = 0
  for (const p of lidos) {
    inicio.set(p, pos)
    pos += p.length
  }
  let devolvidos = false
  const novo = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (!devolvidos) {
        devolvidos = true
        if (inicio.length > 0) c.enqueue(inicio)
        if (fim) c.close()
        return
      }
      const r = await leitor.read()
      if (r.done) c.close()
      else c.enqueue(r.value)
    },
    cancel(motivo) {
      return leitor.cancel(motivo)
    },
  })
  return { inicio: inicio.slice(0, BYTES_DA_ASSINATURA), stream: novo }
}
