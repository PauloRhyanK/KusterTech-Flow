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
import { importantesAbertos } from './etapas-do-roteiro'
import { podeVerIdeia } from './model'
import { achadosDaRevisao, lerCritica, placar } from './plano-mestre'
import { grupoAteOAr, type GrupoAteOAr } from '@/modules/demandas/partes'
import { textoDaParada, type EstadoDaEtapa } from './roteiro'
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
    pode: !podeAprovarERetomar(s)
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

export type GrupoDaDemandaNaFaixa = GrupoAteOAr | 'encerrada'

export interface EtapaNaFaixa {
  id: string
  chave: string
  titulo: string
  estado: Exclude<EstadoDaEtapa, 'substituida'>
  dependeDe: string[]
  demandas: { id: string; titulo: string; grupo: GrupoDaDemandaNaFaixa }[]
  /** O motivo da parada (a chave) e o texto em português, só em etapa parada. */
  motivo?: string
  motivoDaParada?: string
}

export interface FaixaDoRoteiro {
  etapas: EtapaNaFaixa[]
  /** Quem administra o Flow retoma a etapa parada. */
  podeRetomar: boolean
}

/**
 * Aprovar o roteiro e retomar uma etapa abrem demandas sozinhas com o dono como autor: as mesmas permissões de
 * `aprovarPlanoMestre` (A16).
 */
const podeAprovarERetomar = (s: Sujeito) =>
  autorizar(s, 'configuracoes.gerenciar') && autorizar(s, 'projetos.gerenciar')

/**
 * O roteiro da ideia já vale no lugar do plano (`aprovado` ou `concluido`): a conversa troca "Consolidar plano" pelo
 * link do roteiro (C1). `null` sem roteiro aprovado, sem o módulo ou sem acesso.
 */
export async function roteiroDaIdeiaEmAndamento(
  s: Sujeito,
  ideiaId: string,
): Promise<'aprovado' | 'concluido' | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!moduloAtivo('estudio')) return null
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true, roteiro: { select: { estado: true } } },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const estado = ideia.roteiro?.estado
  return estado === 'aprovado' || estado === 'concluido' ? estado : null
}

const porChave = (a: { chave: string }, b: { chave: string }) =>
  a.chave.localeCompare(b.chave, 'pt-BR', { numeric: true })

/**
 * A faixa do roteiro na ideia (tela 11): as etapas do roteiro aprovado, sem as substituídas, com as demandas de
 * cada uma e o motivo da parada. Mesma conferência de leitor de `roteiroParaAprovar`; sem roteiro aprovado, `null`.
 */
export async function faixaDoRoteiro(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<FaixaDoRoteiro | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  if (!moduloAtivo('estudio')) return null
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const roteiro = await db.roteiro.findUnique({
    where: { ideiaId },
    select: {
      estado: true,
      etapas: {
        where: { estado: { not: 'substituida' } },
        select: {
          id: true,
          chave: true,
          titulo: true,
          estado: true,
          dependeDe: true,
          motivoDaParada: true,
          planoMestre: {
            select: {
              id: true,
              demandas: {
                orderBy: [{ ordemNoPlano: 'asc' }, { criadaEm: 'asc' }],
                select: {
                  id: true,
                  titulo: true,
                  espera: true,
                  naoChegouDesde: true,
                  encerrada: true,
                  noArEm: true,
                },
              },
            },
          },
        },
      },
    },
  })
  if (!roteiro || roteiro.estado !== 'aprovado' || roteiro.etapas.length === 0) return null
  // o Retomar de `importantes_sem_decisao` aceita o risco: a faixa diz quantos, como o cartão do Decidir
  const importantes = new Map<string, number>()
  for (const e of roteiro.etapas) {
    if (e.estado === 'parada' && e.motivoDaParada === 'importantes_sem_decisao' && e.planoMestre) {
      importantes.set(e.id, (await importantesAbertos(db, e.planoMestre.id)).length)
    }
  }
  return {
    podeRetomar: podeAprovarERetomar(s),
    etapas: [...roteiro.etapas].sort(porChave).map((e): EtapaNaFaixa => {
      const parada = e.estado === 'parada' && e.motivoDaParada !== null
      return {
        id: e.id,
        chave: e.chave,
        titulo: e.titulo,
        estado: e.estado as EtapaNaFaixa['estado'],
        dependeDe: e.dependeDe,
        demandas: (e.planoMestre?.demandas ?? []).map((d) => ({
          id: d.id,
          titulo: d.titulo,
          // no ar fica no ar, mesmo depois dos 30 dias em que a lista de Demandas a esconde
          grupo: d.encerrada === 'no_ar' ? 'no_ar' : (grupoAteOAr(d, agora) ?? 'encerrada'),
        })),
        ...(parada
          ? {
              motivo: e.motivoDaParada!,
              motivoDaParada: textoDaParada(e.motivoDaParada!, importantes.get(e.id) ?? 0),
            }
          : {}),
      }
    }),
  }
}
