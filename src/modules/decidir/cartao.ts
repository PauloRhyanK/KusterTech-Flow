import { z } from 'zod'
import { ErroDeDominio } from '@/lib/erros'
import { NIVEIS, TIPOS } from '@/modules/demandas/contrato'
import type { Desfecho, Espera, Nivel, TipoDeDemanda } from '@/modules/demandas/model'
import { RESPOSTA_DA_RECUSA_DA_SESSAO } from '@/modules/fabrica-operacao/etapas'
import { respostasDoItem, type ItemDaPilha, type TipoDeItem } from './model'

export type Acao =
  | 'destino'
  | 'guardar'
  | 'recusar'
  | 'aprovar_desenho'
  | 'ajustar_desenho'
  | 'responder'
  | 'aprovar_e_mergear'
  | 'pedir_mudanca'
  | 'retomar'
  /** Retomar com o modelo mais forte (D7): só onde o cartão da trava v2 o oferece. */
  | 'retomar_mais_forte'
  | 'entregar_parcial'
  | 'encerrar'
  | 'concluir'
  /** A parte que não sai (F3): pedir ao planejador que a divida, ou descartá-la. Só onde o cartão os oferece. */
  | 'dividir'
  | 'descartar'
  /** A trava da demanda inteira: o texto do dono vai à conversa de planejamento. Só onde o cartão o oferece. */
  | 'explicar'
  /** O pedido de usuário em triagem (F4): aceitar, aceitar com o texto ajustado ou recusar. */
  | 'aceitar_pedido'
  | 'ajustar_pedido'
  | 'recusar_pedido'

const ACOES_DE_PEDIDO = ['destino', 'guardar', 'recusar'] as const

export const ACOES_POR_TIPO: Record<TipoDeItem, readonly Acao[]> = {
  pedido: ACOES_DE_PEDIDO,
  nao_classificada: ACOES_DE_PEDIDO,
  triagem: ['aceitar_pedido', 'ajustar_pedido', 'recusar_pedido'],
  desenho: ['aprovar_desenho', 'ajustar_desenho'],
  decisao_da_fabrica: ['responder'],
  fim_de_fase: ['aprovar_e_mergear', 'pedir_mudanca'],
  trava: [
    'retomar',
    'retomar_mais_forte',
    'entregar_parcial',
    'encerrar',
    'aprovar_e_mergear',
    'dividir',
    'descartar',
    'explicar',
  ],
  concluir_etapa: ['concluir'],
  publicacao: [],
  planejamento: [],
  etapa_parada: [],
  reuniao: [],
  conflito: [],
}

/** A ação cabe na espera da demanda: entregar o que funciona só no teste que falhou. */
export function cabeNaEspera(acao: Acao, espera: Espera | null): boolean {
  return acao !== 'entregar_parcial' || espera === 'teste_falhou'
}

function esperaDo(item: ItemDaPilha): Espera | null {
  return item.ref.tipo === 'demanda' ? item.ref.espera : null
}

function desfechoDo(item: ItemDaPilha): Desfecho | null {
  return item.ref.tipo === 'demanda' ? item.ref.desfecho : null
}

/** Com desfecho (duplicada, já resolvida), a trava só encerra: retomar refaria a mesma conclusão. */
export function cabeNoDesfecho(acao: Acao, desfecho: Desfecho | null): boolean {
  return desfecho === null || acao === 'encerrar'
}

/**
 * Ações que só existem como botão do cartão da trava v2: o modelo mais forte (há um degrau acima) e as da
 * parte que não sai (F3).
 */
export const SO_NO_CARTAO_DA_TRAVA: readonly Acao[] = [
  'retomar_mais_forte',
  'dividir',
  'descartar',
  'explicar',
]

const oCartaoOferece = (item: ItemDaPilha, acao: Acao) =>
  item.trava?.acoes.some((a) => a.chave === acao) ?? false

/** A ação vale para o item: está no tipo dele e cabe na espera e no desfecho da demanda. */
function valeNoItem(item: ItemDaPilha, acao: Acao): boolean {
  return (
    ACOES_POR_TIPO[item.tipo].includes(acao) &&
    (!SO_NO_CARTAO_DA_TRAVA.includes(acao) || oCartaoOferece(item, acao)) &&
    cabeNaEspera(acao, esperaDo(item)) &&
    cabeNoDesfecho(acao, desfechoDo(item))
  )
}

/**
 * As ações que o item aceita agora: o merge só existe com o PR lido ao abrir; entregar o que
 * funciona, só no teste que falhou; com desfecho, só encerrar.
 */
export function acoesDoItem(
  tipo: TipoDeItem,
  contexto: ContextoDoItem,
  espera: Espera | null = null,
  desfecho: Desfecho | null = null,
): Acao[] {
  return ACOES_POR_TIPO[tipo].filter(
    (a) =>
      // os botões do cartão da trava v2 nunca são uma proposta do agente legado
      !SO_NO_CARTAO_DA_TRAVA.includes(a) &&
      (a !== 'aprovar_e_mergear' || contexto.pr !== null) &&
      cabeNaEspera(a, espera) &&
      cabeNoDesfecho(a, desfecho),
  )
}

type DestinoDoCartao = 'urgente' | 'lote_da_noite' | 'fila_de_agentes'
const DESTINOS_DO_CARTAO = ['urgente', 'lote_da_noite', 'fila_de_agentes'] as const

export type Cartao =
  | {
      acao: 'destino'
      destino: DestinoDoCartao
      nivel: Nivel
      tipoDeDemanda: TipoDeDemanda | null
      escopo: string | null
      resposta: string | null
    }
  | { acao: 'guardar' }
  | { acao: 'recusar'; resposta: string | null }
  | { acao: 'aprovar_desenho'; versao: number }
  | { acao: 'ajustar_desenho'; versao: number; texto: string }
  | { acao: 'responder'; texto: string }
  | { acao: 'aprovar_e_mergear'; pr: string; numero: number; head: string; protegidos: string[] }
  | { acao: 'pedir_mudanca'; texto: string }
  | { acao: 'retomar'; resposta: string | null }
  | { acao: 'retomar_mais_forte'; resposta: string | null }
  | { acao: 'entregar_parcial' }
  | { acao: 'encerrar'; desfecho?: Desfecho }
  | { acao: 'concluir'; etapa: string }
  /** `resposta`: como dividir, nas palavras do dono (opcional). */
  | { acao: 'dividir'; resposta: string | null }
  | { acao: 'descartar' }
  /** O que a Fábrica deve fazer, nas palavras do dono (obrigatório). */
  | { acao: 'explicar'; texto: string }
  | { acao: 'aceitar_pedido' }
  /** O texto que vira a descrição da demanda (obrigatório). */
  | { acao: 'ajustar_pedido'; texto: string }
  /** A resposta que vai ao usuário pelo andamento do relato (opcional; sem ela, a resposta padrão). */
  | { acao: 'recusar_pedido'; resposta: string | null }

export type EstadoDoCi = 'verde' | 'pendente' | 'vermelho' | 'ausente'

/**
 * O PR lido ao abrir o item: o do fim de fase ou o da trava da demanda. `fora` = arquivos fora do
 * permitido (ao orquestrador, no fim de fase; os caminhos protegidos da Fábrica, na demanda).
 */
export interface ContextoDoItem {
  pr: { url: string; numero: number; head: string; fora: string[]; ci: EstadoDoCi } | null
}

const LIMITE_DO_ESCOPO = 500
const LIMITE_DA_RESPOSTA = 1000
const LIMITE_DO_COMENTARIO = 2000
const LIMITE_DO_AJUSTE = 500
/** O texto ajustado vira a descrição da demanda (o limite dela). */
export const LIMITE_DO_PEDIDO_AJUSTADO = 4000

// Os limites são conferidos depois de aparar (motivo próprio); o esquema só barra o formato.
const textoLivre = z.string().max(20_000)
const opcional = textoLivre.nullish()

/**
 * O que o agente pode escrever. Campos que decidem o alvo (versão, PR, head, protegidos, etapa)
 * não existem aqui: `strictObject` recusa qualquer um deles.
 */
export const propostaDoAgenteSchema = z.discriminatedUnion('acao', [
  z.strictObject({
    acao: z.literal('destino'),
    destino: z.enum(DESTINOS_DO_CARTAO),
    nivel: z.enum(NIVEIS),
    tipoDeDemanda: z.enum(TIPOS).nullish(),
    escopo: opcional,
    resposta: opcional,
  }),
  z.strictObject({ acao: z.literal('guardar') }),
  z.strictObject({ acao: z.literal('recusar'), resposta: opcional }),
  z.strictObject({ acao: z.literal('aprovar_desenho') }),
  z.strictObject({ acao: z.literal('ajustar_desenho'), texto: textoLivre }),
  z.strictObject({ acao: z.literal('responder'), texto: textoLivre }),
  z.strictObject({ acao: z.literal('aprovar_e_mergear') }),
  z.strictObject({ acao: z.literal('pedir_mudanca'), texto: textoLivre }),
  z.strictObject({ acao: z.literal('retomar'), resposta: opcional }),
  z.strictObject({ acao: z.literal('retomar_mais_forte'), resposta: opcional }),
  z.strictObject({ acao: z.literal('entregar_parcial') }),
  z.strictObject({ acao: z.literal('encerrar') }),
  z.strictObject({ acao: z.literal('concluir') }),
  z.strictObject({ acao: z.literal('dividir'), resposta: opcional }),
  z.strictObject({ acao: z.literal('descartar') }),
  z.strictObject({ acao: z.literal('explicar'), texto: textoLivre.nullish() }),
  z.strictObject({ acao: z.literal('aceitar_pedido') }),
  z.strictObject({ acao: z.literal('ajustar_pedido'), texto: textoLivre.nullish() }),
  z.strictObject({ acao: z.literal('recusar_pedido'), resposta: opcional }),
])

type Proposta = z.infer<typeof propostaDoAgenteSchema>
type Resultado = { ok: true; cartao: Cartao } | { ok: false; motivo: string }

const FORMATO = 'O cartão não tem o formato esperado.'
const NAO_VALE = 'Esta ação não vale para este item.'
const LIMITE = 'O texto passou do limite.'
const SEM_PR = 'O PR não pôde ser lido; abra no GitHub.'
const SEM_EXPLICACAO = 'Escreva o que a Fábrica deve fazer.'
export const SEM_PEDIDO_AJUSTADO = 'Escreva o texto ajustado do pedido.'

class ForaDoLimite extends Error {}

/** Texto opcional: vazio vira null; acima do limite recusa. */
function opcionalAparado(texto: string | null | undefined, limite: number): string | null {
  const t = (texto ?? '').trim()
  if (t === '') return null
  if (t.length > limite) throw new ForaDoLimite()
  return t
}

/** Texto obrigatório: de 1 ao limite, depois de aparar. */
function obrigatorioAparado(texto: string, limite: number): string {
  const t = texto.trim()
  if (t.length < 1 || t.length > limite) throw new ForaDoLimite()
  return t
}

function cartaoDeMerge(contexto: ContextoDoItem): Resultado {
  const pr = contexto.pr
  if (pr === null) return { ok: false, motivo: SEM_PR }
  return {
    ok: true,
    cartao: {
      acao: 'aprovar_e_mergear',
      pr: pr.url,
      numero: pr.numero,
      head: pr.head,
      protegidos: [...pr.fora],
    },
  }
}

function montar(item: ItemDaPilha, contexto: ContextoDoItem, p: Proposta): Resultado {
  const ref = item.ref
  if (ref.tipo === 'demanda') {
    switch (p.acao) {
      case 'destino': {
        const tipoDeDemanda = p.tipoDeDemanda ?? ref.tipoDeDemanda
        if (tipoDeDemanda === null) return { ok: false, motivo: 'Escolha o tipo da demanda.' }
        return {
          ok: true,
          cartao: {
            acao: 'destino',
            destino: p.destino,
            nivel: p.nivel,
            tipoDeDemanda,
            escopo: opcionalAparado(p.escopo, LIMITE_DO_ESCOPO),
            resposta: opcionalAparado(p.resposta, LIMITE_DA_RESPOSTA),
          },
        }
      }
      case 'guardar':
        return { ok: true, cartao: { acao: 'guardar' } }
      case 'recusar':
        return {
          ok: true,
          cartao: { acao: 'recusar', resposta: opcionalAparado(p.resposta, LIMITE_DA_RESPOSTA) },
        }
      case 'aprovar_desenho':
        return { ok: true, cartao: { acao: 'aprovar_desenho', versao: ref.versaoDoDesenho } }
      case 'ajustar_desenho':
        return {
          ok: true,
          cartao: {
            acao: 'ajustar_desenho',
            versao: ref.versaoDoDesenho,
            texto: obrigatorioAparado(p.texto, LIMITE_DO_AJUSTE),
          },
        }
      case 'retomar':
      case 'retomar_mais_forte':
        return {
          ok: true,
          cartao: { acao: p.acao, resposta: opcionalAparado(p.resposta, LIMITE_DA_RESPOSTA) },
        }
      case 'entregar_parcial':
        return { ok: true, cartao: { acao: 'entregar_parcial' } }
      case 'encerrar':
        return {
          ok: true,
          cartao: ref.desfecho
            ? { acao: 'encerrar', desfecho: ref.desfecho }
            : { acao: 'encerrar' },
        }
      case 'concluir':
        return { ok: true, cartao: { acao: 'concluir', etapa: ref.etapaAtual } }
      case 'dividir':
        return {
          ok: true,
          cartao: { acao: 'dividir', resposta: opcionalAparado(p.resposta, LIMITE_DA_RESPOSTA) },
        }
      case 'descartar':
        return { ok: true, cartao: { acao: 'descartar' } }
      case 'explicar': {
        if ((p.texto ?? '').trim() === '') return { ok: false, motivo: SEM_EXPLICACAO }
        return {
          ok: true,
          cartao: { acao: 'explicar', texto: obrigatorioAparado(p.texto!, LIMITE_DO_COMENTARIO) },
        }
      }
      case 'aceitar_pedido':
        return { ok: true, cartao: { acao: 'aceitar_pedido' } }
      case 'ajustar_pedido': {
        if ((p.texto ?? '').trim() === '') return { ok: false, motivo: SEM_PEDIDO_AJUSTADO }
        return {
          ok: true,
          cartao: {
            acao: 'ajustar_pedido',
            texto: obrigatorioAparado(p.texto!, LIMITE_DO_PEDIDO_AJUSTADO),
          },
        }
      }
      case 'recusar_pedido':
        return {
          ok: true,
          cartao: {
            acao: 'recusar_pedido',
            resposta: opcionalAparado(p.resposta, LIMITE_DA_RESPOSTA),
          },
        }
      case 'aprovar_e_mergear':
        return cartaoDeMerge(contexto)
      default:
        return { ok: false, motivo: NAO_VALE }
    }
  }
  switch (p.acao) {
    case 'responder':
      return {
        ok: true,
        cartao: { acao: 'responder', texto: obrigatorioAparado(p.texto, LIMITE_DO_COMENTARIO) },
      }
    case 'pedir_mudanca':
      return {
        ok: true,
        cartao: { acao: 'pedir_mudanca', texto: obrigatorioAparado(p.texto, LIMITE_DO_COMENTARIO) },
      }
    case 'aprovar_e_mergear':
      return cartaoDeMerge(contexto)
    default:
      return { ok: false, motivo: NAO_VALE }
  }
}

export function validarCartao(
  item: ItemDaPilha,
  contexto: ContextoDoItem,
  proposta: unknown,
): Resultado {
  const lido = propostaDoAgenteSchema.safeParse(proposta)
  if (!lido.success) return { ok: false, motivo: FORMATO }
  if (!valeNoItem(item, lido.data.acao)) return { ok: false, motivo: NAO_VALE }
  try {
    return montar(item, contexto, lido.data)
  } catch (e) {
    if (e instanceof ForaDoLimite) return { ok: false, motivo: LIMITE }
    throw e
  }
}

type Falta = 'tipoDeDemanda' | 'texto' | 'resposta'

export function cartaoDaRespostaRapida(
  item: ItemDaPilha,
  contexto: ContextoDoItem,
  chave: string,
): { cartao: Cartao } | { faltam: Falta[]; base: Partial<Cartao> } {
  if (!respostasDoItem(item).some((r) => r.chave === chave)) {
    throw new ErroDeDominio('Resposta rápida inválida.')
  }
  const ref = item.ref
  if ((DESTINOS_DO_CARTAO as readonly string[]).includes(chave) && ref.tipo === 'demanda') {
    const destino = chave as DestinoDoCartao
    if (ref.tipoDeDemanda === null) {
      return {
        faltam: ['tipoDeDemanda'],
        base: { acao: 'destino', destino, nivel: ref.nivel, escopo: null, resposta: null },
      }
    }
    return {
      cartao: {
        acao: 'destino',
        destino,
        nivel: ref.nivel,
        tipoDeDemanda: ref.tipoDeDemanda,
        escopo: null,
        resposta: null,
      },
    }
  }
  if (chave === 'ajustar_desenho' && ref.tipo === 'demanda') {
    return { faltam: ['texto'], base: { acao: 'ajustar_desenho', versao: ref.versaoDoDesenho } }
  }
  if (chave === 'pedir_mudanca') return { faltam: ['texto'], base: { acao: 'pedir_mudanca' } }
  // a instrução da retomada (D6): o cartão de retomar, com o foco no texto
  if (chave === 'retomar_com_instrucao') return { faltam: ['resposta'], base: { acao: 'retomar' } }
  // F2b: recusar o PR de sessão é a retomada com a recusa (a etapa externa sai da fila)
  if (chave === 'recusar_sessao') {
    return { cartao: { acao: 'retomar', resposta: RESPOSTA_DA_RECUSA_DA_SESSAO } }
  }
  // "Dividir mais" (F3): o dono pode escrever como dividir (o texto é opcional)
  if (chave === 'dividir') return { faltam: ['resposta'], base: { acao: 'dividir' } }
  // "Explicar de novo" (trava da demanda inteira): o texto é obrigatório
  if (chave === 'explicar') return { faltam: ['texto'], base: { acao: 'explicar' } }
  // o pedido de usuário (F4): o dono confere o texto ajustado e a resposta ao usuário antes de confirmar
  if (chave === 'ajustar_pedido') return { faltam: ['texto'], base: { acao: 'ajustar_pedido' } }
  if (chave === 'recusar_pedido') {
    return { faltam: ['resposta'], base: { acao: 'recusar_pedido' } }
  }
  const r = validarCartao(item, contexto, { acao: chave })
  if (!r.ok) throw new ErroDeDominio(r.motivo)
  return { cartao: r.cartao }
}

export type Efeito =
  | {
      tipo: 'decidir_destino'
      demandaId: string
      destino: DestinoDoCartao
      extras: { nivel: Nivel; tipo?: TipoDeDemanda; escopo?: string }
    }
  | { tipo: 'guardar' }
  | { tipo: 'encerrar_demanda'; demandaId: string }
  | { tipo: 'aprovar_desenho'; demandaId: string; versao: number }
  | { tipo: 'pedir_ajuste'; demandaId: string; versao: number; texto: string }
  | { tipo: 'retomar'; demandaId: string; resposta?: string; maisForte?: true }
  | { tipo: 'entregar_parcial'; demandaId: string }
  | { tipo: 'concluir_etapa'; demandaId: string; chave: string }
  | { tipo: 'dividir_parte'; demandaId: string; resposta?: string }
  | { tipo: 'descartar_parte'; demandaId: string }
  | { tipo: 'explicar_de_novo'; demandaId: string; texto: string }
  /** F4: `descricao` é o texto ajustado pelo dono. */
  | { tipo: 'aceitar_pedido'; demandaId: string; descricao?: string }
  | { tipo: 'recusar_pedido'; demandaId: string; resposta?: string }
  | { tipo: 'responder_issue'; repositorio: string; numero: number; comentario: string }
  | {
      tipo: 'mergear_pr'
      repositorio: string
      /** A feature do plano no fim de fase; `null` no PR da trava da demanda. */
      feature: string | null
      /** Na trava: a demanda retomada depois do merge. */
      demandaId?: string
      numero: number
      head: string
      protegidos: string[]
    }

export function efeitoDoCartao(item: ItemDaPilha, cartao: Cartao): Efeito {
  const ref = item.ref
  if (!valeNoItem(item, cartao.acao)) throw new ErroDeDominio(NAO_VALE)
  if (ref.tipo === 'demanda') {
    const demandaId = ref.demandaId
    switch (cartao.acao) {
      case 'destino':
        return {
          tipo: 'decidir_destino',
          demandaId,
          destino: cartao.destino,
          extras: {
            nivel: cartao.nivel,
            ...(cartao.tipoDeDemanda !== null ? { tipo: cartao.tipoDeDemanda } : {}),
            ...(cartao.escopo !== null ? { escopo: cartao.escopo } : {}),
          },
        }
      case 'guardar':
        return { tipo: 'guardar' }
      case 'recusar':
      case 'encerrar':
        return { tipo: 'encerrar_demanda', demandaId }
      case 'aprovar_desenho':
        return { tipo: 'aprovar_desenho', demandaId, versao: cartao.versao }
      case 'ajustar_desenho':
        return { tipo: 'pedir_ajuste', demandaId, versao: cartao.versao, texto: cartao.texto }
      case 'retomar':
      case 'retomar_mais_forte':
        return {
          tipo: 'retomar',
          demandaId,
          ...(cartao.resposta !== null ? { resposta: cartao.resposta } : {}),
          ...(cartao.acao === 'retomar_mais_forte' ? { maisForte: true as const } : {}),
        }
      case 'entregar_parcial':
        return { tipo: 'entregar_parcial', demandaId }
      case 'concluir':
        return { tipo: 'concluir_etapa', demandaId, chave: cartao.etapa }
      case 'dividir':
        return {
          tipo: 'dividir_parte',
          demandaId,
          ...(cartao.resposta !== null ? { resposta: cartao.resposta } : {}),
        }
      case 'descartar':
        return { tipo: 'descartar_parte', demandaId }
      case 'explicar':
        return { tipo: 'explicar_de_novo', demandaId, texto: cartao.texto }
      case 'aceitar_pedido':
        return { tipo: 'aceitar_pedido', demandaId }
      case 'ajustar_pedido':
        return { tipo: 'aceitar_pedido', demandaId, descricao: cartao.texto }
      case 'recusar_pedido':
        return {
          tipo: 'recusar_pedido',
          demandaId,
          ...(cartao.resposta !== null ? { resposta: cartao.resposta } : {}),
        }
      // Depois do merge, a retomada avisa a Fábrica, que confere o PR e segue a correção.
      case 'aprovar_e_mergear':
        return {
          tipo: 'mergear_pr',
          repositorio: item.repositorio,
          feature: null,
          demandaId,
          numero: cartao.numero,
          head: cartao.head,
          protegidos: [...cartao.protegidos],
        }
    }
  } else if (ref.tipo === 'issue') {
    switch (cartao.acao) {
      // O despachante lê o fechamento com comentário como a resposta; no fim de fase, fecha o PR
      // e acorda o orquestrador.
      case 'responder':
      case 'pedir_mudanca':
        return {
          tipo: 'responder_issue',
          repositorio: ref.repositorio,
          numero: ref.numero,
          comentario: comentarioSeguro(cartao.texto),
        }
      // O despachante fecha a issue sozinho ao ver o PR mergeado (F9).
      case 'aprovar_e_mergear':
        return {
          tipo: 'mergear_pr',
          repositorio: ref.repositorio,
          feature: ref.feature,
          numero: cartao.numero,
          head: cartao.head,
          protegidos: [...cartao.protegidos],
        }
    }
  }
  throw new ErroDeDominio(NAO_VALE)
}

/**
 * Os marcadores do kit são comentários HTML (`<!-- fabrica:despachante -->`,
 * `<!-- fabrica:nonce=<hex> -->`) e o kit os procura como texto exato; sem nenhum `<!--`, o texto
 * do Paulo nunca se passa por eles.
 */
export function comentarioSeguro(texto: string): string {
  return texto.trim().replaceAll('<!--', '&lt;!--') + '\n\n— Resposta do Paulo pelo Flow.'
}

const FEATURE = /^[a-z0-9]+(-[a-z0-9]+)*$/
// O limite da skill e de `fila.FEATURE_MAX` no kit.
const FEATURE_MAX = 41
const PREFIXOS_PERMITIDOS = ['.fabrica/planejamento/', '.seeds/'] as const

/**
 * O arquivo do plano do item, como `fila.feature_do_caminho` no kit: `plano` é o legado
 * `.fabrica/plano.json`; feature fora do formato não tem plano (nenhum plano fica permitido).
 */
export function caminhoDoPlano(feature: string): string | null {
  if (feature === 'plano') return '.fabrica/plano.json'
  if (feature.length > FEATURE_MAX || !FEATURE.test(feature)) return null
  return `.fabrica/planos/${feature}.json`
}

/**
 * O que o orquestrador pode tocar no PR de fim de fase (`despachante.permitidos_ao_orquestrador`):
 * só o plano do próprio item; qualquer outro plano é caminho protegido.
 */
export const PERMITIDOS_NO_FIM_DE_FASE = {
  exatos: ['.fabrica/pergunta.md'],
  prefixos: PREFIXOS_PERMITIDOS,
} as const

function permitido(caminho: string, plano: string | null): boolean {
  // Segmento vazio, "." ou ".." nunca vale: o prefixo não pode escapar da pasta.
  if (caminho.split('/').some((s) => s === '' || s === '.' || s === '..')) return false
  if (plano !== null && caminho === plano) return true
  if ((PERMITIDOS_NO_FIM_DE_FASE.exatos as readonly string[]).includes(caminho)) return true
  return PREFIXOS_PERMITIDOS.some((p) => caminho.startsWith(p))
}

/**
 * Os caminhos que a Fábrica nunca mergeia sozinha (`despachante.PROTEGIDOS_FIXOS`, `PROTEGIDOS_NO_MERGE` no
 * gate da etapa): só credencial e o workflow do CI (segredos de deploy), desde 06/12/2026. Os `protegidos` da config do repositório somam a estes.
 */
export const PROTEGIDOS_DA_FABRICA = [
  '.env*',
  '**/.env*',
  '.github/workflows/**',
  '.github/actions/**',
] as const

/** O caminho da config da Fábrica no repositório (`CAMINHO_CONFIG_DO_REPO` no kit). */
export const CONFIG_DA_FABRICA = '.fabrica/config.json'

/**
 * Os `protegidos` da config, como `config_do_repo` no kit: ausente, nenhum extra; fora do formato,
 * `null` (a Fábrica trava a correção, e o Flow não mergeia às cegas).
 */
export function protegidosDaConfig(bruto: string | null): string[] | null {
  if (bruto === null) return []
  let config: unknown
  try {
    config = JSON.parse(bruto)
  } catch {
    return null
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return null
  const protegidos = (config as { protegidos?: unknown }).protegidos ?? []
  if (!Array.isArray(protegidos)) return null
  if (!protegidos.every((g) => typeof g === 'string' && g !== '')) return null
  return protegidos as string[]
}

function globParaRegex(glob: string): string {
  let r = ''
  for (let i = 0; i < glob.length;) {
    if (glob.startsWith('**/', i)) {
      r += '(?:.*/)?'
      i += 3
    } else if (glob.startsWith('**', i)) {
      r += '.*'
      i += 2
    } else if (glob[i] === '*') {
      r += '[^/]*'
      i += 1
    } else if (glob[i] === '?') {
      r += '[^/]'
      i += 1
    } else {
      r += glob[i]!.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')
      i += 1
    }
  }
  return r
}

/**
 * O glob dos `protegidos` como `globs.casa_glob` no kit: `**` casa qualquer sequência, `*` e `?`
 * ficam num segmento; com a barra final, casa o diretório e tudo abaixo dele.
 */
export function casaGlob(caminho: string, glob: string): boolean {
  const regex = globParaRegex(glob)
  return new RegExp(glob.endsWith('/') ? `^${regex}` : `^${regex}$`, 's').test(caminho)
}

/**
 * Os arquivos fora do permitido, sem repetição e na ordem: com a `feature`, os que o orquestrador
 * do plano dela não pode tocar; sem ela (o PR da trava da demanda), os caminhos protegidos da
 * Fábrica e os `protegidos` da `.fabrica/config.json` do branch padrão do repositório.
 */
export function arquivosForaDoPermitido(
  arquivos: readonly string[],
  feature: string | null,
  protegidosDoRepo: readonly string[] = [],
): string[] {
  const plano = feature === null ? null : caminhoDoPlano(feature)
  const fora = (a: string) =>
    feature === null
      ? PROTEGIDOS_DA_FABRICA.some((g) => casaGlob(a, g)) ||
        protegidosDoRepo.some((g) => casaGlob(a, g))
      : !permitido(a, plano)
  const lista: string[] = []
  for (const a of arquivos) if (fora(a) && !lista.includes(a)) lista.push(a)
  return lista
}

export function estadoDoCi(
  checks: 'SUCESSO' | 'FALHA' | 'PENDENTE' | 'SEM_CHECKS',
  status: 'success' | 'pending' | 'failure' | 'error' | null,
): EstadoDoCi {
  if (checks === 'FALHA' || status === 'failure' || status === 'error') return 'vermelho'
  if (checks === 'PENDENTE' || status === 'pending') return 'pendente'
  if (checks === 'SEM_CHECKS' && status === null) return 'ausente'
  return 'verde'
}

export function avaliarMerge(e: {
  repositorio: string
  pr: {
    repositorio: string
    estado: 'ABERTO' | 'FECHADO' | 'MERGEADO'
    head: string
    arquivos: string[]
  }
  ci: EstadoDoCi
  cartao: { head: string; protegidos: readonly string[] }
  /** A feature do plano do item: só o arquivo dele é permitido; `null` no PR da trava. */
  feature: string | null
  /** No PR da trava: os `protegidos` da config do repositório, lidos agora. */
  protegidosDoRepo?: readonly string[]
}): { ok: true; jaMergeado: boolean } | { ok: false; motivo: string; headNovo?: string } {
  const { pr, cartao } = e
  if (pr.repositorio.toLowerCase() !== e.repositorio.toLowerCase()) {
    return { ok: false, motivo: 'O PR é de outro repositório.' }
  }
  if (pr.estado === 'MERGEADO' && pr.head === cartao.head) return { ok: true, jaMergeado: true }
  if (pr.estado !== 'ABERTO') return { ok: false, motivo: 'O PR não está mais aberto.' }
  const curto = pr.head.slice(0, 7)
  if (pr.head !== cartao.head) {
    return {
      ok: false,
      motivo: `O PR mudou desde a conferência (head ${curto}). Confira de novo.`,
      headNovo: pr.head,
    }
  }
  if (e.ci === 'pendente') return { ok: false, motivo: `O CI ainda está rodando no head ${curto}.` }
  if (e.ci === 'vermelho') return { ok: false, motivo: `O CI falhou no head ${curto}.` }
  const naoDitos = arquivosForaDoPermitido(pr.arquivos, e.feature, e.protegidosDoRepo).filter(
    (a) => !cartao.protegidos.includes(a),
  )
  if (naoDitos.length > 0) {
    return {
      ok: false,
      motivo: `O PR mexe em ${naoDitos.slice(0, 5).join(', ')} e o cartão não disse.`,
    }
  }
  return { ok: true, jaMergeado: false }
}
