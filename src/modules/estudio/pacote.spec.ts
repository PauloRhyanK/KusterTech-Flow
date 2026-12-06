import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { LIMITES_DO_PACOTE, lerArquivosSoltos, lerZip } from './pacote'

const t = (s: string) => strToU8(s)
const pdf = () => strToU8('%PDF-1.4\nconteudo')
const zip = (arquivos: Record<string, Uint8Array>) => zipSync(arquivos, { level: 0 })
const MIB = 1024 * 1024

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
