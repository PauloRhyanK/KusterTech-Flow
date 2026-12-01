import { describe, expect, test } from 'vitest'
import { CSP_DO_DESENHO } from '@/modules/demandas/arquivos'
import {
  idsParaMarcar,
  marcarElementos,
  cabecalhosDaTela,
  cabecalhosDoDiagrama,
  htmlParaOVisualizador,
  semMetaHttpEquiv,
  tokenDoQuadro,
  mensagemDoVisualizadorSchema,
  modoDoVisualizador,
  SCRIPT_DO_VISUALIZADOR,
} from './visualizador'

const NONCE = 'bm9uY2UtZGUtdGVzdGU='
const DESENHO =
  '<!DOCTYPE html><html><head><title>Tela Exemplo</title></head><body><main>' +
  '<button data-doop-id="btn_1" onclick="alert(1)">Confirmar</button>' +
  '<script>alert("do desenho")</script></main></body></html>'

const TOKEN = 'quadro_0123456789abcdef'

const diretivas = (csp: string) => csp.split(';').map((d) => d.trim())

describe('cabecalhosDaTela', () => {
  test('modo ver usa o CSP sem scripts', () => {
    const c = cabecalhosDaTela('ver', NONCE)
    expect(c['Content-Security-Policy']).toBe(CSP_DO_DESENHO)
    expect(diretivas(c['Content-Security-Policy']!)[0]).toBe('sandbox')
    expect(c['Content-Security-Policy']).not.toContain('allow-scripts')
    expect(c['Content-Security-Policy']).not.toContain('nonce-')
    expect(c).toMatchObject({
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    })
  })

  test.each(['selecionar', 'navegar'] as const)(
    'CSP de %s não tem allow-same-origin nem unsafe-inline em script-src',
    (modo) => {
      const csp = cabecalhosDaTela(modo, NONCE)['Content-Security-Policy']!
      const d = diretivas(csp)
      expect(d).toContain('sandbox allow-scripts')
      expect(csp).not.toContain('allow-same-origin')
      expect(d).toContain(`script-src 'nonce-${NONCE}'`)
      expect(d).toContain("default-src 'none'")
      expect(d).toContain("connect-src 'none'")
      expect(d).toContain("form-action 'none'")
      expect(d).toContain("base-uri 'none'")
      expect(d).toContain('img-src data: blob:')
      // em documento sandbox a origem é opaca: frame-ancestors 'self' bloquearia o próprio Flow
      expect(csp).not.toContain('frame-ancestors')
    },
  )

  test('nonce fora do formato base64 é recusado', () => {
    expect(() => cabecalhosDaTela('selecionar', "x' 'unsafe-inline")).toThrow()
  })
})

describe('htmlParaOVisualizador', () => {
  test('modo ver devolve o HTML como está (sem meta http-equiv)', () => {
    expect(htmlParaOVisualizador(DESENHO, 'ver', NONCE)).toBe(DESENHO)
    const comRefresh =
      '<head><meta http-equiv="refresh" content="0;url=https://exemplo.invalid"></head><p>a</p>'
    expect(htmlParaOVisualizador(comRefresh, 'ver', NONCE)).toBe('<head></head><p>a</p>')
  })

  test.each([
    '<meta http-equiv="refresh" content="0;url=https://exemplo.invalid">',
    '<META HTTP-EQUIV="Refresh" CONTENT="0;URL=https://exemplo.invalid">',
    '<meta\n  content="0;url=https://exemplo.invalid"\n  http-equiv=refresh>',
    '<meta/http-equiv=refresh content=0;url=https://exemplo.invalid>',
    `<meta content="a>b" http-equiv='refresh'>`,
    '<meta http-equiv="Content-Security-Policy" content="script-src *">',
    '<meta content="0" HTTP-equiv = "refresh" />',
    '<meta x"y http-equiv=refresh content="0;url=https://exemplo.invalid">',
    '<me<meta http-equiv=a>ta http-equiv=refresh content=0;url=https://exemplo.invalid>',
    '<meta\tcontent="0;url=https://exemplo.invalid" http-equiv="refresh"',
  ])('meta http-equiv removida: %s', (meta) => {
    const html = `<!doctype html><html><head><meta charset="utf-8">${meta}</head><body><p>tela</p></body></html>`
    for (const modo of ['ver', 'selecionar', 'navegar'] as const) {
      const saida = htmlParaOVisualizador(html, modo, NONCE, TOKEN)
      expect(saida.toLowerCase()).not.toContain('http-equiv')
      expect(saida).toContain('<meta charset="utf-8">')
      expect(saida).toContain('<p>tela</p>')
    }
  })

  test('semMetaHttpEquiv não mexe em texto nem em outras metas', () => {
    const html = '<meta name="viewport" content="width=device-width"><p>http-equiv é só texto</p>'
    expect(semMetaHttpEquiv(html)).toBe(html)
  })

  test('o token do quadro vai no cfg do script; token inválido vira vazio', () => {
    const saida = htmlParaOVisualizador(DESENHO, 'selecionar', NONCE, TOKEN)
    expect(saida).toContain(`"token":"${TOKEN}"`)
    const ruim = htmlParaOVisualizador(DESENHO, 'selecionar', NONCE, '"</script><script>x')
    expect(ruim).toContain('"token":""')
    expect(tokenDoQuadro('curto')).toBe('')
    expect(tokenDoQuadro(TOKEN)).toBe(TOKEN)
    expect(tokenDoQuadro(null)).toBe('')
  })

  test('selecionar injeta um script com o nonce do cabeçalho', () => {
    const saida = htmlParaOVisualizador(DESENHO, 'selecionar', NONCE)
    const comNonce = saida.match(/<script nonce="([^"]+)">/g) ?? []
    expect(comNonce).toEqual([`<script nonce="${NONCE}">`])
    expect(saida).toContain(SCRIPT_DO_VISUALIZADOR)
    expect(saida).toContain('"modo":"selecionar"')
  })

  test('<script> do desenho continua sem nonce', () => {
    const saida = htmlParaOVisualizador(DESENHO, 'navegar', NONCE)
    expect(saida).toContain('<script>alert("do desenho")</script>')
    expect(saida).toContain('onclick="alert(1)"')
  })

  test('injeta logo depois do doctype, antes de qualquer marcação do desenho', () => {
    const saida = htmlParaOVisualizador(DESENHO, 'selecionar', NONCE)
    expect(saida.startsWith(`<!DOCTYPE html><script nonce="${NONCE}">`)).toBe(true)
    expect(saida.endsWith(DESENHO.slice('<!DOCTYPE html>'.length))).toBe(true)
  })

  test('injeta no começo quando não há doctype nem </body>', () => {
    const saida = htmlParaOVisualizador('<div>Tela</div>', 'selecionar', NONCE)
    expect(saida.startsWith(`<script nonce="${NONCE}">`)).toBe(true)
    expect(saida.endsWith('<div>Tela</div>')).toBe(true)
  })

  test('</body> dentro de comentário não confunde a injeção', () => {
    const html = '<main><!-- </body> --><p>oi</p></main>'
    const saida = htmlParaOVisualizador(html, 'selecionar', NONCE)
    expect(saida.endsWith(html)).toBe(true)
    expect(saida.match(/<script nonce=/g)).toHaveLength(1)
  })

  test('marcação aberta no fim do desenho não captura o nonce', () => {
    const html = '<p>tela</p><script src="data:text/javascript,alert(1)" x="'
    const saida = htmlParaOVisualizador(html, 'selecionar', NONCE)
    expect(saida.indexOf(`nonce="${NONCE}"`)).toBeLessThan(saida.indexOf('<p>tela</p>'))
  })

  test('o script nunca lê o pai e posta só com o alvo *', () => {
    expect(SCRIPT_DO_VISUALIZADOR).not.toMatch(/parent\.(document|location|frames)/)
    expect(SCRIPT_DO_VISUALIZADOR).toContain("postMessage(msg, '*')")
    expect(SCRIPT_DO_VISUALIZADOR).not.toContain('</script')
  })
})

describe('mensagemDoVisualizadorSchema e modo', () => {
  test('aceita selecionado e navegar; corta textos', () => {
    const lida = mensagemDoVisualizadorSchema.parse({
      tipo: 'selecionado',
      doopId: 'btn_1',
      seletor: 'body>main:nth-child(1)>button:nth-child(1)',
      nome: 'Botão Confirmar',
      texto: 'x'.repeat(500),
      token: TOKEN,
    })
    expect(lida.tipo === 'selecionado' && lida.texto).toHaveLength(120)
    expect(
      mensagemDoVisualizadorSchema.parse({ tipo: 'navegar', telaId: 'abc', token: TOKEN }),
    ).toEqual({ tipo: 'navegar', telaId: 'abc', token: TOKEN })
  })

  test('mensagem sem token (ou com token fora do formato) é recusada', () => {
    expect(mensagemDoVisualizadorSchema.safeParse({ tipo: 'navegar', telaId: 'abc' }).success).toBe(
      false,
    )
    expect(
      mensagemDoVisualizadorSchema.safeParse({ tipo: 'navegar', telaId: 'abc', token: 'x' })
        .success,
    ).toBe(false)
  })

  test('recusa campo a mais, tipo desconhecido e navegar sem alvo', () => {
    expect(mensagemDoVisualizadorSchema.safeParse({ tipo: 'navegar' }).success).toBe(false)
    expect(mensagemDoVisualizadorSchema.safeParse({ tipo: 'outro' }).success).toBe(false)
    expect(
      mensagemDoVisualizadorSchema.safeParse({ tipo: 'navegar', telaId: 'a', extra: 1 }).success,
    ).toBe(false)
    expect(
      mensagemDoVisualizadorSchema.safeParse({ tipo: 'navegar', frameId: 'a b' }).success,
    ).toBe(false)
  })

  test('modo inválido vira ver', () => {
    expect(modoDoVisualizador('navegar')).toBe('navegar')
    expect(modoDoVisualizador('selecionar')).toBe('selecionar')
    expect(modoDoVisualizador('qualquer')).toBe('ver')
    expect(modoDoVisualizador(null)).toBe('ver')
  })
})

describe('cabecalhosDoDiagrama (E9)', () => {
  test('origem opaca, scripts do Archify sem rede, formulário nem base', () => {
    const h = cabecalhosDoDiagrama()
    const csp = h['Content-Security-Policy']!
    expect(csp.startsWith('sandbox allow-scripts;')).toBe(true)
    expect(csp).not.toContain('allow-same-origin')
    for (const d of [
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "default-src 'none'",
      "frame-ancestors 'self'",
    ]) {
      expect(csp).toContain(d)
    }
    expect(h).toMatchObject({
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    })
  })
})

describe('marcarElementos (E8b: diferenças na comparação)', () => {
  test('acrescenta um estilo que contorna os ids, logo depois do doctype', () => {
    const html = '<!doctype html><main><p data-doop-id="a">x</p></main>'
    const r = marcarElementos(html, ['a', 'b-2'])
    expect(r.startsWith('<!doctype html><style>')).toBe(true)
    expect(r).toContain('[data-doop-id="a"],[data-doop-id="b-2"]{outline:')
    expect(r.endsWith('<main><p data-doop-id="a">x</p></main>')).toBe(true)
  })
  test('sem ids, o HTML fica como está', () => {
    expect(marcarElementos('<main/>', [])).toBe('<main/>')
  })
  test('idsParaMarcar aceita só ids no formato, até 40', () => {
    expect(idsParaMarcar('a,b_2,c d,"x",e')).toEqual(['a', 'b_2', 'e'])
    expect(idsParaMarcar(null)).toEqual([])
    expect(idsParaMarcar(Array.from({ length: 50 }, (_, i) => `i${i}`).join(','))).toHaveLength(40)
  })
})
