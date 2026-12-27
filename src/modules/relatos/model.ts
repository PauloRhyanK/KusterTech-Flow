// Regras puras dos relatos de usuários (spec 2026-11-19-relatos-de-usuarios-design, D83).
import { createHash } from 'node:crypto'
import { formatarIdade } from '@/modules/inicio/model'
import type { EstadoDoAndamento, SinalDoFio } from './contrato'

const MIN = 60_000
export const INTERVALO_DA_BUSCA_MS = 60_000
export const ALERTA_SEM_BUSCA_MS = 30 * MIN

const LIGACOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])

const semAcento = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '')
const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Troca nomes por `[pessoa]`, sem diferenciar maiúscula nem acento e só em palavra inteira:
 * primeiro o nome completo, depois cada parte com 3+ letras que não seja ligação.
 */
export function textoSemNomes(texto: string, nomes: readonly string[]): string {
  const alvos = new Set<string>()
  for (const nome of nomes) {
    const n = semAcento(nome.trim()).toLowerCase()
    if (n.length >= 3) alvos.add(n)
    for (const parte of n.split(/\s+/)) {
      if (parte.length >= 3 && !LIGACOES.has(parte)) alvos.add(parte)
    }
  }
  if (alvos.size === 0) return texto
  // A comparação é feita sobre o texto sem acento; NFD de uma letra acentuada vira letra + marca,
  // então trabalhamos letra a letra mantendo o mapa para o texto original.
  const letras = [...texto]
  const base = letras.map((c) => semAcento(c).toLowerCase())
  const plano = base.join('')
  // Índices de início de cada letra original no texto plano.
  const inicio: number[] = []
  let pos = 0
  for (const b of base) {
    inicio.push(pos)
    pos += b.length
  }
  const ordenados = [...alvos].sort((a, b) => b.length - a.length)
  const re = new RegExp(`(?<!\\p{L})(?:${ordenados.map(escapar).join('|')})(?!\\p{L})`, 'gu')
  const trocas: { de: number; ate: number }[] = []
  for (const m of plano.matchAll(re)) trocas.push({ de: m.index, ate: m.index + m[0].length })
  if (trocas.length === 0) return texto
  let saida = ''
  let i = 0
  for (const t of trocas) {
    const ini = inicio.findIndex((p) => p >= t.de)
    let fim = inicio.findIndex((p) => p >= t.ate)
    if (fim === -1) fim = letras.length
    if (ini < i) continue
    saida += letras.slice(i, ini).join('') + '[pessoa]'
    i = fim
  }
  return saida + letras.slice(i).join('')
}

// Saudação e frase de abertura não dizem o que foi pedido: o título pula essas linhas.
const ABERTURA =
  /^(oi+|ol[aá]|opa|e a[ií]|bom dia|boa tarde|boa noite|tudo bem|(quero|queria|vou|gostaria de) (acrescentar|sugerir|dar|deixar|mandar|fazer) (uma|um) (ideia|sugest[aã]o|pedido|relato)|tenho (uma|um) (ideia|sugest[aã]o|pedido))([\s,!.?:;]+(tudo bem|pessoal|gente|equipe))?[\s,!.?:;]*$/i

export function primeiraLinhaUtil(base: string): string {
  const linhas = base
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
  return linhas.find((l) => !ABERTURA.test(l)) ?? linhas[0] ?? ''
}

const DATA_DE_BRASILIA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** `26/11/2026 às 16:38`: a hora do relato, para a triagem achar o caso nos dados do sistema. */
export function quandoEmBrasilia(em: Date): string {
  const p = Object.fromEntries(DATA_DE_BRASILIA.formatToParts(em).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`
}

const NOME_DO_ANEXO = {
  imagem: 'print',
  audio: 'audio',
  video: 'video',
  arquivo: 'arquivo',
} as const

export interface AnexoGravado {
  tipo: keyof typeof NOME_DO_ANEXO
  bytes: number
  caminho: string | null
}

export interface AnexoParaCopiar {
  arquivoId: string
  posicao: number
  url: string
  nome: string
}

/** UUID v5 (sha1) de `relato:posição`: baixar de novo o mesmo anexo cai no mesmo arquivo. */
export function idDoAnexo(relatoId: string, posicao: number): string {
  const h = createHash('sha1').update(`relato-anexo:${relatoId}:${posicao}`).digest()
  h[6] = (h[6]! & 0x0f) | 0x50
  h[8] = (h[8]! & 0x3f) | 0x80
  const x = h.subarray(0, 16).toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

/**
 * Os anexos do relato que o Flow copia (spec dos relatos §4: "com o relato original anexado"). Só os
 * que têm caminho conferido; o nome diz o tipo e a posição, nunca quem enviou.
 */
export function anexosParaCopiar(
  relatoId: string,
  anexos: readonly AnexoGravado[],
): AnexoParaCopiar[] {
  return anexos.flatMap((a, i) =>
    a.caminho
      ? [
          {
            arquivoId: idDoAnexo(relatoId, i),
            posicao: i,
            url: a.caminho,
            nome: `${NOME_DO_ANEXO[a.tipo]}-${i + 1}-do-relato`,
          },
        ]
      : [],
  )
}

/** Tira os repetidos dentro da própria página (o primeiro vale). */
export function relatosNovos<T extends { id: string }>(pagina: readonly T[]): T[] {
  const vistos = new Set<string>()
  return pagina.filter((r) => (vistos.has(r.id) ? false : (vistos.add(r.id), true)))
}

const chaveDoSinal = (s: SinalDoFio) => `${s.tipo}|${s.autor.id}|${s.em}`

/** Os sinais que o Flow ainda não tinha visto para o relato. */
export function sinaisNovos(
  antigos: readonly SinalDoFio[],
  atuais: readonly SinalDoFio[],
): SinalDoFio[] {
  const vistos = new Set(antigos.map(chaveDoSinal))
  return atuais.filter((s) => !vistos.has(chaveDoSinal(s)))
}

/**
 * A URL de onde baixar o anexo: só no mesmo host da base cadastrada, refeita com a origem dela
 * (o sistema monta a URL com o protocolo que o proxy lhe passou, que pode ser `http`).
 */
export function caminhoDoAnexo(base: string, url: string): string | null {
  let b: URL
  let u: URL
  try {
    b = new URL(base)
    u = new URL(url)
  } catch {
    return null
  }
  if (u.hostname !== b.hostname || u.username || u.password) return null
  return `${b.origin}${u.pathname}`
}

export const ESTADOS_AUTOMATICOS = ['recebido', 'na-fila', 'em-andamento', 'entregue'] as const
type EstadoAutomatico = (typeof ESTADOS_AUTOMATICOS)[number]

export const MENSAGEM_AUTOMATICA: Record<EstadoAutomatico, string> = {
  recebido: 'Recebemos seu relato. Você terá notícias por aqui.',
  'na-fila': 'Vamos fazer. Você receberá um aviso quando estiver no ar.',
  'em-andamento': 'Começamos a trabalhar no que você relatou.',
  entregue: 'Pronto: o que você relatou já está no ar.',
}

const ordem = (e: EstadoDoAndamento) => (ESTADOS_AUTOMATICOS as readonly string[]).indexOf(e)

/** O próximo aviso automático: nunca volta, pula os intermediários e para no fim. */
export function proximoAndamento(
  atual: EstadoDoAndamento | null,
  enfileirados: readonly EstadoDoAndamento[],
): EstadoAutomatico | null {
  if (atual === null || ordem(atual) === -1) return null
  if (enfileirados.includes(atual)) return null
  if (enfileirados.includes('entregue') || enfileirados.includes('recusado')) return null
  const maior = Math.max(-1, ...enfileirados.map(ordem))
  return ordem(atual) > maior ? (atual as EstadoAutomatico) : null
}

export function situacaoDoSistema(
  s: {
    estado: 'ATIVO' | 'DESCONECTADO' | 'REVOGADO'
    ultimaBuscaOkEm: Date | null
    criadoEm: Date
  },
  agora: Date,
): { texto: string; tom: 'neutro' | 'erro'; alerta: boolean } {
  if (s.estado === 'DESCONECTADO') return { texto: 'token recusado', tom: 'erro', alerta: true }
  if (s.estado === 'REVOGADO') return { texto: 'revogado', tom: 'neutro', alerta: false }
  const desde = s.ultimaBuscaOkEm ?? s.criadoEm
  if (agora.getTime() - desde.getTime() > ALERTA_SEM_BUSCA_MS) {
    return { texto: `sem buscar ${formatarIdade(desde, agora)}`, tom: 'erro', alerta: true }
  }
  if (!s.ultimaBuscaOkEm) return { texto: 'ainda não buscou', tom: 'neutro', alerta: false }
  return {
    texto: `buscou ${formatarIdade(s.ultimaBuscaOkEm, agora)}`,
    tom: 'neutro',
    alerta: false,
  }
}

const ESPERAS_MIN = [1, 2, 5, 15]
const DESISTE_MS = 7 * 24 * 60 * MIN

export function proximaTentativa(tentativas: number, criadoEm: Date, agora: Date): Date | null {
  if (agora.getTime() > criadoEm.getTime() + DESISTE_MS) return null
  const espera = ESPERAS_MIN[tentativas] ?? 60
  return new Date(agora.getTime() + espera * MIN)
}
