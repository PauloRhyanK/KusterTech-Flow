import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { caminhoDoArquivo } from '@/modules/demandas/arquivos'
import { abrirDemanda } from '@/modules/demandas/service'
import { obterArquivoParaExibir, obterPaginaDaDemanda } from '@/modules/demandas/queries'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const modulos = vi.hoisted(() => ({ ligados: true }))
vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'estudio' || id === 'fabrica-operacao' ? modulos.ligados : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-12-05T15:00:00.000Z')

let admin: Sujeito
let projetoId: string
let repositorioId: string
let clinica: string
let ideiaId: string
let telas: { telaId: string; versaoId: string; nome: string }[]

const anterior = process.env.FLOW_ARQUIVOS_DIR
let dir: string

beforeEach(async () => {
  modulos.ligados = true
  dir = await mkdtemp(join(tmpdir(), 'flow-comparacao-pagina-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-comparacao-pagina@local.test',
    nome: 'Admin Comparação',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  projetoId = (
    await db.projeto.create({
      data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo', motorPadrao: 'v2' },
    })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9701),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/portal',
        urlHtml: 'https://github.com/exemplo/portal',
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  ideiaId = (
    await db.ideia.create({
      data: {
        titulo: 'Agenda online da Clínica Exemplo',
        origem: 'ideia',
        estado: 'consolidada',
        escopo: {},
        ferramentas: {},
        clienteId: clinica,
      },
    })
  ).id
  const canvas = await db.canvas.create({ data: { ideiaId, titulo: 'Agenda', projetoId } })
  telas = []
  for (const [i, nome] of ['Escolher horário', 'Seus dados'].entries()) {
    const tela = await db.telaDoCanvas.create({
      data: { canvasId: canvas.id, nome, trilha: 'Paciente', ordem: i + 1, largura: 1280 },
    })
    const v = await db.versaoDaTela.create({
      data: {
        telaId: tela.id,
        numero: 3,
        html: `<main><h1>${nome}</h1></main>`,
        autor: 'parceiro',
        estado: 'aprovada',
      },
    })
    telas.push({ telaId: tela.id, versaoId: v.id, nome })
  }
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

/** Um PNG de mentira no lugar do arquivo (a rota só lê os bytes). */
async function gravarNoDisco(demandaId: string, arquivoId: string) {
  const caminho = caminhoDoArquivo(demandaId, arquivoId)
  await mkdir(dirname(caminho), { recursive: true })
  await writeFile(caminho, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
}

async function demanda() {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo: 'Agenda online',
        descricao: null,
        tipo: 'ajuste',
        nivel: 'vai_sozinho',
        temTela: true,
        origem: 'flow',
        usuarioId: admin.usuarioId,
      },
      AGORA,
    ),
  )
  await db.demanda.update({
    where: { id },
    data: { ideiaId, telasAprovadas: telas.map((t) => t.versaoId) },
  })
  return id
}

async function arquivo(demandaId: string, tipo: 'CAPTURA' | 'COMPARACAO', apagadoEm?: Date) {
  const id = randomUUID()
  await db.arquivoDaDemanda.create({
    data: {
      id,
      demandaId,
      tipo,
      nome: `desktop-0-${tipo.toLowerCase()}.png`,
      conteudo: 'image/png',
      tamanho: 10,
      tela: 'desktop',
      enviadoPor: 'worker',
      apagadoEm: apagadoEm ?? null,
    },
  })
  return id
}

async function comparacao(
  demandaId: string,
  telaIndice: number,
  criadaEm: Date,
  extra: Record<string, unknown> = {},
) {
  const t = telas[telaIndice]!
  return (
    await db.comparacaoVisual.create({
      data: {
        demandaId,
        turnoId: randomUUID(),
        telaId: t.telaId,
        versaoId: t.versaoId,
        rota: '/agenda/dados',
        estado: 'pronta',
        percentual: 3.2,
        regioes: [{ x: 10, y: 20, largura: 32, altura: 16 }],
        alturaAprovada: 1400,
        alturaImplementada: 1420,
        alturaComparada: 1400,
        larguraComparada: 1280,
        larguraImplementada: 1600,
        criadaEm,
        ...extra,
      },
    })
  ).id
}

describe('comparação na página da demanda (E20)', () => {
  test('a mais nova por tela, com as anteriores da mais nova à mais velha', async () => {
    const id = await demanda()
    const imp = await arquivo(id, 'CAPTURA')
    const dif = await arquivo(id, 'COMPARACAO')
    const velha = await comparacao(id, 1, new Date('2026-12-01T10:00:00Z'))
    const media = await comparacao(id, 1, new Date('2026-12-02T10:00:00Z'), {
      estado: 'falhou',
      percentual: null,
      regioes: [],
      motivo: 'tela grande demais para comparar',
    })
    const nova = await comparacao(id, 1, new Date('2026-12-03T10:00:00Z'), {
      implementadaId: imp,
      diferencaId: dif,
    })
    const p = await obterPaginaDaDemanda(admin, id, AGORA)
    expect(p!.comparacoes).toHaveLength(1)
    const c = p!.comparacoes[0]!
    expect(c).toMatchObject({ telaId: telas[1]!.telaId, n: 2, nome: 'Seus dados' })
    expect(c.atual).toMatchObject({
      id: nova,
      versao: 3,
      implementadaId: imp,
      diferencaId: dif,
      aprovadaId: null,
      larguraComparada: 1280,
      larguraImplementada: 1600,
      regioes: [{ x: 10, y: 20, largura: 32, altura: 16 }],
    })
    expect(c.anteriores.map((a) => a.id)).toEqual([media, velha])
    expect(c.anteriores[0]).toMatchObject({ estado: 'falhou', percentual: null })
  })

  test('imagem apagada (90 dias) some, a linha da comparação fica', async () => {
    const id = await demanda()
    const apagada = await arquivo(id, 'CAPTURA', AGORA)
    await comparacao(id, 0, AGORA, { implementadaId: apagada })
    const p = await obterPaginaDaDemanda(admin, id, AGORA)
    expect(p!.comparacoes[0]!.atual.implementadaId).toBeNull()
    expect(p!.comparacoes[0]!.atual.percentual).toBe(3.2)
  })

  test('leitor que não vê a ideia não vê a comparação', async () => {
    const id = await demanda()
    await comparacao(id, 0, AGORA)
    const outro = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    const deFora: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: outro }],
    }
    const daClinica: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: clinica }],
    }
    expect((await obterPaginaDaDemanda(deFora, id, AGORA))!.comparacoes).toEqual([])
    expect((await obterPaginaDaDemanda(daClinica, id, AGORA))!.comparacoes).toHaveLength(1)
  })

  test('sem o módulo estudio não há comparação', async () => {
    const id = await demanda()
    await comparacao(id, 0, AGORA)
    modulos.ligados = false
    expect((await obterPaginaDaDemanda(admin, id, AGORA))!.comparacoes).toEqual([])
  })
})

describe('imagens da comparação (E20)', () => {
  test('leitor que não vê a ideia não abre a imagem da tela aprovada', async () => {
    const id = await demanda()
    const aprovada = await arquivo(id, 'COMPARACAO')
    const outro = (
      await db.cliente.create({ data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' } })
    ).id
    const deFora: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: outro }],
    }
    expect(await obterArquivoParaExibir(deFora, id, aprovada)).toBeNull()
  })

  test('sem o módulo estudio a imagem da comparação não sai; a captura continua', async () => {
    const id = await demanda()
    const aprovada = await arquivo(id, 'COMPARACAO')
    const captura = await arquivo(id, 'CAPTURA')
    await gravarNoDisco(id, aprovada)
    await gravarNoDisco(id, captura)
    // ligado: o admin abre a imagem
    expect(await obterArquivoParaExibir(admin, id, aprovada)).not.toBeNull()
    modulos.ligados = false
    expect(await obterArquivoParaExibir(admin, id, aprovada)).toBeNull()
    expect(await obterArquivoParaExibir(admin, id, captura)).not.toBeNull()
  })
})
