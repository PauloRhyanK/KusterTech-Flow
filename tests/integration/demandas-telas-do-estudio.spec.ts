import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import type { SessaoAtual } from '@/lib/auth/sessao'
import { db } from '@/lib/db'
import { abrirDemanda, aprovarDesenho, pedirAjuste } from '@/modules/demandas/service'
import { obterPaginaDaDemanda, obterTelaDaDemandaParaExibir } from '@/modules/demandas/queries'
import {
  avisarVersaoNovaDeTelaUsada,
  demandasQueUsamAVersao,
  novaVersaoDaTela,
  telaAprovadaMudou,
} from '@/modules/estudio/canvas-service'
import {
  criarWorker,
  pegarTarefa,
  registrarPlanoAprovado,
} from '@/modules/fabrica-operacao/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const { obterSessaoMock } = vi.hoisted(() => ({
  obterSessaoMock: vi.fn<() => Promise<SessaoAtual | null>>(),
}))
vi.mock('@/lib/auth/sessao', () => ({ obterSessao: obterSessaoMock }))

import { GET } from '@/app/(app)/demandas/[id]/telas/[versaoId]/route'

const AGORA = new Date('2026-11-30T15:00:00.000Z')

let admin: Sujeito
let projetoId: string
let repositorioId: string
let ideiaId: string
let telas: { telaId: string; versoes: string[] }[]

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-telas-estudio@local.test',
    nome: 'Admin Telas',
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
        githubId: BigInt(9501),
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
  for (const [i, nome] of ['Escolher horário', 'Seus dados'].entries()) {
    const tela = await db.telaDoCanvas.create({
      data: { canvasId: canvas.id, nome, trilha: 'Paciente', ordem: i + 1 },
    })
    const v = await db.versaoDaTela.create({
      data: {
        telaId: tela.id,
        numero: 1,
        html: `<main><h1>${nome}</h1><script>alert(1)</script></main>`,
        autor: 'parceiro',
        estado: 'aprovada',
        resumo: `${nome} aprovada`,
      },
    })
    telas.push({ telaId: tela.id, versoes: [v.id] })
  }
})

afterAll(async () => {
  await db.$disconnect()
})

async function demanda(titulo: string, comTelas = true) {
  const { id } = await db.$transaction((tx) =>
    abrirDemanda(
      tx,
      {
        projetoId,
        repositorioId,
        titulo,
        descricao: null,
        tipo: 'ajuste',
        nivel: 'aprovar_desenho',
        temTela: true,
        origem: 'flow',
        usuarioId: admin.usuarioId,
      },
      AGORA,
    ),
  )
  if (comTelas) {
    await db.demanda.update({
      where: { id },
      data: { ideiaId, telasAprovadas: telas.map((t) => t.versoes[0]!) },
    })
  }
  return id
}

const etapaDeCodigo = {
  chave: 'pagina',
  tipo: 'implementacao',
  papel: 'frontend',
  instrucoes: 'Faça a página da agenda seguindo .fabrica-telas/.',
  verificacao: 'pnpm test',
  repositorioId: '',
  arquivos: ['src/agenda/**'],
  dependeDe: [],
  prioridade: 0,
}

async function planoSemDesenho(id: string) {
  await registrarPlanoAprovado(admin, {
    demandaId: id,
    conteudo: { objetivo: 'Agenda', triagem: { risco: 'baixo', mexeEm: 'agenda' } },
    etapas: [{ ...etapaDeCodigo, repositorioId }],
  })
}

const linha = (id: string) =>
  db.demanda.findUniqueOrThrow({
    where: { id },
    select: {
      etapaAtual: true,
      espera: true,
      desenhoAprovado: true,
      telasAprovadas: true,
    },
  })

async function aprovarNova(telaIdx: number, html: string) {
  const t = telas[telaIdx]!
  return db.$transaction(async (tx) => {
    const nova = await novaVersaoDaTela(
      tx,
      t.telaId,
      { html, autor: 'parceiro', resumo: 'Maior' },
      AGORA,
    )
    // o que a aprovação do E8b faz antes de chamar o gancho
    await tx.versaoDaTela.update({ where: { id: t.versoes[0]! }, data: { estado: 'substituida' } })
    await tx.versaoDaTela.update({ where: { id: nova.versaoId }, data: { estado: 'aprovada' } })
    const r = await telaAprovadaMudou(
      tx,
      { telaId: t.telaId, antigaId: t.versoes[0]!, novaId: nova.versaoId },
      AGORA,
    )
    return { ...r, novaId: nova.versaoId }
  })
}

const avisos = async () =>
  (
    await db.mensagemDaIdeia.findMany({
      where: { ideiaId, autor: 'sistema' },
      orderBy: { seq: 'asc' },
      select: { texto: true },
    })
  ).map((m) => m.texto)

describe('marco de desenho cumprido pelo Estúdio (E10)', () => {
  test('demanda do Estúdio passa do desenho sozinha depois do plano', async () => {
    const id = await demanda('Marcação pelo paciente')
    await planoSemDesenho(id)
    await sincronizarDemandasV2(AGORA)
    expect(await linha(id)).toMatchObject({
      etapaAtual: 'desenvolvida',
      espera: null,
      desenhoAprovado: 0,
    })
    const evento = await db.eventoDaDemanda.findFirstOrThrow({
      where: { demandaId: id, tipo: 'desenho_aprovado' },
    })
    expect(evento).toMatchObject({ origem: 'fabrica', dados: { versao: 0, peloEstudio: true } })
    // o código começa sem etapa de desenho
    const w = (await criarWorker(admin, 'oficina-telas')).id
    expect(await pegarTarefa(w, AGORA)).toMatchObject({ etapaChave: 'pagina' })
  })

  test('demanda com tela e sem telas do Estúdio continua exigindo desenho no plano', async () => {
    const id = await demanda('Outra tela', false)
    await expect(planoSemDesenho(id)).rejects.toThrow(/desenho/)
  })

  test('ajuste na versão 0 com telas é recusado; a aprovação do dono na versão 0 passa', async () => {
    const id = await demanda('Marcação pelo paciente')
    await db.demanda.update({
      where: { id },
      data: {
        etapaAtual: 'desenho',
        concluidas: ['recebida', 'planejada'],
        espera: 'aprovar_desenho',
      },
    })
    await expect(pedirAjuste(admin, id, 0, 'botão maior')).rejects.toThrow(
      'As telas desta demanda são mudadas no Canvas do Estúdio.',
    )
    await aprovarDesenho(admin, id, 0)
    expect((await linha(id)).etapaAtual).toBe('desenvolvida')
  })
})

describe('a tela aprovada que muda (Pergunta 4)', () => {
  test('aprovar v2 troca a tela na demanda em desenho e só avisa na que está em código', async () => {
    const emDesenho = await demanda('Marcação pelo paciente')
    await db.demanda.update({
      where: { id: emDesenho },
      data: { etapaAtual: 'desenho', concluidas: ['recebida', 'planejada'] },
    })
    const emCodigo = await demanda('Painel da recepção')
    await db.demanda.update({
      where: { id: emCodigo },
      data: { etapaAtual: 'desenvolvida', concluidas: ['recebida', 'planejada', 'desenho'] },
    })
    const encerrada = await demanda('Antiga')
    await db.demanda.update({ where: { id: encerrada }, data: { encerrada: 'descartada' } })

    const r = await aprovarNova(1, '<main>Seus dados, botão maior</main>')
    expect(r.trocadas.map((d) => d.id)).toEqual([emDesenho])
    expect(r.avisadas.map((d) => d.id)).toEqual([emCodigo])
    expect((await linha(emDesenho)).telasAprovadas).toEqual([telas[0]!.versoes[0], r.novaId])
    expect((await linha(emCodigo)).telasAprovadas).toEqual([
      telas[0]!.versoes[0],
      telas[1]!.versoes[0],
    ])
    expect((await linha(encerrada)).telasAprovadas).toEqual([
      telas[0]!.versoes[0],
      telas[1]!.versoes[0],
    ])
    expect(await avisos()).toEqual([
      'A tela 2 tem a v2 esperando você no Canvas; as demandas Marcação pelo paciente, Painel da recepção continuam com a v1 até você aprovar.',
      'A demanda Marcação pelo paciente passa a usar a v2 da tela 2.',
      'A demanda Painel da recepção já está sendo feita com a v1; para levar a v2, use Mudar a demanda.',
    ])
  })

  test('versão nova proposta não troca nada: a demanda continua com a aprovada e a ideia avisa', async () => {
    const id = await demanda('Marcação pelo paciente')
    await db.$transaction((tx) =>
      novaVersaoDaTela(
        tx,
        telas[0]!.telaId,
        { html: '<main>v2</main>', autor: 'parceiro', resumo: 'x' },
        AGORA,
      ),
    )
    expect((await linha(id)).telasAprovadas).toEqual(telas.map((t) => t.versoes[0]))
    expect(await avisos()).toEqual([
      'A tela 1 tem a v2 esperando você no Canvas; a demanda Marcação pelo paciente continua com a v1 até você aprovar.',
    ])
  })

  test('tela sem demanda aberta não avisa', async () => {
    await db.$transaction((tx) => avisarVersaoNovaDeTelaUsada(tx, telas[0]!.telaId, 2, AGORA))
    expect(await avisos()).toEqual([])
  })

  test('as demandas que usam a versão, para o aviso da comparação', async () => {
    const id = await demanda('Marcação pelo paciente')
    const usam = await db.$transaction((tx) => demandasQueUsamAVersao(tx, telas[0]!.versoes[0]!))
    expect(usam).toEqual([{ id, titulo: 'Marcação pelo paciente' }])
  })
})

describe('telas na página da demanda', () => {
  test('a página lista as telas do Estúdio', async () => {
    const id = await demanda('Marcação pelo paciente')
    const p = await obterPaginaDaDemanda(admin, id, AGORA)
    expect(p!.telasDoEstudio).toEqual([
      {
        versaoId: telas[0]!.versoes[0],
        n: 1,
        nome: 'Escolher horário',
        numero: 1,
        largura: 1440,
        altura: 900,
      },
      {
        versaoId: telas[1]!.versoes[0],
        n: 2,
        nome: 'Seus dados',
        numero: 1,
        largura: 1440,
        altura: 900,
      },
    ])
  })

  test('o número da tela é o do Canvas, mesmo levando só uma', async () => {
    const id = await demanda('Só os dados', false)
    await db.demanda.update({ where: { id }, data: { telasAprovadas: [telas[1]!.versoes[0]!] } })
    const p = await obterPaginaDaDemanda(admin, id, AGORA)
    expect(p!.telasDoEstudio.map((t) => [t.n, t.nome])).toEqual([[2, 'Seus dados']])
  })

  test('rota de tela da demanda recusa versão fora de telasAprovadas', async () => {
    const id = await demanda('Marcação pelo paciente')
    const outra = await demanda('Sem telas', false)
    const ok = await obterTelaDaDemandaParaExibir(admin, id, telas[0]!.versoes[0]!)
    expect(ok).toContain('Escolher horário')
    expect(await obterTelaDaDemandaParaExibir(admin, outra, telas[0]!.versoes[0]!)).toBeNull()
    const solta = await db.versaoDaTela.create({
      data: { telaId: telas[0]!.telaId, numero: 9, html: '<p>x</p>', autor: 'parceiro' },
    })
    expect(await obterTelaDaDemandaParaExibir(admin, id, solta.id)).toBeNull()
    expect(await obterTelaDaDemandaParaExibir(admin, id, 'nao-e-uuid')).toBeNull()
  })
})

describe('rota da tela da demanda', () => {
  const pedir = (id: string, versaoId: string) =>
    GET(new Request(`http://flow.test/demandas/${id}/telas/${versaoId}`), {
      params: Promise.resolve({ id, versaoId }),
    })
  const sessao = (sujeito: Sujeito): SessaoAtual => ({
    sessaoId: 'ses-telas-demanda',
    usuario: {
      id: sujeito.usuarioId,
      nome: 'Dono Exemplo',
      email: 'd@local.test',
      tema: 'sistema',
    },
    sujeito,
  })

  test('serve o HTML com CSP sandbox sem scripts', async () => {
    obterSessaoMock.mockResolvedValue(sessao(admin))
    const id = await demanda('Marcação pelo paciente')
    const r = await pedir(id, telas[0]!.versoes[0]!)
    expect(r.status).toBe(200)
    const csp = r.headers.get('Content-Security-Policy') ?? ''
    expect(csp).toMatch(/^sandbox;/)
    expect(csp).not.toMatch(/script-src|allow-scripts|allow-same-origin/)
    expect(r.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(await r.text()).toContain('Escolher horário')
  })

  test('versão fora da demanda → 404; sem sessão → 401', async () => {
    obterSessaoMock.mockResolvedValue(sessao(admin))
    const outra = await demanda('Sem telas', false)
    expect((await pedir(outra, telas[0]!.versoes[0]!)).status).toBe(404)
    obterSessaoMock.mockResolvedValue(null)
    const id = await demanda('Marcação pelo paciente')
    expect((await pedir(id, telas[0]!.versoes[0]!)).status).toBe(401)
  })
})
