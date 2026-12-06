/**
 * Leitura da tela "Aprovar o roteiro" (tela 12 do protótipo, D74): as etapas da versão que o dono vai aprovar, com
 * dependências, critérios de saída e telas, os arquivos que ficam fora com o motivo, a linha do crítico com a
 * cobertura e se dá para aprovar. Versão mais nova inválida: a tela mostra os problemas, trava a aprovação e deixa
 * à vista a última versão válida. Leitor sem `desenvolvimento.ler` não lê; ideia que ele não vê (ou sem roteiro
 * esperando) responde `null` e a página cai no plano mestre.
 */
import { autorizar, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { obterCanvas } from './canvas-queries'
import { respostaDaConsolidacaoSchema, type RoteiroProposto } from './contrato'
import { podeVerIdeia } from './model'
import { achadosDaRevisao, lerCritica, placar } from './plano-mestre'
import { indiceDaIdeia } from './roteiro-service'

export interface EtapaNaTela {
  chave: string
  titulo: string
  objetivo: string
  /** "Começa livre", "Depois de e1", "Depois de e5, e6 e e7". */
  depois: string
  telas: { id: string; nome: string }[]
  criterios: string[]
}

export interface RoteiroNaTela {
  ideia: { id: string; titulo: string }
  roteiroId: string
  /** A versão que a tela mostra: a mais nova válida (`null` se nenhuma ainda passou). */
  versao: number | null
  /** A versão que o botão aprova (a mais nova, mesmo inválida: o service recusa). */
  revisaoId: string
  etapas: EtapaNaTela[]
  arquivosFora: { caminho: string; motivo: string }[]
  critica: { texto: string; tom: 'ok' | 'warn'; cobertura: string | null }
  /** Versão mais nova inválida: o que a conferência apontou. */
  invalida: { numero: number; problemas: string[] } | null
  pode: { ok: true } | { ok: false; motivo: string }
  /** As etapas que começam a detalhar logo depois do ok (sem dependência). */
  comecam: string[]
  /** Roteiro já aprovado: a tela vira o aviso de sucesso. */
  aprovado: boolean
}

const lista = (itens: string[]) =>
  itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`

export const depoisDe = (dependeDe: readonly string[]) =>
  dependeDe.length === 0 ? 'Começa livre' : `Depois de ${lista([...dependeDe])}`

function problemasDe(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : []
}

const lerRoteiro = (conteudo: unknown): RoteiroProposto | null => {
  const lido = respostaDaConsolidacaoSchema.safeParse(conteudo)
  return lido.success && lido.data.tipo === 'roteiro' ? lido.data : null
}

export async function roteiroParaAprovar(
  s: Sujeito,
  ideiaId: string,
): Promise<RoteiroNaTela | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!moduloAtivo('estudio')) return null
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, titulo: true, clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const roteiro = await db.roteiro.findUnique({
    where: { ideiaId },
    include: { revisoes: { orderBy: { numero: 'desc' } } },
  })
  const ultima = roteiro?.revisoes[0]
  if (!roteiro || !ultima) return null
  const invalidaAgora = ultima.problemas !== null || ultima.estado === 'invalida'
  const espera = roteiro.estado === 'aguardando_dono'
  const aprovado = roteiro.estado === 'aprovado'
  if (!aprovado && !espera && !(roteiro.estado === 'consolidando' && invalidaAgora)) return null

  const valida = roteiro.revisoes.find(
    (r) => r.problemas === null && r.estado !== 'invalida' && lerRoteiro(r.conteudo) !== null,
  )
  const conteudo = valida ? lerRoteiro(valida.conteudo) : null
  const canvas = await obterCanvas(s, ideiaId)
  const nomes = new Map((canvas?.telas ?? []).map((t) => [t.id, t.nome]))
  const etapas = (conteudo?.etapas ?? []).map((e): EtapaNaTela => ({
    chave: e.chave,
    titulo: e.titulo,
    objetivo: e.objetivo,
    depois: depoisDe(e.dependeDe),
    telas: e.telas.map((id) => ({ id, nome: nomes.get(id) ?? 'Tela removida' })),
    criterios: e.criteriosDeSaida,
  }))

  let cobertura: string | null = null
  if (conteudo) {
    const indice = await indiceDaIdeia(db, ideiaId)
    const nasEtapas = new Set(conteudo.etapas.flatMap((e) => e.materiais))
    if (indice.length > 0)
      cobertura = `Cobertura: ${indice.filter((c) => nasEtapas.has(c)).length} de ${indice.length} arquivos em etapas`
  }
  const critica = lerCritica(valida?.critica)
  const bloqueadores = critica ? placar(achadosDaRevisao(critica, [])).bloqueadores : 0
  const textoDaCritica =
    critica === null
      ? 'Crítico: ainda sem revisão'
      : bloqueadores === 0
        ? 'Crítico: nenhum bloqueador'
        : `Crítico: ${bloqueadores} ${bloqueadores === 1 ? 'bloqueador' : 'bloqueadores'}`

  const problemas = invalidaAgora ? problemasDe(ultima.problemas) : []
  return {
    ideia: { id: ideia.id, titulo: ideia.titulo },
    roteiroId: roteiro.id,
    versao: valida?.numero ?? null,
    revisaoId: ultima.id,
    etapas,
    arquivosFora: conteudo?.arquivosFora ?? [],
    critica: {
      texto: textoDaCritica,
      tom: critica !== null && bloqueadores === 0 ? 'ok' : 'warn',
      cobertura,
    },
    invalida: invalidaAgora ? { numero: ultima.numero, problemas } : null,
    pode: !autorizar(s, 'configuracoes.gerenciar')
      ? { ok: false, motivo: 'Só quem administra o Flow aprova o roteiro.' }
      : invalidaAgora
        ? {
            ok: false,
            motivo: `A versão ${ultima.numero} tem problemas. O parceiro está refazendo.`,
          }
        : espera
          ? { ok: true }
          : { ok: false, motivo: 'Este roteiro já foi aprovado.' },
    comecam: (conteudo?.etapas ?? []).filter((e) => e.dependeDe.length === 0).map((e) => e.chave),
    aprovado,
  }
}
