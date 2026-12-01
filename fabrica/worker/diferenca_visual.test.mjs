import { describe, expect, test } from 'vitest'
import { compararPixels, deltaYiq } from './diferenca_visual.mjs'

/** Imagem RGBA lisa (branca por padrão). */
function imagem(largura, altura, cor = [255, 255, 255, 255]) {
  const px = new Uint8ClampedArray(largura * altura * 4)
  for (let i = 0; i < px.length; i += 4) px.set(cor, i)
  return px
}

/** Pinta um retângulo na imagem. */
function pintar(px, largura, x, y, w, h, cor) {
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) px.set(cor, (j * largura + i) * 4)
  }
}

const PRETO = [0, 0, 0, 255]

describe('deltaYiq', () => {
  test('cores iguais dão 0; branco e preto ficam perto de 1, na escala do pixelmatch', () => {
    expect(deltaYiq(10, 20, 30, 10, 20, 30)).toBe(0)
    expect(deltaYiq(255, 255, 255, 0, 0, 0)).toBeGreaterThan(0.95)
    expect(deltaYiq(255, 255, 255, 0, 0, 0)).toBeLessThanOrEqual(1)
  })
})

describe('compararPixels', () => {
  test('imagens iguais dão 0% e nenhuma região', () => {
    const r = compararPixels(imagem(32, 32), imagem(32, 32), 32, 32)
    expect(r).toMatchObject({ diferentes: 0, total: 1024, percentual: 0, regioes: [] })
  })

  test('um quadrado de 10×10 diferente dá a região dele', () => {
    const a = imagem(64, 64)
    const b = imagem(64, 64)
    pintar(b, 64, 20, 20, 10, 10, PRETO)
    const r = compararPixels(a, b, 64, 64)
    expect(r.diferentes).toBe(100)
    expect(r.percentual).toBe(2.44)
    expect(r.regioes).toEqual([{ x: 20, y: 20, largura: 10, altura: 10 }])
  })

  test('diferença abaixo do limiar não conta', () => {
    const a = imagem(16, 16)
    const b = imagem(16, 16, [250, 250, 250, 255])
    expect(compararPixels(a, b, 16, 16).diferentes).toBe(0)
    expect(compararPixels(a, b, 16, 16, { limiar: 0.001 }).diferentes).toBe(256)
  })

  test('regiões vizinhas se unem e param em 20', () => {
    const a = imagem(64, 64)
    const b = imagem(64, 64)
    // dois quadrados em blocos vizinhos (0,0) e (1,0): uma região só
    pintar(b, 64, 10, 2, 4, 4, PRETO)
    pintar(b, 64, 18, 2, 4, 4, PRETO)
    expect(compararPixels(a, b, 64, 64).regioes).toEqual([{ x: 10, y: 2, largura: 12, altura: 4 }])

    // 36 quadrados isolados (um bloco vazio entre eles): no máximo 20 regiões
    const largura = 16 * 12
    const c = imagem(largura, largura)
    const d = imagem(largura, largura)
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 6; i++) pintar(d, largura, i * 32, j * 32, 2, 2, PRETO)
    const r = compararPixels(c, d, largura, largura)
    expect(r.diferentes).toBe(36 * 4)
    expect(r.regioes).toHaveLength(20)
    expect(compararPixels(c, d, largura, largura, { maxRegioes: 5 }).regioes).toHaveLength(5)
  })

  test('tamanhos diferentes lançam erro', () => {
    expect(() => compararPixels(imagem(4, 4), imagem(4, 5), 4, 4)).toThrow(/tamanho/)
    expect(() => compararPixels(imagem(4, 4), imagem(4, 4), 4, 5)).toThrow(/tamanho/)
  })

  test('máscara pinta de vermelho só os pixels diferentes', () => {
    const a = imagem(4, 1)
    const b = imagem(4, 1)
    pintar(b, 4, 1, 0, 1, 1, PRETO)
    const { mascara } = compararPixels(a, b, 4, 1)
    expect([...mascara.slice(4, 8)]).toEqual([255, 0, 0, 255])
    for (const i of [0, 2, 3]) {
      const [r, g, bl, al] = mascara.slice(i * 4, i * 4 + 4)
      expect(r).toBe(g)
      expect(g).toBe(bl)
      expect(al).toBe(255)
      expect(r).toBeGreaterThan(200) // implementada esmaecida
    }
  })
})
