import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/lib/db'
import { limparBanco } from './banco-de-teste'

const enviar = vi.fn()
vi.mock('@/modules/avisos/telegram', () => ({ enviarTelegram: (...a: unknown[]) => enviar(...a) }))

import { chaveDaDemanda } from '@/modules/decidir/model'
import { obterPilha } from '@/modules/decidir/queries'
import { abrirItem } from '@/modules/decidir/service'
import { criarFonteFixtures } from '@/modules/github/fonte-fixtures'
import { criarDemanda } from '@/modules/demandas/service'
import { avisarUmaVez, avisarVarios } from '@/modules/avisos/service'
import { criarTarefasDoCiclo } from '@/worker/tarefas'

const aviso = {
  chave: 'plantao-1',
  titulo: 'Entrega travada',
  projeto: 'Alfa',
  href: '/projetos/x',
}
const agora = new Date('2026-12-07T12:00:00Z')

beforeEach(async () => {
  await limparBanco()
  enviar.mockReset()
  enviar.mockResolvedValue('enviado')
})

afterAll(async () => {
  await db.$disconnect()
})

describe('avisarUmaVez', () => {
  test('primeira vez: novo, grava o evento e manda uma mensagem', async () => {
    expect(await avisarUmaVez(aviso, agora)).toBe('novo')
    expect(enviar).toHaveBeenCalledTimes(1)
    const e = await db.eventoOperacional.findUniqueOrThrow({
      where: { idExterno: 'aviso:plantao-1' },
    })
    expect(e).toMatchObject({
      entidade: 'aviso',
      entidadeId: 'plantao-1',
      tipo: 'aviso_do_plantao',
      origem: 'flow',
      dados: aviso,
    })
    expect(e.em).toEqual(agora)
  })

  test('segunda vez com a mesma chave: repetido e não manda nada', async () => {
    await avisarUmaVez(aviso, agora)
    enviar.mockClear()
    expect(await avisarUmaVez(aviso, agora)).toBe('repetido')
    expect(enviar).not.toHaveBeenCalled()
    expect(await db.eventoOperacional.count()).toBe(1)
  })

  test('Telegram falhando: ainda novo e o evento fica gravado', async () => {
    enviar.mockResolvedValue('falhou')
    expect(await avisarUmaVez(aviso, agora)).toBe('novo')
    expect(await db.eventoOperacional.count()).toBe(1)
  })
})

describe('avisarVarios', () => {
  const varios = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ ...aviso, chave: `lote-${i}`, titulo: `Aviso ${i}` }))

  test('2 avisos novos: 2 mensagens, e os dois voltam como novos', async () => {
    const novos = await avisarVarios(varios(2), agora)
    expect(novos.map((a) => a.chave)).toEqual(['lote-0', 'lote-1'])
    expect(enviar).toHaveBeenCalledTimes(2)
    expect(await db.eventoOperacional.count({ where: { tipo: 'aviso_do_plantao' } })).toBe(2)
  })

  test('10 avisos novos: todos gravados, um resumo só no Telegram', async () => {
    const novos = await avisarVarios(varios(10), agora)
    expect(novos).toHaveLength(10)
    expect(await db.eventoOperacional.count({ where: { tipo: 'aviso_do_plantao' } })).toBe(10)
    expect(enviar).toHaveBeenCalledTimes(1)
    expect(enviar.mock.calls[0]![0]).toMatch(/^10 avisos novos do plantão — veja o Início/)
  })

  test('o mesmo ciclo de novo: nada novo e nenhuma mensagem', async () => {
    await avisarVarios(varios(10), agora)
    enviar.mockClear()
    expect(await avisarVarios(varios(10), agora)).toEqual([])
    expect(enviar).not.toHaveBeenCalled()
  })

  test('só os novos contam: 8 repetidos e 2 novos mandam 2 mensagens', async () => {
    await avisarVarios(varios(8), agora)
    enviar.mockClear()
    const novos = await avisarVarios(varios(10), agora)
    expect(novos.map((a) => a.chave)).toEqual(['lote-8', 'lote-9'])
    expect(enviar).toHaveBeenCalledTimes(2)
  })
})

describe('avisarDoPlantao', () => {
  test('manda um aviso por item técnico, uma vez', async () => {
    const projeto = await db.projeto.create({
      data: { nome: 'Alfa', nomeNormalizado: 'alfa' },
    })
    const repo = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9101),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/alfa',
        urlHtml: 'https://github.com/exemplo/alfa',
        privado: true,
        catalogadoEm: agora,
        projetoId: projeto.id,
      },
    })
    const admin = { usuarioId: 'u-admin', papeis: [{ papel: 'ADMIN' as const, clienteId: null }] }
    await db.usuario.create({
      data: { id: admin.usuarioId, email: 'admin@local.test', nome: 'Admin', senhaHash: 'x' },
    })
    const { id } = await criarDemanda(admin, {
      projetoId: projeto.id,
      repositorioId: repo.id,
      titulo: 'Build quebrou',
      descricao: null,
      nivel: 'aprovar_desenho',
      temTela: false,
      anexos: [],
    })
    await db.demanda.update({
      where: { id },
      data: { espera: 'travada', esperaMotivo: 'falhas_seguidas', esperaDesde: agora },
    })
    const demanda = { id }
    const tarefa = criarTarefasDoCiclo({
      obterFonte: () => null,
      intervaloMs: 60_000,
      ativos: new Set(['decidir', 'demandas'] as never),
    }).find((t) => t.nome === 'avisar-do-plantao')!
    expect(tarefa).toBeDefined()
    await tarefa.executar(agora)
    await tarefa.executar(agora)
    const eventos = await db.eventoOperacional.findMany({ where: { tipo: 'aviso_do_plantao' } })
    expect(eventos).toHaveLength(1)
    expect(eventos[0]!.entidadeId.startsWith(`item:demanda:${demanda.id}:`)).toBe(true)
    expect(eventos[0]!.dados).toMatchObject({
      titulo: 'Build quebrou',
      projeto: 'Alfa',
      href: `/demandas/${demanda.id}`,
    })
    expect(enviar).toHaveBeenCalledTimes(1)
  })

  test('primeiro ciclo com 4 itens técnicos: 4 avisos gravados, um resumo só; o ciclo seguinte, nada', async () => {
    const projeto = await db.projeto.create({ data: { nome: 'Alfa', nomeNormalizado: 'alfa' } })
    const repo = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9103),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/alfa3',
        urlHtml: 'https://github.com/exemplo/alfa3',
        privado: true,
        catalogadoEm: agora,
        projetoId: projeto.id,
      },
    })
    const admin = { usuarioId: 'u-admin3', papeis: [{ papel: 'ADMIN' as const, clienteId: null }] }
    await db.usuario.create({
      data: { id: admin.usuarioId, email: 'admin3@local.test', nome: 'Admin', senhaHash: 'x' },
    })
    for (let i = 0; i < 4; i++) {
      const { id } = await criarDemanda(admin, {
        projetoId: projeto.id,
        repositorioId: repo.id,
        titulo: `Build quebrou ${i}`,
        descricao: null,
        nivel: 'aprovar_desenho',
        temTela: false,
        anexos: [],
      })
      await db.demanda.update({
        where: { id },
        data: { espera: 'travada', esperaMotivo: 'falhas_seguidas', esperaDesde: agora },
      })
    }
    const tarefa = criarTarefasDoCiclo({
      obterFonte: () => null,
      intervaloMs: 60_000,
      ativos: new Set(['decidir', 'demandas'] as never),
    }).find((t) => t.nome === 'avisar-do-plantao')!
    await tarefa.executar(agora)
    expect(await db.eventoOperacional.count({ where: { tipo: 'aviso_do_plantao' } })).toBe(4)
    expect(enviar).toHaveBeenCalledTimes(1)
    expect(enviar.mock.calls[0]![0]).toMatch(/^4 avisos novos do plantão — veja o Início/)
    await tarefa.executar(agora)
    expect(enviar).toHaveBeenCalledTimes(1)
  })

  test('item técnico que o dono guardou continua no plantão e é avisado uma vez', async () => {
    const projeto = await db.projeto.create({ data: { nome: 'Alfa', nomeNormalizado: 'alfa' } })
    const repo = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9102),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/alfa2',
        urlHtml: 'https://github.com/exemplo/alfa2',
        privado: true,
        catalogadoEm: agora,
        projetoId: projeto.id,
      },
    })
    const admin = { usuarioId: 'u-admin2', papeis: [{ papel: 'ADMIN' as const, clienteId: null }] }
    await db.usuario.create({
      data: { id: admin.usuarioId, email: 'admin2@local.test', nome: 'Admin', senhaHash: 'x' },
    })
    const { id } = await criarDemanda(admin, {
      projetoId: projeto.id,
      repositorioId: repo.id,
      titulo: 'Build guardado',
      descricao: null,
      nivel: 'aprovar_desenho',
      temTela: false,
      anexos: [],
    })
    await db.demanda.update({
      where: { id },
      data: { espera: 'travada', esperaMotivo: 'falhas_seguidas', esperaDesde: agora },
    })
    const chave = chaveDaDemanda(id, 'travada', agora)
    const { conversaId } = await abrirItem(admin, chave, agora, {
      fonte: () => criarFonteFixtures(),
    })
    await db.conversa.update({ where: { id: conversaId }, data: { guardadaEm: agora } })
    const pilha = await obterPilha(admin, agora)
    expect(pilha.guardados).toEqual([])
    expect(pilha.doPlantao.map((i) => i.chave)).toEqual([chave])
    const tarefa = criarTarefasDoCiclo({
      obterFonte: () => null,
      intervaloMs: 60_000,
      ativos: new Set(['decidir', 'demandas'] as never),
    }).find((t) => t.nome === 'avisar-do-plantao')!
    await tarefa.executar(agora)
    await tarefa.executar(agora)
    expect(await db.eventoOperacional.count({ where: { tipo: 'aviso_do_plantao' } })).toBe(1)
  })
})

describe('travas da manutenção no plantão (D93)', () => {
  async function travaDaManutencao(
    admin: { usuarioId: string },
    repoId: string,
    projetoId: string,
    categoria: string,
  ) {
    const { id } = await criarDemanda(
      { usuarioId: admin.usuarioId, papeis: [{ papel: 'ADMIN', clienteId: null }] },
      {
        projetoId,
        repositorioId: repoId,
        titulo: `Máquina sem docker (${categoria})`,
        descricao: null,
        nivel: 'aprovar_desenho',
        temTela: false,
        anexos: [],
      },
    )
    await db.demanda.update({
      where: { id },
      data: { espera: 'travada', esperaMotivo: 'a máquina não tem o docker', esperaDesde: agora },
    })
    await db.eventoDaDemanda.create({
      data: {
        idExterno: `travada-${id}`,
        demandaId: id,
        tipo: 'travada',
        origem: 'fabrica',
        em: agora,
        dados: {
          motivo: 'a máquina não tem o docker',
          url: null,
          detalhe: {
            etapa: 'e1',
            tipoDaEtapa: 'implementacao',
            categoria,
            motivo: 'docker ausente',
            tentativas: [],
            prUrl: null,
            falhasTecnicas: 1,
            correcoes: 0,
          },
        },
      },
    })
    return id
  }

  test('ambiente e configuração: fora do Decidir, no plantão e avisadas; orçamento fica de fora', async () => {
    const projeto = await db.projeto.create({ data: { nome: 'Alfa', nomeNormalizado: 'alfa' } })
    const repo = await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(9104),
        instalacaoId: BigInt(1),
        nomeCompleto: 'exemplo/alfa4',
        urlHtml: 'https://github.com/exemplo/alfa4',
        privado: true,
        catalogadoEm: agora,
        projetoId: projeto.id,
      },
    })
    const admin = { usuarioId: 'u-admin4', papeis: [{ papel: 'ADMIN' as const, clienteId: null }] }
    await db.usuario.create({
      data: { id: admin.usuarioId, email: 'admin4@local.test', nome: 'Admin', senhaHash: 'x' },
    })
    const ambiente = await travaDaManutencao(admin, repo.id, projeto.id, 'ambiente')
    const configuracao = await travaDaManutencao(admin, repo.id, projeto.id, 'configuracao')
    await travaDaManutencao(admin, repo.id, projeto.id, 'orcamento')

    const pilha = await obterPilha(admin, agora)
    expect(pilha.doDono).toEqual([])
    expect(pilha.guardados).toEqual([])
    const doPlantao = pilha.doPlantao.map((i) => i.ref.tipo === 'demanda' && i.ref.demandaId)
    expect(doPlantao.sort()).toEqual([ambiente, configuracao].sort())

    const tarefa = criarTarefasDoCiclo({
      obterFonte: () => null,
      intervaloMs: 60_000,
      ativos: new Set(['decidir', 'demandas'] as never),
    }).find((t) => t.nome === 'avisar-do-plantao')!
    await tarefa.executar(agora)
    const avisados = await db.eventoOperacional.findMany({ where: { tipo: 'aviso_do_plantao' } })
    expect(avisados.map((e) => e.entidadeId.split(':')[2]).sort()).toEqual(
      [ambiente, configuracao].sort(),
    )
  })
})

describe('resolverAviso', () => {
  test('grava aviso_resolvido uma vez só', async () => {
    const { resolverAviso } = await import('@/modules/avisos/service')
    await resolverAviso('plantao-1', agora)
    await resolverAviso('plantao-1', agora)
    const eventos = await db.eventoOperacional.findMany({ where: { tipo: 'aviso_resolvido' } })
    expect(eventos.map((e) => e.entidadeId)).toEqual(['plantao-1'])
  })
})
