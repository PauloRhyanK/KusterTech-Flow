import { describe, expect, test } from 'vitest'
import { CSP_DO_DESENHO } from '@/modules/demandas/arquivos'
import {
  cabecalhosDaTela,
  htmlParaOVisualizador,
  mensagemDoVisualizadorSchema,
  modoDoVisualizador,
  SCRIPT_DO_VISUALIZADOR,
} from './visualizador'

const NONCE = 'bm9uY2UtZGUtdGVzdGU='
const DESENHO =
  '<!DOCTYPE html><html><head><title>Tela Exemplo</title></head><body><main>' +
  '<button data-doop-id="btn_1" onclick="alert(1)">Confirmar</button>' +
  '<script>alert("do desenho")</script></main></body></html>'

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
  test('modo ver devolve o HTML como está', () => {
    expect(htmlParaOVisualizador(DESENHO, 'ver', NONCE)).toBe(DESENHO)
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
    })
    expect(lida.tipo === 'selecionado' && lida.texto).toHaveLength(120)
    expect(mensagemDoVisualizadorSchema.parse({ tipo: 'navegar', telaId: 'abc' })).toEqual({
      tipo: 'navegar',
      telaId: 'abc',
    })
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
