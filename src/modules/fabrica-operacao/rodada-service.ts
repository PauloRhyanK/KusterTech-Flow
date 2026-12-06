/** Recepção da rodada da noite (`POST /api/fabrica/operacao/rodadas`): registra e, se vermelha, abre a demanda. */
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { abrirDemanda } from '@/modules/demandas/service'
import type { EntradaDaRecepcao } from '@/modules/fabrica/recepcao'
import { resumirErroParaLog } from '@/modules/github/model'
import { lerCorpo } from './recepcao'
import { descricaoDaRodada, rodadaSchema, tituloDaRodada } from './rodada'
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
): Promise<Saida<200 | 401 | 404 | 413 | 415 | 422 | 500>> {
  try {
    if ((await autenticarWorker(e.authorization)) === null) {
      return { status: 401, corpo: { erro: 'Não autorizado.' } }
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
      select: { id: true, projetoId: true, nomeCompleto: true },
    })
    if (!repositorio?.projetoId) {
      return { status: 404, corpo: { erro: 'Repositório não encontrado.' } }
    }
    const projetoId = repositorio.projetoId
    const idExterno = idDoEvento(repositorio.id, r.sha)

    const corpo = await db.$transaction(async (tx) => {
      // uma rodada por vez em cada repositório: o reenvio simultâneo espera e cai no "repetida"
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rodada:${repositorio.id}`}))`
      const anterior = await tx.eventoOperacional.findUnique({
        where: { idExterno },
        select: { dados: true },
      })
      if (anterior) {
        const demandaId = (anterior.dados as { demandaId?: unknown } | null)?.demandaId
        return {
          resultado: 'repetida',
          demandaId: typeof demandaId === 'string' ? demandaId : null,
        }
      }
      let demandaId: string | null = null
      if (r.codigo !== 0) {
        const ultima = await tx.eventoOperacional.findFirst({
          where: { entidade: 'repositorio', entidadeId: repositorio.id, tipo: 'rodada_vermelha' },
          orderBy: { seq: 'desc' },
          select: { dados: true },
        })
        const daUltima = (ultima?.dados as { demandaId?: unknown } | null)?.demandaId
        const aberta =
          typeof daUltima === 'string'
            ? await tx.demanda.findFirst({
                where: { id: daUltima, encerrada: null },
                select: { id: true },
              })
            : null
        demandaId =
          aberta?.id ??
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
      await tx.eventoOperacional.create({
        data: {
          idExterno,
          entidade: 'repositorio',
          entidadeId: repositorio.id,
          tipo: r.codigo === 0 ? 'rodada_verde' : 'rodada_vermelha',
          origem: 'worker',
          dados: { sha: r.sha, codigo: r.codigo, demandaId },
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
