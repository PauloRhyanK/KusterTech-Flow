/** Leitura para as telas do Conhecimento (K1): a visão legível de um projeto. */
import { ErroDeAutorizacao, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { podeLer } from './escopo'
import { escopoDoLeitor } from './leitor'

export interface ItemNaVisao {
  id: string
  titulo: string
  resumo: string
  tipo: string
  situacao: string
  versao: string
  aprovadoEm: Date | null
  atualizadoEm: Date
}

export interface FonteNaVisao {
  id: string
  titulo: string
  tipo: string
  estado: string
  dataDoDocumento: Date | null
  criadaEm: Date
}

export interface VisaoDoProjeto {
  resumo: ItemNaVisao | null
  regras: ItemNaVisao[]
  decisoes: ItemNaVisao[]
  lacunas: ItemNaVisao[]
  contestados: ItemNaVisao[]
  fontesRecentes: FonteNaVisao[]
}

const CAMPOS = {
  id: true,
  chave: true,
  titulo: true,
  resumo: true,
  tipo: true,
  situacao: true,
  versao: true,
  aprovadoEm: true,
  atualizadoEm: true,
  validoAte: true,
} as const

export async function obterVisaoDoProjeto(
  s: Sujeito,
  projetoId: string,
  agora: Date = new Date(),
): Promise<VisaoDoProjeto> {
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  if (!podeLer({ clienteId: null, projetoId }, escopo)) {
    throw new ErroDeAutorizacao('conhecimento.ler')
  }
  const [itens, fontes] = await Promise.all([
    db.itemDeConhecimento.findMany({
      where: { projetoId },
      orderBy: { atualizadoEm: 'desc' },
      take: 300,
      select: { ...CAMPOS, clienteId: true, projetoId: true },
    }),
    db.fonteDeConhecimento.findMany({
      // fonte de ideia do Estúdio só aparece na própria ideia
      where: { projetoId, ideiaId: null, estado: { not: 'removida' } },
      orderBy: { criadaEm: 'desc' },
      take: 8,
      select: {
        id: true,
        titulo: true,
        tipo: true,
        estado: true,
        dataDoDocumento: true,
        criadaEm: true,
        clienteId: true,
        projetoId: true,
      },
    }),
  ])
  const visiveis = itens.filter((i) => podeLer(i, escopo))
  const valido = (i: (typeof itens)[number]) => i.validoAte === null || i.validoAte > agora
  const vigentes = visiveis.filter((i) => i.situacao === 'confirmado' && valido(i))
  const paraTela = (i: (typeof itens)[number]): ItemNaVisao => ({
    id: i.id,
    titulo: i.titulo,
    resumo: i.resumo,
    tipo: i.tipo,
    situacao: i.situacao,
    versao: i.versao,
    aprovadoEm: i.aprovadoEm,
    atualizadoEm: i.atualizadoEm,
  })
  const resumo = vigentes.find((i) => i.chave === 'visao-do-projeto')
  return {
    resumo: resumo ? paraTela(resumo) : null,
    regras: vigentes.filter((i) => i.tipo === 'regra').map(paraTela),
    decisoes: vigentes.filter((i) => i.tipo === 'decisao').map(paraTela),
    lacunas: visiveis
      .filter((i) => ['proposta', 'em_revisao', 'hipotese'].includes(i.situacao))
      .map(paraTela),
    contestados: visiveis.filter((i) => i.situacao === 'contestado').map(paraTela),
    fontesRecentes: fontes
      .filter((f) => podeLer(f, escopo))
      .map((f) => ({
        id: f.id,
        titulo: f.titulo,
        tipo: f.tipo,
        estado: f.estado,
        dataDoDocumento: f.dataDoDocumento,
        criadaEm: f.criadaEm,
      })),
  }
}

/** Projetos que o leitor pode abrir no Conhecimento (para o seletor da visão). */
export async function listarProjetosDoLeitor(s: Sujeito): Promise<{ id: string; nome: string }[]> {
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  const projetos = await db.projeto.findMany({
    where: { arquivadoEm: null },
    orderBy: { nome: 'asc' },
    select: { id: true, nome: true },
  })
  return projetos.filter((p) => podeLer({ clienteId: null, projetoId: p.id }, escopo))
}

export interface FonteNaLista {
  id: string
  titulo: string
  tipo: string
  estado: string
  classificacao: string
  dataDoDocumento: Date | null
  criadaEm: Date
  trechos: number
  revisoes: number
  removidaEm: Date | null
  motivoRemocao: string | null
}

/** Fontes visíveis (as removidas ficam com a trilha, sem conteúdo). */
export async function listarFontes(s: Sujeito, projetoId?: string): Promise<FonteNaLista[]> {
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  const fontes = await db.fonteDeConhecimento.findMany({
    where: projetoId ? { projetoId, ideiaId: null } : { ideiaId: null },
    orderBy: { criadaEm: 'desc' },
    take: 200,
    select: {
      id: true,
      titulo: true,
      tipo: true,
      estado: true,
      classificacao: true,
      dataDoDocumento: true,
      criadaEm: true,
      removidaEm: true,
      motivoRemocao: true,
      clienteId: true,
      projetoId: true,
      revisoes: { select: { _count: { select: { fragmentos: true } } } },
    },
  })
  return fontes
    .filter((f) => podeLer(f, escopo))
    .map((f) => ({
      id: f.id,
      titulo: f.titulo,
      tipo: f.tipo,
      estado: f.estado,
      classificacao: f.classificacao,
      dataDoDocumento: f.dataDoDocumento,
      criadaEm: f.criadaEm,
      trechos: f.revisoes.reduce((n, r) => n + r._count.fragmentos, 0),
      revisoes: f.revisoes.length,
      removidaEm: f.removidaEm,
      motivoRemocao: f.motivoRemocao,
    }))
}

export interface ItemNaCuradoria extends ItemNaVisao {
  evidencias: number
}

/** O que precisa de alguém: contestados primeiro, depois propostas e itens em revisão. */
export async function listarCuradoria(s: Sujeito): Promise<ItemNaCuradoria[]> {
  exigirPermissao(s, 'conhecimento.ler')
  const escopo = await escopoDoLeitor(s)
  const itens = await db.itemDeConhecimento.findMany({
    where: {
      situacao: { in: ['contestado', 'proposta', 'em_revisao'] },
      // proposta que saiu de reunião vai ao Decidir ou aos fatos da reunião (K2), não aqui
      NOT: { situacao: 'proposta', chave: { startsWith: 'fonte-' } },
    },
    orderBy: [{ situacao: 'asc' }, { atualizadoEm: 'desc' }],
    take: 200,
    select: {
      ...CAMPOS,
      clienteId: true,
      projetoId: true,
      _count: { select: { evidencias: true } },
    },
  })
  return itens
    .filter((i) => podeLer(i, escopo))
    .map((i) => ({
      id: i.id,
      titulo: i.titulo,
      resumo: i.resumo,
      tipo: i.tipo,
      situacao: i.situacao,
      versao: i.versao,
      aprovadoEm: i.aprovadoEm,
      atualizadoEm: i.atualizadoEm,
      evidencias: i._count.evidencias,
    }))
}
