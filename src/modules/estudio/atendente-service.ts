/**
 * Atendente do Estúdio (sessão ao vivo): o processo da oficina que mantém uma sessão do Claude por ideia. Ele
 * autentica com o token do worker `oficina-estudio` e faz espera longa em `proximas`, que entrega as mensagens
 * do dono ainda não entregues das ideias na sessão, as ideias a fechar e os pedidos de parar.
 * Sem sessão de usuário: o token é a autorização.
 */
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { lerCorpo } from '@/modules/fabrica-operacao/recepcao'
import { autenticarWorker, registrarContas } from '@/modules/fabrica-operacao/service'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { resumirErroParaLog } from '@/modules/github/model'
import { ideiaNaSessao, NOME_DO_ATENDENTE, type Autonomia } from './model'
import {
  pacoteDaConversa,
  rotaDaConversa,
  textoDoAudio,
  type ContasDaRota,
  type PacoteDaConversa,
} from './turno'

type Saida<S extends number> = { status: S; corpo: object }
type Tx = Prisma.TransactionClient

export interface AberturaDaSessao {
  /** A sessão guardada na ideia, só quando ela vive na mesma conta (`--resume`); senão, recomeça pelo pacote. */
  sessaoClaude: string | null
  conta: string | null
  modelo: string | null
  orcamentoUsd: number | null
  chaveApi?: string
  autonomia: Autonomia
  web: boolean
  pacote: PacoteDaConversa
}

export interface MensagemParaSessao {
  ideiaId: string
  mensagemId: string
  texto: string
  /** Preenchido na primeira mensagem de uma ideia sem processo aberto no atendente. */
  abrir: AberturaDaSessao | null
}

export interface ProximasDoAtendente {
  mensagens: MensagemParaSessao[]
  fechar: string[]
  parar: string[]
}

const NAO_AUTORIZADO = { erro: 'Não autorizado.' }
const INTERVALO_DA_CONSULTA_MS = 1_000
const MAX_ABERTAS = 50

const corpoSchema = z.strictObject({
  abertas: z.array(z.string().uuid()).max(MAX_ABERTAS),
})

/** O worker do atendente: token válido e nome `oficina-estudio`. Cada chamada grava o sinal dele. */
export async function autenticarAtendente(
  authorization: string | null,
  agora: Date = new Date(),
): Promise<{ id: string } | null> {
  const worker = await autenticarWorker(authorization)
  if (worker === null) return null
  const { count } = await db.workerDaFabrica.updateMany({
    where: { id: worker.id, nome: NOME_DO_ATENDENTE },
    data: { ultimoSinalEm: agora },
  })
  return count === 1 ? worker : null
}

function falhaInterna(erro: unknown): Saida<500> {
  log.error({ erro: resumirErroParaLog(erro) }, 'recepção do atendente do Estúdio falhou')
  return { status: 500, corpo: { erro: 'Falha interna.' } }
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Espera longa do atendente: responde logo que houver o que fazer, ou vazia ao fim de `esperaMs`. `abertas` são
 * as ideias com processo aberto no atendente; `contas` é o `X-Fabrica-Contas` (as contas com login no aparelho).
 */
export async function proximasDoAtendente(
  e: EntradaDaRecepcao,
  contas: string | null,
  agora: Date,
  esperaMs = 25_000,
): Promise<Saida<200 | 401 | 413 | 415 | 422 | 500>> {
  try {
    const atendente = await autenticarAtendente(e.authorization, agora)
    if (atendente === null) return { status: 401, corpo: NAO_AUTORIZADO }
    const lido = await lerCorpo(e, corpoSchema)
    if ('erro' in lido) return lido.erro
    await registrarContas(atendente.id, contas, agora)
    const abertas = new Set(lido.dados.abertas)
    const inicio = Date.now()
    const fim = inicio + esperaMs
    for (;;) {
      // a hora lógica anda com a espera (as marcas de entrega)
      const agoraDaVolta = new Date(agora.getTime() + (Date.now() - inicio))
      const r = await db.$transaction((tx) => colher(tx, atendente.id, abertas, agoraDaVolta), {
        timeout: 15_000,
      })
      const resto = fim - Date.now()
      if (r.mensagens.length + r.fechar.length + r.parar.length > 0 || resto <= 0) {
        return { status: 200, corpo: r }
      }
      await esperar(Math.min(INTERVALO_DA_CONSULTA_MS, resto))
    }
  } catch (erro) {
    return falhaInterna(erro)
  }
}

type LinhaDaMensagem = {
  id: string
  ideiaId: string
  texto: string
  fonteId: string | null
}

/** Uma volta da espera, numa transação: marca as mensagens entregues e zera os pedidos de parar. */
async function colher(
  tx: Tx,
  atendenteId: string,
  abertas: ReadonlySet<string>,
  agora: Date,
): Promise<ProximasDoAtendente> {
  // a mesma trava do turno da fila: a conta escolhida para abrir não corre com outro turno
  await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
  const parar = (
    await tx.$queryRaw<{ ideiaId: string }[]>`
      UPDATE "RespostaAoVivo" SET "pararPedido" = false
      WHERE "pararPedido" = true
      RETURNING "ideiaId"`
  ).map((l) => l.ideiaId)

  const lidas = await tx.ideia.findMany({
    where: { id: { in: [...abertas] } },
    select: { id: true, estado: true, sessaoAoVivo: true, parceiro: true },
  })
  const naSessao = (i: { estado: string; sessaoAoVivo: boolean; parceiro: string }) =>
    i.estado === 'explorando' && ideiaNaSessao(i, true)
  const fechar = [...abertas].filter((id) => {
    const i = lidas.find((l) => l.id === id)
    return i === undefined || !naSessao(i)
  })

  // mensagens do dono não entregues, das ideias na sessão (o atendente está no ar: é ele quem pede)
  const linhas = await tx.$queryRaw<LinhaDaMensagem[]>`
    SELECT m."id", m."ideiaId", m."texto", m."fonteId"
    FROM "MensagemDaIdeia" m
    JOIN "Ideia" i ON i."id" = m."ideiaId"
    WHERE m."autor" = 'dono' AND m."entregueAoAtendenteEm" IS NULL
      AND i."estado" = 'explorando' AND i."sessaoAoVivo" = true
      AND i."parceiro" LIKE 'claude:%'
    ORDER BY m."ideiaId", m."seq"
    FOR UPDATE OF m SKIP LOCKED`
  const porIdeia = new Map<string, LinhaDaMensagem[]>()
  for (const l of linhas) porIdeia.set(l.ideiaId, [...(porIdeia.get(l.ideiaId) ?? []), l])

  const mensagens: MensagemParaSessao[] = []
  const cache: ContasDaRota = {}
  for (const [ideiaId, daIdeia] of porIdeia) {
    // na ordem: o áudio ainda sem texto segura as seguintes da mesma ideia
    const prontas: { id: string; texto: string }[] = []
    for (const m of daIdeia) {
      const texto =
        m.texto === '' && m.fonteId !== null ? await textoDoAudio(tx, m.fonteId) : m.texto
      if (texto === null) break
      prontas.push({ id: m.id, texto })
    }
    if (prontas.length === 0) continue
    let abrir: AberturaDaSessao | null = null
    if (!abertas.has(ideiaId)) {
      const aberta = await abertura(tx, ideiaId, atendenteId, cache, agora)
      // sem conta que sirva, a ideia espera (o aviso já está na conversa) e as mensagens ficam para depois
      if (aberta === null) continue
      abrir = aberta
    }
    for (const [n, m] of prontas.entries()) {
      mensagens.push({ ideiaId, mensagemId: m.id, texto: m.texto, abrir: n === 0 ? abrir : null })
    }
  }
  if (mensagens.length > 0) {
    await tx.mensagemDaIdeia.updateMany({
      where: { id: { in: mensagens.map((m) => m.mensagemId) } },
      data: { entregueAoAtendenteEm: agora },
    })
  }
  return { mensagens, fechar, parar }
}

async function abertura(
  tx: Tx,
  ideiaId: string,
  atendenteId: string,
  cache: ContasDaRota,
  agora: Date,
): Promise<AberturaDaSessao | null> {
  const ideia = await tx.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
  const rota = await rotaDaConversa(tx, ideia, atendenteId, cache, agora)
  if ('aviso' in rota) return null
  const pacote = await pacoteDaConversa(tx, ideiaId, agora)
  return {
    sessaoClaude:
      ideia.sessaoClaude !== null && ideia.sessaoConta === rota.conta ? ideia.sessaoClaude : null,
    conta: rota.conta,
    modelo: rota.modelo,
    orcamentoUsd: rota.orcamentoUsd,
    ...(rota.chaveApi === undefined ? {} : { chaveApi: rota.chaveApi }),
    autonomia: pacote.autonomia,
    web: pacote.ferramentas.web,
    pacote,
  }
}
