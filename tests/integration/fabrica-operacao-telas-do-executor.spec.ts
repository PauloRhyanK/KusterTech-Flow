import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirDemanda } from '@/modules/demandas/service'
import { pedirTarefa, telaDaExecucao } from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, registrarPlanoAprovado } from '@/modules/fabrica-operacao/service'
import { sincronizarDemandasV2 } from '@/modules/fabrica-operacao/sincronizacao'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-11-30T15:00:00.000Z')

let admin: Sujeito
let projetoId: string
let repositorioId: string
let ideiaId: string
let telas: { telaId: string; versoes: string[] }[]

beforeEach(async () => {
  await limparBanco()
  const u = await criarUsuario({
    email: 'admin-telas-executor@local.test',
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
        githubId: BigInt(9502),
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

async function tarefaDeCodigo(token: string) {
  const r = await pedirTarefa(`Bearer ${token}`, AGORA)
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: Record<string, unknown> | null }).tarefa
}

describe('o executor recebe as telas (E10)', () => {
  test('tarefa de implementação lista as telas da demanda', async () => {
    const id = await demanda('Marcação pelo paciente')
    await planoSemDesenho(id)
    await sincronizarDemandasV2(AGORA)
    const w = await criarWorker(admin, 'oficina-telas')
    const t = await tarefaDeCodigo(w.token)
    expect(t).toMatchObject({ etapaChave: 'pagina', tipoDaEtapa: 'implementacao' })
    expect(t!.telas).toEqual([
      {
        versaoId: telas[0]!.versoes[0],
        nome: 'Escolher horário',
        numero: 1,
        arquivo: 'tela-1-escolher-horario.html',
      },
      {
        versaoId: telas[1]!.versoes[0],
        nome: 'Seus dados',
        numero: 1,
        arquivo: 'tela-2-seus-dados.html',
      },
    ])
  })

  test('demanda sem telas: a tarefa não tem o campo', async () => {
    const id = await demanda('Sem telas', false)
    await registrarPlanoAprovado(admin, {
      demandaId: id,
      conteudo: { objetivo: 'x', triagem: { risco: 'baixo', mexeEm: 'x' } },
      etapas: [
        {
          chave: 'desenho',
          tipo: 'desenho',
          papel: 'designer',
          instrucoes: 'Desenhe.',
          verificacao: '',
          repositorioId,
          arquivos: [],
          dependeDe: [],
          prioridade: 0,
        },
      ],
    })
    await sincronizarDemandasV2(AGORA)
    const w = await criarWorker(admin, 'oficina-sem-telas')
    const t = await tarefaDeCodigo(w.token)
    expect(t).toMatchObject({ tipoDaEtapa: 'desenho' })
    expect(t).not.toHaveProperty('telas')
  })

  test('rota devolve o HTML da tela à execução aberta do próprio worker', async () => {
    const id = await demanda('Marcação pelo paciente')
    await planoSemDesenho(id)
    await sincronizarDemandasV2(AGORA)
    const w = await criarWorker(admin, 'oficina-telas')
    const t = await tarefaDeCodigo(w.token)
    const r = await telaDaExecucao(
      `Bearer ${w.token}`,
      t!.execucaoId as string,
      telas[0]!.versoes[0]!,
      AGORA,
    )
    expect(r.status).toBe(200)
    expect(r.html).toContain('Escolher horário')
  })

  test('rota recusa versão fora da demanda', async () => {
    const id = await demanda('Marcação pelo paciente')
    await planoSemDesenho(id)
    await sincronizarDemandasV2(AGORA)
    const w = await criarWorker(admin, 'oficina-telas')
    const t = await tarefaDeCodigo(w.token)
    const solta = await db.versaoDaTela.create({
      data: { telaId: telas[0]!.telaId, numero: 7, html: '<p>x</p>', autor: 'parceiro' },
    })
    const r = await telaDaExecucao(`Bearer ${w.token}`, t!.execucaoId as string, solta.id, AGORA)
    expect(r.status).toBe(404)
    expect(r.html).toBeUndefined()
  })

  test('rota recusa execução de outro worker, token ruim e execução encerrada', async () => {
    const id = await demanda('Marcação pelo paciente')
    await planoSemDesenho(id)
    await sincronizarDemandasV2(AGORA)
    const w = await criarWorker(admin, 'oficina-telas')
    const outro = await criarWorker(admin, 'oficina-outra')
    const t = await tarefaDeCodigo(w.token)
    const execucaoId = t!.execucaoId as string
    const v = telas[0]!.versoes[0]!
    expect((await telaDaExecucao(`Bearer ${outro.token}`, execucaoId, v, AGORA)).status).toBe(404)
    expect((await telaDaExecucao('Bearer fw_falso', execucaoId, v, AGORA)).status).toBe(401)
    expect((await telaDaExecucao(null, execucaoId, v, AGORA)).status).toBe(401)
    await db.execucaoOperacional.update({ where: { id: execucaoId }, data: { encerradaEm: AGORA } })
    expect((await telaDaExecucao(`Bearer ${w.token}`, execucaoId, v, AGORA)).status).toBe(404)
  })
})
