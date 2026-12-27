// Cliente do painel para o worker (D102, contrato C3): cria a tarefa de um ticket e lê o status dela. Separado do
// cliente da fila de agentes: variáveis próprias (`FLOW_PAINEL_*`) e uma credencial que só cria tarefa e lê.
import { z } from 'zod'

const LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]'])
const TEMPO_MS = 10_000

export interface ConfiguracaoDoPainel {
  url: string
  empresa: string
  chave: string
  /** Endereço do próprio Flow, para o link do ticket na descrição. */
  urlDoFlow: string
}

function origem(valor: string | undefined, permitirLocal: boolean): string | null {
  const url = URL.parse(valor?.trim() ?? '')
  if (!url || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    return null
  }
  const local = permitirLocal && url.protocol === 'http:' && LOCAIS.has(url.hostname)
  return url.protocol === 'https:' || local ? url.origin : null
}

/** Os nomes das variáveis que faltam ou não servem (nunca os valores). Só HTTPS; em produção, sem exceção. */
export function lerConfiguracaoDoPainel(
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; config: ConfiguracaoDoPainel } | { ok: false; faltam: string[] } {
  const permitirLocal = env.NODE_ENV !== 'production'
  const url = origem(env.FLOW_PAINEL_URL, permitirLocal)
  const empresa = z.uuid().safeParse(env.FLOW_PAINEL_EMPRESA?.trim())
  const chave = env.FLOW_PAINEL_CHAVE?.trim() ?? ''
  const urlDoFlow = origem(env.FLOW_URL_PUBLICA, permitirLocal)
  if (url && empresa.success && chave && !/\s/.test(chave) && urlDoFlow) {
    return { ok: true, config: { url, empresa: empresa.data.toLowerCase(), chave, urlDoFlow } }
  }
  const faltam = [
    !url && 'FLOW_PAINEL_URL',
    !empresa.success && 'FLOW_PAINEL_EMPRESA',
    (!chave || /\s/.test(chave)) && 'FLOW_PAINEL_CHAVE',
    !urlDoFlow && 'FLOW_URL_PUBLICA',
  ].filter((n): n is string => !!n)
  return { ok: false, faltam }
}

export type ResultadoDaCriacao =
  | { tipo: 'criada'; tarefaId: string }
  /** 409: a chave já foi usada com outro texto. Só uma pessoa resolve. */
  | { tipo: 'conflito' }
  /** O painel recusou o pedido em si: nada foi criado e repetir não adianta. */
  | { tipo: 'recusada'; motivo: string }
  /** `incerto`: sem resposta clara, a tarefa pode ter sido criada. */
  | { tipo: 'tentar'; incerto: boolean; motivo: string }
  /** O painel recusou o acesso (401/403): este envio não criou nada, mas pode ser passageiro. */
  | { tipo: 'sem-acesso'; motivo: string }

export type ResultadoDaLeitura =
  | { tipo: 'status'; status: string }
  | { tipo: 'sumiu' }
  /** `geral`: o painel não respondeu ou recusou a chave; não adianta ler as outras agora. */
  | { tipo: 'falhou'; geral: boolean; motivo: string }

const issue = z.object({ id: z.uuid(), companyId: z.uuid(), status: z.string().min(1).max(40) })
const respostaDoLote = z.object({
  tasks: z
    .array(z.object({ issue: issue.extend({ kvLabels: z.record(z.string(), z.string()) }) }))
    .length(1),
})
const respostaDaTarefa = z.object({ kind: z.literal('thread'), issue })
const respostaDeErro = z.object({ error: z.string() })

export function clienteDoPainel(c: ConfiguracaoDoPainel, buscar: typeof fetch = fetch) {
  async function chamar(
    caminho: string,
    corpo?: string,
  ): Promise<{ status: number; corpo: unknown }> {
    const r = await buscar(`${c.url}/api${caminho}`, {
      method: corpo === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${c.chave}`,
        ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: corpo,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TEMPO_MS),
    })
    return { status: r.status, corpo: await r.json().catch(() => null) }
  }

  return {
    async criarTarefa(relatoId: string, pedido: string): Promise<ResultadoDaCriacao> {
      let r
      try {
        r = await chamar(`/companies/${c.empresa}/issues/batch`, pedido)
      } catch {
        return { tipo: 'tentar', incerto: true, motivo: 'O painel não respondeu.' }
      }
      if (r.status === 200 || r.status === 201) {
        const lida = respostaDoLote.safeParse(r.corpo)
        const t = lida.success ? lida.data.tasks[0]!.issue : null
        return t && t.companyId === c.empresa && t.kvLabels['flow.ticket'] === relatoId
          ? // O status daqui não serve: numa repetição, o painel devolve a resposta guardada na criação.
            { tipo: 'criada', tarefaId: t.id }
          : { tipo: 'tentar', incerto: true, motivo: 'O painel respondeu fora do contrato.' }
      }
      if (r.status === 409) return { tipo: 'conflito' }
      if ([400, 404, 413, 422].includes(r.status) && respostaDeErro.safeParse(r.corpo).success) {
        return { tipo: 'recusada', motivo: `O painel recusou o pedido (HTTP ${r.status}).` }
      }
      if (r.status === 401 || r.status === 403) {
        return {
          tipo: 'sem-acesso',
          motivo: `O painel recusou o acesso do Flow (HTTP ${r.status}).`,
        }
      }
      return {
        tipo: 'tentar',
        incerto: r.status !== 429,
        motivo: `O painel respondeu HTTP ${r.status}.`,
      }
    },

    async lerStatus(tarefaId: string): Promise<ResultadoDaLeitura> {
      let r
      try {
        // Sem `view=thread` o painel toma o fetch do Node por navegador e recusa a chave restrita com 403.
        r = await chamar(`/issues/${tarefaId}?view=thread`)
      } catch {
        return { tipo: 'falhou', geral: true, motivo: 'O painel não respondeu.' }
      }
      if (r.status === 200) {
        // A resposta traz também os comentários: só o status é lido.
        const lida = respostaDaTarefa.safeParse(r.corpo)
        return lida.success &&
          lida.data.issue.id === tarefaId.toLowerCase() &&
          lida.data.issue.companyId === c.empresa
          ? { tipo: 'status', status: lida.data.issue.status }
          : { tipo: 'falhou', geral: false, motivo: 'O painel respondeu fora do contrato.' }
      }
      // Só o 404 do próprio painel (JSON com `error`) diz que a tarefa sumiu; o de um proxy, não.
      if (r.status === 404 && respostaDeErro.safeParse(r.corpo).success) return { tipo: 'sumiu' }
      return {
        tipo: 'falhou',
        geral: r.status === 401 || r.status === 429 || r.status >= 500,
        motivo: `O painel respondeu HTTP ${r.status}.`,
      }
    },
  }
}
export type ClienteDoPainel = ReturnType<typeof clienteDoPainel>
