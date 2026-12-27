/**
 * Busca textual do conhecimento (K1): itens primeiro, depois trechos das fontes. O escopo do leitor vai no
 * SQL (antes do ranking) e é conferido de novo item a item; acesso negado não deixa pista (AC24).
 */
import { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { modoConsulta } from '@/lib/modo-consulta'
import { podeLer, type EscopoDoLeitor } from './escopo'
import { escopoDoLeitor } from './leitor'

const LIMITE = 20
const VISIVEIS_POR_PADRAO = [
  'confirmado',
  'contestado',
  'substituido',
  'desatualizado',
  'arquivado',
]
const PROPOSTAS = ['proposta', 'em_revisao', 'hipotese']
const DESTAQUE =
  'MaxWords=30, MinWords=12, MaxFragments=2, FragmentDelimiter=" … ", StartSel=«, StopSel=»'

export interface ResultadoItem {
  id: string
  titulo: string
  tipo: string
  situacao: string
  vigente: boolean
  versao: string
  projetoId: string | null
  trecho: string
  origemUrl?: string
}

export interface ResultadoTrecho {
  fonteId: string
  fonteTitulo: string
  revisao: number
  pagina: number | null
  inicioSeg: number | null
  trecho: string
}

/** Filtro de escopo em SQL para uma tabela com `clienteId` e `projetoId`. */
function ondeEscopo(e: EscopoDoLeitor, alias: string): Prisma.Sql {
  if (e.global) return Prisma.sql`TRUE`
  if (e.clientes.length === 0) return Prisma.sql`FALSE`
  const a = Prisma.raw(alias)
  const projetos = e.projetos.length > 0 ? e.projetos : ['']
  return Prisma.sql`(${a}."projetoId" IS NULL OR ${a}."projetoId" IN (${Prisma.join(projetos)}))
    AND (${a}."clienteId" IS NULL OR ${a}."clienteId" IN (${Prisma.join(e.clientes)}))`
}

export async function buscarConhecimento(
  s: Sujeito,
  consulta: string,
  f: { projetoId?: string; incluirPropostas?: boolean; somenteCapacidades?: boolean },
  agora: Date = new Date(),
): Promise<{ itens: ResultadoItem[]; trechos: ResultadoTrecho[] }> {
  exigirPermissao(s, 'conhecimento.ler')
  const q = consulta.trim().slice(0, 300)
  if (q === '') return { itens: [], trechos: [] }
  const escopo = await escopoDoLeitor(s)
  if (f.projetoId && !escopo.global && !escopo.projetos.includes(f.projetoId)) {
    return { itens: [], trechos: [] }
  }
  const situacoes = f.incluirPropostas
    ? [...VISIVEIS_POR_PADRAO, ...PROPOSTAS]
    : VISIVEIS_POR_PADRAO
  const porProjeto = f.projetoId
    ? f.somenteCapacidades
      ? Prisma.sql`AND (i."projetoId" = ${f.projetoId} OR i."projetoId" IS NULL)
        AND (i."clienteId" IS NULL OR EXISTS (
          SELECT 1 FROM "ProjetoCliente" pc
          WHERE pc."projetoId" = ${f.projetoId} AND pc."clienteId" = i."clienteId"
        ))`
      : Prisma.sql`AND i."projetoId" = ${f.projetoId}`
    : Prisma.empty
  const soCapacidades = f.somenteCapacidades ? Prisma.sql`AND i.tipo = 'capacidade'` : Prisma.empty
  const porProjetoFonte = f.projetoId
    ? Prisma.sql`AND fo."projetoId" = ${f.projetoId}`
    : Prisma.empty
  const consultaSql = Prisma.sql`websearch_to_tsquery('portuguese', conhecimento_normalizar(${q}))`
  const destaqueSql = Prisma.sql`(websearch_to_tsquery('portuguese', ${q}) || ${consultaSql})`

  const itens = await db.$queryRaw<
    (Omit<ResultadoItem, 'vigente' | 'origemUrl'> & {
      clienteId: string | null
      origemUrl: string | null
    })[]
  >`
    SELECT i.id, i.titulo, i.tipo, i.situacao, i.versao, i."projetoId", i."clienteId", i."origemUrl",
      ts_headline('portuguese', i.resumo, ${destaqueSql}, ${DESTAQUE}) AS trecho
    FROM "ItemDeConhecimento" i
    WHERE i.busca @@ ${consultaSql}
      AND i.situacao IN (${Prisma.join(situacoes)})
      AND (i."validoAte" IS NULL OR i."validoAte" > ${agora})
      AND ${ondeEscopo(escopo, 'i')} ${porProjeto} ${soCapacidades}
    ORDER BY (i.situacao = 'confirmado') DESC, ts_rank(i.busca, ${consultaSql}) DESC, i."atualizadoEm" DESC
    LIMIT ${LIMITE}`

  const trechos = f.somenteCapacidades
    ? []
    : await db.$queryRaw<
        (ResultadoTrecho & { clienteId: string | null; projetoId: string | null })[]
      >`
    SELECT fo.id AS "fonteId", fo.titulo AS "fonteTitulo", r.numero AS revisao, fr.pagina, fr."inicioSeg",
      fo."clienteId", fo."projetoId",
      ts_headline('portuguese', fr.texto, ${destaqueSql}, ${DESTAQUE}) AS trecho
    FROM "Fragmento" fr
    JOIN "RevisaoDaFonte" r ON r.id = fr."revisaoId"
    JOIN "FonteDeConhecimento" fo ON fo.id = r."fonteId"
    WHERE fr.busca @@ ${consultaSql}
      AND fo.estado <> 'removida'
      AND fo."ideiaId" IS NULL
      AND ${ondeEscopo(escopo, 'fo')} ${porProjetoFonte}
    ORDER BY ts_rank(fr.busca, ${consultaSql}) DESC, fo."criadaEm" DESC
    LIMIT ${LIMITE}`

  // segunda conferência, item a item, com a mesma regra pura
  const itensOk = itens.filter((i) => podeLer(i, escopo))
  const trechosOk = trechos.filter((t) => podeLer(t, escopo))
  // o registro da busca é a única escrita daqui: no modo consulta (D101) ele não acontece
  if (!modoConsulta()) {
    await db.consultaDeConhecimento.create({
      data: {
        usuarioId: s.usuarioId,
        finalidade: 'busca',
        termos: q.split(/\s+/).length,
        resultados: [...itensOk.map((i) => i.id), ...trechosOk.map((t) => t.fonteId)],
        criadaEm: agora,
      },
    })
  }
  return {
    itens: itensOk.map((i) => ({
      id: i.id,
      titulo: i.titulo,
      tipo: i.tipo,
      situacao: i.situacao,
      vigente: i.situacao === 'confirmado',
      versao: i.versao,
      projetoId: i.projetoId,
      trecho: i.trecho,
      ...(i.tipo === 'capacidade' && i.origemUrl && /^https?:\/\//i.test(i.origemUrl)
        ? { origemUrl: i.origemUrl }
        : {}),
    })),
    trechos: trechosOk.map((t) => ({
      fonteId: t.fonteId,
      fonteTitulo: t.fonteTitulo,
      revisao: t.revisao,
      pagina: t.pagina,
      inicioSeg: t.inicioSeg,
      trecho: t.trecho,
    })),
  }
}
