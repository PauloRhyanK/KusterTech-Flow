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
import { cortado } from '@/modules/fabrica-operacao/contrato-do-planejamento'
import { lerTetosDoBanco } from '@/modules/fabrica-operacao/fila'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import { resumirErroParaLog } from '@/modules/github/model'
import { LIMITE_DO_DIAGRAMA } from './contrato'
import { mascararSegredos } from './especialistas'
import { aplicarFerramentaDaSessao } from './ferramentas-da-sessao'
import {
  ateSeqRespondido,
  ESTADO_NA_FILA,
  fecharRespostaOrfa,
  gravarMensagemDoParceiro,
  json,
  juntarPasso,
  lerPassos,
  lerPergunta,
  notaDeErro,
  passosDaMensagem,
  respostaTravada,
} from './resposta-ao-vivo'
import {
  AUTONOMIAS,
  ideiaNaSessao,
  NOME_DO_ATENDENTE,
  podeContinuarNaSessao,
  type Autonomia,
} from './model'
import {
  pacoteDaConversa,
  rotaDaConversa,
  textoDoAudio,
  travarIdeia,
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
  /** As ideias que esperam vaga no atendente: a tela mostra "Na fila do parceiro". */
  esperando: z.array(z.string().uuid()).max(MAX_ABERTAS).optional(),
  /** Primeira chamada depois de o atendente subir: o entregue e não respondido volta para a entrega. */
  inicio: z.boolean().optional(),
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
    const esperando = new Set(lido.dados.esperando ?? [])
    let reentregar = lido.dados.inicio === true
    const inicio = Date.now()
    const fim = inicio + esperaMs
    for (;;) {
      // a hora lógica anda com a espera (as marcas de entrega)
      const agoraDaVolta = new Date(agora.getTime() + (Date.now() - inicio))
      const volta = { abertas, esperando, reentregar }
      const r = await db.$transaction((tx) => colher(tx, atendente.id, volta, agoraDaVolta), {
        timeout: 15_000,
      })
      reentregar = false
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

/** As ideias na sessão ao vivo (em conversa, interruptor ligado, parceiro Claude), para as consultas cruas. */
const NA_SESSAO = Prisma.sql`i."estado" = 'explorando' AND i."sessaoAoVivo" = true
  AND i."parceiro" LIKE 'claude:%'`
/** O maior `ateSeq` dos turnos `conversar` que não falharam (ver `ateSeqRespondido`). */
const RESPONDIDO = Prisma.sql`(SELECT MAX(t."ateSeq") FROM "TurnoDePlanejamento" t
  WHERE t."ideiaId" = i."id" AND t."finalidade" = 'conversar' AND t."falhou" = false)`

/**
 * Uma volta da espera, numa transação: marca as mensagens entregues e zera os pedidos de parar. `reentregar`
 * (início do atendente): o entregue e ainda não respondido volta para a entrega. O que um turno da fila já
 * respondeu (a reserva) conta como entregue e não vai ao atendente.
 */
async function colher(
  tx: Tx,
  atendenteId: string,
  v: { abertas: ReadonlySet<string>; esperando: ReadonlySet<string>; reentregar: boolean },
  agora: Date,
): Promise<ProximasDoAtendente> {
  const { abertas } = v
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

  await marcarNaFila(
    tx,
    [...v.esperando].filter((id) => !fechar.includes(id) && abertas.has(id)),
    agora,
  )
  if (v.reentregar) {
    await tx.$executeRaw`
      UPDATE "MensagemDaIdeia" m SET "entregueAoAtendenteEm" = NULL
      FROM "Ideia" i
      WHERE i."id" = m."ideiaId" AND ${NA_SESSAO}
        AND m."autor" = 'dono' AND m."entregueAoAtendenteEm" IS NOT NULL
        AND m."seq" > COALESCE(${RESPONDIDO}, 0)`
  }
  await tx.$executeRaw`
    UPDATE "MensagemDaIdeia" m SET "entregueAoAtendenteEm" = ${agora}
    FROM "Ideia" i
    WHERE i."id" = m."ideiaId" AND ${NA_SESSAO}
      AND m."autor" = 'dono' AND m."entregueAoAtendenteEm" IS NULL
      AND m."seq" <= ${RESPONDIDO}`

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

/** A ideia que espera vaga ganha a linha "Na fila do parceiro"; uma resposta de verdade em curso não muda. */
async function marcarNaFila(tx: Tx, ideias: string[], agora: Date): Promise<void> {
  for (const ideiaId of ideias) {
    const atual = await tx.respostaAoVivo.findUnique({
      where: { ideiaId },
      select: { estado: true },
    })
    if (atual === null) {
      await tx.respostaAoVivo.create({
        data: {
          ideiaId,
          estado: ESTADO_NA_FILA,
          versao: 1,
          iniciadaEm: agora,
          ultimoEventoEm: agora,
        },
      })
    } else if (atual.estado === ESTADO_NA_FILA) {
      // o sinal: a linha não vira "sem sinal" enquanto a ideia espera
      await tx.respostaAoVivo.update({ where: { ideiaId }, data: { ultimoEventoEm: agora } })
    }
  }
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

// ---------------------------------------------------------------- a resposta em curso

/** Texto da resposta ao vivo e da mensagem do parceiro: acima disso, cortado. */
export const MAX_TEXTO_DA_RESPOSTA = 20_000
export const LIMITE_DOS_EVENTOS = 64 * 1024
export const LIMITE_DO_FECHAR = 256 * 1024
/** A tela vem como HTML no corpo (o diagrama do Archify é o maior); o JSON escapa aspas. */
export const LIMITE_DA_FERRAMENTA = 2 * LIMITE_DO_DIAGRAMA + 16 * 1024
const ESTADO_INICIAL = 'Pensando…'
const IDEIA_FECHADA = { status: 409 as const, corpo: { erro: 'ideia_fechada' } }

// caracteres de controle somem do texto livre (o NUL nem cabe no Postgres); \t, \n e \r ficam
const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const textoLivre = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((v) => v.replace(CONTROLE, '').slice(0, max))

const eventoSchema = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('estado'), rotulo: cortado(120) }),
  z.strictObject({ tipo: z.literal('texto'), trecho: textoLivre(MAX_TEXTO_DA_RESPOSTA) }),
  z.strictObject({
    tipo: z.literal('passo'),
    rotulo: cortado(200),
    estado: z.enum(['feito', 'erro', 'em_curso']),
  }),
])
const eventosSchema = z.strictObject({
  ideiaId: z.uuid(),
  eventos: z.array(eventoSchema).max(200),
})
const ferramentaSchema = z.strictObject({
  ideiaId: z.uuid(),
  nome: z.string().min(1).max(60),
  entrada: z.unknown(),
})
const fecharSchema = z.strictObject({
  ideiaId: z.uuid(),
  texto: textoLivre(MAX_TEXTO_DA_RESPOSTA),
  /** Só quando a sessão existiu: sem ela, a sessão guardada na ideia fica como está. */
  sessaoClaude: z.string().trim().min(1).max(200).optional(),
  /** As mensagens do dono que esta resposta recebeu (escritas antes de ela começar): o `ateSeq` do turno. */
  mensagemIds: z.array(z.uuid()).max(200).optional(),
  conta: z.string().trim().min(1).max(100),
  modelo: z.string().trim().min(1).max(100),
  custoUsd: z.number().finite().min(0).max(10_000).optional(),
  tokens: z.number().int().min(0).max(1_000_000_000).optional(),
  erro: cortado(500).optional(),
})

async function ideiaEmConversa(tx: Tx, ideiaId: string) {
  const ideia = await tx.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      id: true,
      estado: true,
      escopo: true,
      ferramentas: true,
      parceiro: true,
      autonomiaDoPlanejamento: true,
      tetosApiUsd: true,
    },
  })
  return ideia?.estado === 'explorando' ? ideia : null
}

/**
 * Eventos da resposta em curso (estado, trechos de texto, passos): cria ou atualiza a `RespostaAoVivo`, sobe a
 * `versao` e devolve se o dono pediu para parar (uma vez). Com a ideia fora da conversa, nada é gravado e o
 * atendente para.
 */
export async function eventosDoAtendente(
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 413 | 415 | 422 | 500>> {
  try {
    const atendente = await autenticarAtendente(e.authorization, agora)
    if (atendente === null) return { status: 401, corpo: NAO_AUTORIZADO }
    const lido = await lerCorpo(e, eventosSchema, LIMITE_DOS_EVENTOS)
    if ('erro' in lido) return lido.erro
    const { ideiaId, eventos } = lido.dados
    const parar = await db.$transaction(async (tx) => {
      await travarIdeia(tx, ideiaId)
      if ((await ideiaEmConversa(tx, ideiaId)) === null) return true
      await fecharRespostaOrfa(tx, ideiaId, agora)
      const atual = await respostaTravada(tx, ideiaId)
      let estado = atual?.estado ?? ESTADO_INICIAL
      let texto = atual?.texto ?? ''
      let passos = lerPassos(atual?.passos)
      for (const ev of eventos) {
        if (ev.tipo === 'estado') estado = mascararSegredos(ev.rotulo)
        // o texto inteiro mascarado a cada trecho: um segredo partido entre dois trechos também some
        else if (ev.tipo === 'texto') {
          texto = mascararSegredos(texto + ev.trecho).slice(0, MAX_TEXTO_DA_RESPOSTA)
        } else {
          passos = juntarPasso(passos, { rotulo: mascararSegredos(ev.rotulo), estado: ev.estado })
        }
      }
      await tx.respostaAoVivo.upsert({
        where: { ideiaId },
        create: {
          ideiaId,
          estado,
          texto,
          passos: json(passos),
          versao: 1,
          iniciadaEm: agora,
          ultimoEventoEm: agora,
        },
        update: {
          estado,
          texto,
          passos: json(passos),
          versao: { increment: 1 },
          pararPedido: false,
          ultimoEventoEm: agora,
        },
      })
      return atual?.pararPedido ?? false
    })
    return { status: 200, corpo: { parar } }
  } catch (erro) {
    return falhaInterna(erro)
  }
}

/** Erro de dado de uma ferramenta: desfaz a transação inteira (nada gravado) e volta ao agente. */
class ErroDaFerramenta extends Error {}

/**
 * Uma chamada de ferramenta do agente na sessão: conferida sozinha, aplicada na hora (a proposta aparece no painel)
 * e registrada como passo da resposta ao vivo. Dado inválido volta `{ erro }` (200) sem gravar nada; a ideia
 * fora da conversa responde 409.
 */
export async function ferramentaDaSessao(
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 409 | 413 | 415 | 422 | 500>> {
  try {
    const atendente = await autenticarAtendente(e.authorization, agora)
    if (atendente === null) return { status: 401, corpo: NAO_AUTORIZADO }
    const lido = await lerCorpo(e, ferramentaSchema, LIMITE_DA_FERRAMENTA)
    if ('erro' in lido) return lido.erro
    const { ideiaId, nome, entrada } = lido.dados
    return await db.$transaction(
      async (tx) => {
        await travarIdeia(tx, ideiaId)
        const ideia = await ideiaEmConversa(tx, ideiaId)
        if (ideia === null) return IDEIA_FECHADA
        await fecharRespostaOrfa(tx, ideiaId, agora)
        const atual = await respostaTravada(tx, ideiaId)
        const passos = lerPassos(atual?.passos)
        const refs = new Set(passos.flatMap((p) => p.refs ?? []))
        const r = await aplicarFerramentaDaSessao(tx, ideia, nome, entrada, agora, refs)
        if ('erro' in r) throw new ErroDaFerramenta(r.erro)
        const novos = json(
          juntarPasso(passos, {
            rotulo: r.passo,
            estado: 'feito',
            ...(r.refs && r.refs.length > 0 ? { refs: r.refs } : {}),
          }),
        )
        await tx.respostaAoVivo.upsert({
          where: { ideiaId },
          create: {
            ideiaId,
            estado: ESTADO_INICIAL,
            passos: novos,
            versao: 1,
            iniciadaEm: agora,
            ultimoEventoEm: agora,
          },
          update: { passos: novos, versao: { increment: 1 }, ultimoEventoEm: agora },
        })
        return { status: 200 as const, corpo: { resultado: r.resultado } }
      },
      { timeout: 30_000 },
    )
  } catch (erro) {
    if (erro instanceof ErroDaFerramenta) return { status: 200, corpo: { erro: erro.message } }
    return falhaInterna(erro)
  }
}

/**
 * Fim da resposta: a mensagem do parceiro (texto mascarado, passos e pergunta), o turno de gasto ligado a ela, a
 * sessão guardada na ideia e a resposta ao vivo apagada. `continuar`: o atendente manda `continue` na sessão.
 */
export async function fecharRespostaDoAtendente(
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 409 | 413 | 415 | 422 | 500>> {
  try {
    const atendente = await autenticarAtendente(e.authorization, agora)
    if (atendente === null) return { status: 401, corpo: NAO_AUTORIZADO }
    const lido = await lerCorpo(e, fecharSchema, LIMITE_DO_FECHAR)
    if ('erro' in lido) return lido.erro
    const f = lido.dados
    return await db.$transaction(async (tx) => {
      // o turno de gasto não corre com a reserva da fila, que lê o ateSeq dos turnos `conversar`
      await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
      await travarIdeia(tx, f.ideiaId)
      const ideia = await ideiaEmConversa(tx, f.ideiaId)
      if (ideia === null) return IDEIA_FECHADA
      const atual = await respostaTravada(tx, f.ideiaId)
      const texto =
        mascararSegredos(f.texto) +
        (f.erro === undefined ? '' : notaDeErro(mascararSegredos(f.erro)))
      const pergunta = lerPergunta(atual?.pergunta)
      // até onde esta resposta respondeu: a reserva não responde de novo o que já foi respondido, e o que
      // ainda estava na entrada do processo fica para depois (nunca volta para trás)
      const ateSeq = await ateSeqDaResposta(tx, f.ideiaId, f.mensagemIds)
      const turno = await tx.turnoDePlanejamento.create({
        data: {
          ideiaId: f.ideiaId,
          finalidade: 'conversar',
          motivo: 'mensagem',
          podePerguntar: true,
          ateSeq,
          modelo: f.modelo,
          conta: f.conta,
          workerId: atendente.id,
          custoUsd: f.custoUsd ?? null,
          tokens: f.tokens ?? null,
          resultado: json({ tipo: 'turno', modelo: f.modelo, via: 'sessao', continuar: false }),
          iniciadoEm: atual?.iniciadaEm ?? agora,
          encerradoEm: agora,
        },
        select: { id: true },
      })
      const mensagemId = await gravarMensagemDoParceiro(
        tx,
        f.ideiaId,
        {
          texto,
          passos: passosDaMensagem(lerPassos(atual?.passos), f.erro !== undefined),
          pergunta,
          turnoId: turno.id,
        },
        agora,
      )
      if (f.sessaoClaude !== undefined) {
        await tx.ideia.update({
          where: { id: f.ideiaId },
          data: { sessaoClaude: f.sessaoClaude, sessaoConta: f.conta },
        })
      }
      if (atual !== null) await tx.respostaAoVivo.delete({ where: { id: atual.id } })

      const [gasto, ultimoDoDono] = await Promise.all([
        tx.turnoDePlanejamento.aggregate({
          where: { ideiaId: f.ideiaId, conta: f.conta },
          _sum: { custoUsd: true },
        }),
        tx.mensagemDaIdeia.aggregate({
          where: { ideiaId: f.ideiaId, autor: 'dono' },
          _max: { seq: true },
        }),
      ])
      const respostasSemODono = await tx.mensagemDaIdeia.count({
        where: {
          ideiaId: f.ideiaId,
          autor: 'parceiro',
          ...(ultimoDoDono._max.seq !== null ? { seq: { gt: ultimoDoDono._max.seq } } : {}),
        },
      })
      const autonomia: Autonomia = (AUTONOMIAS as readonly string[]).includes(
        ideia.autonomiaDoPlanejamento,
      )
        ? (ideia.autonomiaDoPlanejamento as Autonomia)
        : 'assistido'
      const continuar =
        f.erro === undefined &&
        podeContinuarNaSessao({
          autonomia,
          perguntaBloqueia: pergunta?.bloqueia ?? false,
          gastoUsd: Number(gasto._sum.custoUsd ?? 0),
          tetoUsd: lerTetosDoBanco(ideia.tetosApiUsd)[f.conta] ?? null,
          respostasSemODono,
        })
      return { status: 200 as const, corpo: { mensagemId, continuar } }
    })
  } catch (erro) {
    return falhaInterna(erro)
  }
}

async function ateSeqDaResposta(
  tx: Tx,
  ideiaId: string,
  mensagemIds: string[] | undefined,
): Promise<bigint | null> {
  if (mensagemIds === undefined) {
    // atendente antigo: a última mensagem entregue
    const entregue = await tx.mensagemDaIdeia.aggregate({
      where: { ideiaId, autor: 'dono', entregueAoAtendenteEm: { not: null } },
      _max: { seq: true },
    })
    return entregue._max.seq
  }
  const [recebidas, anterior] = await Promise.all([
    tx.mensagemDaIdeia.aggregate({
      where: { ideiaId, autor: 'dono', id: { in: mensagemIds } },
      _max: { seq: true },
    }),
    ateSeqRespondido(tx, ideiaId),
  ])
  const seqs = [recebidas._max.seq, anterior].filter((x): x is bigint => x !== null)
  return seqs.length === 0 ? null : seqs.reduce((m, x) => (x > m ? x : m))
}
