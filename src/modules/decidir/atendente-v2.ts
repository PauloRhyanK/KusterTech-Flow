/**
 * O atendente da Fábrica no motor v2 (D8 da spec das travas claras): o pacote que o agente lê e a leitura da
 * resposta dele. Regras puras; a oferta do turno e a gravação ficam em `fabrica-operacao/atendimento.ts`.
 */
import { LIMITE_DA_MENSAGEM, texto } from './contrato'
import { respostasDoItem, type ItemDaPilha } from './model'

export const LIMITE_DE_MENSAGENS_DO_ATENDIMENTO = 30
export const MAX_FALHAS_DO_ATENDENTE = 3
/** O dono está esperando: a falha tenta de novo logo (não no recuo dos outros turnos). */
export const ESPERA_DO_ATENDENTE_MS = 60_000
const LIMITE_DO_TECNICO = 4000

export type AutorNaConversa = 'PAULO' | 'AGENTE' | 'FLOW'

const AUTOR: Record<AutorNaConversa, 'dono' | 'atendente' | 'flow'> = {
  PAULO: 'dono',
  AGENTE: 'atendente',
  FLOW: 'flow',
}

export interface AcaoDoAtendimento {
  chave: string
  rotulo: string
}

export interface PacoteDoAtendimento {
  item: { titulo: string; pergunta: string; fatos: string[]; pedido: string | null }
  trava: {
    pergunta: string
    recomendacao: string | null
    oQueE: string
    oQueAconteceu: string
    oQueJaTentei: string[]
    tecnico: string
    prUrl: string | null
  } | null
  /** As únicas ações que o atendente pode sugerir (`acaoSugerida` é uma destas chaves). */
  acoes: AcaoDoAtendimento[]
  mensagens: { autor: 'dono' | 'atendente' | 'flow'; texto: string }[]
}

/** O que o agente lê: a demanda, a trava, as ações válidas e o fim da conversa (sem anexos nem segredos). */
export function pacoteDoAtendimento(
  item: ItemDaPilha,
  mensagens: { autor: AutorNaConversa; texto: string }[],
): PacoteDoAtendimento {
  const t = item.trava
  return {
    item: {
      titulo: item.titulo,
      pergunta: item.pergunta,
      fatos: item.fatos.map((f) => `${f.rotulo}: ${f.valor}`),
      pedido: item.pedido ?? null,
    },
    trava: t
      ? {
          pergunta: t.pergunta,
          recomendacao: t.recomendacao,
          oQueE: t.fatos.oQueE,
          oQueAconteceu: t.fatos.oQueAconteceu,
          oQueJaTentei: t.fatos.oQueJaTentei,
          tecnico: t.tecnico.slice(-LIMITE_DO_TECNICO),
          prUrl: t.prUrl,
        }
      : null,
    acoes: respostasDoItem(item).map(({ chave, rotulo }) => ({ chave, rotulo })),
    mensagens: mensagens
      .slice(-LIMITE_DE_MENSAGENS_DO_ATENDIMENTO)
      .map((m) => ({ autor: AUTOR[m.autor], texto: m.texto })),
  }
}

const mensagemValida = texto(1, LIMITE_DA_MENSAGEM)

/**
 * A resposta do agente: a mensagem (aparada, sem caractere de controle) e a ação sugerida, só se for uma das
 * ações do item (outra é descartada). Formato errado: null.
 */
export function lerRespostaDoAtendente(
  saida: unknown,
  acoes: readonly AcaoDoAtendimento[],
): { mensagem: string; acao: AcaoDoAtendimento | null } | null {
  if (typeof saida !== 'object' || saida === null) return null
  const s = saida as { mensagem?: unknown; acaoSugerida?: unknown }
  const lida = mensagemValida.safeParse(s.mensagem)
  if (!lida.success) return null
  const acao = acoes.find((a) => a.chave === s.acaoSugerida) ?? null
  return { mensagem: lida.data, acao: acao ? { chave: acao.chave, rotulo: acao.rotulo } : null }
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const MOTIVO = new RegExp(`^conversa:(${UUID}):(${UUID})$`, 'i')

/** Um turno por mensagem do dono: o motivo diz qual conversa e qual mensagem. */
export const motivoDoAtendimento = (conversaId: string, responderA: string) =>
  `conversa:${conversaId}:${responderA}`

export function lerMotivoDoAtendimento(
  motivo: string | null,
): { conversaId: string; responderA: string } | null {
  const m = MOTIVO.exec(motivo ?? '')
  return m ? { conversaId: m[1]!, responderA: m[2]! } : null
}
