import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda, guardarArquivo } from '@/modules/demandas/service'
import { limparArquivosDeDemandas } from '@/modules/demandas/worker'
import { telasDaDemanda } from '@/modules/estudio/telas-da-demanda'
import { pegarTurno } from '@/modules/fabrica-operacao/planejamento'
import {
  criarWorker,
  proporRevisao,
  registrarPlanoAprovado,
} from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-12-05T15:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR

let admin: Sujeito
let projetoId: string
let repositorioId: string
let ideiaId: string
let telas: { telaId: string; versaoId: string; nome: string }[]
let dir: string
let w1: string

beforeEach(async () => {
  await limparBanco()
  dir = await mkdtemp(join(tmpdir(), 'flow-comparacao-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  const u = await criarUsuario({
    email: 'admin-comparacao@local.test',
    nome: 'Admin Comparação',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: u.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  projetoId = (
    await db.projeto.create({
      data: { nome: 'Portal Exemplo', nomeNormalizado: 'portal exemplo', motorPadrao: 'v2' },
    })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9601),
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
        projetoId,
      },
    })
  ).id
  const canvas = await db.canvas.create({ data: { ideiaId, titulo: 'Agenda', projetoId } })
  telas = []
  for (const [i, nome] of ['Escolher horário', 'Confirmar horário'].entries()) {
    const tela = await db.telaDoCanvas.create({
      data: { canvasId: canvas.id, nome, trilha: 'Paciente', ordem: i + 1, largura: 1280 },
    })
    const v = await db.versaoDaTela.create({
      data: {
        telaId: tela.id,
        numero: 1,
        html: `<main><h1>${nome}</h1></main>`,
        autor: 'parceiro',
        estado: 'aprovada',
      },
    })
    telas.push({ telaId: tela.id, versaoId: v.id, nome })
  }
  w1 = (await criarWorker(admin, 'oficina-1')).id
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

async function demandaComTelas(titulo = 'Agenda online') {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo,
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

const conteudoCompleto = (qa: unknown[]) => ({
  objetivo: 'Agendar pela internet.',
  entregas: ['Página da agenda'],
  foraDoEscopo: [],
  riscos: [],
  criterios: ['Os horários aparecem'],
  suposicoes: [],
  estimativa: { etapas: 1, horas: 2, cota: 'baixa' },
  triagem: { risco: 'baixo' },
  reutilizacao: [],
  decisoes: [],
  qa,
})

const etapaDeCodigo = () => ({
  chave: 'pagina',
  tipo: 'implementacao',
  papel: 'frontend',
  instrucoes: 'Faça a página seguindo .fabrica-telas/.',
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: ['src/agenda/**'],
  dependeDe: [],
  prioridade: 0,
})

describe('rota do teste ligada à tela aprovada (E20)', () => {
  test('telasDaDemanda devolve telaId e nome', async () => {
    const lidas = await telasDaDemanda(
      db,
      telas.map((t) => t.versaoId),
    )
    expect(lidas.map((t) => ({ telaId: t.telaId, nome: t.nome }))).toEqual(
      telas.map((t) => ({ telaId: t.telaId, nome: t.nome })),
    )
  })

  test('rota com tela de fora reprova; tela aprovada sem rota só avisa', async () => {
    const demandaId = await demandaComTelas()
    const fora = await proporRevisao(
      {
        demandaId,
        origem: 'planejador',
        conteudo: conteudoCompleto([
          { rota: '/agenda', conferir: 'Os horários aparecem.', tela: crypto.randomUUID() },
        ]),
        etapas: [etapaDeCodigo()],
      },
      AGORA,
    )
    expect(fora.estado).toBe('invalida')
    expect(fora.problemas).toContain(
      'A rota /agenda aponta uma tela que não está entre as aprovadas da demanda.',
    )

    const semRota = await proporRevisao(
      {
        demandaId,
        origem: 'planejador',
        conteudo: conteudoCompleto([
          { rota: '/agenda', conferir: 'Os horários aparecem.', tela: telas[0]!.telaId },
        ]),
        etapas: [etapaDeCodigo()],
      },
      AGORA,
    )
    expect(semRota.estado).toBe('validada')
    expect(semRota.avisos).toEqual([
      'A tela "Confirmar horário" não tem rota no teste no navegador.',
    ])
  })
})

const SHA = 'f'.repeat(40)

/** Demanda com telas aprovadas em "testada": plano aprovado com `qa`, parte no ar no commit. */
async function demandaEmTeste(qa: unknown[]) {
  const id = await demandaComTelas()
  await registrarPlanoAprovado(admin, {
    demandaId: id,
    conteudo: { objetivo: 'x', qa },
    etapas: [etapaDeCodigo()],
  })
  await db.demanda.update({
    where: { id },
    data: { etapaAtual: 'testada', espera: null, entregueEm: AGORA },
  })
  await db.parteDaDemanda.updateMany({
    where: { demandaId: id },
    data: { estado: 'NO_AR', chegaAoAr: 'VERSAO', commitAlvo: SHA },
  })
  await db.configuracaoDePublicacao.upsert({
    where: { repositorioId },
    create: { repositorioId, workflow: '', deployAutomatico: true, versaoNoAr: SHA },
    update: { deployAutomatico: true, versaoNoAr: SHA },
  })
  return id
}

describe('telas aprovadas na tarefa de teste (E20)', () => {
  test('tarefa testar leva a versão aprovada vigente de cada rota com tela', async () => {
    await demandaEmTeste([
      { rota: '/agenda', conferir: 'Os horários aparecem.', tela: telas[0]!.telaId },
      { rota: '/ajuda', conferir: 'A ajuda abre.' },
      { rota: '/agenda/confirmar', conferir: 'O resumo aparece.', tela: telas[1]!.telaId },
    ])
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    expect(t?.qa?.aprovadas).toEqual([
      {
        indice: 0,
        telaId: telas[0]!.telaId,
        versaoId: telas[0]!.versaoId,
        largura: 1280,
        html: '<main><h1>Escolher horário</h1></main>',
      },
      {
        indice: 2,
        telaId: telas[1]!.telaId,
        versaoId: telas[1]!.versaoId,
        largura: 1280,
        html: '<main><h1>Confirmar horário</h1></main>',
      },
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.comparacoes).toEqual([
      { indice: 0, telaId: telas[0]!.telaId, versaoId: telas[0]!.versaoId },
      { indice: 2, telaId: telas[1]!.telaId, versaoId: telas[1]!.versaoId },
    ])
  })

  test('versão aprovada depois do plano é a que vai', async () => {
    await demandaEmTeste([
      { rota: '/agenda', conferir: 'Os horários aparecem.', tela: telas[0]!.telaId },
    ])
    await db.versaoDaTela.update({
      where: { id: telas[0]!.versaoId },
      data: { estado: 'substituida' },
    })
    const v2 = await db.versaoDaTela.create({
      data: {
        telaId: telas[0]!.telaId,
        numero: 2,
        html: '<main><h1>Escolher horário v2</h1></main>',
        autor: 'parceiro',
        estado: 'aprovada',
      },
    })
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    expect(t?.qa?.aprovadas?.map((a) => a.versaoId)).toEqual([v2.id])
  })

  test('rota sem tela não leva nada', async () => {
    await demandaEmTeste([{ rota: '/agenda', conferir: 'Os horários aparecem.' }])
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    expect(t?.qa).toBeDefined()
    expect(t?.qa?.aprovadas).toBeUndefined()
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.comparacoes).toBeNull()
  })

  test('limpeza de 90 dias apaga os arquivos COMPARACAO e mantém a linha da comparação', async () => {
    const id = await demandaEmTeste([
      { rota: '/agenda', conferir: 'Os horários aparecem.', tela: telas[0]!.telaId },
    ])
    const arquivoId = crypto.randomUUID()
    const r = await guardarArquivo({
      demandaId: id,
      arquivoId,
      tipo: 'comparacao',
      nome: 'desktop-0-aprovada.png',
      conteudo: 'image/png',
      tamanhoDeclarado: PNG.byteLength,
      corpo: new Blob([PNG]).stream(),
      tela: 'desktop',
      enviadoPor: 'fabrica',
    })
    expect(r.status).toBe(201)
    await db.comparacaoVisual.create({
      data: {
        demandaId: id,
        turnoId: crypto.randomUUID(),
        telaId: telas[0]!.telaId,
        versaoId: telas[0]!.versaoId,
        rota: '/agenda',
        estado: 'pronta',
        percentual: 1.5,
        aprovadaId: arquivoId,
      },
    })
    const depois = new Date(AGORA.getTime() + 91 * 24 * 60 * 60_000)
    const resumo = await limparArquivosDeDemandas(depois)
    expect(resumo.capturas).toBe(1)
    const a = await db.arquivoDaDemanda.findUniqueOrThrow({ where: { id: arquivoId } })
    expect(a.apagadoEm).toEqual(depois)
    expect(await db.comparacaoVisual.count({ where: { demandaId: id } })).toBe(1)
  })
})

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
