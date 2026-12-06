import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { db } from '@/lib/db'
import type { Sujeito } from '@/lib/auth/autorizar'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { criarWorker } from '@/modules/fabrica-operacao/service'
import {
  criarClienteNoBanco,
  criarProjetoNoBanco,
  nomeDeTeste,
  repositoriosDoProjetoE2E,
  vincularNoBanco,
} from './support/banco'

// O pacote grande do Estúdio de ponta a ponta (spec 2026-12-05, Task 15): zip anexado, roteiro de 3 etapas
// montado pelo "worker" (a API do worker, sem agente de verdade), crítico aprovando, dono aprovando.
// O Estúdio é módulo extra: roda com `FLOW_MODULOS_EXTRAS=conhecimento,estudio` (como as specs @congelado).

const ZIP = join(process.cwd(), 'e2e', 'fixtures', 'pacote-tres-marcos.zip')
const CAPACIDADES = 'planejamento,estudio'

function obterAdmin(): { email: string; senha: string } {
  const { E2E_ADMIN_EMAIL: email, E2E_ADMIN_SENHA: senha } = process.env
  if (!email || !senha) {
    throw new Error('Credenciais do administrador de E2E não configuradas pelo setup.')
  }
  return { email, senha }
}

async function entrar(page: Page): Promise<void> {
  const { email, senha } = obterAdmin()
  await page.goto('/entrar')
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha').fill(senha)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page).toHaveURL(/\/$/)
}

const etapa = (chave: string, titulo: string, materiais: string[], dependeDe: string[] = []) => ({
  chave,
  titulo,
  objetivo: `Entregar ${titulo.toLowerCase()}.`,
  materiais,
  telas: [],
  dependeDe,
  criteriosDeSaida: [`${titulo} no ar com os testes verdes.`],
  aguarda: [],
  foraDoEscopo: [],
})

interface Tarefa {
  execucaoId: string
  finalidade: string
  modelo?: string
}

/** O worker pede a próxima tarefa e responde o turno com `saida` (a mesma API que o worker de verdade usa). */
async function turnoDoWorker(
  request: APIRequestContext,
  token: string,
  finalidade: string,
  saida: (t: Tarefa) => unknown,
): Promise<void> {
  const cabecalho = { Authorization: `Bearer ${token}` }
  const pedido = await request.post('/api/fabrica/operacao/tarefas', {
    headers: { ...cabecalho, 'X-Fabrica-Capacidades': CAPACIDADES },
  })
  expect(pedido.status()).toBe(200)
  const { tarefa } = (await pedido.json()) as { tarefa: Tarefa | null }
  expect(tarefa?.finalidade).toBe(finalidade)
  const resposta = await request.post(
    `/api/fabrica/operacao/execucoes/${tarefa!.execucaoId}/resultado`,
    {
      headers: cabecalho,
      data: {
        idExterno: randomUUID(),
        geracao: 1,
        resultado: { tipo: 'turno', modelo: tarefa!.modelo ?? 'opus', saida: saida(tarefa!) },
      },
    },
  )
  expect(resposta.status()).toBe(200)
  expect(await resposta.json()).toEqual({ resultado: 'aplicado' })
}

test.describe('Estúdio: pacote grande @congelado', () => {
  let ideiaId: string | null = null
  let workerId: string | null = null

  test.afterEach(async () => {
    if (ideiaId) {
      await db.ideia.deleteMany({ where: { id: ideiaId } }).catch(() => undefined)
      ideiaId = null
    }
    if (workerId) {
      await db.workerDaFabrica.deleteMany({ where: { id: workerId } }).catch(() => undefined)
      workerId = null
    }
  })

  test('zip de 6 arquivos vira roteiro de 3 etapas, o crítico aprova e o dono aprova', async ({
    page,
    request,
  }, testInfo) => {
    const usuario = await db.usuario.findUniqueOrThrow({
      where: { email: obterAdmin().email },
      select: { id: true },
    })
    const admin: Sujeito = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
    const cliente = await criarClienteNoBanco(nomeDeTeste('Cliente do pacote'))
    const projeto = await criarProjetoNoBanco(nomeDeTeste('Projeto do pacote'), [cliente.id])
    await db.projeto.update({ where: { id: projeto.id }, data: { motorPadrao: 'v2' } })
    await vincularNoBanco(projeto.id, repositoriosDoProjetoE2E(testInfo.project.name)[0])
    const worker = await criarWorker(admin, nomeDeTeste('worker do pacote'))
    workerId = worker.id

    const criada = await criarIdeia(admin, {
      origem: 'ideia',
      texto: 'Sistema da oficina de exemplo em três marcos',
      clienteId: cliente.id,
      projetoId: projeto.id,
    })
    ideiaId = criada.ideiaId
    await configurarIdeia(admin, ideiaId, {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { clientes: [cliente.id], projetos: [], padroes: false },
      ferramentas: {},
    })

    // 1. anexa o zip pelo clipe ("Arquivo ou áudio" abre o seletor de arquivos)
    await entrar(page)
    await page.goto(`/estudio/${ideiaId}`)
    const [seletor] = await Promise.all([
      page.waitForEvent('filechooser'),
      (async () => {
        await page.getByRole('button', { name: 'Anexar', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Arquivo ou áudio' }).click()
      })(),
    ])
    await seletor.setFiles(ZIP)
    const enviarPacote = page.getByRole('button', { name: 'Enviar pacote' })
    await enviarPacote.click()
    await expect(page.getByText(/Anexei o pacote pacote-tres-marcos \(6 arquivos\)/)).toBeVisible()

    // 2. consolida: o plano da ideia pede o turno `consolidar`
    await page.getByRole('button', { name: 'Consolidar plano' }).click()
    await page.getByRole('button', { name: 'Consolidar', exact: true }).click()

    // 3. o worker responde `consolidar` com um roteiro de 3 etapas que cobre os 6 arquivos
    const fontes = await db.fonteDeConhecimento.findMany({
      where: { pacote: { ideiaId, estado: 'ativo' }, caminho: { not: null } },
      select: { caminho: true },
    })
    const caminhos = fontes.map((f) => f.caminho!).sort()
    expect(caminhos).toHaveLength(6)
    const doMarco = (n: number) => caminhos.filter((c) => c.endsWith(`/m${n}.md`))
    const base = caminhos.filter((c) => c.endsWith('00-README.md') || c.endsWith('notas.md'))
    const glossario = caminhos.filter((c) => c.endsWith('glossario.md'))
    const roteiro = {
      tipo: 'roteiro',
      resumo: 'Três marcos, em ordem.',
      etapas: [
        etapa('e1', 'Base do cadastro', [...base, ...glossario, ...doMarco(1)]),
        etapa('e2', 'Painel de pedidos', doMarco(2), ['e1']),
        etapa('e3', 'Relatórios mensais', doMarco(3), ['e2']),
      ],
      arquivosFora: [],
    }
    await turnoDoWorker(request, worker.token, 'consolidar', () => roteiro)
    await turnoDoWorker(request, worker.token, 'criticar_plano', () => ({
      veredito: 'aprovado',
      resumo: 'Divisão boa.',
      achados: [],
    }))

    // 4. a aprovação mostra as etapas e o botão; aprovar leva à faixa do roteiro
    await page.goto(`/estudio/${ideiaId}/aprovar`)
    await expect(page.getByRole('heading', { name: 'Aprovar o roteiro' })).toBeVisible()
    for (const titulo of ['Base do cadastro', 'Painel de pedidos', 'Relatórios mensais']) {
      await expect(page.getByText(titulo).first()).toBeVisible()
    }
    const aprovar = page.getByRole('button', { name: 'Aprovar roteiro' })
    await expect(aprovar).toBeEnabled()
    await aprovar.click()

    await page.goto(`/estudio/${ideiaId}`)
    const faixa = page.getByRole('region', { name: 'Roteiro de etapas' })
    await expect(
      faixa.getByRole('list', { name: 'Etapas do roteiro' }).getByRole('listitem'),
    ).toHaveCount(3)
    await expect(faixa.getByText('Detalhando').first()).toBeVisible()
    await expect(faixa.getByText('0 de 3 no ar')).toBeVisible()
  })
})
