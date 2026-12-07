/**
 * Endpoint de ferramentas do parceiro para o worker (E5): "o agente pede, o worker busca". O worker
 * autentica com o token `fw_`; o turno tem de ser `conversar` (ou `especialista`, E12, ou `consolidar`, E13a),
 * aberto e reservado para ele. A ferramenta tem de estar entre as liberadas do turno (e não desligada depois),
 * cada turno faz até 9 chamadas, e o escopo é o **atual** da ideia, relido a cada chamada. O que foi devolvido fica em `turno.ferramentas.chamadas` na
 * mesma transação: é a lista de refs que `aplicarDaConversa` aceita.
 *
 * `ler_projeto` só autoriza (ref do projeto inteiro). Depois de ler, o worker manda `{ leitura }` no mesmo
 * endpoint com os caminhos que leu de fato: só os que foram pedidos naquela chamada viram ref de arquivo.
 */
import { lerCobertura, registrarLeitura, type Cobertura } from './cobertura'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { lerCorpo } from '@/modules/fabrica-operacao/recepcao'
import { autenticarWorker } from '@/modules/fabrica-operacao/service'
import { resumirErroParaLog } from '@/modules/github/model'
import { z } from 'zod'
import { leituraDoProjetoSchema, pedidoDeFerramentaSchema, refSchema } from './contrato'
import { modosDasFerramentas, msDaFerramenta } from './ferramentas'
import { executarFerramenta, MAX_CHAMADAS_POR_TURNO } from './ferramentas-do-flow'
import { escopoPermitido, lerEscopo } from './model'
import { lerFerramentasDoTurno } from './turno'

/** Turnos do Estúdio que pedem ferramenta ao Flow: a conversa, o `consolidar` (E13a) e o `detalhar_etapa`. */
const TURNOS_COM_FERRAMENTAS: readonly string[] = [
  'conversar',
  'especialista',
  'consolidar',
  'detalhar_etapa',
]

type Status = 200 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OBSOLETO = { status: 409 as const, corpo: { resultado: 'obsoleto' } }
const NAO_LIBERADA = { status: 403 as const, corpo: { erro: 'Ferramenta não liberada.' } }
const FORA_DO_ESCOPO = { status: 403 as const, corpo: { erro: 'Fora do escopo.' } }

export async function usarFerramenta(
  authorization: string | null,
  turnoId: string,
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<{ status: Status; corpo: object }> {
  try {
    if (!moduloAtivo('estudio')) return { status: 404, corpo: { erro: 'Não encontrado.' } }
    const worker = await autenticarWorker(authorization)
    if (worker === null) return { status: 401, corpo: { erro: 'Não autorizado.' } }
    if (!UUID.test(turnoId)) return OBSOLETO
    const lido = await lerCorpo(e, z.union([pedidoDeFerramentaSchema, leituraDoProjetoSchema]))
    if ('erro' in lido) return lido.erro
    const corpo = lido.dados

    return await db.$transaction(async (tx) => {
      // uma chamada por vez no turno: a contagem e a lista de refs não se perdem
      await tx.$queryRaw`SELECT id FROM "TurnoDePlanejamento" WHERE id = ${turnoId} FOR UPDATE`
      const turno = await tx.turnoDePlanejamento.findUnique({
        where: { id: turnoId },
        select: {
          ideiaId: true,
          workerId: true,
          encerradoEm: true,
          finalidade: true,
          ferramentas: true,
          cobertura: true,
        },
      })
      if (
        !turno ||
        turno.ideiaId === null ||
        turno.workerId !== worker.id ||
        turno.encerradoEm !== null ||
        // o especialista (E12) e o consolidar (E13a) usam as mesmas ferramentas do parceiro, com o que o turno liberou
        !TURNOS_COM_FERRAMENTAS.includes(turno.finalidade)
      ) {
        return OBSOLETO
      }
      const ideia = await tx.ideia.findUnique({
        where: { id: turno.ideiaId },
        select: { id: true, escopo: true, ferramentas: true },
      })
      if (!ideia) return OBSOLETO
      const guardado = (
        typeof turno.ferramentas === 'object' && turno.ferramentas !== null ? turno.ferramentas : {}
      ) as Record<string, unknown>
      const anteriores: Record<string, unknown>[] = Array.isArray(guardado.chamadas)
        ? guardado.chamadas
        : []
      const gravar = (chamadas: Record<string, unknown>[], cobertura?: Cobertura) =>
        tx.turnoDePlanejamento.update({
          where: { id: turnoId },
          data: {
            ferramentas: { ...guardado, chamadas } as Prisma.InputJsonValue,
            ...(cobertura ? { cobertura: cobertura as unknown as Prisma.InputJsonValue } : {}),
          },
        })

      if ('leitura' in corpo) {
        const { projetoId, caminhos } = corpo.leitura
        const escopo = lerEscopo(ideia.escopo)
        if (!escopoPermitido({ id: ideia.id, escopo }, { tipo: 'projeto', projetoId })) {
          return FORA_DO_ESCOPO
        }
        const i = anteriores.findLastIndex(
          (c) => c?.nome === 'ler_projeto' && c?.projetoId === projetoId,
        )
        if (i < 0) return { status: 403 as const, corpo: { erro: 'Leitura não pedida.' } }
        const chamada = anteriores[i]!
        const pedidos = new Set(Array.isArray(chamada.pedidos) ? chamada.pedidos : [])
        const refsAntes = Array.isArray(chamada.refs) ? (chamada.refs as string[]) : []
        const novas = caminhos
          .filter((c) => pedidos.has(c))
          .map((c) => `projeto:${projetoId}:${c}`)
          .filter((r) => refSchema.safeParse(r).success)
        const refs = [...new Set([...refsAntes, ...novas])]
        // E21: o tempo da leitura no worker (número de fora: limitado; inválido não muda o que havia)
        const msNoWorker = msDaFerramenta(corpo.leitura.ms)
        await gravar(
          anteriores.map((c, j) =>
            j === i ? { ...c, refs, ...(msNoWorker === null ? {} : { msNoWorker }) } : c,
          ),
        )
        return { status: 200 as const, corpo: { refs: [...new Set(novas)] } }
      }

      const pedido = corpo
      const doTurno = lerFerramentasDoTurno(turno.ferramentas)
      // liberada quando o turno começou e não desligada pelo dono depois
      if (
        !doTurno.liberadas.includes(pedido.ferramenta) ||
        modosDasFerramentas(ideia.ferramentas)[pedido.ferramenta] === 'nao'
      ) {
        return NAO_LIBERADA
      }
      if (doTurno.chamadas.length >= MAX_CHAMADAS_POR_TURNO) {
        return { status: 429 as const, corpo: { erro: 'Limite de chamadas deste turno.' } }
      }
      const inicio = performance.now()
      const r = await executarFerramenta(
        tx,
        { id: ideia.id, escopo: lerEscopo(ideia.escopo) },
        pedido,
        agora,
      )
      if (!r.ok) return FORA_DO_ESCOPO
      // E21: tempo da ferramenta medido aqui, no servidor
      const ms = msDaFerramenta(performance.now() - inicio)

      // o que o agente pediu com `ler_material` entra na cobertura do turno (turno antigo, sem cobertura, não)
      const cobertura = lerCobertura(turno.cobertura)
      await gravar(
        [
          ...anteriores,
          { nome: pedido.ferramenta, em: agora.toISOString(), refs: r.refs, ms, ...r.extras },
        ],
        cobertura !== null && r.resultado.ferramenta === 'ler_material'
          ? registrarLeitura(cobertura, r.resultado.arquivos)
          : undefined,
      )
      await tx.consultaDeConhecimento.create({
        data: { finalidade: 'estudio', termos: r.termos, resultados: r.refs, criadaEm: agora },
      })
      return { status: 200 as const, corpo: r.resultado }
    })
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'ferramenta do Estúdio falhou')
    return { status: 500, corpo: { erro: 'Falha interna.' } }
  }
}
