import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  arquivarProjetosComRepositorioNoBanco,
  criarClienteNoBanco,
  criarUsuarioNoBanco,
  nomeDeTeste,
  revogarFontesDaFabricaNoBanco,
} from './support/banco'
import { enviarRetratoDaFabrica, retratoDeTeste } from './support/fabrica'

function obterAdmin(): { email: string; senha: string } {
  const { E2E_ADMIN_EMAIL: email, E2E_ADMIN_SENHA: senha } = process.env
  if (!email || !senha) {
    throw new Error('E2E_ADMIN_EMAIL e E2E_ADMIN_SENHA não configuradas pelo setup.')
  }
  return { email, senha }
}

async function entrarComo(page: Page, email: string, senha: string): Promise<void> {
  await page.goto('/entrar')
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha').fill(senha)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page).toHaveURL(/\/$/)
}

async function capturar(page: Page, projeto: string, nomeArquivo: string): Promise<void> {
  const caminho = path.join('e2e', 'capturas', projeto, nomeArquivo)
  fs.mkdirSync(path.dirname(caminho), { recursive: true })
  await page.screenshot({ path: caminho, fullPage: true })
}

async function semRolagemHorizontal(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
}

async function criarToken(page: Page): Promise<string> {
  await page.goto('/configuracoes/fabrica')
  await page.getByLabel('Nome').fill(nomeDeTeste('Máquina do Início'))
  await page.getByRole('button', { name: 'Criar token' }).click()
  await expect(page.getByText('Token criado.')).toBeVisible()
  return (await page.locator('code').first().textContent())?.trim() ?? ''
}

const titulo = (page: Page, nome: string) => page.getByRole('heading', { level: 2, name: nome })

test.beforeEach(async () => {
  await revogarFontesDaFabricaNoBanco()
  await arquivarProjetosComRepositorioNoBanco()
})

test.afterAll(async () => {
  await revogarFontesDaFabricaNoBanco()
})

test('admin sem retrato vê a pilha, os planos e o placar do Início', async ({ page }) => {
  const { email, senha } = obterAdmin()
  await entrarComo(page, email, senha)

  await expect(page.getByRole('heading', { level: 1, name: 'Início' })).toBeVisible()
  await expect(titulo(page, 'Espera você')).toBeVisible()
  await expect(page.getByText('Nada espera você agora.')).toBeVisible()
  await expect(titulo(page, 'Andando agora')).toBeVisible()
  await expect(titulo(page, 'Placar de hoje')).toBeVisible()
})

test('decisão publicada pela Fábrica aparece como item individual no Início', async ({
  page,
  request,
}, testInfo) => {
  const { email, senha } = obterAdmin()
  await entrarComo(page, email, senha)
  const token = await criarToken(page)
  const feature = nomeDeTeste('Painel do Início')
  const envio = await enviarRetratoDaFabrica(request, token, retratoDeTeste(feature))
  expect(envio.status).toBe(200)

  await page.goto('/')
  const espera = page.getByRole('region', { name: /^Espera você/ })
  await expect(
    espera.getByRole('listitem').filter({ hasText: 'Homologar o painel da Fábrica' }),
  ).toBeVisible()
  await expect(espera.getByText(/esperam? sua resposta/)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Andando agora' }).getByText(feature)).toHaveCount(
    0,
  )

  const projeto = testInfo.project.name
  if (projeto === 'mobile') expect(await semRolagemHorizontal(page)).toBe(true)
  await capturar(page, projeto, 'inicio-admin.png')
  await page.emulateMedia({ colorScheme: 'dark' })
  await capturar(page, projeto, 'inicio-admin-escuro.png')
})

test('testador de cliente não vê "Fábrica agora" nem o quadro das máquinas, e vê "Seus projetos"', async ({
  page,
  request,
}, testInfo) => {
  const admin = obterAdmin()
  await entrarComo(page, admin.email, admin.senha)
  const token = await criarToken(page)
  expect(
    (await enviarRetratoDaFabrica(request, token, retratoDeTeste(nomeDeTeste('Oculto')))).status,
  ).toBe(200)
  await page.context().clearCookies()

  const cliente = await criarClienteNoBanco(nomeDeTeste('Cliente do Início'))
  const testador = {
    email: `e2e+testador-inicio-${Date.now()}@local.test`,
    senha: 'senha-super-segura-123',
  }
  await criarUsuarioNoBanco({
    ...testador,
    nome: 'Testador do Início',
    papel: 'TESTADOR',
    clienteId: cliente.id,
  })
  await entrarComo(page, testador.email, testador.senha)

  await expect(page.getByRole('heading', { level: 1, name: 'Início' })).toBeVisible()
  await expect(titulo(page, 'Espera você')).toBeVisible()
  await expect(titulo(page, 'Seus projetos')).toBeVisible()
  await expect(titulo(page, 'Fábrica agora')).toHaveCount(0)
  await expect(titulo(page, 'Máquinas')).toHaveCount(0)
  await expect(titulo(page, 'Cadastro')).toHaveCount(0)
  await expect(page.getByText('Homologar o painel da Fábrica')).toHaveCount(0)

  const projeto = testInfo.project.name
  if (projeto === 'mobile') {
    expect(await semRolagemHorizontal(page)).toBe(true)
  }
  await capturar(page, projeto, 'inicio-testador.png')
})
