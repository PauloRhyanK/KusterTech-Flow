/**
 * Fontes do conhecimento (K1): o original fica no armazenamento privado (`conhecimento/<fonte>/<revisão>`),
 * com hash; texto vira fragmentos para a busca; áudio, vídeo e PDF esperam o processamento (K2).
 * Remover apaga conteúdo e original, guarda a trilha e contesta os itens que a fonte sustentava (AC27).
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import {
  apagarArquivo,
  caminhoDoArquivo,
  caminhoParcial,
  gravarParcial,
} from '@/modules/demandas/arquivos'
import { fragmentar } from './fragmentos'
import { guardarVersao } from './versoes'

export const TIPOS_DA_FONTE = ['texto', 'documento', 'pdf', 'audio', 'video'] as const
export type TipoDaFonte = (typeof TIPOS_DA_FONTE)[number]
export const CLASSIFICACOES = ['interna', 'confidencial', 'restrita'] as const

/** Tipos de arquivo aceitos (o `mime` declarado; o conteúdo não é executado nem exibido inline). */
export const MIMES_DA_FONTE: Record<string, 'texto' | 'pdf' | 'audio' | 'video'> = {
  'text/plain': 'texto',
  'text/markdown': 'texto',
  'application/pdf': 'pdf',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/webm': 'audio',
  'audio/ogg': 'audio',
  'audio/wav': 'audio',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
}
export const LIMITE_DA_FONTE = 200 * 1024 * 1024
const PASTA = 'conhecimento' as const

export interface NovaFonte {
  titulo: string
  tipo: TipoDaFonte
  clienteId?: string | null
  projetoId?: string | null
  demandaId?: string | null
  dataDoDocumento?: Date | null
  classificacao: (typeof CLASSIFICACOES)[number]
  consentimento?: string | null
  texto?: string
  arquivo?: { nome: string; mime: string; stream: ReadableStream<Uint8Array> }
}

const hashDe = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

async function conferirEscopo(
  e: NovaFonte,
): Promise<{ clienteId: string | null; projetoId: string | null }> {
  const projetoId = e.projetoId ?? null
  const clienteId = e.clienteId ?? null
  if (projetoId !== null) {
    const p = await db.projeto.findUnique({
      where: { id: projetoId },
      select: { clientes: { select: { clienteId: true } } },
    })
    if (!p) throw new ErroDeDominio('Projeto não encontrado.')
    const clientes = p.clientes.map((c) => c.clienteId)
    if (clienteId !== null && !clientes.includes(clienteId)) {
      throw new ErroDeDominio('O projeto não é desse cliente.')
    }
  }
  return { clienteId, projetoId }
}

export async function adicionarFonte(
  s: Sujeito,
  e: NovaFonte,
  agora: Date = new Date(),
): Promise<{ fonteId: string; revisaoId: string; nova: boolean }> {
  const titulo = e.titulo.trim()
  if (titulo === '' || titulo.length > 200) throw new ErroDeDominio('Dê um título curto à fonte.')
  if (!TIPOS_DA_FONTE.includes(e.tipo)) throw new ErroDeDominio('Tipo de fonte inválido.')
  if (!CLASSIFICACOES.includes(e.classificacao)) throw new ErroDeDominio('Classificação inválida.')
  if ((e.texto === undefined) === (e.arquivo === undefined)) {
    throw new ErroDeDominio('Envie um texto ou um arquivo.')
  }
  const consentimento = e.consentimento?.trim() || null
  if ((e.tipo === 'audio' || e.tipo === 'video') && consentimento === null) {
    throw new ErroDeDominio('Gravação precisa da autorização de uso registrada.')
  }
  const escopo = await conferirEscopo(e)
  exigirPermissao(
    s,
    'conhecimento.importar',
    escopo.clienteId ? { clienteId: escopo.clienteId } : undefined,
  )

  // 1. o conteúdo vai para um parcial fora da transação (pode ser grande)
  const fonteProvisoria = randomUUID()
  const tempId = randomUUID()
  let mime: string
  let texto: string | null = null
  let tamanho: number
  let hash: string
  if (e.texto !== undefined) {
    texto = e.texto
    if (texto.trim() === '') throw new ErroDeDominio('O texto está vazio.')
    const bytes = new TextEncoder().encode(texto)
    mime = 'text/plain'
    const r = await gravarParcial(
      fonteProvisoria,
      tempId,
      new Blob([bytes]).stream(),
      LIMITE_DA_FONTE,
      PASTA,
    )
    if (!r.ok) throw new ErroDeDominio('O texto passou do tamanho aceito.')
    tamanho = r.tamanho
    hash = hashDe(bytes)
  } else {
    mime = e.arquivo!.mime.split(';')[0]!.trim().toLowerCase()
    const genero = MIMES_DA_FONTE[mime]
    if (genero === undefined)
      throw new ErroDeDominio('Esse tipo de arquivo não é aceito como fonte.')
    const r = await gravarParcial(
      fonteProvisoria,
      tempId,
      e.arquivo!.stream,
      LIMITE_DA_FONTE,
      PASTA,
    )
    if (!r.ok) throw new ErroDeDominio('O arquivo passou de 200 MB.')
    tamanho = r.tamanho
    const conteudo = await readFile(caminhoParcial(fonteProvisoria, tempId, PASTA))
    hash = hashDe(conteudo)
    if (genero === 'texto') texto = conteudo.toString('utf8')
  }

  // 2. mesma fonte (título e escopo) e mesmo conteúdo: nada novo
  const existente = await db.fonteDeConhecimento.findFirst({
    where: {
      titulo,
      projetoId: escopo.projetoId,
      clienteId: escopo.clienteId,
      estado: { not: 'removida' },
    },
    select: {
      id: true,
      revisoes: { select: { id: true, numero: true, hash: true }, orderBy: { numero: 'desc' } },
    },
  })
  const igual = existente?.revisoes.find((r) => r.hash === hash)
  if (existente && igual) {
    await apagarArquivo(fonteProvisoria, tempId, PASTA)
    return { fonteId: existente.id, revisaoId: igual.id, nova: false }
  }

  const fonteId = existente?.id ?? randomUUID()
  const revisaoId = randomUUID()
  // o parcial foi gravado sob um id provisório; o original final mora em conhecimento/<fonte>/<revisão>
  const destino = caminhoDoArquivo(fonteId, revisaoId, PASTA)
  await mkdir(dirname(destino), { recursive: true })
  await rename(caminhoParcial(fonteProvisoria, tempId, PASTA), destino)
  await rm(dirname(caminhoParcial(fonteProvisoria, tempId, PASTA)), {
    recursive: true,
    force: true,
  })

  try {
    await db.$transaction(async (tx) => {
      if (!existente) {
        await tx.fonteDeConhecimento.create({
          data: {
            id: fonteId,
            titulo,
            tipo: e.tipo,
            clienteId: escopo.clienteId,
            projetoId: escopo.projetoId,
            demandaId: e.demandaId ?? null,
            dataDoDocumento: e.dataDoDocumento ?? null,
            classificacao: e.classificacao,
            consentimento,
            estado: texto !== null ? 'disponivel' : 'aguardando_processamento',
            criadaPorId: s.usuarioId,
            criadaEm: agora,
          },
        })
      } else {
        await tx.fonteDeConhecimento.update({
          where: { id: fonteId },
          data: { estado: texto !== null ? 'disponivel' : 'aguardando_processamento' },
        })
      }
      await tx.revisaoDaFonte.create({
        data: {
          id: revisaoId,
          fonteId,
          numero: (existente?.revisoes[0]?.numero ?? 0) + 1,
          hash,
          tamanho,
          mime,
          caminho: `${PASTA}/${fonteId}/${revisaoId}`,
          criadaEm: agora,
        },
      })
      if (texto !== null) {
        await tx.fragmento.createMany({
          data: fragmentar(texto).map((f) => ({ revisaoId, ordem: f.ordem, texto: f.texto })),
        })
      }
    })
  } catch (erro) {
    await apagarArquivo(fonteId, revisaoId, PASTA)
    throw erro
  }
  return { fonteId, revisaoId, nova: true }
}

export async function removerFonte(
  s: Sujeito,
  fonteId: string,
  motivo: string,
  agora: Date = new Date(),
): Promise<{ itensAfetados: string[] }> {
  const fonte = await db.fonteDeConhecimento.findUnique({
    where: { id: fonteId },
    select: { clienteId: true, estado: true, revisoes: { select: { id: true } } },
  })
  // sem revelar a existência a quem não pode curar
  exigirPermissao(
    s,
    'conhecimento.curar',
    fonte?.clienteId ? { clienteId: fonte.clienteId } : undefined,
  )
  if (!fonte) throw new ErroDeDominio('Fonte não encontrada.')
  if (fonte.estado === 'removida') return { itensAfetados: [] }
  const texto = motivo.trim()
  if (texto === '') throw new ErroDeDominio('Diga por que a fonte sai.')
  const revisoes = fonte.revisoes.map((r) => r.id)
  const itensAfetados = await db.$transaction(async (tx) => {
    const ligados = await tx.evidenciaDoItem.findMany({
      where: { revisaoId: { in: revisoes } },
      select: { itemId: true },
      distinct: ['itemId'],
    })
    const ids = ligados.map((l) => l.itemId)
    for (const id of ids) {
      await guardarVersao(tx, id, { autorId: s.usuarioId, motivo: 'fonte removida' })
    }
    await tx.itemDeConhecimento.updateMany({
      where: { id: { in: ids }, situacao: { notIn: ['arquivado', 'rejeitado'] } },
      data: { situacao: 'contestado' },
    })
    await tx.fragmento.deleteMany({ where: { revisaoId: { in: revisoes } } })
    await tx.revisaoDaFonte.updateMany({ where: { fonteId }, data: { caminho: null } })
    await tx.fonteDeConhecimento.update({
      where: { id: fonteId },
      data: {
        estado: 'removida',
        removidaEm: agora,
        removidaPorId: s.usuarioId,
        motivoRemocao: texto.slice(0, 500),
      },
    })
    return ids
  })
  for (const r of revisoes) await apagarArquivo(fonteId, r, PASTA)
  if (revisoes[0])
    await rm(dirname(caminhoDoArquivo(fonteId, revisoes[0], PASTA)), {
      recursive: true,
      force: true,
    })
  return { itensAfetados }
}
