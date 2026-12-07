/**
 * Os fatos de uma trava do motor v2 para o Decidir (D3 da spec das travas claras): a categoria, o motivo inteiro
 * (guardando o fim), as últimas tentativas em português curto e o PR. Funções puras; o contrato limita tudo.
 */
import type { DetalheDaTrava } from '@/modules/demandas/contrato'
import { ROTULO_SEM_PR, type MotivoSemPr } from './etapas'
import {
  classificarFalha,
  contaParaOTetoDoTeste,
  ehMotivoDeConfiguracao,
  type CategoriaDaFalha,
} from './falhas'
import { MOTIVO_ORCAMENTO, MOTIVO_PARTE_QUE_NAO_SAI } from './orcamento'

/**
 * A categoria da trava: a da falha, mais as do orçamento (F3). `orcamento` é o primeiro estouro, que a Fábrica
 * refaz sozinha (não vai ao Decidir); `parte_que_nao_sai` é o segundo, que o dono decide.
 */
export type CategoriaDaTrava = CategoriaDaFalha | 'parte_que_nao_sai' | 'orcamento'

/** Travas que pedem uma decisão do dono (não é o código nem a máquina). */
const DE_DECISAO: readonly RegExp[] = [
  /^repositório sem CI/,
  /^estado de CI desconhecido/,
  /toca arquivos protegidos/,
  /lista de arquivos\/protegidos inválida/,
  /precisa do dono/,
  /^o PR foi fechado sem merge/,
  /^o PR não foi encontrado/,
  /^o PR não é do repositório/,
  /do plano tirou ou refez esta etapa/,
  /^desenho recusado \d+ vezes/,
]

/** Categorias que pedem o dono (o resto é da manutenção ou a Fábrica refaz sozinha). */
const DE_NEGOCIO: readonly CategoriaDaTrava[] = ['decisao', 'codigo', 'parte_que_nao_sai']
export const ehTravaDeNegocio = (c: CategoriaDaTrava) => DE_NEGOCIO.includes(c)

export function categoriaDaTrava(motivo: string | null, ultimo: unknown): CategoriaDaTrava {
  // o prefixo do orçamento vale mais que a última falha (a etapa parou pelo teto, não por ela)
  if (motivo?.startsWith(MOTIVO_PARTE_QUE_NAO_SAI)) return 'parte_que_nao_sai'
  if (motivo?.startsWith(MOTIVO_ORCAMENTO)) return 'orcamento'
  if (classificarFalha(ultimo as { tipo?: unknown } | null) === 'configuracao')
    return 'configuracao'
  const m = motivo ?? ''
  if (ehMotivoDeConfiguracao(m)) return 'configuracao'
  if (DE_DECISAO.some((p) => p.test(m))) return 'decisao'
  if (/^a máquina falhou \d+ vezes seguidas|^reconciliação falhou \d+ vezes/.test(m))
    return 'ambiente'
  return 'codigo'
}

/** Meia letra (surrogate sozinho) numa ponta: o jsonb do Postgres recusa o texto. */
const semMeiaLetra = (t: string) =>
  t.replace(/^[\uDC00-\uDFFF]/, '').replace(/[\uD800-\uDBFF]$/, '')

/** Corta em `max` unidades sem partir um emoji ao meio. */
export function cortarTexto(texto: string, max: number): string {
  return texto.length <= max ? texto : semMeiaLetra(texto.slice(0, max))
}

/** O que se mostra quando a trava não tem motivo anotado. */
export const MOTIVO_AUSENTE = 'a Fábrica não anotou por que parou'

/** Corta guardando o fim (o erro costuma estar no fim do log), sem partir um emoji. */
export function recortarMotivo(texto: string, max = 4000): string {
  const t = texto.trim()
  if (t === '') return MOTIVO_AUSENTE
  return t.length <= max ? t : `…${semMeiaLetra(t.slice(t.length - (max - 1)))}`
}

/** Corta guardando o começo (a primeira linha, até 300) e o fim do resto, sem partir um emoji. */
export function motivoParaGravar(texto: string, max = 4000): string {
  if (texto.length <= max) return texto
  const comeco = cortarTexto(texto.split('\n', 1)[0]!, Math.min(300, max - 1))
  const resto = texto.slice(comeco.length)
  const sobra = max - comeco.length - 1
  return `${comeco}…${semMeiaLetra(resto.slice(resto.length - sobra))}`
}

const primeiraLinha = (t: unknown) =>
  typeof t === 'string' ? (t.split('\n').find((l) => l.trim() !== '') ?? '').trim() : ''

function resumo(finalidade: string, r: Record<string, unknown> | null): string {
  if (r === null) return 'Sem resultado'
  const motivo = primeiraLinha(r.motivo)
  switch (r.tipo) {
    case 'pr_aberto':
      return 'Abri o PR'
    case 'sem_pr': {
      const rotulo = ROTULO_SEM_PR[r.motivo as MotivoSemPr] as string | undefined
      return rotulo ? `Terminei sem abrir PR: ${rotulo}` : 'Terminei sem abrir PR'
    }
    case 'falha_tecnica':
      return `Falhou: ${motivo}`
    case 'saida_invalida':
      return `Resposta fora do formato: ${motivo}`
    case 'erro_de_configuracao':
      return `Configuração: ${motivo}`
    case 'desenho':
      return 'Entreguei o desenho'
    case 'limite_de_uso':
      return 'Parei no limite de uso da conta'
    case 'cancelada':
      return 'Cancelada'
    case 'verificacao':
      return r.codigo === 0
        ? 'A verificação passou'
        : `A verificação falhou (código ${String(r.codigo)})`
    case 'revisao': {
      const v = (r.veredito as { resultado?: unknown } | undefined)?.resultado
      return v === 'aprovado' ? 'A revisão aprovou' : 'A revisão pediu correções'
    }
    default:
      return finalidade === 'testar' && motivo ? `Falhou: ${motivo}` : 'Sem resultado'
  }
}

/** Uma tentativa em português curto (até 300). */
export function resumoDaTentativa(finalidade: string, resultado: unknown): string {
  const r =
    typeof resultado === 'object' && resultado !== null
      ? (resultado as Record<string, unknown>)
      : null
  return cortarTexto(resumo(finalidade, r), 300)
}

/** Instante no formato do contrato (sem milissegundos). */
const instante = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

const ACOES = ['executar', 'verificar', 'revisar', 'testar'] as const
type Acao = (typeof ACOES)[number]
const acaoDe = (f: string): Acao =>
  (ACOES as readonly string[]).includes(f) ? (f as Acao) : 'executar'

const PR_DO_GITHUB = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/

export interface EtapaTravada {
  chave: string
  tipo: string
  instrucoes: string
  motivo: string | null
  prUrl: string | null
  falhasTecnicas: number
  correcoes: number
  /** F2b: o PR de uma sessão. */
  externa?: boolean
  /** O `executor:modelo` em que a etapa roda (última execução do agente, o forçado ou o da demanda). */
  modeloAtual?: string | null
  /** Execuções da etapa, em qualquer ordem. */
  execucoes: {
    finalidade: string
    encerradaEm: Date | null
    resultado: unknown
    executor?: string | null
    modelo?: string | null
  }[]
}

const MAX_TENTATIVAS = 6

export function detalheDaEtapa(e: EtapaTravada): DetalheDaTrava {
  const encerradas = e.execucoes
    .filter((x): x is typeof x & { encerradaEm: Date } => x.encerradaEm !== null)
    .sort((a, b) => a.encerradaEm.getTime() - b.encerradaEm.getTime())
    .slice(-MAX_TENTATIVAS)
  const objetivo = cortarTexto(primeiraLinha(e.instrucoes), 300)
  const doAgente = [...e.execucoes]
    .filter((x) => x.finalidade === 'executar' && x.encerradaEm !== null && x.executor && x.modelo)
    .sort((a, b) => b.encerradaEm!.getTime() - a.encerradaEm!.getTime())[0]
  const lido = doAgente ? `${doAgente.executor}:${doAgente.modelo}` : null
  const modelo = e.modeloAtual !== undefined ? e.modeloAtual : lido
  const modeloNoContrato = modelo ? cortarTexto(modelo, 80) : null
  return {
    etapa: cortarTexto(e.chave, 120),
    tipoDaEtapa: (e.tipo || 'implementacao').slice(0, 40),
    categoria: categoriaDaTrava(e.motivo, encerradas.at(-1)?.resultado ?? null),
    ...(objetivo ? { objetivo } : {}),
    motivo: recortarMotivo(e.motivo ?? ''),
    tentativas: encerradas.map((x) => ({
      em: instante(x.encerradaEm),
      acao: acaoDe(x.finalidade),
      resultado: resumoDaTentativa(x.finalidade, x.resultado),
    })),
    prUrl: e.prUrl !== null && PR_DO_GITHUB.test(e.prUrl) ? e.prUrl : null,
    ...(modeloNoContrato ? { modelo: modeloNoContrato } : {}),
    falhasTecnicas: Math.min(e.falhasTecnicas, 1000),
    correcoes: Math.min(e.correcoes, 1000),
    ...(e.externa ? { externa: true as const } : {}),
  }
}

/** O teste no navegador esgotado: os turnos que falharam (qualquer ordem). */
export function detalheDoTeste(falhas: { em: Date; resultado: unknown }[]): DetalheDaTrava {
  const ordem = [...falhas].sort((a, b) => a.em.getTime() - b.em.getTime()).slice(-MAX_TENTATIVAS)
  const ultima = ordem.at(-1)?.resultado as { motivo?: unknown } | null | undefined
  const categoria = classificarFalha(ultima ?? null)
  return {
    etapa: 'teste no navegador',
    tipoDaEtapa: 'teste',
    categoria: categoria === 'decisao' ? 'codigo' : categoria,
    motivo: recortarMotivo(typeof ultima?.motivo === 'string' ? ultima.motivo : ''),
    tentativas: ordem.map((x) => ({
      em: instante(x.em),
      acao: 'testar' as const,
      resultado: resumoDaTentativa('testar', x.resultado),
    })),
    prUrl: null,
    // as que gastaram tentativa (a falha da máquina não gasta)
    falhasTecnicas: falhas.filter((x) =>
      contaParaOTetoDoTeste({ falhou: true, resultado: x.resultado }),
    ).length,
    correcoes: 0,
  }
}
