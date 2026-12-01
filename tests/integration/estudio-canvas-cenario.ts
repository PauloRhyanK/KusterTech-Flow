/**
 * Cenário comum dos testes do pedido de mudança e do turno `desenhar` (E8): dono, cliente fictício, worker da
 * Fábrica e uma ideia em conversa com o Canvas aberto (2 telas; a 2ª com um `data-doop-id`).
 */
import { randomUUID } from 'node:crypto'
import type { Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { abrirCanvas, criarTelaNoCanvas } from '@/modules/estudio/canvas-service'
import { configurarIdeia, criarIdeia } from '@/modules/estudio/service'
import { receberResultadoDoTurno } from '@/modules/fabrica-operacao/planejamento'
import { pedirTarefa } from '@/modules/fabrica-operacao/recepcao'
import { criarWorker, type TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { limparBanco } from './banco-de-teste'

export const AGORA = new Date('2026-11-30T15:00:00.000Z')
export const min = (n: number) => new Date(AGORA.getTime() + n * 60_000)

export const HTML_BASE =
  '<!doctype html><main><h1 data-doop-id="titulo">Seus dados</h1>' +
  '<button data-doop-id="confirmar" data-ir="TELA">Confirmar</button></main>'

export const ELEMENTO = {
  doopId: 'confirmar',
  seletor: 'body>main>button',
  nome: 'Confirmar',
  texto: '',
}

export interface Ambiente {
  admin: Sujeito
  clinica: string
  workerId: string
  token: string
}

export async function prepararAmbiente(email: string): Promise<Ambiente> {
  await limparBanco()
  const usuario = await db.usuario.create({
    data: { email, nome: 'Dono Exemplo', senhaHash: 'x' },
  })
  const admin: Sujeito = { usuarioId: usuario.id, papeis: [{ papel: 'ADMIN', clienteId: null }] }
  const clinica = (
    await db.cliente.create({
      data: { nome: 'Clínica Exemplo', nomeNormalizado: 'clinica exemplo' },
    })
  ).id
  const w = await criarWorker(admin, `oficina-${email.split('@')[0]}`)
  return { admin, clinica, workerId: w.id, token: w.token }
}

/**
 * Ideia em conversa (a fala do dono ainda não lida), canvas com 2 telas e, com `pedido`, um pedido aberto
 * na 2ª tela sobre a v1.
 */
export async function cenario(
  a: Ambiente,
  e: { pedido?: boolean } = {},
): Promise<{
  ideiaId: string
  canvasId: string
  telaId: string
  versaoId: string
  pedidoId: string | null
}> {
  const { ideiaId } = await criarIdeia(
    a.admin,
    { origem: 'ideia', texto: 'Portal Exemplo', clienteId: a.clinica },
    min(-60),
  )
  await configurarIdeia(
    a.admin,
    ideiaId,
    {
      parceiro: 'claude:opus',
      autonomiaDoPlanejamento: 'assistido',
      aprovacaoVisual: 'cada_tela',
      nivelDeExecucao: 'aprovar_desenho',
      escopo: { clientes: [a.clinica], projetos: [], padroes: false },
      ferramentas: {},
    },
    min(-60),
  )
  const { canvasId } = await abrirCanvas(a.admin, ideiaId, min(-50))
  const { telaId, versaoId } = await db.$transaction(async (tx) => {
    await criarTelaNoCanvas(tx, canvasId, {
      nome: 'Escolher horário',
      trilha: 'Paciente',
      formato: 'computador',
      html: '<main>Horários</main>',
      autor: 'conversa',
      resumo: 'Primeira versão',
    })
    return criarTelaNoCanvas(tx, canvasId, {
      nome: 'Seus dados',
      trilha: 'Paciente',
      formato: 'celular',
      html: HTML_BASE,
      autor: 'conversa',
      resumo: 'Primeira versão',
    })
  })
  await db.registroDaIdeia.create({
    data: { ideiaId, tipo: 'decisao', texto: 'Agenda só online', estado: 'aprovada', origem: {} },
  })
  let pedidoId: string | null = null
  if (e.pedido !== false) {
    const pedido = await db.pedidoNaTela.create({
      data: {
        telaId,
        versaoBaseId: versaoId,
        elemento: ELEMENTO,
        texto: 'Deixar o botão maior',
        criadoEm: min(-1),
      },
    })
    pedidoId = pedido.id
  }
  return { ideiaId, canvasId, telaId, versaoId, pedidoId }
}

export async function pedir(a: Ambiente, agora: Date = AGORA): Promise<TarefaParaWorker | null> {
  const r = await pedirTarefa(`Bearer ${a.token}`, agora, 'planejamento,estudio')
  return (r.corpo as { tarefa: TarefaParaWorker | null }).tarefa
}

export const enviar = (
  a: Ambiente,
  t: TarefaParaWorker,
  resultado: Parameters<typeof receberResultadoDoTurno>[1]['resultado'],
  agora: Date = AGORA,
  idExterno: string = randomUUID(),
) =>
  receberResultadoDoTurno(
    a.workerId,
    { idExterno, turnoId: t.execucaoId, geracao: 1, resultado },
    agora,
  )
