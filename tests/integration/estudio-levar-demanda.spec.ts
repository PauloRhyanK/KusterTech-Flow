import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { gravarArquivo } from '@/modules/demandas/arquivos'
import { levarDemandaAoEstudio } from '@/modules/estudio/service'
import { limparBanco } from './banco-de-teste'
import { criarDemandaV2 } from './cenario-de-planejamento'

const AGORA = new Date('2026-12-01T15:00:00.000Z')
const anterior = process.env.FLOW_ARQUIVOS_DIR

let dir: string
let admin: Sujeito
let agenda: string
let repositorioId: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flow-estudio-levar-'))
  process.env.FLOW_ARQUIVOS_DIR = dir
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-estudio-levar@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  agenda = (
    await db.projeto.create({
      data: {
        nome: 'Agenda Exemplo',
        nomeNormalizado: 'agenda exemplo',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9401),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/agenda',
        urlHtml: 'https://github.com/exemplo/agenda',
        privado: false,
        projetoId: agenda,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

afterAll(async () => {
  if (anterior === undefined) delete process.env.FLOW_ARQUIVOS_DIR
  else process.env.FLOW_ARQUIVOS_DIR = anterior
  await db.$disconnect()
})

async function anexo(demandaId: string, nome: string, conteudo: string, texto: string) {
  const id = randomUUID()
  const bytes = new TextEncoder().encode(texto)
  await gravarArquivo(demandaId, id, new Blob([bytes]).stream(), 1_000_000)
  await db.arquivoDaDemanda.create({
    data: {
      id,
      demandaId,
      tipo: 'ANEXO',
      nome,
      conteudo,
      tamanho: bytes.length,
      enviadoPor: 'dono',
      criadoEm: AGORA,
    },
  })
  return id
}

async function comPlano(demandaId: string) {
  await db.planoOperacional.create({
    data: {
      demandaId,
      revisoes: {
        create: [
          { numero: 1, conteudo: { objetivo: 'Antigo', entregas: ['Velha'] }, hash: 'h1' },
          {
            numero: 2,
            conteudo: { objetivo: 'Medir custos', entregas: ['Relatório', 'Gráfico'] },
            hash: 'h2',
          },
        ],
      },
    },
  })
}

describe('levarDemandaAoEstudio', () => {
  test('cria a ideia com demandaId, escopo do projeto e o texto da última revisão do plano', async () => {
    const demandaId = await criarDemandaV2(agenda, repositorioId, 'Relatório de custos')
    await db.demanda.update({ where: { id: demandaId }, data: { descricao: 'Mostrar o gasto.' } })
    await comPlano(demandaId)

    const r = await levarDemandaAoEstudio(admin, demandaId, AGORA)

    expect(r.reaberta).toBe(false)
    const ideia = await db.ideia.findUniqueOrThrow({ where: { id: r.ideiaId } })
    expect(ideia).toMatchObject({ demandaId, projetoId: agenda, estado: 'rascunho' })
    const msg = await db.mensagemDaIdeia.findFirstOrThrow({ where: { ideiaId: r.ideiaId } })
    expect(msg.autor).toBe('dono')
    expect(msg.texto).toContain('Relatório de custos')
    expect(msg.texto).toContain('Mostrar o gasto.')
    expect(msg.texto).toContain('Objetivo: Medir custos')
    expect(msg.texto).toContain('- Relatório')
    expect(msg.texto).toContain('- Gráfico')
    expect(msg.texto).not.toContain('Antigo')
  })

  test('anexa os anexos que não são imagem e pula as imagens', async () => {
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    await anexo(demandaId, 'briefing.txt', 'text/plain', 'Briefing do cliente')
    await anexo(demandaId, 'tela.png', 'image/png', 'PNG falso')

    const r = await levarDemandaAoEstudio(admin, demandaId, AGORA)

    const fontes = await db.fonteDeConhecimento.findMany({ where: { ideiaId: r.ideiaId } })
    expect(fontes.map((f) => f.titulo)).toEqual(['briefing.txt'])
  })

  test('reabre a ideia aberta ligada à demanda em vez de criar outra', async () => {
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    const primeira = await levarDemandaAoEstudio(admin, demandaId, AGORA)

    const segunda = await levarDemandaAoEstudio(admin, demandaId, AGORA)

    expect(segunda).toEqual({ ideiaId: primeira.ideiaId, reaberta: true })
    expect(await db.ideia.count({ where: { demandaId } })).toBe(1)
  })

  test('ideia já arquivada não é reaberta: nasce outra', async () => {
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    const primeira = await levarDemandaAoEstudio(admin, demandaId, AGORA)
    await db.ideia.update({ where: { id: primeira.ideiaId }, data: { estado: 'arquivada' } })

    const segunda = await levarDemandaAoEstudio(admin, demandaId, AGORA)

    expect(segunda.reaberta).toBe(false)
    expect(segunda.ideiaId).not.toBe(primeira.ideiaId)
  })

  test('recusa demanda legada, encerrada ou entregue', async () => {
    const legada = await criarDemandaV2(agenda, repositorioId, 'Legada')
    await db.demanda.update({ where: { id: legada }, data: { motor: 'legado' } })
    const encerrada = await criarDemandaV2(agenda, repositorioId, 'Encerrada')
    await db.demanda.update({ where: { id: encerrada }, data: { encerrada: 'cancelada' } })
    const entregue = await criarDemandaV2(agenda, repositorioId, 'Entregue')
    await db.demanda.update({ where: { id: entregue }, data: { entregueEm: AGORA } })

    for (const id of [legada, encerrada, entregue]) {
      await expect(levarDemandaAoEstudio(admin, id, AGORA)).rejects.toBeInstanceOf(ErroDeDominio)
    }
    expect(await db.ideia.count()).toBe(0)
  })

  test('anexo inválido (PDF com conteúdo de outro tipo) apaga a ideia recém-criada', async () => {
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    await anexo(demandaId, 'falso.pdf', 'application/pdf', 'isto não é um PDF')

    await expect(levarDemandaAoEstudio(admin, demandaId, AGORA)).rejects.toThrow()

    expect(await db.ideia.count({ where: { demandaId } })).toBe(0)
    expect(await db.ideia.count()).toBe(0)
  })

  test('recusa demanda inexistente', async () => {
    await expect(levarDemandaAoEstudio(admin, randomUUID(), AGORA)).rejects.toThrow(
      'Demanda não encontrada.',
    )
  })

  test('recusa quem não tem permissão ou está fora do escopo do projeto', async () => {
    const demandaId = await criarDemandaV2(agenda, repositorioId)
    const fora: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: randomUUID() }],
    }
    await expect(levarDemandaAoEstudio(fora, demandaId, AGORA)).rejects.toBeInstanceOf(
      ErroDeAutorizacao,
    )
    expect(await db.ideia.count()).toBe(0)
  })
})
