import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { MODELO_PADRAO } from '@/modules/demandas/model'
import {
  CLIENTES_FORA_DO_PROJETO,
  configurarIdeia,
  consolidarIdeia,
  criarIdeia,
} from '@/modules/estudio/service'
import { consolidarNaDemanda } from '@/modules/estudio/plano-mestre-service'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { limparBanco } from './banco-de-teste'
import { cifraDeTeste } from './chave-de-teste'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' ? true : real.moduloAtivo(id),
  }
})

const AGORA = new Date('2026-11-30T15:00:00.000Z')
const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

let admin: Sujeito
let clinica: string
let portal: string
let repo: string

async function repositorio(projetoId: string, n: number): Promise<string> {
  return (
    await db.repositorioGitHub.create({
      data: {
        githubId: BigInt(7700 + n),
        instalacaoId: BigInt(1),
        nomeCompleto: `exemplo/portal-${n}`,
        urlHtml: `https://github.com/exemplo/portal-${n}`,
        privado: false,
        projetoId,
        vinculadoEm: AGORA,
        catalogadoEm: AGORA,
      } as never,
    })
  ).id
}

beforeEach(async () => {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email: 'admin-consolidar@local.test', nome: 'Paulo', senhaHash: 'x' },
  })
  admin = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  portal = (
    await db.projeto.create({
      data: {
        nome: 'Portal Exemplo',
        nomeNormalizado: 'portal exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: clinica } },
      },
    })
  ).id
  repo = await repositorio(portal, 1)
})

afterAll(async () => {
  await db.$disconnect()
})

/** Ideia em conversa, com decisões, pendência e material no painel. */
async function ideiaEmConversa(
  o: {
    projetoId?: string | null
    clienteId?: string | null
    nivel?: 'aprovar_desenho' | 'vai_sozinho'
  } = {},
): Promise<string> {
  const { ideiaId } = await criarIdeia(
    admin,
    {
      origem: 'ideia',
      texto: 'Agenda online da Clínica Exemplo',
      clienteId: o.clienteId === undefined ? clinica : o.clienteId,
      projetoId: o.projetoId === undefined ? portal : o.projetoId,
    },
    min(-60),
  )
  await configurarIdeia(
    admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: o.nivel ?? 'aprovar_desenho',
      escopo: { clientes: [clinica], projetos: [], padroes: false },
      ferramentas: {},
    },
    min(-60),
  )
  const registro = (texto: string, tipo: string, estado: string, bloqueia = false) =>
    db.registroDaIdeia.create({
      data: { ideiaId, tipo, texto, estado, bloqueia, origem: { ref: 'teste' } },
    })
  await registro('Paciente marca pelo celular.', 'decisao', 'aprovada')
  await registro('Retorno só até 30 dias.', 'decisao', 'aprovada')
  await registro('Cobrar taxa de marcação.', 'decisao', 'recusada')
  await registro('Lembrete por SMS.', 'decisao', 'proposta')
  await registro('Quem pode cancelar?', 'pendencia', 'aberta')
  await db.materialDaIdeia.create({
    data: { ideiaId, tipo: 'referencia', titulo: 'Caderno da recepção', origem: { ref: 'x' } },
  })
  return ideiaId
}

const consolidar = (ideiaId: string, extra: Partial<Parameters<typeof consolidarIdeia>[2]> = {}) =>
  consolidarIdeia(
    admin,
    ideiaId,
    { projetoId: null, repositorioId: null, temTela: true, ...extra },
    AGORA,
  )

describe('consolidar a ideia', () => {
  test('consolidar cria a demanda v2 com ideiaId, nível da ideia e a descrição das decisões', async () => {
    const ideiaId = await ideiaEmConversa({ nivel: 'vai_sozinho' })
    const { demandaId } = await consolidar(ideiaId)
    const d = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(d).toMatchObject({
      ideiaId,
      motor: 'v2',
      nivel: 'VAI_SOZINHO',
      projetoId: portal,
      repositorioId: repo,
      temTela: true,
      titulo: 'Agenda online da Clínica Exemplo',
      criadaPorId: admin.usuarioId,
      // a conversa não escolhe o executor da demanda: o modelo continua com a Fábrica
      modeloEscolhido: null,
    })
    expect(d.descricao).toContain('- Paciente marca pelo celular.')
    expect(d.descricao).toContain('- Retorno só até 30 dias.')
    expect(d.descricao).toContain('Ficou em aberto:\n- Quem pode cancelar?')
    expect(d.descricao).toContain('Materiais:\n- Caderno da recepção')
    expect(d.descricao).not.toContain('Cobrar taxa')
    expect(d.descricao).not.toContain('Lembrete por SMS')
  })

  test('nunca nasce planejar_comigo e aceita outro título', async () => {
    const ideiaId = await ideiaEmConversa()
    const { demandaId } = await consolidar(ideiaId, { titulo: 'Agenda online', temTela: false })
    expect(await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).toMatchObject({
      nivel: 'APROVAR_DESENHO',
      titulo: 'Agenda online',
      temTela: false,
    })
  })

  test('o planejamento pesado guardado na ideia vai para a demanda', async () => {
    const ideiaId = await ideiaEmConversa()
    await db.ideia.update({ where: { id: ideiaId }, data: { planejamentoPesado: true } })
    const { demandaId } = await consolidar(ideiaId)
    expect(
      (await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).planejamentoPesado,
    ).toBe(true)
  })

  test('o modelo escolhido no formulário vai para a demanda (nenhuma troca calada)', async () => {
    const ideiaId = await ideiaEmConversa()
    await db.ideia.update({ where: { id: ideiaId }, data: { modeloEscolhido: 'claude:opus' } })
    const { demandaId } = await consolidar(ideiaId)
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).modeloEscolhido).toBe(
      'claude:opus',
    )
  })

  test('a fila de contas e os tetos da ideia vão para a demanda', async () => {
    const ideiaId = await ideiaEmConversa()
    // a fila exige o modelo escolhido e o teto só vale com a chave de API nela
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api',
        tipo: 'api',
        chaveApiCifrada: cifraDeTeste(),
        executor: 'claude',
        rotulo: 'Chave de API',
        ordem: 0,
        ligada: true,
        modeloPadrao: 'sonnet',
        modelos: ['opus', 'sonnet', 'haiku'],
      },
    })
    await db.ideia.update({
      where: { id: ideiaId },
      data: {
        modeloEscolhido: 'claude:opus',
        filaDeContas: ['fabrica-reserva', 'fabrica-api'],
        tetosApiUsd: { 'fabrica-api': 12.5 },
      },
    })
    const { demandaId } = await consolidar(ideiaId)
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(demanda.filaDeContas).toEqual(['fabrica-reserva', 'fabrica-api'])
    expect(demanda.tetosApiUsd).toEqual({ 'fabrica-api': 12.5 })
  })

  test('conta da fila que não está mais ligada sai da herança; sem a chave, o teto sai junto', async () => {
    const ideiaId = await ideiaEmConversa()
    await db.contaDeExecucao.create({
      data: {
        chave: 'fabrica-api',
        tipo: 'api',
        chaveApiCifrada: cifraDeTeste(),
        executor: 'claude',
        rotulo: 'Chave de API',
        ordem: 0,
        ligada: false,
        modeloPadrao: 'sonnet',
        modelos: ['opus', 'sonnet', 'haiku'],
      },
    })
    await db.ideia.update({
      where: { id: ideiaId },
      data: {
        modeloEscolhido: 'claude:opus',
        filaDeContas: ['fabrica-reserva', 'fabrica-api'],
        tetosApiUsd: { 'fabrica-api': 12.5 },
      },
    })
    const { demandaId } = await consolidar(ideiaId)
    const demanda = await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })
    expect(demanda.filaDeContas).toEqual(['fabrica-reserva'])
    expect(demanda.tetosApiUsd).toEqual({})
  })

  test('a ideia vira consolidada', async () => {
    const ideiaId = await ideiaEmConversa()
    await consolidar(ideiaId)
    expect(await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).toMatchObject({
      estado: 'consolidada',
    })
  })

  test('segunda chamada → "Esta ideia já virou demanda." e uma demanda só', async () => {
    const ideiaId = await ideiaEmConversa()
    const [a, b] = await Promise.allSettled([consolidar(ideiaId), consolidar(ideiaId)])
    const falhas = [a, b].filter((r) => r.status === 'rejected')
    expect(falhas).toHaveLength(1)
    expect((falhas[0] as PromiseRejectedResult).reason.message).toBe('Esta ideia já virou demanda.')
    await expect(consolidar(ideiaId)).rejects.toThrow('Esta ideia já virou demanda.')
    expect(await db.demanda.count({ where: { ideiaId } })).toBe(1)
  })

  test('pendência que bloqueia impede, sem criar demanda', async () => {
    const ideiaId = await ideiaEmConversa()
    await db.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'pendencia',
        texto: 'Precisa de pagamento?',
        estado: 'aberta',
        bloqueia: true,
        origem: { ref: 'teste' },
      },
    })
    await expect(consolidar(ideiaId)).rejects.toThrow(
      'Responda o que está esperando você antes de consolidar.',
    )
    expect(await db.demanda.count()).toBe(0)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe('explorando')
  })

  test('turno do parceiro em curso impede', async () => {
    const ideiaId = await ideiaEmConversa()
    await db.turnoDePlanejamento.create({
      data: {
        ideiaId,
        finalidade: 'conversar',
        iniciadoEm: AGORA,
        reservaExpiraEm: min(10),
      } as never,
    })
    await expect(consolidar(ideiaId)).rejects.toThrow('Espere o parceiro terminar a resposta.')
    expect(await db.demanda.count()).toBe(0)
  })

  test('turno aberto com a reserva vencida não impede e é encerrado como obsoleto', async () => {
    const ideiaId = await ideiaEmConversa()
    const turno = await db.turnoDePlanejamento.create({
      data: {
        ideiaId,
        finalidade: 'conversar',
        iniciadoEm: min(-30),
        reservaExpiraEm: min(-5),
      } as never,
    })
    await consolidar(ideiaId)
    const t = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turno.id } })
    expect(t.encerradoEm).not.toBeNull()
    expect(t.reservaExpiraEm).toBeNull()
    expect(t.resultado).toMatchObject({ tipo: 'obsoleto' })
  })

  test('projeto legado → motivo de podeConsolidar', async () => {
    await db.projeto.update({ where: { id: portal }, data: { motorPadrao: 'legado' } })
    const ideiaId = await ideiaEmConversa()
    await expect(consolidar(ideiaId)).rejects.toThrow(
      'Este projeto ainda usa o motor antigo; mude o motor do projeto para consolidar.',
    )
    expect(await db.demanda.count()).toBe(0)
  })

  test('ideia sem projeto e sem projetoId → "Escolha o projeto onde a demanda vai nascer."', async () => {
    const ideiaId = await ideiaEmConversa({ projetoId: null })
    await expect(consolidar(ideiaId)).rejects.toThrow(
      'Escolha o projeto onde a demanda vai nascer.',
    )
    expect(await db.demanda.count()).toBe(0)
  })

  test('ideia sem projeto: o projeto escolhido fica na ideia e na demanda', async () => {
    const ideiaId = await ideiaEmConversa({ projetoId: null })
    const { demandaId } = await consolidar(ideiaId, { projetoId: portal })
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).projetoId).toBe(
      portal,
    )
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).projetoId).toBe(portal)
  })

  test('ideia sem cliente nem projeto não leva o que leu de um cliente para o projeto de outro', async () => {
    const loja = await db.cliente.create({
      data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' },
    })
    const vitrine = await db.projeto.create({
      data: {
        nome: 'Vitrine Exemplo',
        nomeNormalizado: 'vitrine exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: loja.id } },
      },
    })
    await repositorio(vitrine.id, 4)
    // a conversa leu o conhecimento da Clínica (escopo), mas a ideia não tem cliente
    const ideiaId = await ideiaEmConversa({ projetoId: null, clienteId: null })
    await expect(consolidar(ideiaId, { projetoId: vitrine.id })).rejects.toThrow(
      CLIENTES_FORA_DO_PROJETO,
    )
    expect(await db.demanda.count()).toBe(0)
    // o projeto da Clínica serve
    const { demandaId } = await consolidar(ideiaId, { projetoId: portal })
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).projetoId).toBe(
      portal,
    )
  })

  test('projeto de outro cliente é recusado', async () => {
    const loja = await db.cliente.create({
      data: { nome: 'Loja Exemplo', nomeNormalizado: 'loja exemplo' },
    })
    const vitrine = await db.projeto.create({
      data: {
        nome: 'Vitrine Exemplo',
        nomeNormalizado: 'vitrine exemplo',
        motorPadrao: 'v2',
        clientes: { create: { clienteId: loja.id } },
      },
    })
    await repositorio(vitrine.id, 2)
    const ideiaId = await ideiaEmConversa({ projetoId: null })
    await expect(consolidar(ideiaId, { projetoId: vitrine.id })).rejects.toThrow(
      'O projeto não é desse cliente.',
    )
    expect(await db.demanda.count()).toBe(0)
  })

  test('projeto com dois repositórios pede o repositório', async () => {
    const outro = await repositorio(portal, 3)
    const ideiaId = await ideiaEmConversa()
    await expect(consolidar(ideiaId)).rejects.toThrow('Escolha o repositório da demanda.')
    const { demandaId } = await consolidar(ideiaId, { repositorioId: outro })
    expect((await db.demanda.findUniqueOrThrow({ where: { id: demandaId } })).repositorioId).toBe(
      outro,
    )
  })

  test('quem não gerencia não consolida', async () => {
    const ideiaId = await ideiaEmConversa()
    const leitor: Sujeito = {
      usuarioId: admin.usuarioId,
      papeis: [{ papel: 'LEITOR', clienteId: null }],
    }
    await expect(
      consolidarIdeia(leitor, ideiaId, { projetoId: null, repositorioId: null, temTela: true }),
    ).rejects.toThrow()
    expect(await db.demanda.count()).toBe(0)
  })
})

describe('consolidar na demanda de origem', () => {
  async function demandaDeOrigem(): Promise<string> {
    const d = await db.demanda.create({
      data: {
        projetoId: portal,
        repositorioId: repo,
        titulo: 'Agenda online',
        descricao: 'Pedido original',
        motor: 'v2',
        nivel: 'APROVAR_DESENHO',
        temTela: false,
        criadaPorId: admin.usuarioId,
        origem: 'FLOW',
        etapas: MODELO_PADRAO as never,
        etapaAtual: 'recebida',
      } as never,
    })
    return d.id
  }

  test('grava a descrição como resposta do dono, consolida a ideia e não cria demanda nova', async () => {
    const ideiaId = await ideiaEmConversa()
    const demandaId = await demandaDeOrigem()
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId } })
    const turno = await db.turnoDePlanejamento.create({
      data: { ideiaId, finalidade: 'conversar', iniciadoEm: min(-5) } as never,
    })
    const antes = await db.demanda.count()

    const r = await consolidarNaDemanda(admin, ideiaId, AGORA)

    expect(r).toEqual({ demandaId })
    expect(await db.demanda.count()).toBe(antes)
    const m = await db.mensagemDoPlanejamento.findMany({ where: { demandaId } })
    expect(m).toHaveLength(1)
    expect(m[0]).toMatchObject({ autor: 'dono', tipo: 'resposta' })
    expect(m[0]!.texto.length).toBeLessThanOrEqual(4000)
    expect(m[0]!.texto).toContain('- Paciente marca pelo celular.')
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).toBe(
      'consolidada',
    )
    const t = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: turno.id } })
    expect(t.encerradoEm).not.toBeNull()
    expect(t.resultado).toMatchObject({ tipo: 'obsoleto' })
  })

  test('consolidar repetido não grava uma segunda resposta na demanda', async () => {
    const ideiaId = await ideiaEmConversa()
    const demandaId = await demandaDeOrigem()
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId } })

    await consolidarNaDemanda(admin, ideiaId, AGORA)
    await expect(consolidarNaDemanda(admin, ideiaId, min(1))).rejects.toThrow(
      'Esta ideia já virou demanda.',
    )

    expect(await db.mensagemDoPlanejamento.count({ where: { demandaId } })).toBe(1)
  })

  test('dois envios simultâneos gravam uma resposta só', async () => {
    const ideiaId = await ideiaEmConversa()
    const demandaId = await demandaDeOrigem()
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId } })
    const antes = await db.demanda.count()

    const r = await Promise.allSettled([
      consolidarNaDemanda(admin, ideiaId, AGORA),
      consolidarNaDemanda(admin, ideiaId, AGORA),
    ])

    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    const recusa = r.find((x) => x.status === 'rejected') as PromiseRejectedResult
    expect(String(recusa.reason)).toContain('Esta ideia já virou demanda.')
    expect(await db.mensagemDoPlanejamento.count({ where: { demandaId } })).toBe(1)
    expect(await db.demanda.count()).toBe(antes)
  })

  test('demanda encerrada entre a conferência e a trava: nada gravado, ideia segue em conversa', async () => {
    const ideiaId = await ideiaEmConversa()
    const demandaId = await demandaDeOrigem()
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId } })
    // outra conexão segura a trava do planejamento e entrega a demanda enquanto o envio espera
    let envio!: Promise<unknown>
    await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
      envio = consolidarNaDemanda(admin, ideiaId, AGORA)
      envio.catch(() => undefined)
      await new Promise((ok) => setTimeout(ok, 300))
      await tx.demanda.update({ where: { id: demandaId }, data: { entregueEm: AGORA } })
    })

    await expect(envio).rejects.toThrow('A demanda já foi entregue ou encerrada.')
    expect(await db.mensagemDoPlanejamento.count({ where: { demandaId } })).toBe(0)
    expect((await db.ideia.findUniqueOrThrow({ where: { id: ideiaId } })).estado).not.toBe(
      'consolidada',
    )
  })

  test('recusa demanda encerrada e ideia sem demanda de origem', async () => {
    const ideiaId = await ideiaEmConversa()
    await expect(consolidarNaDemanda(admin, ideiaId, AGORA)).rejects.toThrow(
      'Esta ideia não nasceu de uma demanda.',
    )
    const demandaId = await demandaDeOrigem()
    await db.ideia.update({ where: { id: ideiaId }, data: { demandaId } })
    await db.demanda.update({ where: { id: demandaId }, data: { entregueEm: AGORA } })
    await expect(consolidarNaDemanda(admin, ideiaId, AGORA)).rejects.toThrow(
      'A demanda já foi entregue ou encerrada.',
    )
  })
})
