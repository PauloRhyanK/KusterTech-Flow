import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { planoDoPrototipo } from '@/modules/estudio/__fixtures__/plano-mestre'
import { pedirCritica, pedirEspecialista } from '@/modules/estudio/especialista-service'
import { obterConversa } from '@/modules/estudio/queries'
import { pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { TRAVA_DA_IDEIA } from '@/modules/estudio/service'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import {
  AGORA,
  canvasCom,
  ideiaEmConversa,
  min,
  prepararAmbiente,
  type Ambiente,
} from './estudio-plano-mestre-cenario'

vi.mock('@/lib/modulos', async (original) => {
  const real = await original<typeof import('@/lib/modulos')>()
  return {
    ...real,
    moduloAtivo: (id: Parameters<typeof real.moduloAtivo>[0]) =>
      id === 'fabrica-operacao' || id === 'estudio' ? true : real.moduloAtivo(id),
  }
})

let a: Ambiente

beforeEach(async () => {
  a = await prepararAmbiente('admin-critica-conversa@local.test')
})

afterAll(async () => {
  await db.$disconnect()
})

async function pedir(agora: Date = AGORA): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio')
  expect(r.status).toBe(200)
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

const responder = (t: TarefaParaWorker, saida: unknown, agora: Date = AGORA) =>
  receberResultadoDoTurno(
    a.workerId,
    {
      idExterno: randomUUID(),
      turnoId: t.execucaoId,
      geracao: 1,
      resultado: { tipo: 'turno', modelo: t.modelo ?? 'sonnet', saida },
    },
    agora,
  )

const CRITICA = {
  mensagem: 'Revisei a conversa e o painel.',
  achados: [
    { gravidade: 'alta', texto: 'Qualquer usuário vê os pacientes. É dado de saúde.' },
    { gravidade: 'media', texto: 'Sem limite de pedidos por celular. Pode encher a agenda.' },
    { gravidade: 'baixa', texto: 'Ordenar o painel por horário.' },
  ],
}

describe('crítico sob pedido na conversa (E15b)', () => {
  test('pedir crítica sem plano mestre cria pedido do crítico com o outro modelo', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const r = await pedirCritica(a.admin, ideiaId, AGORA)
    expect(r.destino).toBe('conversa')
    const pedido = await db.pedidoDeEspecialista.findFirstOrThrow({ where: { ideiaId } })
    // parceiro Opus → crítico Sonnet
    expect(pedido).toMatchObject({
      id: r.destino === 'conversa' ? r.pedidoId : '',
      papel: 'critico',
      modelo: 'claude:sonnet',
      pedidoPor: 'dono',
      estado: 'aberto',
    })
    const t = await pedir()
    expect(t).toMatchObject({ finalidade: 'especialista', modelo: 'sonnet' })
    expect(t?.especialista).toMatchObject({ papel: 'critico' })
  })

  test('clique duplo não cria dois pedidos do crítico', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const r1 = await pedirCritica(a.admin, ideiaId, AGORA)
    const r2 = await pedirCritica(a.admin, ideiaId, min(0.1))
    expect(r2).toEqual(r1)
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(1)
  })

  test('com revisão aberta leva à tela do crítico, sem pedido na conversa', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const telas = await canvasCom(ideiaId, [['aprovada'], ['aprovada'], ['aprovada'], ['aprovada']])
    const ids = telas.map((t) => t.telaId) as [string, string, string, string]
    const pendenciaId = (
      await db.registroDaIdeia.create({
        data: {
          ideiaId,
          tipo: 'pendencia',
          texto: 'WhatsApp ou e-mail?',
          estado: 'aberta',
          bloqueia: true,
          origem: {},
        },
      })
    ).id
    await pedirConsolidacao(
      a.admin,
      ideiaId,
      { projetoId: null, repositorioId: a.repositorioId, temTela: true, telas: ids },
      min(-1),
    )
    const t = await pedir()
    expect(t?.finalidade).toBe('consolidar')
    const plano = planoDoPrototipo({ repositorioId: a.repositorioId, telas: ids, pendenciaId })
    expect(await responder(t!, plano)).toBe('aplicado')
    expect(await pedirCritica(a.admin, ideiaId, min(1))).toEqual({ destino: 'critica' })
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(0)
    // a revisão sem crítica continua na vez do crítico do plano
    expect((await pedir(min(2)))?.finalidade).toBe('criticar_plano')
  })

  test('bloqueador da conversa vira pendência que bloqueia; a mensagem é do crítico', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirCritica(a.admin, ideiaId, AGORA)
    const t = await pedir()
    expect(await responder(t!, CRITICA, min(1))).toBe('aplicado')
    const m = await db.mensagemDaIdeia.findUniqueOrThrow({ where: { turnoId: t!.execucaoId } })
    expect(m).toMatchObject({ autor: 'critico', papel: 'critico', texto: CRITICA.mensagem })
    const pendencias = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'pendencia' },
    })
    expect(pendencias).toHaveLength(1)
    expect(pendencias[0]).toMatchObject({
      texto: 'Qualquer usuário vê os pacientes. É dado de saúde.',
      estado: 'aberta',
      bloqueia: true,
      origem: { critico: m.id },
    })
  })

  test('importante e sugestão não viram registro', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirCritica(a.admin, ideiaId, AGORA)
    const t = await pedir()
    const antes = await db.registroDaIdeia.count({ where: { ideiaId } })
    await responder(t!, { ...CRITICA, achados: CRITICA.achados.slice(1) }, min(1))
    expect(await db.registroDaIdeia.count({ where: { ideiaId } })).toBe(antes)
    const turno = await db.turnoDePlanejamento.findUniqueOrThrow({ where: { id: t!.execucaoId } })
    expect(turno.resultado).toMatchObject({ achados: CRITICA.achados.slice(1) })
  })

  test('leitor sem permissão ou sem podeVerIdeia não pede', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const leitor: Sujeito = { usuarioId: 'x', papeis: [{ papel: 'LEITOR', clienteId: null }] }
    await expect(pedirCritica(leitor, ideiaId, AGORA)).rejects.toBeInstanceOf(ErroDeAutorizacao)
    await expect(
      pedirCritica(a.admin, '00000000-0000-4000-8000-000000000000', AGORA),
    ).rejects.toThrow('Ideia não encontrada.')
  })

  test('a conversa mostra a fila, os achados agrupáveis e a pendência do bloqueador esperando o dono', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirCritica(a.admin, ideiaId, AGORA)
    const antes = await obterConversa(a.admin, ideiaId, AGORA)
    expect(antes!.especialistas.fila).toEqual([
      expect.objectContaining({ papel: 'critico', rotulo: 'Crítico', estado: 'aberto' }),
    ])
    expect(antes!.especialistas.padrao).toBe('claude:sonnet')
    expect(antes!.especialistas.papeis.map((p) => p.valor)).toEqual([
      'seguranca',
      'dados',
      'interface',
      'segunda_opiniao',
    ])
    const t = await pedir()
    await responder(t!, CRITICA, min(1))
    const tela = await obterConversa(a.admin, ideiaId, min(2))
    expect(tela!.especialistas.fila).toEqual([])
    const fala = tela!.mensagens.find((m) => m.autor === 'critico')
    expect(fala).toMatchObject({ rotulo: 'Crítico · Claude Sonnet' })
    expect(fala!.achados).toEqual([
      {
        classe: 'bloqueador',
        titulo: 'Qualquer usuário vê os pacientes.',
        detalhe: 'É dado de saúde.',
      },
      {
        classe: 'importante',
        titulo: 'Sem limite de pedidos por celular.',
        detalhe: 'Pode encher a agenda.',
      },
      { classe: 'sugestao', titulo: 'Ordenar o painel por horário.', detalhe: '' },
    ])
    const pendencia = tela!.painel.pendencias.find((p) => p.texto.startsWith('Qualquer'))
    expect(pendencia).toMatchObject({
      selo: { texto: 'Espera você' },
      detalhe: 'bloqueia o plano',
    })
    // desde o #388 a pendência que bloqueia vai para o `aguarda` das filhas no plano mestre (ou deixa a
    // resposta "uma" inválida); por isso não trava mais o botão Consolidar
    expect(tela!.consolidar.ok).toBe(true)
  })

  test('a proposta do especialista mostra a origem "especialista em segurança" no painel', async () => {
    const ideiaId = await ideiaEmConversa(a)
    await pedirEspecialista(
      a.admin,
      ideiaId,
      { papel: 'seguranca', modelo: 'claude:sonnet', pergunta: '' },
      AGORA,
    )
    const t = await pedir()
    await responder(
      t!,
      { mensagem: 'Dado de saúde.', propostas: { decisoes: [{ texto: 'Não pedir o motivo' }] } },
      min(1),
    )
    const tela = await obterConversa(a.admin, ideiaId, min(2))
    expect(tela!.painel.decisoes.find((d) => d.texto === 'Não pedir o motivo')).toMatchObject({
      selo: { texto: 'Proposta' },
      detalhe: 'especialista em segurança',
    })
  })

  test('corrida: o plano mestre nasce enquanto o pedido de crítica espera a trava → tela do crítico, sem pedido', async () => {
    const ideiaId = await ideiaEmConversa(a)
    let critica: ReturnType<typeof pedirCritica> | undefined
    await db.$transaction(async (tx) => {
      // quem consolida segura a ideia e cria o plano; o pedido de crítica chega no meio
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      critica = pedirCritica(a.admin, ideiaId, AGORA)
      await new Promise((r) => setTimeout(r, 400))
      await tx.planoMestre.create({
        data: { ideiaId, projetoId: a.portal, titulo: 'Agenda online', estado: 'consolidando' },
      })
    })
    expect(await critica!).toEqual({ destino: 'critica' })
    expect(await db.pedidoDeEspecialista.count({ where: { ideiaId } })).toBe(0)
  })

  test('consolidar e pedir crítica juntos: nunca pedido do crítico da conversa com plano na mesa', async () => {
    const ideiaId = await ideiaEmConversa(a)
    const telas = await canvasCom(ideiaId, [['aprovada']])
    const [, r] = await Promise.all([
      pedirConsolidacao(
        a.admin,
        ideiaId,
        {
          projetoId: null,
          repositorioId: a.repositorioId,
          temTela: true,
          telas: [telas[0]!.telaId],
        },
        AGORA,
      ),
      pedirCritica(a.admin, ideiaId, AGORA),
    ])
    const pedidos = await db.pedidoDeEspecialista.count({ where: { ideiaId } })
    // ou o pedido entrou antes do plano (conversa), ou viu o plano (tela do crítico)
    expect(r.destino === 'critica' ? pedidos === 0 : pedidos === 1).toBe(true)
  })

  test('dois críticos com o mesmo bloqueador não repetem a pendência', async () => {
    const ideiaId = await ideiaEmConversa(a)
    for (const n of [1, 2]) {
      await pedirCritica(a.admin, ideiaId, min(n * 10))
      const t = await pedir(min(n * 10 + 1))
      expect(t?.especialista).toMatchObject({ papel: 'critico' })
      await responder(
        t!,
        {
          mensagem: `Rodada ${n}.`,
          achados: [
            {
              gravidade: 'alta',
              texto:
                n === 1
                  ? 'Qualquer usuário vê os pacientes. É dado de saúde.'
                  : 'Persiste: qualquer usuário vê os pacientes! Ninguém limitou.',
            },
            { gravidade: 'alta', texto: 'Sem login no painel.' },
          ],
        },
        min(n * 10 + 2),
      )
    }
    const pendencias = await db.registroDaIdeia.findMany({
      where: { ideiaId, tipo: 'pendencia', estado: 'aberta' },
      orderBy: { criadoEm: 'asc' },
    })
    expect(pendencias.map((p) => p.texto)).toEqual([
      'Qualquer usuário vê os pacientes. É dado de saúde.',
      'Sem login no painel.',
    ])
  })
})
