// Busca dos relatos de cada sistema conectado (D83): cursor do sistema, relato `segue` abre a triagem na mesma
// transação (D102) e não abre demanda; `orientado` só é contado. Um sinal novo faz o relato voltar no cursor; o
// Flow o reconhece pelo id e atualiza os sinais.
import type { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { chaveDosSegredos, ErroDeSegredo } from '@/lib/segredos'
import {
  anexoDeRelatoVencido,
  CONTEUDOS_ACEITOS,
  inicioDaRetencaoDoRelato,
  LIMITE_POR_ARQUIVO,
} from '@/modules/demandas/transicoes'
import { resumirErroParaLog } from '@/modules/github/model'
import { abrirTriagem } from '@/modules/triagem/service'
import { guardarAnexoDoRelato } from './anexos'
import { type AlvoDoSistema, baixarAnexo, buscarPagina } from './cliente'
import { PAGINAS_POR_BUSCA, type RelatoDoFio, type SinalDoFio } from './contrato'
import {
  type AnexoGravado,
  type AnexoParaCopiar,
  anexosParaCopiar,
  caminhoDoAnexo,
  INTERVALO_DA_BUSCA_MS,
  relatosNovos,
  sinaisNovos,
} from './model'
import { alvoDoSistema, NAO_DECIFROU_O_TOKEN } from './sistemas'

const TRANSACAO = { maxWait: 15_000, timeout: 15_000 }
const SISTEMAS_AO_MESMO_TEMPO = 4
export const TETO_DA_RECUPERACAO = 20

const PREFIXO_DO_CONTEUDO = {
  imagem: 'image/',
  audio: 'audio/',
  video: 'video/',
  arquivo: 'application/',
} as const

/** Só vale baixar o que o Flow pode guardar: tipo de conteúdo aceito e até o limite por arquivo. */
function anexoRecuperavel(a: AnexoGravado): boolean {
  const prefixo = PREFIXO_DO_CONTEUDO[a.tipo]
  return a.bytes <= LIMITE_POR_ARQUIVO && CONTEUDOS_ACEITOS.anexo.some((c) => c.startsWith(prefixo))
}

export interface DependenciasDaBusca {
  buscar?: typeof buscarPagina
  baixar?: typeof baixarAnexo
  chave?: Buffer | null
}

export interface ResumoDoSistema {
  buscou: boolean
  novos: number
  repetidos: number
  orientados: number
  sinaisNovos: number
  falha: string | null
}

type SistemaParaBuscar = { id: string; url: string }

type Gravado = 'novo' | 'orientado' | 'repetido'
type Copia = { relatoId: string; anexos: AnexoParaCopiar[] } | null

async function gravarRelato(
  s: SistemaParaBuscar,
  r: RelatoDoFio,
  agora: Date,
): Promise<{ como: Gravado; sinaisNovos: number; copiar: Copia }> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`relato:${s.id}:${r.id}`}))`
    const existente = await tx.relato.findUnique({
      where: { sistemaId_idExterno: { sistemaId: s.id, idExterno: r.id } },
      select: { id: true, resultado: true, sinais: true },
    })
    const sinais = r.sinais as unknown as Prisma.InputJsonValue
    if (existente) {
      const novos = sinaisNovos((existente.sinais ?? []) as SinalDoFio[], r.sinais)
      // Um orientado que voltou como `segue` entra na triagem agora.
      const segue =
        existente.resultado === 'ORIENTADO' && r.resultado === 'segue' ? camposDoSegue(s, r) : null
      await tx.relato.update({
        where: { id: existente.id },
        data: { sinais, ...(segue ? { ...segue, resultado: 'SEGUE' as const } : {}) },
      })
      if (segue) await abrirTriagem(tx, existente.id, agora)
      const copiar = segue ? copiaDe(s, r, existente.id) : null
      return { como: 'repetido', sinaisNovos: novos.length, copiar }
    }
    const base = {
      sistemaId: s.id,
      idExterno: r.id,
      ticket: r.ticket,
      canal: r.canal === 'whatsapp' ? ('WHATSAPP' as const) : ('SISTEMA' as const),
      em: new Date(r.em),
      autorIdExterno: r.autor.id,
      autorNome: r.autor.nome,
      autorPapel: r.autor.papel,
      assunto: r.contexto.tela,
      versao: r.contexto.versao,
      plataforma: r.contexto.plataforma,
      aparelho: r.contexto.aparelho,
      sinais,
    }
    if (r.resultado === 'orientado') {
      await tx.relato.create({ data: { ...base, resultado: 'ORIENTADO' } })
      return { como: 'orientado', sinaisNovos: 0, copiar: null }
    }
    const { id } = await tx.relato.create({
      data: { ...base, ...camposDoSegue(s, r), resultado: 'SEGUE' },
      select: { id: true },
    })
    await abrirTriagem(tx, id, agora)
    return { como: 'novo', sinaisNovos: 0, copiar: copiaDe(s, r, id) }
  }, TRANSACAO)
}

function anexosGravados(s: SistemaParaBuscar, r: RelatoDoFio): AnexoGravado[] {
  return r.anexos.map((a) => ({
    tipo: a.tipo,
    bytes: a.bytes,
    caminho: caminhoDoAnexo(s.url, a.url),
  }))
}

function copiaDe(s: SistemaParaBuscar, r: RelatoDoFio, relatoId: string): Copia {
  const anexos = anexosParaCopiar(`${s.id}:${r.id}`, anexosGravados(s, r))
  return anexos.length > 0 ? { relatoId, anexos } : null
}

/**
 * Copia os anexos do relato para o Flow (spec dos relatos §4), fora da transação: o que não
 * baixa ou não é aceito fica só no sistema de origem, com aviso no log, sem travar a busca.
 */
async function copiarAnexos(
  alvo: AlvoDoSistema,
  copia: NonNullable<Copia>,
  baixar: typeof baixarAnexo,
): Promise<{ copiados: number; falhas: number }> {
  const resumo = { copiados: 0, falhas: 0 }
  for (const a of copia.anexos) {
    try {
      const b = await baixar(alvo, a.url, LIMITE_POR_ARQUIVO)
      if (!b.ok) {
        log.warn({ relatoId: copia.relatoId, motivo: b.motivo }, 'Anexo do relato não baixou.')
        resumo.falhas++
        continue
      }
      const g = await guardarAnexoDoRelato(copia.relatoId, a, b.conteudo, new Uint8Array(b.bytes))
      if (!g.ok) {
        log.warn({ relatoId: copia.relatoId, motivo: g.motivo }, 'Anexo do relato não foi aceito.')
        resumo.falhas++
      } else resumo.copiados++
    } catch (erro) {
      log.warn(
        { relatoId: copia.relatoId, erro: resumirErroParaLog(erro) },
        'Falha ao copiar anexo do relato.',
      )
      resumo.falhas++
    }
  }
  return resumo
}

function camposDoSegue(s: SistemaParaBuscar, r: RelatoDoFio) {
  return {
    titulo: r.titulo || null,
    resumo: r.resumo || null,
    texto: r.texto || null,
    transcricao: r.transcricao,
    tipoSugerido: r.tipo,
    anexos: anexosGravados(s, r) as unknown as Prisma.InputJsonValue,
  }
}

const resumoVazio = (): ResumoDoSistema => ({
  buscou: false,
  novos: 0,
  repetidos: 0,
  orientados: 0,
  sinaisNovos: 0,
  falha: null,
})

async function registrarFalha(
  id: string,
  motivo: string,
  extra: Prisma.SistemaConectadoUpdateInput = {},
) {
  await db.sistemaConectado.update({ where: { id }, data: { ultimoErro: motivo, ...extra } })
}

/** Busca um sistema; a trava pela linha garante uma busca por intervalo, mesmo com dois workers. */
export async function buscarSistema(
  sistemaId: string,
  agora: Date,
  deps: DependenciasDaBusca = {},
): Promise<ResumoDoSistema> {
  const resumo = resumoVazio()
  const limite = new Date(agora.getTime() - INTERVALO_DA_BUSCA_MS + 1_000)
  const travou = await db.$executeRaw`
    UPDATE "SistemaConectado" SET "ultimaTentativaEm" = ${agora}
     WHERE id = ${sistemaId} AND estado = 'ATIVO'
       AND ("ultimaTentativaEm" IS NULL OR "ultimaTentativaEm" <= ${limite})`
  if (travou === 0) return resumo
  resumo.buscou = true

  const s = await db.sistemaConectado.findUniqueOrThrow({
    where: { id: sistemaId },
    include: { projeto: { select: { arquivadoEm: true } } },
  })
  if (s.projeto.arquivadoEm) {
    resumo.falha = 'O projeto do sistema está arquivado.'
    await registrarFalha(s.id, resumo.falha)
    return resumo
  }
  const chave = deps.chave === undefined ? chaveDosSegredos(process.env) : deps.chave
  let alvo
  try {
    if (!chave) throw new ErroDeSegredo(NAO_DECIFROU_O_TOKEN)
    alvo = alvoDoSistema(s, chave)
  } catch {
    resumo.falha = NAO_DECIFROU_O_TOKEN
    await registrarFalha(s.id, resumo.falha)
    return resumo
  }

  const buscar = deps.buscar ?? buscarPagina
  let cursor = s.cursor
  for (let pagina = 0; pagina < PAGINAS_POR_BUSCA; pagina++) {
    const r = await buscar(alvo, cursor)
    if (!r.ok) {
      if (r.falha.tipo === 'token_recusado') {
        resumo.falha = 'O sistema recusou o token.'
        await registrarFalha(s.id, resumo.falha, { estado: 'DESCONECTADO' })
      } else {
        resumo.falha = r.falha.motivo
        await registrarFalha(s.id, resumo.falha)
      }
      return resumo
    }
    // O cursor só anda depois da página inteira gravada: se cair no meio, a próxima busca repete
    // a página e os já gravados são reconhecidos pelo id.
    for (const relato of relatosNovos(r.relatos)) {
      const g = await gravarRelato(s, relato, agora)
      if (g.como === 'novo') resumo.novos++
      else if (g.como === 'orientado') resumo.orientados++
      else resumo.repetidos++
      resumo.sinaisNovos += g.sinaisNovos
      if (g.copiar) await copiarAnexos(alvo, g.copiar, deps.baixar ?? baixarAnexo)
    }
    cursor = r.cursor
    await db.sistemaConectado.update({ where: { id: s.id }, data: { cursor } })
    if (!r.mais) break
  }
  await db.sistemaConectado.update({
    where: { id: s.id },
    data: { ultimaBuscaOkEm: agora, ultimoErro: null },
  })
  return resumo
}

/** Todos os sistemas ativos vencidos, até 4 ao mesmo tempo; a falha de um não para os outros. */
export async function buscarTodos(
  agora: Date,
  deps: DependenciasDaBusca = {},
): Promise<{
  sistemas: number
  novos: number
  orientados: number
  sinaisNovos: number
  falhas: number
}> {
  const total = { sistemas: 0, novos: 0, orientados: 0, sinaisNovos: 0, falhas: 0 }
  const limite = new Date(agora.getTime() - INTERVALO_DA_BUSCA_MS + 1_000)
  const vencidos = await db.sistemaConectado.findMany({
    where: {
      estado: 'ATIVO',
      OR: [{ ultimaTentativaEm: null }, { ultimaTentativaEm: { lte: limite } }],
    },
    select: { id: true },
    orderBy: { ultimaTentativaEm: { sort: 'asc', nulls: 'first' } },
  })
  for (let i = 0; i < vencidos.length; i += SISTEMAS_AO_MESMO_TEMPO) {
    const lote = vencidos.slice(i, i + SISTEMAS_AO_MESMO_TEMPO)
    const resultados = await Promise.allSettled(lote.map((s) => buscarSistema(s.id, agora, deps)))
    for (const [j, r] of resultados.entries()) {
      if (r.status === 'fulfilled') {
        if (!r.value.buscou) continue
        total.sistemas++
        total.novos += r.value.novos
        total.orientados += r.value.orientados
        total.sinaisNovos += r.value.sinaisNovos
        if (r.value.falha) total.falhas++
      } else {
        total.sistemas++
        total.falhas++
        const erro = resumirErroParaLog(r.reason)
        log.error(
          { tarefa: 'buscar-relatos', sistemaId: lote[j]!.id, erro },
          'busca de relatos falhou',
        )
        await registrarFalha(lote[j]!.id, 'Erro inesperado na busca; veja o log do worker.').catch(
          () => undefined,
        )
      }
    }
  }
  return total
}

/**
 * Copia os anexos que ainda faltam (a cópia nunca rodou ou falhou): relato `segue`, sistema ativo e nenhum arquivo
 * para o id derivado. O que a retenção da demanda antiga já apagou, ou já venceu, não volta. Teto de 20 arquivos
 * por rodada; falha tenta de novo na próxima.
 */
export async function recuperarAnexosFaltantes(
  agora: Date,
  deps: { baixar?: typeof baixarAnexo; chave?: Buffer | null } = {},
): Promise<{ copiados: number; falhas: number }> {
  const total = { copiados: 0, falhas: 0 }
  const chave = deps.chave === undefined ? chaveDosSegredos(process.env) : deps.chave
  if (!chave) return total
  const baixar = deps.baixar ?? baixarAnexo
  const relatos = await db.relato.findMany({
    where: {
      resultado: 'SEGUE',
      anexos: { not: [] },
      sistema: { estado: 'ATIVO', tokenCifrado: { not: null } },
    },
    orderBy: { em: 'asc' },
    select: {
      id: true,
      sistemaId: true,
      idExterno: true,
      anexos: true,
      sistema: { select: { id: true, url: true, tokenCifrado: true } },
      demanda: {
        select: {
          noArEm: true,
          encerrada: true,
          eventos: { orderBy: { seq: 'desc' }, take: 1, select: { em: true } },
        },
      },
    },
  })
  const candidatos = relatos.flatMap((r) => {
    if (!Array.isArray(r.anexos)) return []
    if (
      r.demanda &&
      anexoDeRelatoVencido(
        inicioDaRetencaoDoRelato({
          noArEm: r.demanda.noArEm,
          encerrada: r.demanda.encerrada,
          encerradaEm: r.demanda.eventos[0]?.em ?? null,
        }),
        agora,
      )
    ) {
      return []
    }
    // O que nunca seria aceito sai antes (caminho nulo mantém as posições dos ids derivados),
    // para não ser baixado de hora em hora nem gastar o teto.
    const anexos = anexosParaCopiar(
      `${r.sistemaId}:${r.idExterno}`,
      (r.anexos as unknown as AnexoGravado[]).map((a) =>
        anexoRecuperavel(a) ? a : { ...a, caminho: null },
      ),
    )
    return anexos.length > 0 ? [{ r, anexos }] : []
  })
  if (candidatos.length === 0) return total
  const ids = { in: candidatos.flatMap((c) => c.anexos.map((a) => a.arquivoId)) }
  const [novos, antigos] = await Promise.all([
    db.anexoDoRelato.findMany({ where: { id: ids }, select: { id: true } }),
    db.arquivoDaDemanda.findMany({ where: { id: ids }, select: { id: true } }),
  ])
  const existentes = new Set([...novos, ...antigos].map((a) => a.id))
  let restante = TETO_DA_RECUPERACAO
  // Cada hora começa num relato diferente: anexos que o sistema já não tem não tomam a vez dos outros para sempre.
  const inicio = Math.floor(agora.getTime() / 3_600_000) % candidatos.length
  for (const c of [...candidatos.slice(inicio), ...candidatos.slice(0, inicio)]) {
    if (restante <= 0) break
    const faltam = c.anexos.filter((a) => !existentes.has(a.arquivoId)).slice(0, restante)
    if (faltam.length === 0) continue
    let alvo: AlvoDoSistema
    try {
      alvo = alvoDoSistema(c.r.sistema, chave)
    } catch {
      log.warn(
        { sistemaId: c.r.sistemaId },
        'Token do sistema não decifrou; anexos não recuperados.',
      )
      continue
    }
    restante -= faltam.length
    const r = await copiarAnexos(alvo, { relatoId: c.r.id, anexos: faltam }, baixar)
    total.copiados += r.copiados
    total.falhas += r.falhas
  }
  return total
}
