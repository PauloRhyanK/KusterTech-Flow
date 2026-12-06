import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { LIMITES_DO_PACOTE, lerArquivosSoltos, lerZip } from './pacote'

const t = (s: string) => strToU8(s)
const pdf = () => strToU8('%PDF-1.4\nconteudo')
const zip = (arquivos: Record<string, Uint8Array>) => zipSync(arquivos, { level: 0 })
const MIB = 1024 * 1024

/** Muda o tamanho descompactado declarado de cada entrada (diretório central e cabeçalho local): o zip mente. */
function declarar(zipado: Uint8Array, tamanho: (nome: string) => number): Uint8Array {
  const z = zipado.slice()
  const v = new DataView(z.buffer)
  let eocd = z.length - 22
  while (v.getUint32(eocd, true) !== 0x06054b50) eocd--
  let pos = v.getUint32(eocd + 16, true)
  for (let n = 0; n < v.getUint16(eocd + 10, true); n++) {
    const tamNome = v.getUint16(pos + 28, true)
    const nome = new TextDecoder().decode(z.subarray(pos + 46, pos + 46 + tamNome))
    const local = v.getUint32(pos + 42, true)
    v.setUint32(pos + 24, tamanho(nome), true)
    v.setUint32(local + 22, tamanho(nome), true)
    pos += 46 + tamNome + v.getUint16(pos + 30, true) + v.getUint16(pos + 32, true)
  }
  return z
}

/** Bytes que não se comprimem (determinísticos). */
function aleatorios(n: number): Uint8Array {
  const b = new Uint8Array(n)
  let x = 2463534242
  for (let i = 0; i < n; i++) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    b[i] = x & 0xff
  }
  return b
}

describe('lerZip', () => {
  it('aceita md, txt, csv e pdf com bytes corretos', () => {
    const entrada = { 'a.md': t('# a'), 'pasta/b.txt': t('b'), 'c.csv': t('x,y'), 'd.pdf': pdf() }
    const r = lerZip(zip(entrada))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.arquivos.map((a) => a.caminho)).toEqual(Object.keys(entrada))
    expect(r.arquivos.map((a) => a.mime)).toEqual([
      'text/markdown',
      'text/plain',
      'text/csv',
      'application/pdf',
    ])
    expect(r.naoEntraram).toEqual([])
  })

  it('pdf com extensão mas bytes de texto não entra', () => {
    const r = lerZip(zip({ 'falso.pdf': t('oi'), 'ok.md': t('ok') }))
    expect(r).toMatchObject({
      ok: true,
      naoEntraram: [{ caminho: 'falso.pdf', motivo: 'tipo_nao_aceito' }],
    })
  })

  it('md com bytes nulos ou UTF-8 inválido não entra; extensão desconhecida também', () => {
    const r = lerZip(
      zip({
        'nul.md': new Uint8Array([0x61, 0, 0x62]),
        'ruim.txt': new Uint8Array([0xff, 0xfe, 0x41]),
        'x.png': t('x'),
        'ok.md': t('ok'),
      }),
    )
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['ok.md'])
    expect(r.naoEntraram.map((n) => n.motivo)).toEqual([
      'tipo_nao_aceito',
      'tipo_nao_aceito',
      'tipo_nao_aceito',
    ])
  })

  it('ignora __MACOSX, .DS_Store e ocultos', () => {
    const r = lerZip(
      zip({
        '__MACOSX/._a.md': t('x'),
        'pasta/.DS_Store': t('x'),
        '.oculto.md': t('x'),
        '.git/config.txt': t('x'),
        'a.md': t('a'),
      }),
    )
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['a.md'])
    expect(r.naoEntraram).toEqual([])
  })

  it('recusa ../x.md, /abs.md e nome com byte de controle', () => {
    const r = lerZip(
      zip({ '../x.md': t('x'), '/abs.md': t('x'), 'a\u0001b.md': t('x'), 'ok.md': t('ok') }),
    )
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['ok.md'])
    expect(r.naoEntraram).toEqual([
      { caminho: '../x.md', motivo: 'caminho_invalido' },
      { caminho: '/abs.md', motivo: 'caminho_invalido' },
      { caminho: 'a\u0001b.md', motivo: 'caminho_invalido' },
    ])
  })

  it('caminho repetido ignorando maiúsculas: o primeiro entra, o segundo é inválido', () => {
    const r = lerZip(zip({ 'Leia.md': t('1'), 'leia.MD': t('2') }))
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['Leia.md'])
    expect(r.naoEntraram).toEqual([{ caminho: 'leia.MD', motivo: 'caminho_invalido' }])
  })

  it('arquivo acima de 10 MiB é grande_demais só ele', () => {
    const r = lerZip(zip({ 'grande.txt': new Uint8Array(10 * MIB + 1).fill(65), 'a.md': t('a') }))
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['a.md'])
    expect(r.naoEntraram).toEqual([{ caminho: 'grande.txt', motivo: 'grande_demais' }])
  })

  it('declara no máximo 200 arquivos', () => {
    const cheio: Record<string, Uint8Array> = {}
    for (let i = 0; i < 201; i++) cheio[`f${i}.md`] = t('x')
    expect(lerZip(zip(cheio))).toEqual({ ok: false, motivo: 'arquivos_demais' })
    delete cheio['f0.md']
    expect(lerZip(zip(cheio)).ok).toBe(true)
  })

  it('soma acima de 50 MB recusa o pacote inteiro', () => {
    const cheio: Record<string, Uint8Array> = {}
    for (let i = 0; i < 6; i++) cheio[`f${i}.txt`] = new Uint8Array(9 * MIB).fill(65)
    expect(lerZip(zip(cheio))).toEqual({ ok: false, motivo: 'grande_demais' })
  })

  it('tamanho declarado menor que o comprimido é zip_invalido, sem descompactar (I3)', () => {
    const guardado = declarar(zip({ 'a.md': t('# a'), 'b.txt': aleatorios(200_000) }), () => 100)
    expect(lerZip(guardado)).toEqual({ ok: false, motivo: 'zip_invalido' })
    // deflate de 50 MiB de zeros declarado com 100 bytes: recusa na hora, sem gastar CPU descompactando
    const bomba = declarar(zipSync({ 'z.txt': new Uint8Array(50 * MIB) }, { level: 9 }), () => 100)
    const inicio = performance.now()
    expect(lerZip(bomba)).toEqual({ ok: false, motivo: 'zip_invalido' })
    expect(performance.now() - inicio).toBeLessThan(250)
  })

  it('razão impossível para deflate (declarado grande demais para o comprimido) é zip_invalido', () => {
    const z = declarar(zipSync({ 'a.md': t('# a curto') }, { level: 9 }), () => 5 * MIB)
    expect(lerZip(z)).toEqual({ ok: false, motivo: 'zip_invalido' })
  })

  it('o tamanho verdadeiro (deflate comprime de verdade) passa', () => {
    const r = lerZip(zipSync({ 'a.md': strToU8('# a\n' + 'linha repetida\n'.repeat(5000)) }))
    expect(r).toMatchObject({ ok: true, naoEntraram: [] })
  })

  it('tira o ./ do começo do caminho em vez de recusar', () => {
    const r = lerZip(zip({ './a.md': t('# a'), './docs/b.md': t('# b') }))
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['a.md', 'docs/b.md'])
    expect(r.naoEntraram).toEqual([])
  })

  it('zip corrompido é zip_invalido', () => {
    expect(lerZip(t('isto não é um zip'))).toEqual({ ok: false, motivo: 'zip_invalido' })
    const bom = zip({ 'a.md': t('a') })
    expect(lerZip(bom.slice(0, bom.length - 10))).toEqual({ ok: false, motivo: 'zip_invalido' })
  })

  it('zip só com ignorados (ou sem nada) é vazio', () => {
    expect(lerZip(zip({ '__MACOSX/a.md': t('x'), '.DS_Store': t('x') }))).toEqual({
      ok: false,
      motivo: 'vazio',
    })
    expect(lerZip(zip({}))).toEqual({ ok: false, motivo: 'vazio' })
  })

  it('recusa link simbólico (só o arquivo)', () => {
    const z = zipSync(
      {
        'link.md': [t('/etc/passwd'), { os: 3, attrs: (0o120777 << 16) >>> 0, level: 0 }],
        'a.md': [t('a'), { os: 3, attrs: (0o100644 << 16) >>> 0, level: 0 }],
      },
      { level: 0 },
    )
    const r = lerZip(z)
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['a.md'])
    expect(r.naoEntraram).toEqual([{ caminho: 'link.md', motivo: 'caminho_invalido' }])
  })

  it('limites do pacote', () => {
    expect(LIMITES_DO_PACOTE).toEqual({
      arquivos: 200,
      bytesTotais: 50 * MIB,
      bytesPorArquivo: 10 * MIB,
    })
  })
})

describe('lerArquivosSoltos', () => {
  it('tira o ./ do começo do nome', () => {
    const r = lerArquivosSoltos([{ nome: './docs/a.md', bytes: t('# a') }])
    expect(r).toMatchObject({ ok: true, arquivos: [{ caminho: 'docs/a.md' }] })
  })

  it('aplica as mesmas regras com o nome como caminho', () => {
    const r = lerArquivosSoltos([
      { nome: 'a.md', bytes: t('a') },
      { nome: 'A.md', bytes: t('b') },
      { nome: 'x.pdf', bytes: t('não é pdf') },
      { nome: '.DS_Store', bytes: t('x') },
      { nome: 'y.docx', bytes: t('x') },
    ])
    if (!r.ok) throw new Error('esperava ok')
    expect(r.arquivos.map((a) => a.caminho)).toEqual(['a.md'])
    expect(r.naoEntraram).toEqual([
      { caminho: 'A.md', motivo: 'caminho_invalido' },
      { caminho: 'x.pdf', motivo: 'tipo_nao_aceito' },
      { caminho: 'y.docx', motivo: 'tipo_nao_aceito' },
    ])
  })

  it('lista vazia é vazio; 201 é arquivos_demais', () => {
    expect(lerArquivosSoltos([])).toEqual({ ok: false, motivo: 'vazio' })
    const muitos = Array.from({ length: 201 }, (_, i) => ({ nome: `f${i}.md`, bytes: t('x') }))
    expect(lerArquivosSoltos(muitos)).toEqual({ ok: false, motivo: 'arquivos_demais' })
  })
})
