// Teste no navegador da Fábrica 2.0 (M5b): roda dentro da imagem oficial do Playwright, chamado pelo
// worker (qa.py). Lê do stdin { base, email, senha, login, rotas: [{ rota, conferir }] } e escreve no stdout
// o resultado de cada rota em computador e celular, com as capturas em /qa/saida. Só abre e lê: nada clica
// além do login do usuário de teste. `login` (rota e rótulos da tela de entrada) vem da config `qa` do
// projeto; sem ele, a tela do Flow. Sem `email`, não há login (site aberto).
import { readFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'

const entrada = JSON.parse(readFileSync(0, 'utf8'))
const TELAS = { desktop: { viewport: { width: 1280, height: 800 } }, celular: devices['iPhone 13'] }
const PROBLEMAS_NO_TEXTO = ['Algo deu errado', 'Application error']
// recurso que não carregou (favicon, terceiro) não reprova a tela; erro do código da página, sim
const RECURSO = /Failed to load resource|net::ERR_/

const LOGIN = {
  rota: '/entrar',
  campoEmail: 'E-mail',
  campoSenha: 'Senha',
  botao: 'Entrar',
  ...(entrada.login ?? {}),
}

// a tela de login é a própria rota ou o que fica abaixo dela (nunca uma rota vizinha, como /entrar-x)
const naTelaDeLogin = (u) => u.pathname === LOGIN.rota || u.pathname.startsWith(`${LOGIN.rota}/`)

const resultado = { login: true, rotas: [] }
let navegador
try {
  navegador = await chromium.launch()
  for (const [tela, opcoes] of Object.entries(TELAS)) {
    const contexto = await navegador.newContext({ ...opcoes, locale: 'pt-BR' })
    if (entrada.email) {
      const pagina = await contexto.newPage()
      await pagina.goto(new URL(LOGIN.rota, entrada.base).href, { waitUntil: 'networkidle' })
      await pagina.getByLabel(LOGIN.campoEmail).fill(entrada.email)
      await pagina.getByLabel(LOGIN.campoSenha).fill(entrada.senha)
      await pagina.getByRole('button', { name: LOGIN.botao }).click()
      try {
        await pagina.waitForURL((u) => !naTelaDeLogin(u), { timeout: 20_000 })
      } catch {
        resultado.login = false
        await contexto.close()
        break
      }
    }
    for (const [i, { rota, conferir }] of entrada.rotas.entries()) {
      const erros = []
      // tela que o usuário só de leitura não abre é problema do plano ou da configuração, não do produto
      const configuracao = []
      const p = await contexto.newPage()
      p.on('console', (m) => {
        if (m.type() === 'error' && !RECURSO.test(m.text())) {
          erros.push(`console: ${m.text()}`.slice(0, 300))
        }
      })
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
      if (entrada.email && naTelaDeLogin(new URL(p.url()))) {
        configuracao.push('a tela pediu login de novo')
      }
      const texto = await p
        .locator('body')
        .innerText()
        .catch(() => '')
      if (texto.includes('Sem permissão'))
        configuracao.push('o usuário só de leitura não pode abrir')
      for (const t of PROBLEMAS_NO_TEXTO) if (texto.includes(t)) erros.push(`a tela mostra "${t}"`)
      const arquivo = `/qa/saida/${tela}-${i}.png`
      const capturou = await p
        .screenshot({ path: arquivo, fullPage: true })
        .then(() => true)
        .catch(() => false)
      if (!capturou) erros.push('não deu para capturar a tela')
      resultado.rotas.push({ rota, conferir, tela, status, erros, configuracao, arquivo })
      await p.close()
    }
    await contexto.close()
  }
} catch (e) {
  // uma linha legível para o worker (o stderr do Node termina no banner da versão)
  resultado.erro = String(e && e.message ? e.message : e)
    .split('\n')[0]
    .slice(0, 300)
} finally {
  await navegador?.close()
}
process.stdout.write(JSON.stringify(resultado))
