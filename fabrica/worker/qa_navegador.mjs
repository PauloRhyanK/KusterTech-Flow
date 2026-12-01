// Teste no navegador da Fábrica 2.0 (M5b): roda dentro da imagem oficial do Playwright, chamado pelo
// worker (qa.py). Lê do stdin { base, email, senha, login, rotas: [{ rota, conferir }] } e escreve no stdout
// o resultado de cada rota em computador e celular, com as capturas em /qa/saida. Só abre e lê: nada clica
// além do login do usuário de teste. `login` (rota e rótulos da tela de entrada) vem da config `qa` do
// projeto; sem ele, a tela do Flow. Sem `email`, não há login (site aberto).
//
// Comparação visual (E20): `aprovadas: [{ indice, telaId, versaoId, html }]` (sempre na largura do computador, 1280). Só no computador, depois
// da captura da rota `indice`, a tela aprovada (HTML de fora) abre num contexto próprio sem JavaScript, sem rede
// (só o próprio HTML é servido, com o CSP do desenho) e sem os cookies do login; a diferença de pixels roda numa
// página em branco, também sem rede, com o `diferenca_visual.mjs`. Falha na comparação nunca reprova a rota.
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium, devices } from 'playwright'
import {
  ALTURA_MAXIMA,
  LARGURA,
  comPrazo,
  prazoRestante,
  recorteDaAprovada,
} from './qa_comparacao.mjs'

const entrada = JSON.parse(readFileSync(0, 'utf8'))
const SAIDA = '/qa/saida'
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

// a tela aprovada é servida neste endereço fictício (nunca resolvido: a rota do contexto responde)
const ENDERECO_DA_APROVADA = 'https://tela-aprovada.invalid/'
// o mesmo CSP com que o Flow serve um desenho: sandbox, nada de script, só imagens e fontes `data:`
const CSP_DA_APROVADA =
  "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:"
const aprovadas = new Map((entrada.aprovadas ?? []).map((a) => [a.indice, a]))
let fonteDaDiferenca = null
// o orçamento conta só o tempo gasto comparando (120 s no teste todo); o que passar dele fica "Sem comparação"
let gastoNasComparacoes = 0

/**
 * A tela aprovada capturada (até 1280 × 6000) e comparada com a captura da rota, dentro de `prazo` ms; `{ erro }`
 * em qualquer falha. Fechar os contextos no fim interrompe o que ainda estiver rodando depois do prazo.
 */
async function comparar(navegador, aprovada, implementada, i, prazo) {
  const base = { indice: i, telaId: aprovada.telaId, versaoId: aprovada.versaoId }
  let isolado
  let comparacao
  const trabalho = async () => {
    fonteDaDiferenca ??= readFileSync(new URL('./diferenca_visual.mjs', import.meta.url), 'utf8')
      // vira script comum na página: as funções ficam globais
      .replace(/^export /gm, '')
    isolado = await navegador.newContext({
      ...TELAS.desktop,
      locale: 'pt-BR',
      javaScriptEnabled: false,
      serviceWorkers: 'block',
    })
    await isolado.route('**/*', (rota) =>
      rota.request().url() === ENDERECO_DA_APROVADA
        ? rota.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            headers: { 'content-security-policy': CSP_DA_APROVADA },
            body: aprovada.html,
          })
        : rota.abort(),
    )
    const p = await isolado.newPage()
    await p.goto(ENDERECO_DA_APROVADA, { waitUntil: 'load', timeout: 30_000 })
    // a altura real pelo protocolo do navegador (o JavaScript da página está desligado)
    const cdp = await isolado.newCDPSession(p)
    const medidas = await cdp.send('Page.getLayoutMetrics')
    const alturaAprovada = Math.ceil(medidas.cssContentSize?.height ?? medidas.contentSize.height)
    const pngDaAprovada = await p.screenshot({
      fullPage: true,
      clip: recorteDaAprovada(alturaAprovada),
    })
    await isolado.close()
    isolado = undefined

    comparacao = await navegador.newContext({ serviceWorkers: 'block' })
    await comparacao.route('**/*', (rota) => rota.abort())
    const pagina = await comparacao.newPage()
    await pagina.addScriptTag({ content: fonteDaDiferenca })
    const r = await pagina.evaluate(
      async ({ a, b, largura: larguraFixa, limite }) => {
        const abrir = (src) =>
          new Promise((ok, falha) => {
            const img = new Image()
            img.onload = () => ok(img)
            img.onerror = () => falha(new Error('a imagem não abriu'))
            img.src = src
          })
        const [ia, ib] = await Promise.all([abrir(a), abrir(b)])
        // largura fixa do computador: o que a página implementada tiver além disso não entra
        const largura = Math.min(larguraFixa, ia.naturalWidth, ib.naturalWidth)
        const altura = Math.min(ia.naturalHeight, ib.naturalHeight, limite)
        const tela = (w, h, img) => {
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const g = c.getContext('2d')
          if (img) g.drawImage(img, 0, 0)
          return { c, g }
        }
        const pixels = (img) =>
          tela(largura, altura, img).g.getImageData(0, 0, largura, altura).data
        // compararPixels: injetada pelo addScriptTag acima
        const d = compararPixels(pixels(ia), pixels(ib), largura, altura)
        const m = tela(largura, altura)
        m.g.putImageData(new ImageData(d.mascara, largura, altura), 0, 0)
        return {
          percentual: d.percentual,
          regioes: d.regioes,
          alturaImplementada: ib.naturalHeight,
          alturaComparada: altura,
          // as regiões estão na escala do trecho comparado; a captura implementada pode ser mais larga
          larguraComparada: largura,
          larguraImplementada: ib.naturalWidth,
          diferenca: m.c.toDataURL('image/png'),
        }
      },
      {
        a: `data:image/png;base64,${pngDaAprovada.toString('base64')}`,
        b: `data:image/png;base64,${readFileSync(implementada).toString('base64')}`,
        largura: LARGURA,
        limite: ALTURA_MAXIMA,
      },
    )
    const arquivoAprovada = `${SAIDA}/desktop-${i}-aprovada.png`
    writeFileSync(arquivoAprovada, pngDaAprovada)
    const arquivoDiferenca = `${SAIDA}/desktop-${i}-diferenca.png`
    writeFileSync(
      arquivoDiferenca,
      Buffer.from(r.diferenca.slice(r.diferenca.indexOf(',') + 1), 'base64'),
    )
    return {
      ...base,
      percentual: r.percentual,
      regioes: r.regioes,
      alturaAprovada,
      alturaImplementada: r.alturaImplementada,
      alturaComparada: r.alturaComparada,
      larguraComparada: r.larguraComparada,
      larguraImplementada: r.larguraImplementada,
      arquivoAprovada,
      arquivoDiferenca,
    }
  }
  try {
    return await comPrazo(trabalho(), prazo)
  } catch (e) {
    const motivo = String(e && e.message ? e.message : e)
    return {
      ...base,
      erro: (motivo === 'passou do tempo' ? motivo : `a comparação falhou: ${motivo}`).slice(
        0,
        300,
      ),
    }
  } finally {
    await isolado?.close().catch(() => {})
    await comparacao?.close().catch(() => {})
  }
}

async function compararNoOrcamento(navegador, aprovada, arquivo, i) {
  const comeco = Date.now()
  try {
    return await comparar(navegador, aprovada, arquivo, i, prazoRestante(0, gastoNasComparacoes))
  } finally {
    gastoNasComparacoes += Date.now() - comeco
  }
}

const resultado = { login: true, rotas: [], comparacoes: [] }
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
      const arquivo = `${SAIDA}/${tela}-${i}.png`
      const capturou = await p
        .screenshot({ path: arquivo, fullPage: true })
        .then(() => true)
        .catch(() => false)
      if (!capturou) erros.push('não deu para capturar a tela')
      resultado.rotas.push({
        rota,
        conferir,
        tela,
        indice: i,
        status,
        erros,
        configuracao,
        arquivo,
      })
      await p.close()
      const aprovada = tela === 'desktop' ? aprovadas.get(i) : undefined
      if (aprovada) {
        resultado.comparacoes.push(
          capturou
            ? await compararNoOrcamento(navegador, aprovada, arquivo, i)
            : {
                indice: i,
                telaId: aprovada.telaId,
                versaoId: aprovada.versaoId,
                erro: 'a rota não foi capturada',
              },
        )
      }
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
