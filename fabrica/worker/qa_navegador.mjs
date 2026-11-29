// Teste no navegador da Fábrica 2.0 (M5b): roda dentro da imagem oficial do Playwright, chamado pelo
// worker (qa.py). Lê do stdin { base, email, senha, rotas: [{ rota, conferir }] } e escreve no stdout o
// resultado de cada rota em computador e celular, com as capturas em /qa/saida. Só abre e lê: nada clica
// além do login do usuário só de leitura.
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

const entrada = JSON.parse(readFileSync(0, 'utf8'))
const TELAS = { desktop: { viewport: { width: 1280, height: 800 } }, celular: devices['iPhone 13'] }
const PROBLEMAS_NO_TEXTO = ['Algo deu errado', 'Sem permissão', 'Application error']

const navegador = await chromium.launch()
const resultado = { login: true, rotas: [] }
try {
  for (const [tela, opcoes] of Object.entries(TELAS)) {
    const contexto = await navegador.newContext({ ...opcoes, locale: 'pt-BR' })
    const pagina = await contexto.newPage()
    await pagina.goto(new URL('/entrar', entrada.base).href, { waitUntil: 'networkidle' })
    await pagina.getByLabel('E-mail').fill(entrada.email)
    await pagina.getByLabel('Senha').fill(entrada.senha)
    await pagina.getByRole('button', { name: 'Entrar' }).click()
    try {
      await pagina.waitForURL((u) => !u.pathname.startsWith('/entrar'), { timeout: 20_000 })
    } catch {
      resultado.login = false
      await contexto.close()
      break
    }
    for (const [i, { rota, conferir }] of entrada.rotas.entries()) {
      const erros = []
      const p = await contexto.newPage()
      p.on(
        'console',
        (m) => m.type() === 'error' && erros.push(`console: ${m.text()}`.slice(0, 300)),
      )
      p.on('pageerror', (e) => erros.push(`página: ${String(e.message)}`.slice(0, 300)))
      let status = 0
      try {
        const r = await p.goto(new URL(rota, entrada.base).href, {
          waitUntil: 'networkidle',
          timeout: 45_000,
        })
        status = r ? r.status() : 0
      } catch (e) {
        erros.push(`não carregou: ${String(e.message).slice(0, 200)}`)
      }
      if (status >= 400) erros.push(`HTTP ${status}`)
      if (new URL(p.url()).pathname.startsWith('/entrar')) erros.push('a tela pediu login de novo')
      const texto = await p
        .locator('body')
        .innerText()
        .catch(() => '')
      for (const t of PROBLEMAS_NO_TEXTO) if (texto.includes(t)) erros.push(`a tela mostra "${t}"`)
      const arquivo = `/qa/saida/${tela}-${i}.png`
      await p.screenshot({ path: arquivo, fullPage: true }).catch(() => null)
      resultado.rotas.push({ rota, conferir, tela, status, erros, arquivo })
      await p.close()
    }
    await contexto.close()
  }
} finally {
  await navegador.close()
}
process.stdout.write(JSON.stringify(resultado))
