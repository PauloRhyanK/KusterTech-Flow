/**
 * Gates de uma etapa da Fábrica 2.0: adapta as evidências guardadas (por SHA) à regra do kit
 * (`avaliarMerge`) e decide qual tarefa de gate falta. Verificação vermelha corrige direto, sem gastar
 * a revisão (LLM) num código que nem passa nos testes.
 */
import { avaliarMerge, type EstadoDoCi, type ResultadoDoGate } from './gates'
import { casaGlob } from './globs'
import { ehArquivoSensivel, sensivelDeclarado, type EscopoDoPlanoMestre } from './turnos'

/** O que o agente de uma etapa nunca escreve (escopo do plano e do worker); no merge vale `PROTEGIDOS_NO_MERGE`. */
export const PROTEGIDOS_DA_ETAPA: readonly string[] = [
  '.fabrica/**',
  '.claude/**',
  '.warren/**',
  '.env*',
  '**/.env*',
]

/**
 * O que ainda pede o dono no merge: só credencial, e o workflow do CI e as ações compostas dele, que usam os
 * segredos de deploy (Paulo,
 * 06/12/2026). Desde 06/12/2026 (Paulo: "tudo sozinho"), PR com verificação e
 * revisão verdes mergeia sozinho, inclusive `.fabrica/**`, `.claude/**`, `.warren/**`, arquivo sensível e o próprio
 * gate. `PROTEGIDOS_DA_ETAPA` continua valendo para o que o agente pode escrever (`plano.ts`, `worker/escopo.py`).
 * Espelho: `PROTEGIDOS_FIXOS` em `fabrica/scripts/despachante.py` e `PROTEGIDOS_DA_FABRICA` em `decidir/cartao.ts`.
 */
export const PROTEGIDOS_NO_MERGE: readonly string[] = [
  '.env*',
  '**/.env*',
  '.github/workflows/**',
  '.github/actions/**',
]

export interface EntradaDosGates {
  head: string
  ci: EstadoDoCi | null
  /** D100: PR que a sessão revisou (`fila-direta`): o CI roda no GitHub, mas não segura nem reprova o merge. */
  ciSoInforma?: boolean
  /** `saida`: o fim do que o comando escreveu, quando falhou (o worker já cortou e limpou). */
  verificacao: { codigo: number; saida?: unknown } | null
  revisao: { resultado: string; achados?: unknown; criterios?: unknown } | null
  arquivos: string[]
  /** Plano aprovado pela política: o arquivo sensível do PR entra na auditoria do merge (não segura mais). */
  aprovadaPelaPolitica?: boolean
  /**
   * Aprovado pela política do plano mestre (E14b): o `toca` aprovado nele; o sensível declarado nele vai para a
   * auditoria do merge (`sensivelDeclarado`).
   */
  tocaDoPlanoMestre?: EscopoDoPlanoMestre['toca'] | null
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
  if (e.verificacao !== null && e.verificacao.codigo !== 0) {
    return {
      decisao: 'corrigir',
      faltando: [],
      motivos: [motivoDaVerificacao(e.verificacao)],
    }
  }
  return avaliarMerge({
    headSha: e.head,
    ci: e.ciSoInforma ? 'verde' : e.ci,
    verificacao: e.verificacao && { sha: e.head, codigo: e.verificacao.codigo },
    veredito: e.revisao && { ...e.revisao, sha: e.head },
    arquivos: e.arquivos,
    protegidos: [...PROTEGIDOS_NO_MERGE],
    // os três projetos rodam sem CI obrigatório: a verificação em contêiner limpo é o mínimo
    ciOpcional: true,
  })
}

/**
 * D86 (dono, 06/12): PR não passa por verificação em contêiner. O agente confere a própria entrega antes do push
 * (checagem rápida), o revisor lê o PR, e o teste completo é um só, na rodada da noite, antes do lote publicar.
 * A verificação por PR ocupava as vagas da máquina e era a maior espera da Fábrica. `FABRICA_VERIFICACAO_POR_PR=1`
 * no ambiente do Flow volta ao que era, sem publicar código.
 */
export const verificacaoPorPr = (): boolean => process.env.FABRICA_VERIFICACAO_POR_PR === '1'

/** A verificação que o gate enxerga: sem evidência e sem verificação por PR, conta como verde. */
export function verificacaoDoGate<T extends { codigo: number }>(
  evidencia: T | null,
  porPr: boolean = verificacaoPorPr(),
): T | { codigo: number } | null {
  return evidencia ?? (porPr ? null : { codigo: 0 })
}

export function proximaTarefaDeGate(e: {
  head: string | null
  verificacao: { codigo: number } | null
  revisao: object | null
}): 'verificar' | 'revisar' | null {
  if (e.head === null) return null
  if (e.verificacao === null && verificacaoPorPr()) return 'verificar'
  if (e.verificacao !== null && e.verificacao.codigo !== 0) return null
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

/** Teto de arquivos que uma revisão acrescenta ao alcance da etapa de uma vez. */
export const MAX_ARQUIVOS_PEDIDOS_PELA_REVISAO = 10

/**
 * Além dos protegidos e dos sensíveis, o revisor nunca libera sozinho o que instrui agentes nem o código da
 * própria Fábrica (em minúsculas): isso só entra no alcance pelo plano, que o dono ou a política aprovam.
 */
const NUNCA_PELA_REVISAO: readonly string[] = [
  '**/agents.md',
  '**/claude.md',
  '**/gemini.md',
  '.agents/**',
  '.seeds/**',
  '**/.mcp.json',
  '**/.gitattributes',
  '**/.gitmodules',
  'src/modules/fabrica-operacao/**',
]

/** Caminho relativo do repositório, sem curinga nem volta de pasta (o texto vem do revisor, um modelo). */
const ehCaminhoSimples = (c: string): boolean =>
  c.length > 0 &&
  c.length <= 300 &&
  !/[*?\\\n\r\0]/.test(c) &&
  !c.startsWith('/') &&
  !c.endsWith('/') &&
  c.split('/').every((parte) => parte !== '' && parte !== '.' && parte !== '..')

/**
 * Os arquivos que a revisão manda corrigir e que a etapa não pode tocar. O revisor apontava um defeito num
 * arquivo fora do alcance, o agente respondia "não posso mexer nele" sem mudar nada, o veredito ficava e o
 * mesmo pedido voltava até estourar o orçamento e cair no dono. Com estes caminhos o alcance cresce sozinho.
 * Protegido e sensível ficam de fora: esses continuam exigindo o dono. Etapa sem `arquivos` já pode tudo.
 */
export function arquivosQueARevisaoPede(
  revisao: { resultado?: unknown; achados?: unknown } | null,
  arquivos: readonly string[],
): string[] {
  if (revisao === null || revisao.resultado !== 'correcoes' || arquivos.length === 0) return []
  if (!Array.isArray(revisao.achados)) return []
  const pedidos: string[] = []
  for (const achado of revisao.achados) {
    const bruto =
      typeof achado === 'object' && achado !== null
        ? (achado as { arquivo?: unknown }).arquivo
        : null
    if (typeof bruto !== 'string') continue
    // o revisor às vezes escreve `src/a.ts:42` ou põe crases; sem extensão ("geral") não é arquivo
    const caminho = bruto
      .trim()
      .replace(/^`+|`+$/g, '')
      .replace(/(:\d+){1,2}$/, '')
      .replace(/^\.\//, '')
    if (!ehCaminhoSimples(caminho) || pedidos.includes(caminho)) continue
    if (!/\.[A-Za-z0-9]+$/.test(caminho)) continue
    if (arquivos.some((g) => casaGlob(caminho, g))) continue
    // em minúsculas: `.Claude/settings.json` é o mesmo arquivo num disco que não diferencia caixa
    const minusculo = caminho.toLowerCase()
    const negado = [...PROTEGIDOS_DA_ETAPA, ...NUNCA_PELA_REVISAO].some((g) =>
      casaGlob(minusculo, g),
    )
    if (negado || ehArquivoSensivel(caminho)) continue
    pedidos.push(caminho)
    if (pedidos.length === MAX_ARQUIVOS_PEDIDOS_PELA_REVISAO) break
  }
  return pedidos
}
