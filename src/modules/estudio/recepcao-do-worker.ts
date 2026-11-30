/**
 * Endpoint de ferramentas do parceiro para o worker (E5): "o agente pede, o worker busca". O worker
 * autentica com o token `fw_`; o turno tem de ser `conversar`, aberto e reservado para ele. A ferramenta tem
 * de estar entre as liberadas do turno (e não desligada depois), cada turno faz até 9 chamadas, e o escopo é
 * o **atual** da ideia, relido a cada chamada. O que foi devolvido fica em `turno.ferramentas.chamadas` na
 * mesma transação: é a lista de refs que `aplicarDaConversa` aceita.
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { lerCorpo } from '@/modules/fabrica-operacao/recepcao'
import { autenticarWorker } from '@/modules/fabrica-operacao/service'
import { resumirErroParaLog } from '@/modules/github/model'
import { pedidoDeFerramentaSchema } from './contrato'
import { modosDasFerramentas } from './ferramentas'
import { executarFerramenta, MAX_CHAMADAS_POR_TURNO } from './ferramentas-do-flow'
import { lerEscopo } from './model'
import { lerFerramentasDoTurno } from './turno'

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
    const lido = await lerCorpo(e, pedidoDeFerramentaSchema)
    if ('erro' in lido) return lido.erro
    const pedido = lido.dados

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
        },
      })
      if (
        !turno ||
        turno.ideiaId === null ||
        turno.workerId !== worker.id ||
        turno.encerradoEm !== null ||
        turno.finalidade !== 'conversar'
      ) {
        return OBSOLETO
      }
      const ideia = await tx.ideia.findUnique({
        where: { id: turno.ideiaId },
        select: { id: true, escopo: true, ferramentas: true },
      })
      if (!ideia) return OBSOLETO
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
      const r = await executarFerramenta(
        tx,
        { id: ideia.id, escopo: lerEscopo(ideia.escopo) },
        pedido,
        agora,
      )
      if (!r.ok) return FORA_DO_ESCOPO

      const guardado = (
        typeof turno.ferramentas === 'object' && turno.ferramentas !== null ? turno.ferramentas : {}
      ) as Record<string, unknown>
      const anteriores = Array.isArray(guardado.chamadas) ? guardado.chamadas : []
      await tx.turnoDePlanejamento.update({
        where: { id: turnoId },
        data: {
          ferramentas: {
            ...guardado,
            chamadas: [
              ...anteriores,
              { nome: pedido.ferramenta, em: agora.toISOString(), refs: r.refs },
            ],
          } as Prisma.InputJsonValue,
        },
      })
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
