// Arquivos dos relatos (D102): pertencem ao relato, em `relatos/<relatoId>/<id>` no volume. Os de antes da triagem
// continuam na pasta da demanda e são lidos de lá.
import { randomUUID } from 'node:crypto'
import { db } from '@/lib/db'
import {
  apagarArquivo,
  cabecalhosDoArquivo,
  gravarParcial,
  lerArquivo,
  promoverParcial,
} from '@/modules/demandas/arquivos'
import { avaliarArquivo, LIMITE_POR_ARQUIVO } from '@/modules/demandas/transicoes'
import { type AnexoGravado, type AnexoParaCopiar, idDoAnexo } from './model'

/** Grava o arquivo e depois a linha. Se cair entre os dois, a próxima cópia grava por cima do mesmo nome. */
export async function guardarAnexoDoRelato(
  relatoId: string,
  a: AnexoParaCopiar,
  conteudo: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const aceito = avaliarArquivo({
    tipo: 'anexo',
    conteudo,
    tamanho: bytes.byteLength,
    usadoNaDemanda: 0,
  })
  if (!aceito.ok) return { ok: false, motivo: aceito.erro }
  if (await db.anexoDoRelato.findUnique({ where: { id: a.arquivoId }, select: { id: true } })) {
    return { ok: true }
  }
  const tempId = randomUUID()
  const gravado = await gravarParcial(
    relatoId,
    tempId,
    new Response(bytes).body!,
    LIMITE_POR_ARQUIVO,
    'relatos',
  )
  if (!gravado.ok) return { ok: false, motivo: 'Arquivo maior que 10 MB.' }
  try {
    await promoverParcial(relatoId, tempId, a.arquivoId, 'relatos')
  } catch (erro) {
    await apagarArquivo(relatoId, tempId, 'relatos')
    throw erro
  }
  await db.anexoDoRelato.createMany({
    data: [
      {
        id: a.arquivoId,
        relatoId,
        posicao: a.posicao,
        nome: a.nome,
        conteudo,
        tamanho: gravado.tamanho,
      },
    ],
    skipDuplicates: true,
  })
  return { ok: true }
}

export interface ArquivoDoRelato {
  id: string
  posicao: number
  nome: string
  conteudo: string
  tamanho: number
  /** Só os antigos, da pasta da demanda, têm retenção. */
  apagadoEm: Date | null
}

type RelatoDosArquivos = {
  id: string
  sistemaId: string
  idExterno: string
  demandaId: string | null
  anexos: unknown
}

/** Os arquivos já copiados de um relato, na ordem em que vieram: os dele e os antigos, da demanda. */
export async function arquivosDoRelato(r: RelatoDosArquivos): Promise<ArquivoDoRelato[]> {
  const ids = (r.anexos as AnexoGravado[]).map((_, i) =>
    idDoAnexo(`${r.sistemaId}:${r.idExterno}`, i),
  )
  if (ids.length === 0) return []
  const [novos, antigos] = await Promise.all([
    db.anexoDoRelato.findMany({ where: { relatoId: r.id, id: { in: ids } } }),
    r.demandaId
      ? db.arquivoDaDemanda.findMany({
          where: { demandaId: r.demandaId, tipo: 'ANEXO', id: { in: ids } },
          select: { id: true, nome: true, conteudo: true, tamanho: true, apagadoEm: true },
        })
      : [],
  ])
  return ids.flatMap((id, posicao) => {
    const novo = novos.find((a) => a.id === id)
    if (novo) return [{ ...novo, posicao, apagadoEm: null }]
    const antigo = antigos.find((a) => a.id === id)
    return antigo ? [{ ...antigo, posicao }] : []
  })
}

/** O conteúdo de um anexo de relato, pelo id. Quem chama já conferiu a sessão ou a assinatura. */
export async function abrirAnexoDoRelato(
  anexoId: string,
): Promise<{ corpo: ReadableStream<Uint8Array>; cabecalhos: Record<string, string> } | null> {
  const novo = await db.anexoDoRelato.findUnique({ where: { id: anexoId } })
  const antigo = novo
    ? null
    : await db.arquivoDaDemanda.findFirst({
        where: { id: anexoId, tipo: 'ANEXO', apagadoEm: null, demanda: { relatos: { some: {} } } },
      })
  const a = novo ?? antigo
  if (!a) return null
  const corpo = novo
    ? await lerArquivo(novo.relatoId, novo.id, 'relatos')
    : await lerArquivo(antigo!.demandaId, antigo!.id)
  return corpo && { corpo, cabecalhos: cabecalhosDoArquivo(a.conteudo, a.nome) }
}
