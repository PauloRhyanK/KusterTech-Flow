import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { ErroDeDominio } from '@/lib/erros'

const repositorioGitHub = /^[\w.-]+\/[\w.-]+$/
const canalPaperclip = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/
const LIMITE_ESCOPO = 4000
/** HTTP simples só no loopback ou no nome do serviço na rede interna do Docker (nunca atravessa a rede da máquina). */
const HOSTS_HTTP_INTERNOS = new Set(['127.0.0.1', 'paperclip'])

export function configurarPaperclip(env: NodeJS.ProcessEnv = process.env) {
  const url = URL.parse(env.PAPERCLIP_URL ?? '')
  const empresa = z.uuid().safeParse(env.PAPERCLIP_EMPRESA)
  const canal = env.PAPERCLIP_CANAL?.trim()
  const token = env.PAPERCLIP_TOKEN?.trim()
  const chavePacote = Buffer.from(env.PAPERCLIP_PACOTE_CHAVE ?? '', 'base64')
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && HOSTS_HTTP_INTERNOS.has(url.hostname))
    ) ||
    !empresa.success ||
    !canal ||
    !canalPaperclip.test(canal) ||
    !token ||
    chavePacote.length !== 32
  )
    return null
  const repositorios = (env.PAPERCLIP_REPOSITORIOS ?? '')
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter((r) => repositorioGitHub.test(r))
  return { url: url.origin, empresa: empresa.data, canal, token, chavePacote, repositorios }
}

type Config = NonNullable<ReturnType<typeof configurarPaperclip>>

export function decidirMotor(
  atual: string,
  paperclip: boolean,
  config: Config | null,
  repo: string,
) {
  if (!paperclip) return atual === 'v2' ? 'v2' : 'legado'
  if (!config?.repositorios.includes(repo.toLowerCase())) {
    throw new ErroDeDominio('Paperclip não está habilitado para este repositório.')
  }
  return 'paperclip'
}

export const entradaPaperclip = z.object({
  empresa: z.uuid(),
  canal: z.string().regex(canalPaperclip),
  repositorio: z.string().regex(repositorioGitHub),
  escopo: z.string().trim().min(1).max(LIMITE_ESCOPO),
})

type Entrada = z.infer<typeof entradaPaperclip>

const metrica = z.number().nonnegative()
const resultado = z.object({
  protocolo: z.literal('flow.paperclip.v1'),
  tarefaId: z.uuid(),
  tentativa: z.number().int().positive(),
  epoch: z.number().int().positive(),
  resumo: z.string().max(2000),
  evidencias: z.array(z.string().max(500)).max(12),
  aprendizado: z.string().max(1000).optional(),
  metricas: z.object({
    segundos: metrica.optional(),
    espera: metrica.optional(),
    entrada: metrica.optional(),
    saida: metrica.optional(),
    cache: metrica.optional(),
    raciocinio: metrica.optional(),
    modelo: z.string().max(80).optional(),
    harness: z.string().max(40).optional(),
  }),
})

const issuePaperclip = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  identifier: z.string().max(80),
  channel: z.string(),
  kvLabels: z.record(z.string(), z.string()),
  status: z.string().max(40),
  claimAttemptCount: z.number().int().nonnegative(),
  claimEpoch: z.number().int().nonnegative(),
  claimLeaseExpiresAt: z.iso.datetime({ offset: true }).nullable(),
})

function lerResultado(body: string, chave: Buffer, issue: z.infer<typeof issuePaperclip>) {
  try {
    const envelope = z
      .object({ mensagem: z.string().max(10000), assinatura: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(JSON.parse(body))
    const prova = createHmac('sha256', chave)
      .update('resultado:' + envelope.mensagem)
      .digest()
    if (!timingSafeEqual(prova, Buffer.from(envelope.assinatura, 'hex'))) return null
    const lido = resultado.parse(JSON.parse(envelope.mensagem))
    return lido.tarefaId === issue.id &&
      lido.tentativa === issue.claimAttemptCount &&
      lido.epoch === issue.claimEpoch
      ? lido
      : null
  } catch {
    return null
  }
}

export function clientePaperclip(config: Config, buscar = fetch) {
  async function chamar(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
  ): Promise<unknown> {
    try {
      const resposta = await buscar(config.url + '/api' + path, {
        method,
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      })
      if (!resposta.ok) {
        throw new ErroDeDominio(
          `Paperclip respondeu HTTP ${resposta.status}. Confira o acesso e a configuração.`,
        )
      }
      return await resposta.json()
    } catch (erro) {
      if (erro instanceof ErroDeDominio) throw erro
      throw new ErroDeDominio('Paperclip indisponível. A demanda continua reservada a este motor.')
    }
  }

  function conferirVinculo(issue: z.infer<typeof issuePaperclip>, id: string, entrada: Entrada) {
    if (
      issue.companyId !== entrada.empresa ||
      issue.channel !== entrada.canal ||
      issue.kvLabels['flow.demanda'] !== id
    ) {
      throw new ErroDeDominio('O vínculo retornado pelo Paperclip não corresponde à demanda.')
    }
  }

  return {
    async enviar(id: string, entrada: Entrada) {
      if (entrada.empresa !== config.empresa || entrada.canal !== config.canal) {
        throw new ErroDeDominio('O destino Paperclip da demanda mudou. Confira a configuração.')
      }
      if (!config.repositorios.includes(entrada.repositorio.toLowerCase())) {
        throw new ErroDeDominio('Paperclip não está habilitado para este repositório.')
      }
      const mensagem = JSON.stringify({ protocolo: 'flow.paperclip.v1', demanda: id, ...entrada })
      const assinatura = createHmac('sha256', config.chavePacote).update(mensagem).digest('hex')
      const resposta = await chamar(`/companies/${entrada.empresa}/issues/batch`, {
        idempotencyKey: `kustertech:flow:${id}`,
        channel: entrada.canal,
        tasks: [
          {
            key: id,
            title: `Demanda Flow ${id.slice(0, 8)}`,
            description: JSON.stringify({ mensagem, assinatura }),
            labels: { 'flow.demanda': id },
          },
        ],
      })
      const lido = z
        .object({ tasks: z.array(z.object({ issue: issuePaperclip })).length(1) })
        .safeParse(resposta)
      if (!lido.success) throw new ErroDeDominio('O Paperclip devolveu uma submissão inválida.')
      const issue = lido.data.tasks[0]!.issue
      conferirVinculo(issue, id, entrada)
      return issue.id
    },
    async habilitar(entrada: Entrada, tarefaId: string) {
      if (
        entrada.empresa !== config.empresa ||
        entrada.canal !== config.canal ||
        !config.repositorios.includes(entrada.repositorio.toLowerCase())
      ) {
        throw new ErroDeDominio('Paperclip não está habilitado para este destino.')
      }
      await chamar(
        `/issues/${encodeURIComponent(tarefaId)}/kv-labels`,
        { set: { 'flow.ready': 'true' } },
        'PATCH',
      )
    },
    async ler(id: string, entrada: Entrada, tarefaId: string) {
      const lido = z
        .object({
          issue: issuePaperclip,
          interactions: z.array(z.object({ status: z.string(), prompt: z.string() })).default([]),
          comments: z.array(z.object({ body: z.string() })).default([]),
        })
        .safeParse(await chamar(`/issues/${encodeURIComponent(tarefaId)}?view=thread`))
      if (!lido.success || lido.data.issue.id !== tarefaId) {
        throw new ErroDeDominio('O Paperclip devolveu um estado inválido.')
      }
      const { issue, interactions, comments } = lido.data
      conferirVinculo(issue, id, entrada)
      return {
        identificador: issue.identifier,
        status: issue.status,
        habilitada: issue.kvLabels['flow.ready'] === 'true',
        tentativas: issue.claimAttemptCount,
        reservaAte: issue.claimLeaseExpiresAt,
        intervencoes: interactions
          .filter((i) => i.status === 'pending')
          .map((i) => i.prompt.slice(0, 500))
          .slice(0, 10),
        motivo: issue.status === 'blocked' ? comments.at(-1)?.body.slice(0, 500) : undefined,
        resultado:
          issue.status === 'done'
            ? (comments
                .toReversed()
                .map((c) => lerResultado(c.body, config.chavePacote, issue))
                .find((r) => r !== null) ?? null)
            : null,
      }
    },
  }
}
