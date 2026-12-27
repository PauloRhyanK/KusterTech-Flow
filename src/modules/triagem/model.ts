// Regras puras da triagem dos tickets (D102): o texto da tarefa, o que cada decisão faz e o aviso que o status permite.
import type { EstadoDaTriagem } from '@prisma/client'
import type { EstadoDoAndamento, SinalDoFio } from '@/modules/relatos/contrato'
import { primeiraLinhaUtil, quandoEmBrasilia, textoSemNomes } from '@/modules/relatos/model'
import type { DecisaoDaTriagem, EstadoNoFio, SugestaoDeTriagem } from './contrato'
import { filtrarDadosPessoais } from './filtro'

export const LIMITE_DO_TITULO = 120
export const LIMITE_DO_TRECHO = 500
const LIMITE_DO_RESUMO = 1500

export const paraOEstadoDoFio = (e: EstadoDaTriagem) => e.toLowerCase() as EstadoNoFio
export const doEstadoDoFio = (e: EstadoNoFio) => e.toUpperCase() as EstadoDaTriagem

/** Permanente: o painel devolve a mesma tarefa para a mesma chave, sem prazo. */
export const chaveDaTarefa = (relatoId: string) => `kustertech:ticket:${relatoId}`

export interface RelatoParaTarefa {
  id: string
  ticket: string | null
  canal: 'SISTEMA' | 'WHATSAPP'
  em: Date
  autorNome: string
  titulo: string | null
  resumo: string | null
  texto: string | null
  transcricao: string | null
  assunto: string | null
  versao: string | null
  plataforma: string | null
  aparelho: string | null
  sinais: readonly SinalDoFio[]
  sistemaNome: string
}

const cortar = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`)

/** Tira o que o Markdown do painel interpretaria: link, imagem, HTML, código e menção a pessoa ou agente. */
const semMarcacao = (t: string) => semAtalhos(t.replace(/[\\`[\]<>!*_~|]/g, '\\$&'))
/** Menção e endereço solto continuam legíveis, mas não viram aviso a ninguém nem link clicável. */
const semAtalhos = (t: string) =>
  t
    .replace(/@(?=\S)/g, '@\u200b')
    .replace(/:\/\//g, ':\u200b//')
    .replace(/\bwww\./gi, '$&\u200b')
/** O título não tem citação em volta: a marcação sai de vez. */
const tituloSimples = (t: string) =>
  semAtalhos(t.replace(/[\\`[\]<>*~|]/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

function citacao(texto: string, max: number): string {
  // O corte vem depois do filtro (um segredo cortado ao meio escaparia dele) e nunca separa a barra da letra.
  const t = cortar(semMarcacao(texto), max).replace(/\\…$/, '…')
  return t
    .split('\n')
    .map((l) => `> ${l}`.trimEnd())
    .join('\n')
}

/** Título e descrição da tarefa. Nunca levam autor, contato nem anexo; o relato inteiro fica no Flow, pelo link. */
export function textoDaTarefa(
  r: RelatoParaTarefa,
  o: { urlDoFlow: string; tarefaAnterior: string | null },
): { titulo: string; descricao: string } {
  const nomes = [r.autorNome, ...r.sinais.map((s) => s.autor.nome)]
  const limpar = (t: string | null) =>
    textoSemNomes(filtrarDadosPessoais(t ?? ''), nomes)
      .replace(/\r\n?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  const [titulo, resumo] = [limpar(r.titulo), limpar(r.resumo)]
  const relatado = limpar(r.texto) || limpar(r.transcricao)
  const linha = tituloSimples(titulo || primeiraLinhaUtil(relatado || resumo))

  const partes: string[] = []
  if (resumo) partes.push(`Resumo do relato:\n\n${citacao(resumo, LIMITE_DO_RESUMO)}`)
  else if (relatado) partes.push(`Trecho do relato:\n\n${citacao(relatado, LIMITE_DO_TRECHO)}`)
  else partes.push('O relato não tem texto. Abra o ticket para ver.')

  const contexto: [string, string | null][] = [
    ['Sistema', r.sistemaNome],
    ['Ticket', r.ticket],
    ['Canal', r.canal === 'WHATSAPP' ? 'WhatsApp' : 'sistema'],
    ['Tela', limpar(r.assunto)],
    ['Versão', limpar(r.versao)],
    ['Plataforma', limpar(r.plataforma)],
    ['Aparelho', limpar(r.aparelho)],
    ['Relatado em', `${quandoEmBrasilia(r.em)} (horário de Brasília)`],
    ['Tarefa anterior, que pode ter voltado', o.tarefaAnterior],
  ]
  partes.push(
    contexto
      .filter(([, valor]) => valor)
      .map(([rotulo, valor]) => `- ${rotulo}: ${semMarcacao(valor!.replace(/\s+/g, ' '))}`)
      .join('\n'),
  )
  partes.push(`[Abrir o ticket no Flow](${o.urlDoFlow}/tickets/${r.id})`)
  return {
    titulo: linha ? cortar(linha, LIMITE_DO_TITULO) : `Relato sem texto (${r.sistemaNome})`,
    descricao: partes.join('\n\n'),
  }
}

/** O corpo do lote (contrato C3), já em texto: é ele que fica congelado. Sem canal, responsável nem agente. */
export function pedidoDaTarefa(
  relatoId: string,
  projetoId: string,
  t: { titulo: string; descricao: string },
): string {
  return JSON.stringify({
    idempotencyKey: chaveDaTarefa(relatoId),
    projectId: projetoId,
    tasks: [{ title: t.titulo, description: t.descricao, labels: { 'flow.ticket': relatoId } }],
  })
}

/** Para onde a decisão leva o ticket. Quem chama já conferiu se ela cabe (`acoesDisponiveis`). */
export function aplicarDecisao(
  t: { estado: EstadoDaTriagem; tarefaId: string | null },
  d: Pick<DecisaoDaTriagem, 'acao'> & { tarefaId?: string },
): { estado: EstadoDaTriagem; tarefaId: string | null } {
  switch (d.acao) {
    case 'criar-tarefa':
      return { estado: 'A_CRIAR', tarefaId: null }
    case 'vincular':
      return { estado: 'VINCULADO', tarefaId: d.tarefaId!.toLowerCase() }
    case 'sem-tarefa':
      return { estado: 'SEM_TAREFA', tarefaId: null }
    case 'desfazer':
      return { estado: 'REVISAO', tarefaId: null }
    case 'avisar':
      return { estado: t.estado, tarefaId: t.tarefaId }
  }
}

export const STATUS_ENCERRADOS = ['done', 'cancelled'] as const
export const tarefaEncerrada = (status: string | null) =>
  (STATUS_ENCERRADOS as readonly (string | null)[]).includes(status)

export type ModoDoBugClaro = 'pessoa' | 'automatico'

/** Só `automatico`, escrito assim, tira a pessoa do caminho. */
export const modoDoBugClaro = (
  env: Readonly<Record<string, string | undefined>>,
): ModoDoBugClaro => (env.FLOW_TRIAGEM_BUG_CLARO?.trim() === 'automatico' ? 'automatico' : 'pessoa')

/** Para onde vai o ticket classificado: só o bug claro pode virar tarefa sem uma pessoa, e só no modo automático. */
export function destinoDaSugestao(
  s: SugestaoDeTriagem,
  t: {
    modo: ModoDoBugClaro
    temProjeto: boolean
    temTexto: boolean
    statusDaSugerida: string | null
  },
): { estado: 'A_CRIAR' | 'REVISAO'; motivo: string | null } {
  const revisar = (motivo: string) => ({ estado: 'REVISAO' as const, motivo })
  if (s.veredito === 'duplicado') {
    return revisar(
      tarefaEncerrada(t.statusDaSugerida)
        ? 'Parece com uma tarefa já encerrada: foi corrigido ou voltou?'
        : 'Parece com uma tarefa que já existe.',
    )
  }
  if (s.veredito !== 'bug') return revisar('Só uma pessoa decide este tipo de relato.')
  if (!t.temTexto) return revisar('O relato não tem texto nem transcrição.')
  if (!t.temProjeto) return revisar('O sistema ainda não está ligado a um projeto do painel.')
  if (t.modo !== 'automatico') return revisar('Bug claro: falta uma pessoa confirmar.')
  return { estado: 'A_CRIAR', motivo: null }
}

const ANDAMENTO_POR_STATUS: Readonly<Record<string, EstadoDoAndamento>> = {
  backlog: 'na-fila',
  todo: 'na-fila',
  in_progress: 'em-andamento',
  in_review: 'em-andamento',
  blocked: 'em-andamento',
}

/** O aviso que o ticket permite. Tarefa concluída ou cancelada não avisa: "está no ar" só sai pela ação `avisar`. */
export function andamentoDaTriagem(t: {
  estado: EstadoDaTriagem
  tarefaStatus: string | null
}): EstadoDoAndamento | null {
  if (t.estado === 'SEM_TAREFA') return null
  if (t.estado !== 'VINCULADO' || t.tarefaStatus === null) return 'recebido'
  return ANDAMENTO_POR_STATUS[t.tarefaStatus] ?? null
}

const ASSUNTO_DO_AVISO: Readonly<Record<string, string>> = {
  recebido: 'Aviso de que o relato chegou',
  'na-fila': 'Aviso de que entrou na fila de trabalho',
  'em-andamento': 'Aviso de que o trabalho começou',
  entregue: 'Aviso de que está no ar',
  recusado: 'Aviso de que não será feito',
  guardado: 'Aviso de que ficou guardado',
}
const SITUACAO_DO_AVISO = {
  PENDENTE: 'na fila de envio',
  ENVIADO: 'enviado',
  DESCARTADO: 'não foi enviado',
}

/** A linha do histórico separa o assunto do aviso da situação do envio: "entregue" é o estado do relato, não do aviso. */
export function textoDoAviso(e: {
  estado: string
  situacao: keyof typeof SITUACAO_DO_AVISO
  mensagem: string
}): string {
  const assunto = ASSUNTO_DO_AVISO[e.estado] ?? 'Aviso ao usuário'
  return `${assunto}: ${SITUACAO_DO_AVISO[e.situacao]}. Mensagem: ${e.mensagem}`
}

/** Quando "está no ar" foi mandado. O aviso descartado não chegou a ninguém e não conta. */
export function avisadoEm(
  envios: readonly { estado: string; situacao: string; criadoEm: Date; enviadoEm: Date | null }[],
): Date | null {
  const e = envios.find((x) => x.estado === 'entregue' && x.situacao !== 'DESCARTADO')
  return e ? (e.enviadoEm ?? e.criadoEm) : null
}

const MIN = 60_000
/** 1, 2, 4… até 60 min: o painel fora do ar não perde ticket, só espera. */
export const proximoEnvio = (tentativas: number, agora: Date) =>
  new Date(agora.getTime() + Math.min(60, 2 ** Math.min(tentativas, 6)) * MIN)

export const escreverCursor = (r: { em: Date; id: string }) =>
  Buffer.from(`${r.em.toISOString()}|${r.id}`).toString('base64url')

const CURSOR =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

export function lerCursor(cursor: string): { em: Date; id: string } | null {
  const m = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'))
  if (!m) return null
  const em = new Date(m[1]!)
  return Number.isNaN(em.getTime()) ? null : { em, id: m[2]! }
}
