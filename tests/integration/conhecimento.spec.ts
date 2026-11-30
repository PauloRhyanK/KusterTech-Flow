import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  buscarParaDemanda,
  importarConhecimento,
  marcarConhecimento,
  proporAprendizadoDaEntrega,
} from '@/modules/conhecimento/service'
import { pegarTurno } from '@/modules/fabrica-operacao/planejamento'
import { criarWorker, proporRevisao, type EtapaDoPlano } from '@/modules/fabrica-operacao/service'
import { criarUsuario } from '@/modules/usuarios/service'
import { limparBanco } from './banco-de-teste'

const AGORA = new Date('2026-11-29T15:00:00.000Z')

let admin: Sujeito
let demandaId: string
let repositorioId: string
let w1: string

beforeEach(async () => {
  await limparBanco()
  const usuario = await criarUsuario({
    email: 'admin-operacao@local.test',
    nome: 'Admin Operação',
    senha: 'senha-super-segura-123',
    papeis: [{ papel: 'ADMIN', clienteId: null }],
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const projeto = await db.projeto.create({ data: { nome: 'Flow', nomeNormalizado: 'flow' } })
  repositorioId = (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9101),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/flow',
        urlHtml: 'https://github.com/exemplo/flow',
        privado: false,
        projetoId: projeto.id,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
  demandaId = (
    await db.demanda.create({
      data: {
        projetoId: projeto.id,
        repositorioId,
        titulo: 'Relatório de custos',
        nivel: 'PLANEJAR_COMIGO',
        motor: 'v2',
        descricao: 'Quero ver o custo por cliente.',
        temTela: false,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
  ).id
  const criado1 = await criarWorker(admin, 'oficina-1')
  w1 = criado1.id
})

afterAll(async () => {
  await db.$disconnect()
})

/** Projeto da demanda passa a ser do cliente A; o catálogo tem itens de A, de B, da empresa e de outro projeto. */
async function catalogo() {
  const a = await db.cliente.create({ data: { nome: 'Cliente A', nomeNormalizado: 'cliente a' } })
  const b = await db.cliente.create({ data: { nome: 'Cliente B', nomeNormalizado: 'cliente b' } })
  const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
  await db.projetoCliente.create({ data: { projetoId: demanda.projetoId, clienteId: a.id } })
  const outro = await db.projeto.create({ data: { nome: 'Outro', nomeNormalizado: 'outro' } })
  const item = (chave: string, mais: object) =>
    db.itemDeConhecimento.create({
      data: {
        chave,
        camada: 'biblioteca',
        titulo: `Custos ${chave}`,
        resumo: 'Relatório de custos por cliente.',
        versao: 'v1',
        situacao: 'confirmado',
        ...mais,
      },
    })
  // fontes (K1): um trecho de A e outro de B com a mesma palavra
  const fonte = async (titulo: string, clienteId: string) => {
    const f = await db.fonteDeConhecimento.create({
      data: { titulo, tipo: 'texto', clienteId, criadaPorId: admin.usuarioId },
    })
    const r = await db.revisaoDaFonte.create({
      data: {
        fonteId: f.id,
        numero: 1,
        hash: titulo.padEnd(64, '0'),
        tamanho: 1,
        mime: 'text/plain',
      },
    })
    await db.fragmento.create({
      data: { revisaoId: r.id, ordem: 0, texto: `Os custos combinados com ${titulo}.` },
    })
  }
  await fonte('Ata do cliente A', a.id)
  await fonte('Ata sigilosa do B', b.id)
  return {
    empresa: await item('empresa', { camada: 'empresa' }),
    deA: await item('de-a', { clienteId: a.id }),
    deB: await item('de-b', { clienteId: b.id }),
    deOutroProjeto: await item('outro-projeto', { projetoId: outro.id, camada: 'projeto' }),
    desatualizado: await item('velho', { situacao: 'desatualizado' }),
  }
}

const etapa = (): EtapaDoPlano => ({
  chave: 'custos',
  tipo: 'implementacao',
  papel: 'engenheiro',
  instrucoes: 'Faça.',
  verificacao: 'pnpm test',
  repositorioId,
  arquivos: ['src/custos/**'],
  dependeDe: [],
  prioridade: 0,
})

const conteudo = (reutilizacao: unknown[]) => ({
  objetivo: 'Ver o custo de cada cliente.',
  entregas: ['Página Custos'],
  foraDoEscopo: [],
  riscos: [],
  criterios: ['Um número por cliente'],
  suposicoes: [],
  estimativa: { etapas: 1, horas: 1, cota: 'baixa' },
  triagem: { risco: 'baixo' },
  reutilizacao,
  decisoes: [],
})

describe('catálogo de conhecimento (M4d)', () => {
  test('AC16: a busca e o pacote do planejador só trazem o que a demanda pode ver', async () => {
    const c = await catalogo()
    const ids = (await buscarParaDemanda(db, demandaId, ['custos'], AGORA)).map((i) => i.id)
    expect(ids.sort()).toEqual([c.empresa.id, c.deA.id].sort())
    const turno = await pegarTurno(w1, AGORA)
    const noPacote = turno!.planejamento!.conhecimento.map((i) => i.id)
    expect(noPacote).not.toContain(c.deB.id)
    expect(noPacote).not.toContain(c.deOutroProjeto.id)
    expect(noPacote).not.toContain(c.desatualizado.id)
    expect(JSON.stringify(turno)).not.toContain('Custos de-b')
    // K1: trechos das fontes no pacote só do escopo da demanda
    expect(turno!.planejamento!.fontes.map((f) => f.fonte)).toEqual(['Ata do cliente A'])
    expect(JSON.stringify(turno)).not.toContain('sigilosa')
  })

  test('AC05: reaproveitamento citado com item visível e versão certa passa; de outro cliente ou versão errada não', async () => {
    const c = await catalogo()
    const citar = (itemId: string, versao: string) =>
      proporRevisao(
        {
          demandaId,
          conteudo: conteudo([{ itemId, versao, decisao: 'reutilizar', motivo: 'Já existe.' }]),
          etapas: [etapa()],
          origem: 'planejador',
        },
        AGORA,
      )
    expect((await citar(c.deA.id, 'v1')).estado).toBe('validada')
    const deB = await citar(c.deB.id, 'v1')
    expect(deB.estado).toBe('invalida')
    expect(deB.problemas.join()).toMatch(/não pode usar/)
    expect((await citar(c.empresa.id, 'v9')).problemas.join()).toMatch(/versão/)
    expect((await citar(c.desatualizado.id, 'v1')).problemas.join()).toMatch(/desatualizado/)
  })

  test('importar cria e atualiza pela chave; curadoria confirma ou desatualiza', async () => {
    const itens = [
      {
        chave: 'decisoes',
        camada: 'empresa',
        titulo: 'Decisões',
        resumo: 'D13 a D69.',
        versao: 'abc',
      },
    ]
    expect(await importarConhecimento(admin, itens)).toEqual({ criados: 1, atualizados: 0 })
    expect(await importarConhecimento(admin, [{ ...itens[0], versao: 'def' }])).toEqual({
      criados: 0,
      atualizados: 1,
    })
    const item = await db.itemDeConhecimento.findFirstOrThrow({ where: { chave: 'decisoes' } })
    expect(item).toMatchObject({ versao: 'def', situacao: 'confirmado' })
    await marcarConhecimento(admin, item.id, 'desatualizado')
    expect(
      (await db.itemDeConhecimento.findUniqueOrThrow({ where: { id: item.id } })).situacao,
    ).toBe('desatualizado')
    await expect(
      importarConhecimento(admin, [{ ...itens[0], camada: 'biblioteca', cliente: 'Inexistente' }]),
    ).rejects.toThrow(/Cliente/)
  })

  test('proposta da entrega (texto da IA) não chega ao planejador antes da curadoria', async () => {
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    await proporAprendizadoDaEntrega(db, {
      demandaId,
      projetoId: d.projetoId,
      titulo: 'custos antigos',
      resumo: 'custos',
      versao: 'v1',
      origemUrl: null,
    })
    expect(await buscarParaDemanda(db, demandaId, ['custos'], AGORA)).toEqual([])
  })

  test('item da empresa repetido pela mesma chave é recusado pelo banco', async () => {
    const dados = { chave: 'unico', camada: 'empresa', titulo: 'U', resumo: 'U.', versao: 'v1' }
    await db.itemDeConhecimento.create({ data: dados })
    await expect(db.itemDeConhecimento.create({ data: dados })).rejects.toThrow()
  })

  test('a proposta de aprendizado da entrega é uma por demanda', async () => {
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    const e = {
      demandaId,
      projetoId: d.projetoId,
      titulo: d.titulo,
      resumo: 'Página Custos.',
      versao: 'c'.repeat(40),
      origemUrl: null,
    }
    await proporAprendizadoDaEntrega(db, e)
    await proporAprendizadoDaEntrega(db, e)
    const itens = await db.itemDeConhecimento.findMany({ where: { demandaId } })
    expect(itens).toHaveLength(1)
    expect(itens[0]).toMatchObject({ situacao: 'proposta', camada: 'projeto' })
  })
})
