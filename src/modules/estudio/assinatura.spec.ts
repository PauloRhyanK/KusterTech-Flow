import { describe, expect, it } from 'vitest'
import { confereAssinatura } from './assinatura'

const b = (...v: (number | string)[]) =>
  new Uint8Array(
    v.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])),
  )

describe('confereAssinatura', () => {
  it('aceita os começos de cada tipo', () => {
    expect(confereAssinatura('audio/webm', b(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0))).toBe(true)
    expect(confereAssinatura('video/webm', b(0x1a, 0x45, 0xdf, 0xa3))).toBe(true)
    expect(confereAssinatura('audio/ogg', b('OggS', 0))).toBe(true)
    expect(confereAssinatura('audio/wav', b('RIFF', 0, 0, 0, 0, 'WAVE'))).toBe(true)
    expect(confereAssinatura('audio/mpeg', b('ID3', 4))).toBe(true)
    expect(confereAssinatura('audio/mpeg', b(0xff, 0xfb, 0x90))).toBe(true)
    expect(confereAssinatura('audio/mp4', b(0, 0, 0, 0x20, 'ftypM4A '))).toBe(true)
    expect(confereAssinatura('video/quicktime', b(0, 0, 0, 0x14, 'ftypqt  '))).toBe(true)
    expect(confereAssinatura('audio/aac', b(0xff, 0xf1, 0x50))).toBe(true)
    expect(confereAssinatura('application/pdf', b('%PDF-1.7'))).toBe(true)
    expect(confereAssinatura('text/markdown', b('# Regras\n'))).toBe(true)
  })

  it('recusa conteúdo que não bate com o tipo declarado', () => {
    expect(confereAssinatura('audio/webm', b('%PDF-1.7'))).toBe(false)
    expect(confereAssinatura('application/pdf', b(0x1a, 0x45, 0xdf, 0xa3))).toBe(false)
    expect(confereAssinatura('audio/mp4', b('MZ', 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0))).toBe(false)
    expect(confereAssinatura('text/plain', b('abc', 0, 'def'))).toBe(false)
    expect(confereAssinatura('audio/ogg', b())).toBe(false)
  })

  it('tipo sem regra conhecida é recusado', () => {
    expect(confereAssinatura('application/zip', b('PK', 3, 4))).toBe(false)
  })
})

describe('espiar', () => {
  it('devolve o começo e o stream inteiro, mesmo em pedaços pequenos', async () => {
    const pedacos = [b('Og'), b('gS', 1, 2), b('resto do arquivo')]
    const origem = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of pedacos) c.enqueue(p)
        c.close()
      },
    })
    const { espiar } = await import('./assinatura')
    const { inicio, stream } = await espiar(origem)
    expect(confereAssinatura('audio/ogg', inicio)).toBe(true)
    const tudo = new Uint8Array(await new Response(stream).arrayBuffer())
    expect(new TextDecoder().decode(tudo)).toBe('OggS\u0001\u0002resto do arquivo')
  })
})
