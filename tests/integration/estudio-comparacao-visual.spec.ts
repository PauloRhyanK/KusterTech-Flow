import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda, guardarArquivo } from '@/modules/demandas/service'
import { limparArquivosDeDemandas } from '@/modules/demandas/worker'
import { telasDaDemanda } from '@/modules/estudio/telas-da-demanda'
import { pegarTurno, receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { receberCapturaDoTeste } from '@/modules/fabrica-operacao/recepcao'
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
let token: string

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
  const worker = await criarWorker(admin, 'oficina-1')
  w1 = worker.id
  token = worker.token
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
        html: '<main><h1>Escolher horário</h1></main>',
      },
      {
        indice: 2,
        telaId: telas[1]!.telaId,
        versaoId: telas[1]!.versaoId,
        html: '<main><h1>Confirmar horário</h1></main>',
      },
    ])
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.comparacoes).toEqual([
      { indice: 0, telaId: telas[0]!.telaId, versaoId: telas[0]!.versaoId, rota: '/agenda' },
      {
        indice: 2,
        telaId: telas[1]!.telaId,
        versaoId: telas[1]!.versaoId,
        rota: '/agenda/confirmar',
      },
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

async function enviar(
  turnoId: string,
  id: string,
  extras: Record<string, string> = {},
  tela = 'desktop',
) {
  return receberCapturaDoTeste(
    `Bearer ${token}`,
    turnoId,
    new URLSearchParams({ id, tela, ...extras }),
    new Headers({ 'content-length': String(PNG.byteLength), 'content-type': 'image/png' }),
    new Blob([PNG]).stream(),
  )
}

describe('o Flow guarda a comparação visual (E20)', () => {
  const rotas = () => [
    { rota: '/agenda', conferir: 'Os horários aparecem.', tela: telas[0]!.telaId },
    { rota: '/agenda/confirmar', conferir: 'O resumo aparece.', tela: telas[1]!.telaId },
  ]
  const ids = {
    implementada0: '11111111-1111-4111-8111-111111111111',
    celular0: '22222222-2222-4222-8222-222222222222',
    implementada1: '33333333-3333-4333-8333-333333333333',
    celular1: '44444444-4444-4444-8444-444444444444',
    aprovada0: '55555555-5555-4555-8555-555555555555',
    diferenca0: '66666666-6666-4666-8666-666666666666',
  }

  async function turnoComCapturas() {
    const demandaId = await demandaEmTeste(rotas())
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    const turnoId = t!.execucaoId
    expect((await enviar(turnoId, ids.implementada0)).status).toBe(201)
    expect((await enviar(turnoId, ids.celular0, {}, 'celular')).status).toBe(201)
    expect((await enviar(turnoId, ids.implementada1)).status).toBe(201)
    expect((await enviar(turnoId, ids.celular1, {}, 'celular')).status).toBe(201)
    return { demandaId, turnoId }
  }

  const resultado = (turnoId: string, comparacoes: unknown[], resultadoDoTeste = 'passou') =>
    receberResultadoDoTurno(
      w1,
      {
        idExterno: `qa-${turnoId}`,
        turnoId,
        geracao: 1,
        resultado: {
          tipo: 'turno',
          modelo: 'playwright',
          saida: {
            resultado: resultadoDoTeste,
            resumo: 'Tudo abriu.',
            capturas: [ids.implementada0, ids.celular0, ids.implementada1, ids.celular1],
            comparacoes,
          },
        },
      },
      AGORA,
    )

  const pronta = () => ({
    indice: 0,
    telaId: telas[0]!.telaId,
    versaoId: telas[0]!.versaoId,
    estado: 'pronta',
    percentual: 3.2,
    regioes: [{ x: 10, y: 20, largura: 30, altura: 40 }],
    alturaAprovada: 900,
    alturaImplementada: 1400,
    alturaComparada: 900,
    larguraComparada: 1280,
    larguraImplementada: 1600,
    implementadaId: ids.implementada0,
    aprovadaId: ids.aprovada0,
    diferencaId: ids.diferenca0,
  })

  test('captura aprovada e diferença viram COMPARACAO; índice que a tarefa não pediu é recusado', async () => {
    const { turnoId } = await turnoComCapturas()
    expect((await enviar(turnoId, ids.aprovada0, { papel: 'aprovada', indice: '0' })).status).toBe(
      201,
    )
    expect(
      (await enviar(turnoId, ids.diferenca0, { papel: 'diferenca', indice: '0' })).status,
    ).toBe(201)
    const a = await db.arquivoDaDemanda.findMany({
      where: { tipo: 'COMPARACAO' },
      orderBy: { nome: 'asc' },
      select: { nome: true, tela: true },
    })
    expect(a).toEqual([
      { nome: 'desktop-0-aprovada.png', tela: 'desktop' },
      { nome: 'desktop-0-diferenca.png', tela: 'desktop' },
    ])
    const fora = crypto.randomUUID()
    expect((await enviar(turnoId, fora, { papel: 'aprovada', indice: '5' })).status).toBe(422)
    expect(
      (await enviar(turnoId, fora, { papel: 'aprovada', indice: '0' }, 'celular')).status,
    ).toBe(422)
    expect((await enviar(turnoId, fora, { papel: 'outro', indice: '0' })).status).toBe(422)
  })

  test('resultado com comparação cria a linha ligada aos três arquivos', async () => {
    const { demandaId, turnoId } = await turnoComCapturas()
    await enviar(turnoId, ids.aprovada0, { papel: 'aprovada', indice: '0' })
    await enviar(turnoId, ids.diferenca0, { papel: 'diferenca', indice: '0' })
    expect(await resultado(turnoId, [pronta()])).toBe('aplicado')
    const linhas = await db.comparacaoVisual.findMany({
      where: { demandaId },
      orderBy: { rota: 'asc' },
    })
    expect(linhas).toHaveLength(2)
    expect(linhas[0]).toMatchObject({
      turnoId,
      telaId: telas[0]!.telaId,
      versaoId: telas[0]!.versaoId,
      rota: '/agenda',
      dispositivo: 'desktop',
      estado: 'pronta',
      percentual: 3.2,
      regioes: [{ x: 10, y: 20, largura: 30, altura: 40 }],
      alturaAprovada: 900,
      alturaImplementada: 1400,
      alturaComparada: 900,
      larguraComparada: 1280,
      larguraImplementada: 1600,
      implementadaId: ids.implementada0,
      aprovadaId: ids.aprovada0,
      diferencaId: ids.diferenca0,
      motivo: null,
    })
    // a segunda tela não voltou do navegador: "Sem comparação", nunca 0%
    expect(linhas[1]).toMatchObject({
      rota: '/agenda/confirmar',
      estado: 'falhou',
      percentual: null,
      motivo: 'o teste não devolveu a comparação',
    })
  })

  test('telaId diferente do que a tarefa mandou é descartado', async () => {
    const { demandaId, turnoId } = await turnoComCapturas()
    await enviar(turnoId, ids.aprovada0, { papel: 'aprovada', indice: '0' })
    await enviar(turnoId, ids.diferenca0, { papel: 'diferenca', indice: '0' })
    await resultado(turnoId, [{ ...pronta(), telaId: telas[1]!.telaId }])
    const linhas = await db.comparacaoVisual.findMany({ where: { demandaId } })
    expect(linhas.map((l) => l.estado)).toEqual(['falhou', 'falhou'])
  })

  test('arquivo que não é da comparação desta rota não é ligado', async () => {
    const { demandaId, turnoId } = await turnoComCapturas()
    await enviar(turnoId, ids.aprovada0, { papel: 'aprovada', indice: '0' })
    await enviar(turnoId, ids.diferenca0, { papel: 'diferenca', indice: '0' })
    // a captura do celular no lugar da diferença
    await resultado(turnoId, [{ ...pronta(), diferencaId: ids.celular0 }])
    const linha = await db.comparacaoVisual.findFirstOrThrow({
      where: { demandaId, rota: '/agenda' },
    })
    expect(linha).toMatchObject({ estado: 'falhou', diferencaId: null })
    expect(linha.motivo).toMatch(/imagens/)
  })

  test('comparação com erro vira falhou com o motivo', async () => {
    const { demandaId, turnoId } = await turnoComCapturas()
    await resultado(turnoId, [
      {
        indice: 0,
        telaId: telas[0]!.telaId,
        versaoId: telas[0]!.versaoId,
        estado: 'falhou',
        motivo: 'a tela aprovada não abriu',
      },
    ])
    const linha = await db.comparacaoVisual.findFirstOrThrow({
      where: { demandaId, rota: '/agenda' },
    })
    expect(linha).toMatchObject({ estado: 'falhou', motivo: 'a tela aprovada não abriu' })
  })

  test('turno obsoleto recusa a captura (409)', async () => {
    const { turnoId } = await turnoComCapturas()
    await resultado(turnoId, [])
    expect((await enviar(turnoId, ids.aprovada0, { papel: 'aprovada', indice: '0' })).status).toBe(
      409,
    )
  })

  test('teste aprovado continua aprovado com comparação falha', async () => {
    const { demandaId, turnoId } = await turnoComCapturas()
    expect(await resultado(turnoId, [{ lixo: true }])).toBe('aplicado')
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turnoId } })
    expect(turno.falhou).toBe(false)
    const d = await db.demanda.findUniqueOrThrow({
      where: { id: demandaId },
      select: { etapaAtual: true },
    })
    expect(d.etapaAtual).not.toBe('testada')
    expect(await db.comparacaoVisual.count({ where: { demandaId, estado: 'falhou' } })).toBe(2)
    // a comparação nova não substitui a antiga (invariante 4): o próximo teste grava outra linha
    expect(await db.eventoDaDemanda.count({ where: { demandaId, tipo: 'teste' } })).toBe(1)
  })

  test('erro ao gravar a comparação não desfaz o resultado do teste', async () => {
    const { demandaId, turnoId } = await turnoComCapturas()
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION e20_falha() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'falha simulada'; END $$ LANGUAGE plpgsql`)
    await db.$executeRawUnsafe(
      'CREATE TRIGGER e20_falha BEFORE INSERT ON "ComparacaoVisual" FOR EACH ROW EXECUTE FUNCTION e20_falha()',
    )
    try {
      expect(await resultado(turnoId, [])).toBe('aplicado')
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS e20_falha ON "ComparacaoVisual"')
      await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS e20_falha()')
    }
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turnoId } })
    expect(turno.falhou).toBe(false)
    expect(await db.eventoDaDemanda.count({ where: { demandaId, tipo: 'teste' } })).toBe(1)
    expect(await db.comparacaoVisual.count({ where: { demandaId } })).toBe(0)
  })

  test('o HTML aprovado vai sem <meta http-equiv> nem <link>', async () => {
    await db.versaoDaTela.update({
      where: { id: telas[0]!.versaoId },
      data: {
        html: '<head><META HTTP-EQUIV="refresh" content="0;url=https://exemplo.invalid"><link rel="dns-prefetch" href="//exemplo.invalid"></head><main>ok</main>',
      },
    })
    await demandaEmTeste(rotas())
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    expect(t?.qa?.aprovadas?.[0]?.html).toBe('<head></head><main>ok</main>')
  })
})

describe('cota das imagens da comparação (E20)', () => {
  const MB = 1024 * 1024
  const guardar = (demandaId: string, tipo: 'captura' | 'comparacao') =>
    guardarArquivo({
      demandaId,
      arquivoId: crypto.randomUUID(),
      tipo,
      nome: tipo === 'comparacao' ? 'desktop-0-aprovada.png' : 'desktop.png',
      conteudo: 'image/png',
      tamanhoDeclarado: PNG.byteLength,
      corpo: new Blob([PNG]).stream(),
      tela: 'desktop',
      enviadoPor: 'fabrica',
    })
  const ocupar = (demandaId: string, tipo: 'ANEXO' | 'COMPARACAO', tamanho: number) =>
    db.arquivoDaDemanda.create({
      data: {
        id: crypto.randomUUID(),
        demandaId,
        tipo,
        nome: 'ocupa.png',
        conteudo: 'image/png',
        tamanho,
        enviadoPor: 'fabrica',
      },
    })

  test('a comparação não conta nos 100 MB da demanda, e a captura não conta nos 20 MB', async () => {
    const demandaId = await demandaComTelas()
    await ocupar(demandaId, 'ANEXO', 100 * MB - 10)
    expect((await guardar(demandaId, 'comparacao')).status).toBe(201)
    await ocupar(demandaId, 'COMPARACAO', 20 * MB - 10)
    expect((await guardar(demandaId, 'comparacao')).status).toBe(413)
    await db.arquivoDaDemanda.deleteMany({ where: { demandaId, tipo: 'ANEXO' } })
    expect((await guardar(demandaId, 'captura')).status).toBe(201)
  })

  test('sem espaço para as imagens, a tarefa pula as comparações com o motivo', async () => {
    const demandaId = await demandaEmTeste([
      { rota: '/agenda', conferir: 'Os horários aparecem.', tela: telas[0]!.telaId },
    ])
    await ocupar(demandaId, 'COMPARACAO', 20 * MB - 1024)
    const t = await pegarTurno(w1, AGORA, () => false, true, false)
    expect(t?.qa?.aprovadas).toBeUndefined()
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.comparacoes).toEqual([
      {
        indice: 0,
        telaId: telas[0]!.telaId,
        versaoId: telas[0]!.versaoId,
        rota: '/agenda',
        motivo: 'sem espaço para as imagens da comparação',
      },
    ])
  })
})
