import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda } from '@/modules/demandas/service'
import { telasDaDemanda } from '@/modules/estudio/telas-da-demanda'
import { proporRevisao } from '@/modules/fabrica-operacao/service'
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
