/**
 * O plano da Fábrica 2.0 como contrato de intenção: o conteúdo que o dono lê (objetivo, entregas, fora do
 * escopo, riscos, critérios…) e as etapas que o motor executa. Regras puras: validação determinística,
 * hash da versão exata, o que é mudança material (exige nova aprovação) e o que uma etapa aproveita da
 * revisão anterior.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { jsonCanonico } from '@/modules/demandas/transicoes'
import type { EstadoDaEtapa, TipoDaEtapa } from './etapas'
import { PROTEGIDOS_DA_ETAPA } from './gates-da-etapa'
import { fontesUsadasSchema } from './contrato-do-planejamento'
import { casaGlob } from './globs'

/** Revisões que esperam algo (validação, crítica, dono): enquanto houver uma, o plano não admite etapas. */
export const REVISOES_PENDENTES = ['rascunho', 'invalida', 'validada', 'criticada'] as const

export interface DefinicaoDaEtapa {
  chave: string
  tipo: TipoDaEtapa
  papel: string
  instrucoes: string
  verificacao: string
  repositorioId: string
  arquivos: string[]
  dependeDe: string[]
  prioridade: number
}

export interface PlanoProposto {
  conteudo: unknown
  etapas: DefinicaoDaEtapa[]
}

const textos = (max: number) => z.array(z.string().trim().min(1).max(500)).max(max)

/** Rota do próprio site (`/fabrica/operacao`): nada de outro host, `..` ou `//`. */
export const ROTA_DE_QA = /^\/(?!\/)[A-Za-z0-9\-._~/[\]?=&%]*$/

export const rotaDeQaSchema = z.object({
  rota: z
    .string()
    .max(200)
    .regex(ROTA_DE_QA)
    .refine((r) => !r.split(/[/?]/).includes('..'), 'rota com ..'),
  conferir: z.string().trim().min(1).max(300),
  /** Tela do Canvas (`TelaDoCanvas.id`) que esta rota implementa; só entre as telas aprovadas da demanda (E20). */
  tela: z.uuid().optional(),
})

export const EFEITOS = ['sem_mudanca', 'muda', 'nova', 'refaz', 'sai'] as const

/** O "onde entra" que o planejador escreve em `conteudo.mudanca` quando o plano já estava em andamento. */
export const mudancaSchema = z.object({
  resumo: z.string().trim().min(1).max(300),
  etapas: z.array(z.object({ chave: z.string().min(1).max(80), efeito: z.enum(EFEITOS) })).max(50),
})
export type Mudanca = z.infer<typeof mudancaSchema>

export const conteudoDoPlanoSchema = z.object({
  objetivo: z.string().trim().min(1).max(500),
  entregas: textos(20).min(1),
  foraDoEscopo: textos(20),
  riscos: textos(20),
  criterios: textos(30).min(1),
  suposicoes: textos(30),
  estimativa: z.object({
    etapas: z.number().int().min(1).max(50),
    horas: z.number().min(0).max(500),
    cota: z.enum(['baixa', 'media', 'alta']),
  }),
  triagem: z
    .object({
      risco: z.enum(['baixo', 'medio', 'alto']),
    })
    .passthrough(),
  reutilizacao: z
    .array(
      z.object({
        itemId: z.string().min(1),
        versao: z.string().min(1).max(100),
        decisao: z.enum(['reutilizar', 'adaptar', 'construir']),
        motivo: z.string().trim().min(1).max(500),
      }),
    )
    .max(20),
  decisoes: z
    .array(
      z.object({ pergunta: z.string().min(1).max(500), resposta: z.string().min(1).max(2000) }),
    )
    .max(30),
  /** Telas que o teste no navegador abre (M5b): obrigatório quando a demanda tem tela. */
  qa: z.array(rotaDeQaSchema).max(10).optional(),
  /** Onde a mudança entra, quando o plano já estava aprovado e em andamento. */
  mudanca: mudancaSchema.optional(),
  /** Reuniões e documentos que sustentaram o plano, com o minuto (K2). */
  fontes: fontesUsadasSchema.optional(),
})

export type ConteudoDoPlano = z.infer<typeof conteudoDoPlanoSchema>

/** Só os campos da definição; qualquer outro (estado, PR…) é descartado antes de gravar. */
export const etapaDoPlanoSchema = z
  .object({
    chave: z.string().max(80),
    tipo: z.enum(['implementacao', 'leitura', 'desenho']),
    papel: z.string().max(40),
    instrucoes: z.string().max(8000),
    verificacao: z.string().max(1000),
    repositorioId: z.string().max(80),
    arquivos: z.array(z.string().min(1).max(300)).max(50),
    dependeDe: z.array(z.string().max(80)).max(50),
    prioridade: z.number().int().min(-1000).max(1000),
  })
  .strip()

export const etapasDoPlanoSchema = z.array(etapaDoPlanoSchema).max(50)

/** Lê as etapas do planejador; no erro, diz etapa, campo e motivo (o planejador precisa saber o que corrigir). */
export function lerEtapasDoPlano(
  bruto: unknown,
): { ok: true; etapas: z.infer<typeof etapaDoPlanoSchema>[] } | { ok: false; problemas: string[] } {
  const r = etapasDoPlanoSchema.safeParse(bruto)
  if (r.success) return { ok: true, etapas: r.data }
  const lista = Array.isArray(bruto) ? bruto : []
  return {
    ok: false,
    problemas: r.error.issues.slice(0, 10).map((i) => {
      const [indice, ...campo] = i.path
      if (typeof indice !== 'number') return `Etapas: ${i.message}`
      const chave = (lista[indice] as { chave?: unknown } | undefined)?.chave
      const nome = typeof chave === 'string' ? ` (${chave.slice(0, 80)})` : ''
      return `Etapa ${indice + 1}${nome}, campo ${campo.join('.') || '(etapa)'}: ${i.message}`
    }),
  }
}

const TIPOS: readonly TipoDaEtapa[] = ['implementacao', 'leitura', 'desenho']

export interface ContextoDaValidacao {
  repositorioDaDemanda: string
  /** Repositórios do projeto da demanda (M5c): etapas podem ir para qualquer um deles. */
  repositoriosDoProjeto?: readonly string[]
  /** O planejador entrega o conteúdo completo; o dono, pelo script, pode registrar só o essencial. */
  origem: 'planejador' | 'dono'
  /** A demanda tem tela: o plano desenha antes do código (D74). */
  temTela?: boolean
  /** As telas já foram aprovadas no Estúdio (E10): o desenho antes do código não é exigido. */
  telasAprovadas?: boolean
  /** As telas aprovadas que a demanda leva (E20): a rota do `qa` só pode apontar uma delas. */
  telasDaDemanda?: readonly { telaId: string; nome: string }[]
}

/** Problemas do plano, em português; vazio = válido. */
export function validarPlano(p: PlanoProposto, ctx: ContextoDaValidacao): string[] {
  const problemas: string[] = []
  if (typeof p.conteudo !== 'object' || p.conteudo === null || Array.isArray(p.conteudo)) {
    problemas.push('O conteúdo do plano precisa ser um objeto.')
  } else if (ctx.origem === 'planejador') {
    const r = conteudoDoPlanoSchema.safeParse(p.conteudo)
    if (!r.success) {
      for (const erro of r.error.issues.slice(0, 10)) {
        problemas.push(`Conteúdo: ${erro.path.join('.') || '(raiz)'} — ${erro.message}`)
      }
    }
  }
  if (p.etapas.length === 0) return [...problemas, 'O plano precisa de pelo menos uma etapa.']

  const chaves = new Set<string>()
  for (const e of p.etapas) {
    if (e.chave.trim() === '' || chaves.has(e.chave)) {
      problemas.push(`Chave de etapa vazia ou repetida: "${e.chave}".`)
    }
    chaves.add(e.chave)
    if (!TIPOS.includes(e.tipo)) problemas.push(`Tipo de etapa inválido: "${e.tipo}".`)
    if (e.papel.trim() === '') problemas.push(`Etapa "${e.chave}" sem papel.`)
    if (e.tipo === 'desenho' && e.instrucoes.trim() === '') {
      problemas.push(`Etapa "${e.chave}" sem instruções do desenho.`)
    }
    if (e.tipo === 'desenho' && e.arquivos.length > 0) {
      problemas.push(`Etapa "${e.chave}": desenho não mexe em arquivos do repositório.`)
    }
    if (e.tipo === 'implementacao') {
      if (e.instrucoes.trim() === '') problemas.push(`Etapa "${e.chave}" sem instruções.`)
      if (e.verificacao.trim() === '') {
        problemas.push(`Etapa "${e.chave}" sem comando de verificação.`)
      }
      if (e.arquivos.length === 0) problemas.push(`Etapa "${e.chave}" sem arquivos declarados.`)
    }
    const permitidos = ctx.repositoriosDoProjeto ?? [ctx.repositorioDaDemanda]
    if (!permitidos.includes(e.repositorioId)) {
      problemas.push(`Etapa "${e.chave}": o repositório não é do projeto da demanda.`)
    }
    const torto = e.arquivos.find(caminhoTorto)
    if (torto !== undefined) {
      problemas.push(
        `Etapa "${e.chave}": caminho fora do padrão (sem "..", "./" nem "/" no início): "${torto}".`,
      )
    }
    const protegido = e.arquivos.find((a) => alcancaProtegido(a))
    if (protegido !== undefined) {
      problemas.push(`Etapa "${e.chave}" alcança caminho protegido: "${protegido}".`)
    }
  }
  const codigo = p.etapas.filter((e) => e.tipo === 'implementacao')
  if (
    codigo.some((e) => e.repositorioId !== ctx.repositorioDaDemanda) &&
    !codigo.some((e) => e.repositorioId === ctx.repositorioDaDemanda)
  ) {
    problemas.push(
      'Com código em outro repositório, o plano precisa de pelo menos uma etapa de código no repositório da demanda.',
    )
  }
  if (p.etapas.filter((e) => e.tipo === 'desenho').length > 1) {
    problemas.push('O plano pode ter só uma etapa de desenho (todas as telas no mesmo desenho).')
  }
  for (const e of p.etapas) {
    const falta = e.dependeDe.find((d) => !chaves.has(d) || d === e.chave)
    if (falta !== undefined) {
      problemas.push(`Etapa "${e.chave}" depende de "${falta}", que não está no plano.`)
    }
  }
  const ciclo = acharCiclo(p.etapas)
  if (ciclo !== null) problemas.push(`O plano tem um ciclo de dependências: ${ciclo}.`)
  if (ctx.temTela && !ctx.telasAprovadas && ciclo === null) {
    problemas.push(...desenhoAntesDoCodigo(p.etapas))
  }
  if (ctx.temTela && ctx.origem === 'planejador') {
    const qa = (p.conteudo as { qa?: unknown } | null)?.qa
    if (!Array.isArray(qa) || qa.length === 0) {
      problemas.push('A demanda tem tela: o plano precisa das telas do teste no navegador (`qa`).')
    }
  }
  const aprovadas = new Set((ctx.telasDaDemanda ?? []).map((t) => t.telaId))
  if (aprovadas.size > 0) {
    // uma rota por tela: a comparação visual é uma por tela aprovada em cada teste (E20)
    const primeira = new Map<string, string>()
    for (const r of rotasDoQa(p.conteudo)) {
      if (r.tela === undefined) continue
      if (!aprovadas.has(r.tela)) {
        problemas.push(
          `A rota ${r.rota} aponta uma tela que não está entre as aprovadas da demanda.`,
        )
      } else if (primeira.has(r.tela)) {
        problemas.push(
          `As rotas ${primeira.get(r.tela)} e ${r.rota} apontam a mesma tela; cada tela aprovada tem uma rota só.`,
        )
      } else {
        primeira.set(r.tela, r.rota)
      }
    }
  }
  return problemas
}

/** As rotas do `qa` que têm a forma certa (as outras já viram problema no schema do conteúdo). */
function rotasDoQa(conteudo: unknown): z.infer<typeof rotaDeQaSchema>[] {
  const qa = (conteudo as { qa?: unknown } | null)?.qa
  if (!Array.isArray(qa)) return []
  return qa.flatMap((r) => {
    const lida = rotaDeQaSchema.safeParse(r)
    return lida.success ? [lida.data] : []
  })
}

/** O que não reprova o plano mas o dono precisa saber: tela aprovada sem rota no teste no navegador (E20). */
export function avisosDoPlano(p: PlanoProposto, ctx: ContextoDaValidacao): string[] {
  const ligadas = new Set(rotasDoQa(p.conteudo).flatMap((r) => (r.tela ? [r.tela] : [])))
  return (ctx.telasDaDemanda ?? [])
    .filter((t) => !ligadas.has(t.telaId))
    .map((t) => `A tela "${t.nome}" não tem rota no teste no navegador.`)
}

/** Com tela: há uma etapa de desenho, e toda etapa de código depende (direto ou não) de um desenho. */
function desenhoAntesDoCodigo(etapas: DefinicaoDaEtapa[]): string[] {
  const porChave = new Map(etapas.map((e) => [e.chave, e]))
  if (!etapas.some((e) => e.tipo === 'desenho')) {
    return ['A demanda tem tela: o plano precisa de uma etapa de desenho antes do código.']
  }
  const chegaAoDesenho = (chave: string, vistos = new Set<string>()): boolean => {
    if (vistos.has(chave)) return false
    vistos.add(chave)
    const e = porChave.get(chave)
    if (!e) return false
    return e.dependeDe.some((d) => porChave.get(d)?.tipo === 'desenho' || chegaAoDesenho(d, vistos))
  }
  return etapas
    .filter((e) => e.tipo === 'implementacao' && !chegaAoDesenho(e.chave))
    .map(
      (e) =>
        `Etapa "${e.chave}" de código não depende do desenho (a tela é aprovada antes do código).`,
    )
}

/**
 * Um glob declarado alcança caminho protegido? Os protegidos da raiz (pasta `.claude` etc.) por sobreposição
 * conservadora; os que valem em qualquer pasta (`.env` em subpastas) só quando o declarado casa com eles: o
 * gate do PR confere os arquivos reais de qualquer forma.
 */
/** `..`, `./`, `/` no início ou barra invertida: o caminho declarado precisa ser relativo e direto. */
const caminhoTorto = (g: string) =>
  g.startsWith('/') ||
  g.includes('\\') ||
  g.split('/').some((parte) => parte === '..' || parte === '.')

function alcancaProtegido(declarado: string): boolean {
  // sistemas de arquivos que não diferenciam maiúsculas: `.Claude/x` também é protegido
  const glob = declarado.toLowerCase()
  return PROTEGIDOS_DA_ETAPA.some((g) =>
    g.startsWith('**/') ? casaGlob(glob, g) || glob === '**' : prefixosSobrepoem(glob, g),
  )
}

/** Texto literal até o primeiro curinga. */
const literal = (g: string) => g.slice(0, g.search(/[*?[]|$/))
const prefixosSobrepoem = (a: string, b: string) =>
  literal(a).startsWith(literal(b)) || literal(b).startsWith(literal(a))

/** Primeiro ciclo encontrado (`a → b → a`) ou null. */
function acharCiclo(etapas: DefinicaoDaEtapa[]): string | null {
  const deps = new Map(etapas.map((e) => [e.chave, e.dependeDe]))
  const estado = new Map<string, 'visitando' | 'feito'>()
  const caminho: string[] = []
  const visitar = (c: string): string | null => {
    if (estado.get(c) === 'feito') return null
    if (estado.get(c) === 'visitando') return [...caminho.slice(caminho.indexOf(c)), c].join(' → ')
    estado.set(c, 'visitando')
    caminho.push(c)
    for (const d of deps.get(c) ?? []) {
      const achado = visitar(d)
      if (achado !== null) return achado
    }
    caminho.pop()
    estado.set(c, 'feito')
    return null
  }
  for (const e of etapas) {
    const achado = visitar(e.chave)
    if (achado !== null) return achado
  }
  return null
}

const definicaoCanonica = (e: DefinicaoDaEtapa) =>
  jsonCanonico({
    chave: e.chave,
    tipo: e.tipo,
    papel: e.papel,
    instrucoes: e.instrucoes,
    verificacao: e.verificacao,
    repositorioId: e.repositorioId,
    arquivos: e.arquivos,
    dependeDe: e.dependeDe,
    prioridade: e.prioridade,
  })

/** A versão exata que o dono aprova: conteúdo e etapas. */
export function hashDoPlano(p: PlanoProposto): string {
  return createHash('sha256')
    .update(
      jsonCanonico({
        conteudo: p.conteudo,
        etapas: p.etapas.map((e) => JSON.parse(definicaoCanonica(e))),
      }),
    )
    .digest('hex')
}

type Obj = Record<string, unknown>
const objeto = (v: unknown): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {}
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const igual = (a: unknown, b: unknown) => jsonCanonico(a ?? null) === jsonCanonico(b ?? null)

/** Campos do conteúdo com regra própria; qualquer outro campo que mude é material. */
// as fontes citadas só dizem de onde veio cada ponto (K2): trocar o minuto não pede nova aprovação
const CAMPOS_NAO_MATERIAIS: readonly string[] = ['suposicoes', 'estimativa', 'fontes']

/**
 * O que mudou de forma material (nomes dos campos/etapas); vazio = ajuste técnico que herda a aprovação.
 * Não material: texto das instruções, prioridade, dependências, estimativa de horas, suposições só
 * acrescidas e arquivos estreitados. O comando de verificação é material (afrouxar um gate exige o dono).
 */
export function mudancaMaterial(antes: PlanoProposto, depois: PlanoProposto): string[] {
  const a = objeto(antes.conteudo)
  const d = objeto(depois.conteudo)
  const mudou: string[] = []
  const campos = [...new Set([...Object.keys(a), ...Object.keys(d)])].sort()
  for (const campo of campos) {
    if (!CAMPOS_NAO_MATERIAIS.includes(campo) && !igual(a[campo], d[campo])) mudou.push(campo)
  }

  const suposicoesDepois = new Set(lista(d.suposicoes).map((s) => jsonCanonico(s)))
  if (lista(a.suposicoes).some((s) => !suposicoesDepois.has(jsonCanonico(s)))) {
    mudou.push('suposicoes')
  }
  if (!igual(objeto(a.estimativa).cota, objeto(d.estimativa).cota)) mudou.push('estimativa.cota')

  const etapasAntes = new Map(antes.etapas.map((e) => [e.chave, e]))
  const chavesDepois = new Set(depois.etapas.map((e) => e.chave))
  for (const e of antes.etapas)
    if (!chavesDepois.has(e.chave)) mudou.push(`etapa ${e.chave} removida`)
  for (const e of depois.etapas) {
    const velha = etapasAntes.get(e.chave)
    if (velha === undefined) mudou.push(`etapa ${e.chave} nova`)
    else mudou.push(...mudancaDaEtapa(velha, e))
  }
  return mudou
}

/** Mudança material de uma etapa que continua no plano (mesma chave). */
export function mudancaDaEtapa(velha: DefinicaoDaEtapa, nova: DefinicaoDaEtapa): string[] {
  const mudou: string[] = []
  if (
    velha.tipo !== nova.tipo ||
    velha.papel !== nova.papel ||
    velha.repositorioId !== nova.repositorioId
  ) {
    mudou.push(`etapa ${nova.chave}`)
  }
  if (velha.verificacao !== nova.verificacao) mudou.push(`etapa ${nova.chave}: verificação`)
  // ampliar: algum glob novo que não está coberto por um glob antigo idêntico ou mais amplo
  const ampliou = nova.arquivos.some(
    (g) =>
      !velha.arquivos.some((v) => v === g || (v.endsWith('**') && g.startsWith(v.slice(0, -2)))),
  )
  if (ampliou) mudou.push(`etapa ${nova.chave}: arquivos`)
  return mudou
}

export interface EtapaAnterior {
  id: string
  definicao: DefinicaoDaEtapa
  estado: EstadoDaEtapa
}

/** Bloqueada ou cancelada não é aproveitada: o novo plano é a nova tentativa. */
const NAO_APROVEITA: readonly EstadoDaEtapa[] = ['bloqueada', 'cancelada']

/**
 * Cada etapa da revisão aprovada aproveita a etapa da revisão anterior com a mesma chave quando ela mesma
 * não mudou de forma material (feita, em curso ou pendente: a mesma linha passa para a nova revisão, com
 * execuções e PR, e recebe o texto novo). As demais nascem novas. Para refazer, o plano usa outra chave.
 */
export function etapasDaAprovacao(
  propostas: DefinicaoDaEtapa[],
  anteriores: EtapaAnterior[],
): { chave: string; reaproveita: string | null }[] {
  const porChave = new Map(
    anteriores.filter((a) => !NAO_APROVEITA.includes(a.estado)).map((a) => [a.definicao.chave, a]),
  )
  return propostas.map((p) => {
    const anterior = porChave.get(p.chave)
    const aproveita = anterior !== undefined && mudancaDaEtapa(anterior.definicao, p).length === 0
    return { chave: p.chave, reaproveita: aproveita ? anterior.id : null }
  })
}
