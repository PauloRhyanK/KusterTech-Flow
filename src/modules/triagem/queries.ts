// Leituras da API de tickets (contrato C2). Quem chama já conferiu o token.
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import type { SinalDoFio } from '@/modules/relatos/contrato'
import { arquivosDoRelato } from '@/modules/relatos/anexos'
import type { AnexoGravado } from '@/modules/relatos/model'
import { resumoDoTicket } from '@/modules/tickets/model'
import { urlAssinada } from './assinatura'
import type {
  EstadoNoFio,
  SugestaoDeTriagem,
  TicketNoFio,
  TicketResumido,
  Veredito,
} from './contrato'
import { avisadoEm, doEstadoDoFio, escreverCursor, paraOEstadoDoFio } from './model'

export const TICKETS_POR_PAGINA = 50
const LIMITE_DO_RESUMO = 280

const RESUMIDO = {
  id: true,
  ticket: true,
  canal: true,
  em: true,
  resultado: true,
  texto: true,
  transcricao: true,
  assunto: true,
  titulo: true,
  resumo: true,
  sistema: { select: { id: true, nome: true, projetoPaperclipId: true } },
  envios: { orderBy: { criadoEm: 'asc' } },
  triagem: {
    select: {
      estado: true,
      veredito: true,
      tarefaId: true,
      tarefaStatus: true,
      statusLidoEm: true,
      versao: true,
    },
  },
} satisfies Prisma.RelatoSelect

function resumir(r: Prisma.RelatoGetPayload<{ select: typeof RESUMIDO }>): TicketResumido {
  const t = r.triagem
  const proprio = r.resultado === 'SEGUE' ? r.titulo?.trim() || r.resumo?.trim() : ''
  return {
    id: r.id,
    codigo: r.ticket?.trim() || r.id.slice(0, 8),
    sistema: { id: r.sistema.id, nome: r.sistema.nome },
    projetoId: r.sistema.projetoPaperclipId,
    estado: t ? paraOEstadoDoFio(t.estado) : null,
    resumo: proprio ? proprio.slice(0, LIMITE_DO_RESUMO) : resumoDoTicket(r),
    canal: r.canal.toLowerCase(),
    recebidoEm: r.em.toISOString(),
    veredito: (t?.veredito ?? null) as Veredito | null,
    tarefa: t?.tarefaId
      ? {
          id: t.tarefaId,
          status: t.tarefaStatus,
          statusLidoEm: t.statusLidoEm?.toISOString() ?? null,
        }
      : null,
    avisadoEm: avisadoEm(r.envios)?.toISOString() ?? null,
    versao: t?.versao ?? 0,
  }
}

export async function listarTickets(f: {
  estado: EstadoNoFio | null
  projeto: string | null
  depoisDe: { em: Date; id: string } | null
}): Promise<{ tickets: TicketResumido[]; proximoCursor: string | null }> {
  const linhas = await db.relato.findMany({
    where: {
      ...(f.estado ? { triagem: { estado: doEstadoDoFio(f.estado) } } : {}),
      ...(f.projeto ? { sistema: { projetoPaperclipId: f.projeto } } : {}),
      ...(f.depoisDe
        ? {
            OR: [{ em: { lt: f.depoisDe.em } }, { em: f.depoisDe.em, id: { lt: f.depoisDe.id } }],
          }
        : {}),
    },
    orderBy: [{ em: 'desc' }, { id: 'desc' }],
    take: TICKETS_POR_PAGINA + 1,
    select: RESUMIDO,
  })
  const pagina = linhas.slice(0, TICKETS_POR_PAGINA)
  return {
    tickets: pagina.map(resumir),
    proximoCursor: linhas.length > pagina.length ? escreverCursor(pagina.at(-1)!) : null,
  }
}

export async function ticketsDaTarefa(tarefaId: string): Promise<TicketResumido[]> {
  const linhas = await db.relato.findMany({
    where: { triagem: { tarefaId } },
    orderBy: [{ em: 'desc' }, { id: 'desc' }],
    select: RESUMIDO,
  })
  return linhas.map(resumir)
}

const SITUACAO_DO_ENVIO = { PENDENTE: 'a enviar', ENVIADO: 'enviado', DESCARTADO: 'não enviado' }

export async function obterTicketNoFio(
  id: string,
  o: { base: string; segredo: string; agora: Date },
): Promise<TicketNoFio | null> {
  const r = await db.relato.findUnique({
    where: { id },
    select: {
      ...RESUMIDO,
      sistemaId: true,
      idExterno: true,
      demandaId: true,
      criadoEm: true,
      sinais: true,
      anexos: true,
      triagem: {
        select: {
          ...RESUMIDO.triagem.select,
          sugestao: true,
          eventos: { orderBy: { em: 'asc' } },
        },
      },
    },
  })
  if (!r) return null
  const arquivos = (await arquivosDoRelato(r)).filter((a) => !a.apagadoEm)
  const faltam = (r.anexos as unknown as AnexoGravado[]).length - arquivos.length

  const historico = [
    { em: r.criadoEm, autor: null, acao: 'recebido', detalhe: 'Relato importado.' },
    ...(r.triagem?.eventos ?? []).map((e) => ({
      em: e.em,
      autor: e.autorId && e.autorNome ? { id: e.autorId, nome: e.autorNome } : null,
      acao: e.acao,
      detalhe: e.detalhe,
    })),
    ...r.envios.map((e) => ({
      em: e.enviadoEm ?? e.criadoEm,
      autor: null,
      acao: 'aviso',
      detalhe: `${e.estado} (${SITUACAO_DO_ENVIO[e.situacao]}): ${e.mensagem}`,
    })),
    ...(faltam > 0
      ? [
          {
            em: r.criadoEm,
            autor: null,
            acao: 'anexos',
            detalhe: `${faltam} ${faltam === 1 ? 'anexo não está' : 'anexos não estão'} no Flow.`,
          },
        ]
      : []),
  ].sort((a, b) => a.em.getTime() - b.em.getTime())

  return {
    ...resumir(r),
    texto: r.texto,
    transcricao: r.transcricao,
    sinais: (r.sinais as unknown as SinalDoFio[]).map((s) => ({
      tipo: s.tipo,
      texto: s.texto || null,
      em: new Date(s.em).toISOString(),
    })),
    anexos: arquivos.map((a) => {
      const { url, expiraEm } = urlAssinada(o.base, a.id, o.segredo, o.agora)
      return {
        id: a.id,
        nome: a.nome,
        tipo: a.conteudo,
        tamanho: a.tamanho,
        url,
        expiraEm: expiraEm.toISOString(),
      }
    }),
    sugestao: (r.triagem?.sugestao ?? null) as SugestaoDeTriagem | null,
    historico: historico.map((h) => ({ ...h, em: h.em.toISOString() })),
  }
}
