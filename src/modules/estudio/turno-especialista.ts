/**
 * A resposta do turno `especialista` do Estúdio (E12): vira mensagem do especialista (com o papel e o turno, de
 * onde a tela tira conta e modelo) e as propostas entram no painel como propostas, com a origem do especialista.
 * Nada entra aprovado: o dono decide. A vez e o pacote ficam em `turno.ts`, com os outros turnos do Estúdio.
 */
import { Prisma, type TurnoDePlanejamento } from '@prisma/client'
import { aplicarPropostas, comoRespostaDoParceiro, respostaDoEspecialistaSchema } from './contrato'
import { ehPapel, mascararSegredos } from './especialistas'
import { lerFerramentasDoTurno, lerPainel, travarIdeia } from './turno'

type Tx = Prisma.TransactionClient

const json = (v: unknown) => v as Prisma.InputJsonValue

/**
 * Aplica a resposta do especialista. Pedido que não está mais `em_curso` com este turno (cancelado, falho) ou
 * ideia fora da conversa: resultado obsoleto, nada é gravado. Resposta fora do contrato: `false` (saída inválida).
 * Os achados do crítico da conversa entram na Task 15 (E15b); aqui ficam só no resultado do turno.
 */
export async function aplicarDoEspecialista(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  if (turno.ideiaId === null) return false
  const ideiaId = turno.ideiaId
  // TRAVA_DO_PLANEJAMENTO já presa por quem recebe o resultado → ideia → linha da ideia
  await travarIdeia(tx, ideiaId)
  const [pedido, ideia] = await Promise.all([
    tx.pedidoDeEspecialista.findUnique({ where: { turnoId: turno.id } }),
    tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } }),
  ])
  if (pedido?.estado !== 'em_curso' || ideia?.estado !== 'explorando' || !ehPapel(pedido.papel)) {
    if (pedido?.estado === 'em_curso') {
      await tx.pedidoDeEspecialista.update({
        where: { id: pedido.id },
        data: { estado: 'cancelado' },
      })
    }
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: { resultado: json({ tipo: 'obsoleto', motivo: 'o pedido saiu da fila', modelo }) },
    })
    return true
  }
  // a auditoria (E17) lê código: qualquer texto com cara de segredo é mascarado antes de gravar
  const lido = respostaDoEspecialistaSchema.safeParse(
    pedido.papel === 'auditoria' ? mascararTextos(saida) : saida,
  )
  if (!lido.success) return false
  const papel = pedido.papel
  const painel = await lerPainel(tx, ideiaId)
  const { chamadas, fontes } = lerFerramentasDoTurno(turno.ferramentas)
  const r = aplicarPropostas({
    resposta: comoRespostaDoParceiro(lido.data),
    painel,
    chamadas: new Set(chamadas.map((c) => c.nome)),
    refsDevolvidas: new Set(chamadas.flatMap((c) => c.refs)),
    // as reuniões que o pacote do especialista levou (E16)
    fontesEntregues: fontes,
  })
  const mensagem = await tx.mensagemDaIdeia.create({
    data: {
      ideiaId,
      autor: papel === 'critico' ? 'critico' : 'especialista',
      papel,
      texto: r.mensagem.texto,
      ferramentas: json(r.mensagem.ferramentas),
      turnoId: turno.id,
      criadaEm: agora,
    },
    select: { id: true },
  })
  const origem = (ref: string | null) =>
    json({ especialista: papel, mensagemId: mensagem.id, ...(ref !== null ? { ref } : {}) })
  for (const d of r.novasDecisoes) {
    await tx.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'decisao',
        texto: d.texto,
        estado: 'proposta',
        origem: origem(d.ref),
        criadoEm: agora,
      },
    })
  }
  for (const p of r.novasPendencias) {
    await tx.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'pendencia',
        texto: p.texto,
        estado: 'aberta',
        bloqueia: p.bloqueia,
        origem: origem(null),
        criadoEm: agora,
      },
    })
  }
  await tx.pedidoDeEspecialista.update({
    where: { id: pedido.id },
    data: { estado: 'atendido', mensagemId: mensagem.id },
  })
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: {
      resultado: json({
        tipo: 'turno',
        modelo,
        ...(papel === 'critico' ? { achados: lido.data.achados } : {}),
      }),
    },
  })
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}

/** Campos que são ids, refs ou caminhos (conferidos pelo Flow), nunca texto livre: não se mascaram. */
const SEM_MASCARA = new Set(['ref', 'refs', 'projetoId', 'caminhos', 'ferramenta', 'nome'])

/** Cada texto livre da resposta, mascarado (`mascararSegredos`); a forma não muda. */
function mascararTextos(v: unknown): unknown {
  if (typeof v === 'string') return mascararSegredos(v)
  if (Array.isArray(v)) return v.map(mascararTextos)
  if (typeof v === 'object' && v !== null) {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, SEM_MASCARA.has(k) ? x : mascararTextos(x)]),
    )
  }
  return v
}
