/** Recepção da rodada da noite (`POST /api/fabrica/operacao/rodadas`): registra e, se vermelha, abre a demanda. */
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { abrirDemanda } from '@/modules/demandas/service'
import { registrarLoteTestado } from '@/modules/fila-de-publicacao/recepcao'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { resumirErroParaLog } from '@/modules/github/model'
import { lerCorpo } from './recepcao'
import {
  DIAS_SEM_REABRIR_A_DESCARTADA,
  descricaoDaRodada,
  rodadaSchema,
  tituloDaRodada,
} from './rodada'
import { autenticarWorker } from './service'

type Saida<S extends number> = { status: S; corpo: object }

/** A saída vai até 12 mil letras; com acento e emoji, passa do limite padrão do worker. */
export const LIMITE_DO_CORPO_DA_RODADA = 64 * 1024

const idDoEvento = (repositorioId: string, sha: string) => `rodada:${repositorioId}:${sha}`

/**
 * Um registro por repositório e commit (reenvio não repete nada). Vermelha abre uma demanda de defeito, a não ser
 * que a da rodada anterior do mesmo repositório ainda esteja aberta: o conserto já está a caminho.
 */
export async function receberRodadaDaNoite(
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<Saida<200 | 401 | 403 | 404 | 413 | 415 | 422 | 500>> {
  try {
    const worker = await autenticarWorker(e.authorization)
    if (worker === null) return { status: 401, corpo: { erro: 'Não autorizado.' } }
    // o aparelho portátil (o Mac que dorme) não roda a rodada nem abre demanda por ela
    const doWorker = await db.workerDaFabrica.findUnique({
      where: { id: worker.id },
      select: { aparelho: { select: { portatil: true } } },
    })
    if (doWorker?.aparelho?.portatil === true) {
      return { status: 403, corpo: { erro: 'A rodada da noite não roda em aparelho portátil.' } }
    }
    const lido = await lerCorpo(e, rodadaSchema, LIMITE_DO_CORPO_DA_RODADA)
    if ('erro' in lido) return lido.erro
    const r = lido.dados
    const repositorio = await db.repositorioGitHub.findFirst({
      where: {
        nomeCompleto: { equals: r.repo, mode: 'insensitive' },
        removidoDaInstalacaoEm: null,
        projetoId: { not: null },
        projeto: { is: { arquivadoEm: null } },
      },
      select: {
        id: true,
        projetoId: true,
        nomeCompleto: true,
        projeto: { select: { motorPadrao: true } },
      },
    })
    if (!repositorio?.projetoId) {
      return { status: 404, corpo: { erro: 'Repositório não encontrado.' } }
    }
    // no motor antigo ninguém pegaria a demanda, e ela aberta seguraria as rodadas seguintes para sempre
    if (repositorio.projeto?.motorPadrao !== 'v2') {
      return { status: 422, corpo: { erro: 'O projeto deste repositório não usa a Fábrica.' } }
    }
    const projetoId = repositorio.projetoId
    const idExterno = idDoEvento(repositorio.id, r.sha)

    const corpo = await db.$transaction(async (tx) => {
      // uma rodada por vez em cada repositório: o reenvio simultâneo espera e cai no "repetida"
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rodada:${repositorio.id}`}))`
      const anterior = await tx.eventoOperacional.findUnique({
        where: { idExterno },
        select: { tipo: true, dados: true },
      })
      if (anterior) {
        const dados = (anterior.dados ?? {}) as { demandaId?: unknown }
        const demandaId = typeof dados.demandaId === 'string' ? dados.demandaId : null
        // o mesmo commit rodado de novo. Verde agora: libera o lote, tenha sido vermelho antes (teste instável)
        // ou verde sem nada esperando na hora (o pedido chegou depois). O carimbo `em` diz que a rodada segue viva.
        const verdeAgora = r.codigo === 0
        const pedidoDoLote = verdeAgora
          ? await registrarLoteTestado(tx, repositorio.id, r.sha, agora)
          : null
        await tx.eventoOperacional.update({
          where: { idExterno },
          data: {
            em: agora,
            ...(verdeAgora && anterior.tipo !== 'rodada_verde'
              ? {
                  tipo: 'rodada_verde',
                  dados: { sha: r.sha, codigo: 0, demandaId, pedidoDoLote },
                }
              : {}),
          },
        })
        return { resultado: 'repetida', demandaId }
      }
      let demandaId: string | null = null
      if (r.codigo !== 0) {
        const ultima = await tx.eventoOperacional.findFirst({
          where: { entidade: 'repositorio', entidadeId: repositorio.id, tipo: 'rodada_vermelha' },
          orderBy: { seq: 'desc' },
          select: { dados: true },
        })
        const daUltima = (ultima?.dados as { demandaId?: unknown } | null)?.demandaId
        const anteriorDaRodada =
          typeof daUltima === 'string'
            ? await tx.demanda.findUnique({
                where: { id: daUltima },
                select: { id: true, encerrada: true, atualizadaEm: true },
              })
            : null
        // aberta: o conserto já está a caminho. Descartada há pouco: o dono disse que não quer este conserto agora
        const segura =
          anteriorDaRodada !== null &&
          (anteriorDaRodada.encerrada === null ||
            (anteriorDaRodada.encerrada === 'descartada' &&
              agora.getTime() - anteriorDaRodada.atualizadaEm.getTime() <
                DIAS_SEM_REABRIR_A_DESCARTADA * 86_400_000))
        demandaId =
          (segura ? anteriorDaRodada.id : null) ??
          (
            await abrirDemanda(
              tx,
              {
                projetoId,
                repositorioId: repositorio.id,
                titulo: tituloDaRodada(repositorio.nomeCompleto),
                descricao: descricaoDaRodada(r, repositorio.nomeCompleto),
                tipo: 'defeito',
                nivel: 'vai_sozinho',
                temTela: false,
                origem: 'fabrica',
              },
              agora,
            )
          ).id
      }
      // verde: o que esperava o lote deste repositório pode sair, até este commit
      const pedidoDoLote =
        r.codigo === 0 ? await registrarLoteTestado(tx, repositorio.id, r.sha, agora) : null
      await tx.eventoOperacional.create({
        data: {
          idExterno,
          entidade: 'repositorio',
          entidadeId: repositorio.id,
          tipo: r.codigo === 0 ? 'rodada_verde' : 'rodada_vermelha',
          origem: 'worker',
          dados: { sha: r.sha, codigo: r.codigo, demandaId, pedidoDoLote },
          em: agora,
        },
      })
      return { resultado: r.codigo === 0 ? 'verde' : 'vermelha', demandaId }
    })
    return { status: 200, corpo }
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'recepção da rodada da noite falhou')
    return { status: 500, corpo: { erro: 'Falha interna.' } }
  }
}

/** A demanda nasceu de uma rodada vermelha da noite (o evento `rodada_vermelha` guarda o id dela). */
export async function ehDaRodadaDaNoite(tx: Prisma.TransactionClient, demandaId: string) {
  const eventos = await tx.eventoOperacional.count({
    where: { tipo: 'rodada_vermelha', dados: { path: ['demandaId'], equals: demandaId } },
  })
  return eventos > 0
}

/**
 * Repositórios cuja última rodada ficou vermelha, com o commit que falhou (`GET /api/fabrica/operacao/rodadas`).
 * O worker roda de novo, fora das 22h, os que andaram desde então: quando o conserto entra, o lote sai sem esperar
 * a noite seguinte.
 */
export async function rodadasVermelhas(
  authorization: string | null,
): Promise<Saida<200 | 401 | 500>> {
  try {
    if ((await autenticarWorker(authorization)) === null) {
      return { status: 401, corpo: { erro: 'Não autorizado.' } }
    }
    const eventos = await db.eventoOperacional.findMany({
      where: { entidade: 'repositorio', tipo: { in: ['rodada_verde', 'rodada_vermelha'] } },
      orderBy: { seq: 'desc' },
      take: 500,
      select: { entidadeId: true, tipo: true, dados: true, em: true },
    })
    const ultima = new Map<string, { tipo: string; sha: string | null; em: Date }>()
    for (const e of eventos) {
      if (ultima.has(e.entidadeId)) continue
      const sha = (e.dados as { sha?: unknown } | null)?.sha
      ultima.set(e.entidadeId, {
        tipo: e.tipo,
        sha: typeof sha === 'string' ? sha : null,
        em: e.em,
      })
    }
    const vermelhas = [...ultima].filter(([, u]) => u.tipo === 'rodada_vermelha')
    const repositorios = await db.repositorioGitHub.findMany({
      where: { id: { in: vermelhas.map(([id]) => id) }, removidoDaInstalacaoEm: null },
      select: { id: true, nomeCompleto: true },
    })
    const nome = new Map(repositorios.map((r) => [r.id, r.nomeCompleto]))
    return {
      status: 200,
      corpo: {
        vermelhas: vermelhas.flatMap(([id, u]) =>
          nome.has(id) ? [{ repo: nome.get(id)!, sha: u.sha, em: u.em.toISOString() }] : [],
        ),
      },
    }
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'consulta das rodadas vermelhas falhou')
    return { status: 500, corpo: { erro: 'Falha interna.' } }
  }
}
