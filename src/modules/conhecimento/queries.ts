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
      where: { projetoId, estado: { not: 'removida' } },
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
