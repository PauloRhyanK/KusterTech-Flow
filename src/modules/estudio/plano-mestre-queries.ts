/**
 * Leituras do plano mestre (P2). E14b: o andamento das filhas depois de aprovado (dados da tela 6; a tela vem
 * com o desenho aprovado) e as pendências que seguram filhas ("bloqueia a demanda 4 do plano", no painel).
 * Leitor sem `desenvolvimento.ler` não lê; ideia que ele não vê responde `null` (a página dá 404).
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { podeVerIdeia } from './model'
import {
  andamentoDaFilha,
  rotuloDaPendenciaNoPlano,
  type AndamentoDaFilha,
  type FilhaNaFoto,
} from './plano-mestre'

const DATA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

export interface AndamentoDoPlano {
  /** "Plano mestre · aprovado em 01/12". */
  cabecalho: string
  aprovadoEm: Date
  filhas: {
    id: string
    ordem: number
    titulo: string
    /** A demanda na Fábrica (o cartão leva a ela). */
    href: string
    andamento: AndamentoDaFilha
  }[]
  /** Pendências abertas que seguram filhas, com o rótulo do painel e o atalho para responder. */
  pendencias: { id: string; texto: string; rotulo: string }[]
}

export async function obterAndamentoDoPlano(
  s: Sujeito,
  ideiaId: string,
): Promise<AndamentoDoPlano | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const plano = await db.planoMestre.findUnique({
    where: { ideiaId },
    select: {
      estado: true,
      aprovadoEm: true,
      demandas: {
        orderBy: { ordemNoPlano: 'asc' },
        select: {
          id: true,
          titulo: true,
          ordemNoPlano: true,
          liberadaEm: true,
          encerrada: true,
          noArEm: true,
          dependeDe: true,
          aguardaDecisao: true,
        },
      },
    },
  })
  if (!plano || plano.estado !== 'aprovado' || plano.aprovadoEm === null) return null
  const abertas = await db.registroDaIdeia.findMany({
    where: { ideiaId, tipo: 'pendencia', estado: 'aberta' },
    orderBy: { criadoEm: 'asc' },
    select: { id: true, texto: true },
  })
  const textos = new Map(abertas.map((p) => [p.id, p.texto]))
  const filhas: FilhaNaFoto[] = plano.demandas.map((d) => ({
    id: d.id,
    ordem: d.ordemNoPlano ?? 0,
    liberadaEm: d.liberadaEm,
    encerrada: d.encerrada,
    noArEm: d.noArEm,
    dependeDe: d.dependeDe,
    aguardaDecisao: d.aguardaDecisao,
  }))
  const ids = new Set(textos.keys())
  const pendencias = abertas.flatMap((p) => {
    // só as filhas que ainda esperam (liberada ou encerrada não é mais segurada pela pendência)
    const ordens = filhas
      .filter(
        (f) => f.liberadaEm === null && f.encerrada === null && f.aguardaDecisao.includes(p.id),
      )
      .map((f) => f.ordem)
    const rotulo = rotuloDaPendenciaNoPlano(ordens)
    return rotulo === null ? [] : [{ id: p.id, texto: p.texto, rotulo }]
  })
  return {
    cabecalho: `Plano mestre · aprovado em ${DATA.format(plano.aprovadoEm)}`,
    aprovadoEm: plano.aprovadoEm,
    filhas: plano.demandas.map((d, i) => ({
      id: d.id,
      ordem: filhas[i]!.ordem,
      titulo: d.titulo,
      href: `/demandas/${d.id}`,
      andamento: andamentoDaFilha(filhas[i]!, filhas, ids, textos),
    })),
    pendencias,
  }
}
