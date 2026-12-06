/**
 * Gates de uma etapa da Fábrica 2.0: adapta as evidências guardadas (por SHA) à regra do kit
 * (`avaliarMerge`) e decide qual tarefa de gate falta. Verificação vermelha corrige direto, sem gastar
 * a revisão (LLM) num código que nem passa nos testes.
 */
import { casaGlob } from './globs'
import { avaliarMerge, type EstadoDoCi, type ResultadoDoGate } from './gates'
import { ehArquivoSensivel, sensivelDeclarado, type EscopoDoPlanoMestre } from './turnos'

/** Sempre protegidos nas etapas (config por repositório fica para depois). */
export const PROTEGIDOS_DA_ETAPA: readonly string[] = [
  '.fabrica/**',
  '.claude/**',
  '.warren/**',
  '.env*',
  '**/.env*',
]

/**
 * No PR de sessão (etapa externa), o pacote de planejamento, os planos e as seeds não são protegidos: é o mesmo
 * que o orquestrador já pode escrever (`PERMITIDOS_AO_PLANO` em `fabrica/scripts/demandas.py`), e o PR passou por
 * verificação e revisão. O resto de `.fabrica/**` (config, equipes, orquestrador) e os `.env*` seguem com o dono.
 */
export const LIVRES_NA_SESSAO: readonly string[] = [
  '.fabrica/planejamento/**',
  '.fabrica/planos/**',
  '.seeds/**',
]

const ENV: readonly string[] = ['.env*', '**/.env*']

/** O que o gate confere contra os protegidos: na sessão, sem o que é livre nela (um `.env*` nunca é livre). */
export function arquivosParaOsProtegidos(arquivos: string[], externa: boolean): string[] {
  if (!externa) return arquivos
  return arquivos.filter(
    (a) => !LIVRES_NA_SESSAO.some((g) => casaGlob(a, g)) || ENV.some((g) => casaGlob(a, g)),
  )
}

export interface EntradaDosGates {
  head: string
  ci: EstadoDoCi | null
  /** `saida`: o fim do que o comando escreveu, quando falhou (o worker já cortou e limpou). */
  verificacao: { codigo: number; saida?: unknown } | null
  revisao: { resultado: string; achados?: unknown; criterios?: unknown } | null
  arquivos: string[]
  /** Plano aprovado pela política: arquivo sensível no PR real exige o dono, diga o plano o que disser. */
  aprovadaPelaPolitica?: boolean
  /**
   * Aprovado pela política do plano mestre (E14b): o `toca` aprovado nele; o sensível declarado segue sem o dono
   * (`sensivelDeclarado`; `.env*` nunca).
   */
  tocaDoPlanoMestre?: EscopoDoPlanoMestre['toca'] | null
  /**
   * `package.json` do PR cuja seção `"scripts"` mudou (ou não deu para conferir): com a política, vai ao dono
   * (revisão do #381; as outras mudanças de dependências seguem declaráveis).
   */
  scriptsMudaram?: string[]
  /** PR de sessão (`fila-de-sessao.ts`): o planejamento, os planos e as seeds não pedem o dono (`LIVRES_NA_SESSAO`). */
  externa?: boolean
}

/** O motivo de uma verificação vermelha: o código e, se veio, o fim da saída, para quem corrige ver o erro. */
export function motivoDaVerificacao(v: { codigo: number; saida?: unknown }): string {
  const motivo = `verificação falhou (código ${v.codigo})`
  const saida = typeof v.saida === 'string' ? v.saida.trim() : ''
  return saida ? `${motivo}. Fim da saída do comando:\n${saida}` : motivo
}

/** Código que o roteiro de verificação usa quando o comando passa do prazo (`fabrica/scripts/verificacao.py`). */
export const CODIGO_DE_TEMPO_ESGOTADO = 124

/**
 * Verificação sem veredito sobre o código: estourar o tempo é do ambiente (máquina carregada, suíte lenta),
 * não erro a corrigir. Devolve o motivo para repetir a verificação como falha do gate; `null` quando há veredito.
 */
export function verificacaoSemVeredito(v: { codigo: number; saida?: unknown }): string | null {
  return v.codigo === CODIGO_DE_TEMPO_ESGOTADO
    ? `a verificação estourou o tempo (código ${CODIGO_DE_TEMPO_ESGOTADO})`
    : null
}

/** O gate da etapa; `sensiveisDeclarados`: o sensível que passou pela declaração do plano mestre (auditoria). */
export function decidirGates(
  e: EntradaDosGates,
): ResultadoDoGate & { sensiveisDeclarados: string[] } {
  const r = decidirGatesSemAuditoria(e)
  const toca = e.tocaDoPlanoMestre ?? null
  const sensiveisDeclarados =
    e.aprovadaPelaPolitica && toca !== null
      ? e.arquivos.filter((a) => ehArquivoSensivel(a) && sensivelDeclarado(a, toca))
      : []
  return { ...r, sensiveisDeclarados }
}

function decidirGatesSemAuditoria(e: EntradaDosGates): ResultadoDoGate {
  const toca = e.tocaDoPlanoMestre ?? null
  const sensiveis = e.aprovadaPelaPolitica
    ? e.arquivos.filter(
        (a) => ehArquivoSensivel(a) && (toca === null || !sensivelDeclarado(a, toca)),
      )
    : []
  if (sensiveis.length > 0) {
    return {
      decisao: 'humano',
      faltando: [],
      motivos: [
        `plano aprovado pela política, mas o PR mexe em arquivo sensível (${sensiveis.slice(0, 3).join(', ')}); precisa do dono`,
      ],
    }
  }
  // a filha nunca muda como ela mesma é verificada: a seção "scripts" do package.json é sempre do dono
  const scripts = e.aprovadaPelaPolitica ? (e.scriptsMudaram ?? []) : []
  if (scripts.length > 0) {
    return {
      decisao: 'humano',
      faltando: [],
      motivos: [
        `plano aprovado pela política, mas o PR muda a seção "scripts" (${scripts.slice(0, 3).join(', ')}); precisa do dono`,
      ],
    }
  }
  if (e.verificacao !== null && e.verificacao.codigo !== 0) {
    return {
      decisao: 'corrigir',
      faltando: [],
      motivos: [motivoDaVerificacao(e.verificacao)],
    }
  }
  return avaliarMerge({
    headSha: e.head,
    ci: e.ci,
    verificacao: e.verificacao && { sha: e.head, codigo: e.verificacao.codigo },
    veredito: e.revisao && { ...e.revisao, sha: e.head },
    arquivos: arquivosParaOsProtegidos(e.arquivos, e.externa === true),
    protegidos: [...PROTEGIDOS_DA_ETAPA],
    // os três projetos rodam sem CI obrigatório: a verificação em contêiner limpo é o mínimo
    ciOpcional: true,
  })
}

export function proximaTarefaDeGate(e: {
  head: string | null
  verificacao: { codigo: number } | null
  revisao: object | null
}): 'verificar' | 'revisar' | null {
  if (e.head === null) return null
  if (e.verificacao === null) return 'verificar'
  if (e.verificacao.codigo !== 0) return null
  return e.revisao === null ? 'revisar' : null
}

/** Rodadas em que o revisor pode pedir qualquer melhoria; daí em diante, só defeito segura o PR. */
export const RODADAS_DE_MELHORIA_DA_REVISAO = 2

/**
 * O revisor não tinha limite: cada rodada trazia apontamentos novos (teste a mais, coluna, estilo) e custava uma
 * volta inteira de correção e verificação; uma etapa chegou a seis. Depois de duas rodadas que pediram correções,
 * a revisão seguinte só reprova por defeito (quebra o pedido, perde dado, regressão, risco de segurança); o resto
 * vai como observação, sem segurar o PR.
 */
export const revisaoSoDeDefeitos = (rodadasComCorrecoes: number): boolean =>
  rodadasComCorrecoes >= RODADAS_DE_MELHORIA_DA_REVISAO
