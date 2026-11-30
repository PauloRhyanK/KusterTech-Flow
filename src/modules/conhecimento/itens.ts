/**
 * Itens do conhecimento (K1): criar, editar, mudar a situação (confirmar exige evidência) e relacionar.
 * Toda mudança guarda a versão anterior. Relação e evidência só entre escopos compatíveis: um item nunca
 * aponta para conteúdo de outro cliente (o erro não revela se o outro existe).
 */
import { autorizar, ErroDeAutorizacao, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { DIMENSOES, podeMudar, SITUACOES, TIPOS_DE_ITEM, type Situacao } from './estados'
import { guardarVersao } from './versoes'

export { DIMENSOES, TIPOS_DE_ITEM } from './estados'
export const TIPOS_DE_RELACAO = [
  'afeta',
  'depende_de',
  'implementa',
  'substitui',
  'contradiz',
  'evidencia',
  'reutiliza',
] as const

type Escopo = { clienteId: string | null; projetoId: string | null }

/** Clientes a que o escopo pertence (o cliente dele ou os do projeto); vazio: da empresa/projeto sem cliente. */
async function clientesDe(e: Escopo): Promise<string[]> {
  if (e.clienteId) return [e.clienteId]
  if (!e.projetoId) return []
  const p = await db.projetoCliente.findMany({
    where: { projetoId: e.projetoId },
    select: { clienteId: true },
  })
  return p.map((x) => x.clienteId)
}

/**
 * Dois escopos só se ligam sem cliente nenhum dos dois lados, ou com um cliente em comum: um item da
 * empresa (que todos leem) nunca aponta para conteúdo de um cliente.
 */
async function compativeis(a: Escopo, b: Escopo): Promise<boolean> {
  const [ca, cb] = await Promise.all([clientesDe(a), clientesDe(b)])
  if (ca.length === 0 && cb.length === 0) return true
  return ca.some((c) => cb.includes(c))
}

/** Curar exige a permissão em cada cliente do escopo (o do item ou os do projeto dele). */
export async function exigirCurar(s: Sujeito, e: Escopo) {
  exigirPermissao(s, 'conhecimento.curar')
  for (const clienteId of await clientesDe(e)) {
    // a recusa não diz o cliente: não revela a quem é o conteúdo
    if (!autorizar(s, 'conhecimento.curar', { clienteId }))
      throw new ErroDeAutorizacao('conhecimento.curar')
  }
}

export interface NovoItem {
  titulo: string
  resumo: string
  tipo: (typeof TIPOS_DE_ITEM)[number]
  dimensao: (typeof DIMENSOES)[number]
  clienteId?: string | null
  projetoId?: string | null
  sensibilidade?: 'interna' | 'confidencial' | 'restrita'
  vigenteDesde?: Date | null
}

const chaveDe = (titulo: string) =>
  titulo
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item'

export async function criarItem(
  s: Sujeito,
  e: NovoItem,
  agora: Date = new Date(),
): Promise<string> {
  const escopo = { clienteId: e.clienteId ?? null, projetoId: e.projetoId ?? null }
  await exigirCurar(s, escopo)
  const titulo = e.titulo.trim()
  const resumo = e.resumo.trim()
  if (titulo === '' || titulo.length > 200) throw new ErroDeDominio('Dê um título curto ao item.')
  if (resumo === '' || resumo.length > 4000)
    throw new ErroDeDominio('Escreva o item em até 4000 caracteres.')
  if (!TIPOS_DE_ITEM.includes(e.tipo)) throw new ErroDeDominio('Tipo de item inválido.')
  if (!DIMENSOES.includes(e.dimensao)) throw new ErroDeDominio('Dimensão inválida.')
  const base = chaveDe(titulo)
  let chave = base
  for (
    let i = 2;
    await db.itemDeConhecimento.findFirst({ where: { chave, ...escopo }, select: { id: true } });
    i++
  ) {
    chave = `${base}-${i}`
  }
  const item = await db.itemDeConhecimento.create({
    data: {
      chave,
      camada: escopo.projetoId ? 'projeto' : escopo.clienteId ? 'biblioteca' : 'empresa',
      ...escopo,
      titulo,
      resumo,
      tipo: e.tipo,
      dimensao: e.dimensao,
      sensibilidade: e.sensibilidade ?? 'interna',
      vigenteDesde: e.vigenteDesde ?? null,
      versao: agora.toISOString().slice(0, 10),
      situacao: 'proposta',
      responsavelId: s.usuarioId,
    },
    select: { id: true },
  })
  return item.id
}

async function carregar(itemId: string) {
  const item = await db.itemDeConhecimento.findUnique({
    where: { id: itemId },
    select: { id: true, clienteId: true, projetoId: true, situacao: true },
  })
  if (!item) throw new ErroDeDominio('Item não encontrado.')
  return item
}

export async function editarItem(
  s: Sujeito,
  itemId: string,
  dados: { titulo?: string; resumo?: string; vigenteDesde?: Date | null },
  motivo: string,
  agora: Date = new Date(),
): Promise<void> {
  const item = await carregar(itemId)
  await exigirCurar(s, item)
  if (motivo.trim() === '') throw new ErroDeDominio('Diga o motivo da mudança.')
  await db.$transaction(async (tx) => {
    await guardarVersao(tx, itemId, { autorId: s.usuarioId, motivo: motivo.trim() })
    await tx.itemDeConhecimento.update({
      where: { id: itemId },
      data: {
        ...(dados.titulo !== undefined ? { titulo: dados.titulo.trim() } : {}),
        ...(dados.resumo !== undefined ? { resumo: dados.resumo.trim() } : {}),
        ...(dados.vigenteDesde !== undefined ? { vigenteDesde: dados.vigenteDesde } : {}),
        versao: agora.toISOString().slice(0, 10),
      },
    })
  })
}

export async function mudarSituacao(
  s: Sujeito,
  itemId: string,
  para: Situacao,
  e: { motivo: string; evidencias?: { revisaoId: string; fragmentoId?: string }[] },
  agora: Date = new Date(),
): Promise<void> {
  if (!SITUACOES.includes(para)) throw new ErroDeDominio('Situação inválida.')
  const item = await carregar(itemId)
  await exigirCurar(s, item)
  const novas = e.evidencias ?? []
  for (const ev of novas) {
    const rev = await db.revisaoDaFonte.findUnique({
      where: { id: ev.revisaoId },
      select: {
        fonte: { select: { clienteId: true, projetoId: true, estado: true, ideiaId: true } },
      },
    })
    // fonte de ideia do Estúdio só vale dentro da ideia: não sustenta item de conhecimento
    if (
      !rev ||
      rev.fonte.estado === 'removida' ||
      rev.fonte.ideiaId !== null ||
      !(await compativeis(item, rev.fonte))
    ) {
      throw new ErroDeDominio('Fonte não encontrada.')
    }
    // o trecho citado precisa ser dessa revisão (e, portanto, dessa fonte)
    if (
      ev.fragmentoId &&
      (await db.fragmento.count({ where: { id: ev.fragmentoId, revisaoId: ev.revisaoId } })) === 0
    ) {
      throw new ErroDeDominio('Fonte não encontrada.')
    }
  }
  const temFonte = novas.length > 0 || (await db.evidenciaDoItem.count({ where: { itemId } })) > 0
  const recusa = podeMudar(item.situacao as Situacao, para, {
    temFonte,
    podeCurar: autorizar(
      s,
      'conhecimento.curar',
      item.clienteId ? { clienteId: item.clienteId } : undefined,
    ),
  })
  if (recusa) throw new ErroDeDominio(recusa)
  await db.$transaction(async (tx) => {
    await guardarVersao(tx, itemId, { autorId: s.usuarioId, motivo: e.motivo.trim() || para })
    for (const ev of novas) {
      // fragmento nulo não entra na unicidade do Postgres: confere antes de gravar
      const ja = await tx.evidenciaDoItem.count({
        where: { itemId, revisaoId: ev.revisaoId, fragmentoId: ev.fragmentoId ?? null },
      })
      if (ja === 0) {
        await tx.evidenciaDoItem.create({
          data: { itemId, revisaoId: ev.revisaoId, fragmentoId: ev.fragmentoId ?? null },
        })
      }
    }
    await tx.itemDeConhecimento.update({
      where: { id: itemId },
      data: {
        situacao: para,
        ...(para === 'confirmado' ? { aprovadoPorId: s.usuarioId, aprovadoEm: agora } : {}),
      },
    })
  })
}

export async function proporRelacao(
  s: Sujeito,
  e: {
    origemId: string
    destinoId: string
    tipo: (typeof TIPOS_DE_RELACAO)[number]
    fonteId?: string
  },
  agora: Date = new Date(),
): Promise<string> {
  if (!TIPOS_DE_RELACAO.includes(e.tipo)) throw new ErroDeDominio('Tipo de relação inválido.')
  if (e.origemId === e.destinoId) throw new ErroDeDominio('Um item não se relaciona consigo mesmo.')
  const origem = await carregar(e.origemId)
  await exigirCurar(s, origem)
  const destino = await carregar(e.destinoId)
  if (!(await compativeis(origem, destino))) throw new ErroDeDominio('Item não encontrado.')
  if (e.fonteId) {
    const fonte = await db.fonteDeConhecimento.findUnique({
      where: { id: e.fonteId },
      select: { clienteId: true, projetoId: true, estado: true, ideiaId: true },
    })
    if (
      !fonte ||
      fonte.estado === 'removida' ||
      fonte.ideiaId !== null ||
      !(await compativeis(origem, fonte))
    ) {
      throw new ErroDeDominio('Fonte não encontrada.')
    }
  }
  const r = await db.relacaoDeConhecimento.upsert({
    where: {
      origemId_destinoId_tipo: { origemId: e.origemId, destinoId: e.destinoId, tipo: e.tipo },
    },
    create: {
      origemId: e.origemId,
      destinoId: e.destinoId,
      tipo: e.tipo,
      fonteId: e.fonteId ?? null,
      criadaPorId: s.usuarioId,
      criadaEm: agora,
    },
    update: {},
    select: { id: true },
  })
  return r.id
}

export async function decidirRelacao(
  s: Sujeito,
  relacaoId: string,
  decisao: 'confirmada' | 'rejeitada',
  agora: Date = new Date(),
): Promise<void> {
  const r = await db.relacaoDeConhecimento.findUnique({
    where: { id: relacaoId },
    select: {
      tipo: true,
      estado: true,
      origem: { select: { clienteId: true, projetoId: true } },
      destinoId: true,
    },
  })
  if (!r) throw new ErroDeDominio('Relação não encontrada.')
  await exigirCurar(s, r.origem)
  if (r.estado !== 'proposta') throw new ErroDeDominio('Essa relação já foi decidida.')
  await db.$transaction(async (tx) => {
    await tx.relacaoDeConhecimento.update({
      where: { id: relacaoId },
      data: { estado: decisao, decididaEm: agora },
    })
    if (decisao === 'confirmada' && r.tipo === 'substitui') {
      const destino = await tx.itemDeConhecimento.findUniqueOrThrow({
        where: { id: r.destinoId },
        select: { situacao: true },
      })
      if (destino.situacao !== 'substituido' && destino.situacao !== 'arquivado') {
        await guardarVersao(tx, r.destinoId, { autorId: s.usuarioId, motivo: 'substituído' })
        await tx.itemDeConhecimento.update({
          where: { id: r.destinoId },
          data: { situacao: 'substituido' },
        })
      }
    }
  })
}
