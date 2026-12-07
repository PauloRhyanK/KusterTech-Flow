/**
 * A resposta em curso da sessão ao vivo (`RespostaAoVivo`): passos, pergunta e como ela vira mensagem do parceiro,
 * inclusive a órfã (sem evento há mais de 2 min). Usado pelo atendente e pelo "Retomar" do dono.
 */
import { Prisma } from '@prisma/client'
import { SEM_SINAL_DEPOIS_MS } from './model'

type Tx = Prisma.TransactionClient

export type EstadoDoPasso = 'feito' | 'erro' | 'em_curso'
/** Um passo da resposta ao vivo; `refs` só nas leituras (o que a decisão e o material desta resposta podem citar). */
export interface PassoAoVivo {
  rotulo: string
  estado: EstadoDoPasso
  refs?: string[]
}

const MAX_PASSOS = 100

const NOTA_DA_ORFA = 'o parceiro parou de responder'
/** A ideia que espera vaga no atendente (no máximo 3 sessões abertas): a tela mostra a linha. */
export const ESTADO_NA_FILA = 'Na fila do parceiro'

export const notaDeErro = (erro: string) => `\n\n_Parei aqui por um erro: ${erro}._`

export function lerPassos(v: unknown): PassoAoVivo[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((p): PassoAoVivo[] => {
    if (typeof p !== 'object' || p === null) return []
    const { rotulo, estado, refs } = p as Record<string, unknown>
    if (typeof rotulo !== 'string') return []
    if (estado !== 'feito' && estado !== 'erro' && estado !== 'em_curso') return []
    return [
      {
        rotulo,
        estado,
        ...(Array.isArray(refs) ? { refs: refs.filter((r) => typeof r === 'string') } : {}),
      },
    ]
  })
}

/** O passo que termina substitui o mesmo passo em curso; os outros entram no fim (até 100, os mais novos). */
export function juntarPasso(passos: PassoAoVivo[], novo: PassoAoVivo): PassoAoVivo[] {
  const i =
    novo.estado === 'em_curso'
      ? -1
      : passos.findLastIndex((p) => p.estado === 'em_curso' && p.rotulo === novo.rotulo)
  const juntos = i < 0 ? [...passos, novo] : passos.map((p, j) => (j === i ? novo : p))
  return juntos.slice(-MAX_PASSOS)
}

/** Os passos como a mensagem guarda: sem refs; o que ficou em curso termina feito (ou erro, quando caiu). */
export const passosDaMensagem = (passos: PassoAoVivo[], caiu: boolean) =>
  passos.map((p) => ({
    rotulo: p.rotulo,
    estado: p.estado === 'em_curso' ? (caiu ? 'erro' : 'feito') : p.estado,
  }))

export type Pergunta = { texto: string; opcoes: string[]; bloqueia: boolean }

export function lerPergunta(v: unknown): Pergunta | null {
  if (typeof v !== 'object' || v === null) return null
  const { texto, opcoes, bloqueia } = v as Record<string, unknown>
  if (typeof texto !== 'string') return null
  return {
    texto,
    opcoes: Array.isArray(opcoes) ? opcoes.filter((o) => typeof o === 'string') : [],
    bloqueia: bloqueia === true,
  }
}

export const json = (v: unknown) => v as Prisma.InputJsonValue

/** A mensagem do parceiro e a pendência da pergunta dela, como `aplicarDaConversa` faz. */
export async function gravarMensagemDoParceiro(
  tx: Tx,
  ideiaId: string,
  m: { texto: string; passos: object[]; pergunta: Pergunta | null; turnoId: string | null },
  agora: Date,
): Promise<string> {
  const mensagem = await tx.mensagemDaIdeia.create({
    data: {
      ideiaId,
      autor: 'parceiro',
      texto: m.texto,
      passos: json(m.passos),
      pergunta: m.pergunta ? json(m.pergunta) : Prisma.DbNull,
      turnoId: m.turnoId,
      criadaEm: agora,
    },
    select: { id: true },
  })
  if (m.pergunta) {
    await tx.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'pendencia',
        texto: m.pergunta.texto,
        estado: 'aberta',
        bloqueia: m.pergunta.bloqueia,
        origem: json({ pergunta: mensagem.id }),
        criadoEm: agora,
      },
    })
  }
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return mensagem.id
}

/**
 * Até onde a conversa já foi respondida: o maior `ateSeq` dos turnos `conversar` que não falharam, inclusive o
 * turno da fila ainda em curso (ele responde o que leu). As mensagens do dono até aí não vão ao atendente.
 */
export async function ateSeqRespondido(tx: Tx, ideiaId: string): Promise<bigint | null> {
  const r = await tx.turnoDePlanejamento.aggregate({
    where: { ideiaId, finalidade: 'conversar', falhou: false },
    _max: { ateSeq: true },
  })
  return r._max.ateSeq
}

/** A resposta ao vivo da ideia, com a linha travada (o pedido de parar e a versão não se perdem). */
export async function respostaTravada(tx: Tx, ideiaId: string) {
  await tx.$queryRaw`SELECT "id" FROM "RespostaAoVivo" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
  return tx.respostaAoVivo.findUnique({ where: { ideiaId } })
}

/**
 * Resposta órfã: sem evento há mais de 2 min, a resposta em curso vira mensagem com a nota "o parceiro parou de
 * responder" e sai. Quem chama já travou a ideia. `true` quando fechou uma.
 */
export async function fecharRespostaOrfa(tx: Tx, ideiaId: string, agora: Date): Promise<boolean> {
  const atual = await respostaTravada(tx, ideiaId)
  if (atual === null) return false
  if (agora.getTime() - atual.ultimoEventoEm.getTime() <= SEM_SINAL_DEPOIS_MS) return false
  await gravarMensagemDoParceiro(
    tx,
    ideiaId,
    {
      texto: `${atual.texto}${notaDeErro(NOTA_DA_ORFA)}`.trim(),
      passos: passosDaMensagem(lerPassos(atual.passos), true),
      pergunta: lerPergunta(atual.pergunta),
      turnoId: null,
    },
    agora,
  )
  await tx.respostaAoVivo.delete({ where: { id: atual.id } })
  return true
}
