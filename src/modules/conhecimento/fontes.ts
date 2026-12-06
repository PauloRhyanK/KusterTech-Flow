/**
 * Fontes do conhecimento (K1): o original fica no armazenamento privado (`conhecimento/<fonte>/<revisão>`),
 * com hash; texto vira fragmentos para a busca; áudio, vídeo e PDF esperam o processamento (K2).
 * Remover apaga conteúdo e original, guarda a trilha e contesta os itens que a fonte sustentava (AC27).
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { autorizar, ErroDeAutorizacao, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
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
  // nomes que os navegadores também usam (gravações do iPhone, .wav)
  'audio/x-m4a': 'audio',
  'audio/m4a': 'audio',
  'audio/aac': 'audio',
  'audio/x-wav': 'audio',
  'audio/wave': 'audio',
  'audio/mp3': 'audio',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
}
export const LIMITE_DA_FONTE = 200 * 1024 * 1024
/** Texto vira fragmentos em memória: limite menor. */
export const LIMITE_DO_TEXTO = 10 * 1024 * 1024
const PASTA = 'conhecimento' as const
/** Retenção do original de áudio e vídeo (decisão do dono, 30/11/2026); a transcrição fica. */
export const RETENCAO_DO_ORIGINAL_MS = 90 * 86_400_000

export interface NovaFonte {
  titulo: string
  tipo: TipoDaFonte
  clienteId?: string | null
  projetoId?: string | null
  demandaId?: string | null
  /** Áudio ou documento de uma ideia do Estúdio: só a própria ideia lê; nunca vira item de conhecimento. */
  ideiaId?: string | null
  /** Arquivo de um pacote da ideia: o caminho dentro do pacote; cada arquivo é uma fonte própria (sem revisão). */
  pacoteId?: string | null
  caminho?: string | null
  duracaoSeg?: number | null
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

/** A permissão vale em cada cliente do escopo (o da fonte ou os do projeto); a recusa não diz o cliente. */
export async function exigirNoEscopo(
  s: Sujeito,
  acao: 'conhecimento.importar' | 'conhecimento.curar',
  e: { clienteId: string | null; projetoId: string | null },
): Promise<void> {
  exigirPermissao(s, acao)
  const clientes = e.clienteId
    ? [e.clienteId]
    : e.projetoId
      ? (
          await db.projetoCliente.findMany({
            where: { projetoId: e.projetoId },
            select: { clienteId: true },
          })
        ).map((c) => c.clienteId)
      : []
  for (const clienteId of clientes) {
    if (!autorizar(s, acao, { clienteId })) throw new ErroDeAutorizacao(acao)
  }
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
  await exigirNoEscopo(s, 'conhecimento.importar', escopo)
  const gravacao = e.tipo === 'audio' || e.tipo === 'video'

  // 1. o conteúdo vai para um parcial fora da transação (pode ser grande); a pasta provisória sai sempre
  const fonteProvisoria = randomUUID()
  const tempId = randomUUID()
  const parcial = caminhoParcial(fonteProvisoria, tempId, PASTA)
  let mime: string
  let texto: string | null = null
  let tamanho: number
  let hash: string
  let existente: {
    id: string
    revisoes: { id: string; numero: number; hash: string }[]
  } | null
  let fonteId: string
  let revisaoId: string
  try {
    if (e.texto !== undefined) {
      texto = e.texto
      if (texto.trim() === '') throw new ErroDeDominio('O texto está vazio.')
      const bytes = new TextEncoder().encode(texto)
      mime = 'text/plain'
      const r = await gravarParcial(
        fonteProvisoria,
        tempId,
        new Blob([bytes]).stream(),
        LIMITE_DO_TEXTO,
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
      const limite = genero === 'texto' ? LIMITE_DO_TEXTO : LIMITE_DA_FONTE
      const r = await gravarParcial(fonteProvisoria, tempId, e.arquivo!.stream, limite, PASTA)
      if (!r.ok) throw new ErroDeDominio('O arquivo passou do tamanho aceito.')
      tamanho = r.tamanho
      // hash lendo em partes (até 200 MB não cabem na memória do Flow)
      const h = createHash('sha256')
      for await (const pedaco of createReadStream(parcial)) h.update(pedaco as Buffer)
      hash = h.digest('hex')
      if (genero === 'texto') texto = (await readFile(parcial)).toString('utf8')
    }

    // 2. mesma fonte (título, escopo e ideia) e mesmo conteúdo: nada novo
    const ideiaId = e.ideiaId ?? null
    existente = await db.fonteDeConhecimento.findFirst({
      where: {
        titulo,
        projetoId: escopo.projetoId,
        clienteId: escopo.clienteId,
        ideiaId,
        estado: { not: 'removida' },
      },
      select: {
        id: true,
        revisoes: { select: { id: true, numero: true, hash: true }, orderBy: { numero: 'desc' } },
      },
    })
    // arquivo de pacote: nunca reaproveita fonte (o mesmo zip enviado duas vezes são dois pacotes)
    if (e.pacoteId) existente = null
    const igual = existente?.revisoes.find((r) => r.hash === hash)
    if (existente && igual) return { fonteId: existente.id, revisaoId: igual.id, nova: false }
    // na ideia, mesmo título com outro conteúdo é outra gravação (nunca revisão que apaga a anterior)
    if (ideiaId !== null) existente = null

    // 3. o original final mora em conhecimento/<fonte>/<revisão>
    fonteId = existente?.id ?? randomUUID()
    revisaoId = randomUUID()
    const destino = caminhoDoArquivo(fonteId, revisaoId, PASTA)
    await mkdir(dirname(destino), { recursive: true })
    await rename(parcial, destino)
  } finally {
    await rm(dirname(parcial), { recursive: true, force: true })
  }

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
            ideiaId: e.ideiaId ?? null,
            pacoteId: e.pacoteId ?? null,
            caminho: e.caminho ?? null,
            duracaoSeg: e.duracaoSeg ?? null,
            dataDoDocumento: e.dataDoDocumento ?? null,
            classificacao: e.classificacao,
            consentimento,
            retencaoAte: gravacao ? new Date(agora.getTime() + RETENCAO_DO_ORIGINAL_MS) : null,
            estado: texto !== null ? 'disponivel' : 'aguardando_processamento',
            criadaPorId: s.usuarioId,
            criadaEm: agora,
          },
        })
      } else {
        await tx.fonteDeConhecimento.update({
          where: { id: fonteId },
          data: {
            estado: texto !== null ? 'disponivel' : 'aguardando_processamento',
            ...(gravacao
              ? { retencaoAte: new Date(agora.getTime() + RETENCAO_DO_ORIGINAL_MS) }
              : {}),
          },
        })
        // a revisão antiga sai da fila: só a nova é processada
        await tx.tarefaDeConhecimento.updateMany({
          where: { revisao: { fonteId }, estado: { in: ['aberta', 'em_curso'] } },
          data: { estado: 'falhou', concluidaEm: agora, motivo: 'revisão substituída' },
        })
      }
      // a busca lê só a revisão nova; as antigas ficam com hash e original (trilha)
      if (existente) await tx.fragmento.deleteMany({ where: { revisao: { fonteId } } })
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
      // K2: gravação é transcrita; texto vai direto à extração. PDF espera (ainda não é lido).
      // Fonte de ideia nunca é extraída: viraria proposta de conhecimento fora da ideia.
      const tarefa = gravacao
        ? 'transcrever'
        : texto !== null && e.ideiaId == null
          ? 'extrair'
          : null
      if (tarefa) await tx.tarefaDeConhecimento.create({ data: { revisaoId, tipo: tarefa } })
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
    select: {
      clienteId: true,
      projetoId: true,
      estado: true,
      revisoes: { select: { id: true } },
    },
  })
  // a permissão geral antes; a do escopo sem dizer de quem é a fonte
  exigirPermissao(s, 'conhecimento.curar')
  if (!fonte) throw new ErroDeDominio('Fonte não encontrada.')
  await exigirNoEscopo(s, 'conhecimento.curar', fonte)
  if (fonte.estado === 'removida') return { itensAfetados: [] }
  const texto = motivo.trim()
  if (texto === '') throw new ErroDeDominio('Diga por que a fonte sai.')
  const revisoes = fonte.revisoes.map((r) => r.id)
  const itensAfetados = await db.$transaction(async (tx) => {
    // a mesma trava da aplicação dos resultados do worker (K2): nada de item novo no meio da remoção
    await tx.$queryRaw`SELECT 1 FROM "FonteDeConhecimento" WHERE "id" = ${fonteId} FOR UPDATE`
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
