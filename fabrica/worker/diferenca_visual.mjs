// Diferença de pixels da comparação visual (E20): a tela aprovada contra a implementada, no mesmo tamanho.
// Pura e sem DOM nem import: roda no Node (teste) e dentro do Chromium do teste no navegador, onde o
// qa_navegador.mjs injeta este arquivo como script (sem os `export`). A medida de cor segue a ideia do
// pixelmatch (distância no espaço YIQ, com o alfa misturado ao branco), escrita aqui sem copiar código.

// a mesma escala do pixelmatch: com ela, `limiar` 0,1 aqui é o `threshold` 0,1 de lá
const DELTA_MAXIMO = 35215

const misturarNoBranco = (c, a) => 255 + ((c - 255) * a) / 255

/** Distância entre duas cores RGB, de 0 (iguais) a perto de 1 (branco contra preto, ~0,97). */
export function deltaYiq(r1, g1, b1, r2, g2, b2) {
  const y = (r1 - r2) * 0.29889531 + (g1 - g2) * 0.58662247 + (b1 - b2) * 0.11448223
  const i = (r1 - r2) * 0.59597799 - (g1 - g2) * 0.2741761 - (b1 - b2) * 0.32180189
  const q = (r1 - r2) * 0.21147017 - (g1 - g2) * 0.52261711 + (b1 - b2) * 0.31114694
  const delta = 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q
  return Math.min(1, Math.sqrt(delta / DELTA_MAXIMO))
}

/**
 * Compara duas imagens RGBA (`Uint8ClampedArray`) do mesmo tamanho. Devolve quantos pixels diferem (acima do
 * `limiar` de cor), o percentual (duas casas), até `maxRegioes` regiões (blocos de `bloco` px com diferença,
 * unidos quando vizinhos, cada uma com a caixa justa dos pixels diferentes) e a máscara: a implementada (`b`)
 * esmaecida em cinza com os pixels diferentes em vermelho.
 */
export function compararPixels(
  a,
  b,
  largura,
  altura,
  { limiar = 0.1, bloco = 16, maxRegioes = 20 } = {},
) {
  const total = largura * altura
  if (a.length !== b.length || a.length !== total * 4) {
    throw new Error('imagens de tamanho diferente')
  }
  const colunas = Math.ceil(largura / bloco)
  const linhas = Math.ceil(altura / bloco)
  // por bloco: caixa dos pixels diferentes (x0, y0, x1, y1) e quantos são; x0 = -1 sem diferença
  const caixas = new Int32Array(colunas * linhas * 4).fill(-1)
  const contagem = new Uint32Array(colunas * linhas)
  const mascara = new Uint8ClampedArray(total * 4)
  let diferentes = 0
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const p = (y * largura + x) * 4
      const r1 = misturarNoBranco(a[p], a[p + 3])
      const g1 = misturarNoBranco(a[p + 1], a[p + 3])
      const b1 = misturarNoBranco(a[p + 2], a[p + 3])
      const r2 = misturarNoBranco(b[p], b[p + 3])
      const g2 = misturarNoBranco(b[p + 1], b[p + 3])
      const b2 = misturarNoBranco(b[p + 2], b[p + 3])
      if (deltaYiq(r1, g1, b1, r2, g2, b2) > limiar) {
        diferentes++
        mascara[p] = 255
        mascara[p + 1] = 0
        mascara[p + 2] = 0
        mascara[p + 3] = 255
        const k = Math.floor(y / bloco) * colunas + Math.floor(x / bloco)
        contagem[k]++
        if (caixas[k * 4] === -1) {
          caixas.set([x, y, x, y], k * 4)
        } else {
          caixas[k * 4] = Math.min(caixas[k * 4], x)
          caixas[k * 4 + 1] = Math.min(caixas[k * 4 + 1], y)
          caixas[k * 4 + 2] = Math.max(caixas[k * 4 + 2], x)
          caixas[k * 4 + 3] = Math.max(caixas[k * 4 + 3], y)
        }
      } else {
        // a implementada em cinza, quase branca: o vermelho é o que salta aos olhos
        const cinza = 255 + (r2 * 0.299 + g2 * 0.587 + b2 * 0.114 - 255) * 0.1
        mascara[p] = cinza
        mascara[p + 1] = cinza
        mascara[p + 2] = cinza
        mascara[p + 3] = 255
      }
    }
  }

  // blocos com diferença unidos aos vizinhos (inclusive na diagonal)
  const visto = new Uint8Array(colunas * linhas)
  const encontradas = []
  for (let k = 0; k < colunas * linhas; k++) {
    if (contagem[k] === 0 || visto[k]) continue
    const caixa = [caixas[k * 4], caixas[k * 4 + 1], caixas[k * 4 + 2], caixas[k * 4 + 3]]
    let pixels = 0
    const pilha = [k]
    visto[k] = 1
    while (pilha.length > 0) {
      const atual = pilha.pop()
      pixels += contagem[atual]
      caixa[0] = Math.min(caixa[0], caixas[atual * 4])
      caixa[1] = Math.min(caixa[1], caixas[atual * 4 + 1])
      caixa[2] = Math.max(caixa[2], caixas[atual * 4 + 2])
      caixa[3] = Math.max(caixa[3], caixas[atual * 4 + 3])
      const cx = atual % colunas
      const cy = Math.floor(atual / colunas)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || ny < 0 || nx >= colunas || ny >= linhas) continue
          const vizinho = ny * colunas + nx
          if (contagem[vizinho] > 0 && !visto[vizinho]) {
            visto[vizinho] = 1
            pilha.push(vizinho)
          }
        }
      }
    }
    encontradas.push({ pixels, caixa })
  }
  // as maiores primeiro, até o limite; depois na ordem de leitura (de cima para baixo)
  const regioes = encontradas
    .map((r, ordem) => ({ ...r, ordem }))
    .sort((r, s) => s.pixels - r.pixels || r.ordem - s.ordem)
    .slice(0, maxRegioes)
    .sort((r, s) => r.caixa[1] - s.caixa[1] || r.caixa[0] - s.caixa[0])
    .map(({ caixa: [x0, y0, x1, y1] }) => ({
      x: x0,
      y: y0,
      largura: x1 - x0 + 1,
      altura: y1 - y0 + 1,
    }))

  return {
    diferentes,
    total,
    percentual: total === 0 ? 0 : Math.round((diferentes / total) * 10_000) / 100,
    regioes,
    mascara,
  }
}
