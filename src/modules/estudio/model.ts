/**
 * Regras puras do Estúdio de Planejamento: a ideia, o escopo do que o parceiro pode ler, a vez do turno de
 * conversa, quando a ideia pode virar demanda e como ela aparece na Central. O service lê, decide aqui e grava.
 */
import { autorizar, PERMISSOES, type Sujeito } from '@/lib/auth/autorizar'
import type { TomDeEstado } from '@/lib/ui/badge-de-estado'
import { podeLer, type EscopoDoLeitor } from '@/modules/conhecimento/escopo'
import {
  lerModeloEscolhido,
  opcoesDeModelo,
  rotuloDoModeloEscolhido,
} from '@/modules/fabrica-operacao/contas'
import type { ContaLigada, Escolha } from '@/modules/fabrica-operacao/roteamento'
import { MAX_FALHAS_SEGUIDAS } from '@/modules/fabrica-operacao/turnos'

export const ORIGENS = ['ideia', 'projeto_novo', 'evolucao', 'reuniao', 'documento'] as const
export const ESTADOS_DA_IDEIA = ['rascunho', 'explorando', 'consolidada', 'arquivada'] as const
export const AUTONOMIAS = ['colaborativo', 'assistido', 'autonomo'] as const
export const APROVACOES_VISUAIS = ['cada_tela', 'conjunto'] as const
export const NIVEIS_DE_EXECUCAO = ['aprovar_desenho', 'vai_sozinho'] as const

export type Origem = (typeof ORIGENS)[number]
export type EstadoDaIdeia = (typeof ESTADOS_DA_IDEIA)[number]
export type Autonomia = (typeof AUTONOMIAS)[number]
export type AprovacaoVisual = (typeof APROVACOES_VISUAIS)[number]
export type NivelDeExecucao = (typeof NIVEIS_DE_EXECUCAO)[number]
export type NomeDaFerramenta =
  | 'conhecimento'
  | 'demandas_parecidas'
  | 'ler_projeto'
  /** Pacote de especificação anexado: lê um arquivo (ou `##`) por caminho; só com pacote ativo na ideia. */
  | 'ler_material'
  | 'diagramas_e_telas'
  /** E17: liga o especialista "Auditoria de segurança"; nunca é do parceiro nem automática. */
  | 'auditoria_seguranca'
export type ModoDaFerramenta = 'auto' | 'manual' | 'nao'

export interface EscopoDaIdeia {
  conversa: true
  clientes: string[]
  projetos: string[]
  /** Itens "da empresa" (sem cliente nem projeto). */
  padroes: boolean
}

/** Turnos seguidos que o parceiro pode dar sem o dono falar, por autonomia. */
export const MAX_SEGUIDOS_SEM_O_DONO: Record<Autonomia, number> = {
  colaborativo: 0,
  assistido: 2,
  autonomo: 6,
}
/** Áudio até este tamanho é transcrito na hora, fora da janela noturna. */
export const DURACAO_DO_AUDIO_CURTO_S = 180
export const TAMANHO_DO_AUDIO_CURTO = 3 * 1024 * 1024

/** Curto (decisão 5): duração conhecida até 3 min e até 3 MiB; o resto espera a janela da noite. */
export const ehAudioCurto = (duracaoSeg: number | null, tamanho: number): boolean =>
  duracaoSeg !== null && duracaoSeg <= DURACAO_DO_AUDIO_CURTO_S && tamanho <= TAMANHO_DO_AUDIO_CURTO

export const ROTULO_DA_ORIGEM: Record<Origem, string> = {
  ideia: 'Ideia',
  projeto_novo: 'Projeto novo',
  evolucao: 'Evolução',
  reuniao: 'Reunião',
  documento: 'Documento',
}

export const ehOrigem = (v: string): v is Origem => (ORIGENS as readonly string[]).includes(v)

export function escopoPadrao(i: {
  clienteId: string | null
  projetoId: string | null
}): EscopoDaIdeia {
  return {
    conversa: true,
    clientes: i.clienteId ? [i.clienteId] : [],
    projetos: i.projetoId ? [i.projetoId] : [],
    padroes: false,
  }
}

/** De onde veio a ideia quando não foi o dono que a contou (nenhum caminho cria ainda; a regra já fica pronta). */
export const ORIGENS_EXTERNAS = ['relato', 'ticket'] as const
export type OrigemExterna = (typeof ORIGENS_EXTERNAS)[number]
export const ehOrigemExterna = (v: string | null): v is OrigemExterna =>
  v !== null && (ORIGENS_EXTERNAS as readonly string[]).includes(v)

/**
 * Pedido de cliente (decisão 12; pergunta 1 resolvida em 01/12): a ideia veio de relato ou ticket, ou o dono a
 * marcou com a chave "Pedido do cliente". Ideia que o dono cria para um projeto de cliente continua dele.
 */
export const ehPedidoDoCliente = (i: {
  marcadaPeloDono: boolean
  origemExterna?: OrigemExterna | null
}): boolean => i.marcadaPeloDono || i.origemExterna != null

// ---------------------------------------------------------------- parceiro

/**
 * O parceiro guardado na ideia (`executor:modelo`) contra as contas ligadas em Contas e cotas (P3, E22): a primeira
 * conta ligada daquele executor com o modelo. Executor sem conta ligada ou modelo fora da lista → null.
 */
export function lerParceiro(valor: string, contas: readonly ContaLigada[]): Escolha | null {
  return lerModeloEscolhido(valor, contas)
}

/** O executor do valor guardado (`codex:gpt-6.2-sol` → `codex`); fora do formato → null. */
export function executorDoParceiro(valor: string): ContaLigada['executor'] | null {
  const executor = valor.slice(0, valor.indexOf(':'))
  return executor === 'claude' || executor === 'codex' || executor === 'agy' ? executor : null
}

/**
 * As contas em que se lê o `executor:modelo` de um turno do Estúdio (parceiro, especialista, crítico) e se a fila de
 * contas da ideia vale para ele. A fila é do executor de `modeloEscolhido` (sem ele, do parceiro); o turno de outro
 * executor ignora a fila. Sem fila, só as contas de assinatura: a chave de API nunca vira a conta prevista (nem uma
 * troca falsa a cada turno quando a ordem dela é menor).
 */
export function contasDoTurno(
  valor: string,
  ideia: { filaDeContas: readonly string[]; modeloEscolhido: string | null; parceiro: string },
  ligadas: readonly ContaLigada[],
): { contas: ContaLigada[]; pelaFila: boolean } {
  const doTurno = executorDoParceiro(valor)
  const pelaFila =
    ideia.filaDeContas.length > 0 &&
    doTurno !== null &&
    doTurno === executorDoParceiro(ideia.modeloEscolhido || ideia.parceiro)
  return {
    contas: pelaFila ? [...ligadas] : ligadas.filter((c) => c.tipo !== 'api'),
    pelaFila,
  }
}

/**
 * O que cada executor faz no Estúdio no P3 (decisão 10 e Pergunta 8): pesquisa na web e navegador só com o Claude
 * (o isolamento da web foi provado só nele); desenhar (escrever `tela.html` ou `saida/`) com o Claude e com o
 * Codex (`workspace-write` sem rede). O Antigravity não desenha: a escrita dele libera shell, mais do que o Claude
 * tem ao desenhar, então o Flow recusa em vez de afrouxar o isolamento.
 */
export function limitesDoExecutor(executor: ContaLigada['executor']): {
  web: boolean
  desenho: boolean
} {
  if (executor === 'claude') return { web: true, desenho: true }
  if (executor === 'codex') return { web: false, desenho: true }
  return { web: false, desenho: false }
}

/** Os cartões do Claude da tela "Como vamos trabalhar" (tela 2 do protótipo). */
const PARCEIROS_CLAUDE: readonly { valor: string; rotulo: string; ajuda: string }[] = [
  {
    valor: 'claude:opus',
    rotulo: 'Claude Code · Opus',
    ajuda: 'Assinatura principal. O mais cuidadoso.',
  },
  {
    valor: 'claude:sonnet',
    rotulo: 'Claude Code · Sonnet',
    ajuda: 'Mais rápido, gasta menos cota.',
  },
]
/** Executor sem conta ligada aparece num cartão só, desligado (como no protótipo). */
const DESLIGADOS: readonly { executor: 'codex' | 'agy'; rotulo: string }[] = [
  { executor: 'codex', rotulo: 'Codex · GPT' },
  { executor: 'agy', rotulo: 'Antigravity · Gemini' },
]
export const PARCEIRO_RECOMENDADO = 'claude:opus'
export const AJUDA_DO_PARCEIRO_DESLIGADO = 'Conta desligada em Contas e cotas.'

const frase = (nota: string | null) =>
  nota ? `${nota.charAt(0).toUpperCase()}${nota.slice(1)}.` : ''

/**
 * Parceiros da tela "Como vamos trabalhar": Opus e Sonnet do Claude e, para Codex e Antigravity, um cartão por
 * modelo das contas ligadas (`opcoesDeModelo`); executor sem conta ligada fica num cartão desligado com o aviso de
 * Contas e cotas. Todo cartão ligado passa em `lerParceiro` com as mesmas contas.
 */
export function parceirosDaTela(ligadas: readonly ContaLigada[]): {
  valor: string
  rotulo: string
  ajuda: string
  ligado: boolean
}[] {
  // o parceiro roda em assinatura: a chave de API só entra pela fila da ideia, nunca como parceiro
  const contas = ligadas.filter((c) => c.tipo !== 'api')
  const claude = PARCEIROS_CLAUDE.map((p) => {
    const ligado = lerParceiro(p.valor, contas) !== null
    return { ...p, ajuda: ligado ? p.ajuda : AJUDA_DO_PARCEIRO_DESLIGADO, ligado }
  })
  const grupos = opcoesDeModelo(contas)
  const outros = DESLIGADOS.flatMap(({ executor, rotulo }) => {
    const grupo = grupos.find((g) => g.executor === executor)
    if (!grupo || grupo.opcoes.length === 0) {
      return [{ valor: executor, rotulo, ajuda: AJUDA_DO_PARCEIRO_DESLIGADO, ligado: false }]
    }
    return grupo.opcoes.map((o) => ({
      valor: o.valor,
      rotulo: `${grupo.rotulo} · ${o.rotulo}`,
      ajuda: frase(o.nota),
      ligado: true,
    }))
  })
  return [...claude, ...outros]
}

/** O banco guarda o enum de `Demanda` (`APROVAR_DESENHO`); a tela e o service usam o minúsculo. */
export const nivelDoBanco = (n: NivelDeExecucao) =>
  n === 'vai_sozinho' ? ('VAI_SOZINHO' as const) : ('APROVAR_DESENHO' as const)
export const nivelDaTela = (v: string): NivelDeExecucao =>
  v === 'VAI_SOZINHO' ? 'vai_sozinho' : 'aprovar_desenho'

/** O escopo guardado (JSON), validado de novo; `conversa` é sempre true. */
export function lerEscopo(v: unknown): EscopoDaIdeia {
  const o =
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const ids = (x: unknown) =>
    Array.isArray(x) ? [...new Set(x.filter((i): i is string => typeof i === 'string'))] : []
  return {
    conversa: true,
    clientes: ids(o.clientes),
    projetos: ids(o.projetos),
    padroes: o.padroes === true,
  }
}

/** "Como vamos trabalhar" só abre para ideia em rascunho ou explorando (as outras dão 404). */
export const configuracaoAberta = (estado: EstadoDaIdeia): boolean =>
  estado === 'rascunho' || estado === 'explorando'

/** "Claude · Opus", "Codex · GPT-6.2 Sol" para a tela; valor desconhecido aparece como veio. */
export function rotuloDoParceiro(valor: string): string {
  return rotuloDoModeloEscolhido(valor) ?? valor
}

// ---------------------------------------------------------------- escopo

export type PedidoDeLeitura =
  | {
      tipo: 'conhecimento'
      ideiaId: string | null
      clienteId: string | null
      projetoId: string | null
      clientesDoProjeto: readonly string[]
    }
  | { tipo: 'demanda'; projetoId: string }
  | { tipo: 'projeto'; projetoId: string }

/**
 * O parceiro só lê o que o dono marcou. Fonte de ideia só serve à própria ideia; item da empresa exige
 * "padrões"; item de projeto vale com o projeto marcado ou com todos os clientes dele marcados; demanda e
 * projeto exigem o projeto marcado (o cliente marcado não basta).
 */
export function escopoPermitido(
  ideia: { id: string; escopo: EscopoDaIdeia },
  pedido: PedidoDeLeitura,
): boolean {
  const { escopo } = ideia
  if (pedido.tipo !== 'conhecimento') return escopo.projetos.includes(pedido.projetoId)
  if (pedido.ideiaId !== null) return pedido.ideiaId === ideia.id
  if (pedido.projetoId !== null) {
    if (escopo.projetos.includes(pedido.projetoId)) return true
    const clientes = new Set(pedido.clientesDoProjeto)
    if (pedido.clienteId !== null) clientes.add(pedido.clienteId)
    return (
      pedido.clientesDoProjeto.length > 0 && [...clientes].every((c) => escopo.clientes.includes(c))
    )
  }
  if (pedido.clienteId !== null) return escopo.clientes.includes(pedido.clienteId)
  return escopo.padroes
}

/**
 * Quem configura a ideia lê tudo o que marcou: `conhecimento.ler` em cada cliente marcado e em cada cliente
 * dos projetos marcados. Projeto sem cliente (o próprio Flow) só para o leitor global, a mesma regra da
 * leitura do conhecimento (`escopoDoSujeito`).
 */
export function podeLerOEscopoMarcado(
  s: Sujeito,
  e: { clientes: readonly string[]; projetos: readonly { clientes: readonly string[] }[] },
): boolean {
  const leitorGlobal = s.papeis.some(
    (p) =>
      p.papel === 'ADMIN' ||
      (p.clienteId === null && PERMISSOES[p.papel].includes('conhecimento.ler')),
  )
  if (e.projetos.some((p) => p.clientes.length === 0) && !leitorGlobal) return false
  const clientes = new Set([...e.clientes, ...e.projetos.flatMap((p) => p.clientes)])
  return [...clientes].every((clienteId) => autorizar(s, 'conhecimento.ler', { clienteId }))
}

/**
 * Quem vê a ideia: a regra de leitura do conhecimento pelo cliente e projeto da ideia, mas ideia sem
 * cliente nem projeto só para o leitor global (pode falar de qualquer cliente).
 */
export function podeVerIdeia(
  ideia: { clienteId: string | null; projetoId: string | null },
  e: EscopoDoLeitor,
): boolean {
  if (e.global) return true
  if (ideia.clienteId === null && ideia.projetoId === null) return false
  return podeLer(ideia, e)
}

// ---------------------------------------------------------------- sessão ao vivo

/** O worker do atendente do Estúdio (sessão ao vivo): só ele usa as rotas `/api/estudio/atendente/*`. */
export const NOME_DO_ATENDENTE = 'oficina-estudio'
/** Sem pedido do atendente há mais que isto, ele está fora do ar e as ideias voltam ao turno da fila. */
export const ATENDENTE_FORA_DEPOIS_MS = 60_000
/** Resposta ao vivo sem evento há mais que isto: a tela diz "sem sinal". */
export const SEM_SINAL_DEPOIS_MS = 120_000

export function atendenteNoAr(ultimoSinalEm: Date | null, agora: Date): boolean {
  return (
    ultimoSinalEm !== null && agora.getTime() - ultimoSinalEm.getTime() <= ATENDENTE_FORA_DEPOIS_MS
  )
}

/** A ideia é do atendente: interruptor ligado, parceiro Claude e atendente no ar. */
export function ideiaNaSessao(
  i: { sessaoAoVivo: boolean; parceiro: string },
  atendenteVivo: boolean,
): boolean {
  return i.sessaoAoVivo && atendenteVivo && executorDoParceiro(i.parceiro) === 'claude'
}

/** Autônomo segue sozinho até esta quantidade de respostas sem o dono escrever. */
export const MAX_RESPOSTAS_SEM_O_DONO = 8
/** Fração do teto de gasto da ideia em que a sessão para de continuar sozinha. */
export const PARA_NO_TETO = 0.9

/**
 * Ao fechar uma resposta, a sessão manda `continue` sozinha? Só em Autônomo, sem pergunta que bloqueia, abaixo de
 * 90 % do teto (sem teto, não conta) e com menos de 8 respostas desde a última mensagem do dono.
 */
export function podeContinuarNaSessao(e: {
  autonomia: Autonomia
  perguntaBloqueia: boolean
  gastoUsd: number
  tetoUsd: number | null
  respostasSemODono: number
}): boolean {
  if (e.autonomia !== 'autonomo' || e.perguntaBloqueia) return false
  if (e.respostasSemODono >= MAX_RESPOSTAS_SEM_O_DONO) return false
  return e.tetoUsd === null || e.gastoUsd < e.tetoUsd * PARA_NO_TETO
}

// ---------------------------------------------------------------- vez do turno

export interface FotoDaIdeia {
  estado: EstadoDaIdeia
  autonomia: Autonomia
  turnoEmCurso: boolean
  donoNaoLido: boolean
  /** Mensagem do dono não lida com áudio curto cuja transcrição ainda está aberta ou em curso. */
  aguardandoTranscricao: boolean
  /**
   * Áudio longo que o último turno leu sem texto ("será transcrito à noite") teve a transcrição pronta
   * depois: o parceiro lê numa nova vez.
   */
  transcricaoChegou: boolean
  perguntaAberta: boolean
  ultimaRespostaPediuContinuar: boolean
  turnosSemODono: number
  ultimoTurno: { falhou: boolean; em: Date; tentarDepoisDe: Date | null } | null
  falhasSeguidas: number
  ultimoAvisoEm: Date | null
  /** A ideia está com o atendente da sessão ao vivo (interruptor ligado, Claude e atendente no ar). */
  naSessao: boolean
}

export type VezDoEstudio =
  { tipo: 'conversar'; motivo: 'mensagem' | 'continuar' } | { tipo: 'avisar_dono'; texto: string }

export const AVISO_DE_FALHAS =
  'Não consegui continuar: o parceiro falhou três vezes seguidas. Escreva aqui para eu tentar de novo.'

export function vezDoTurnoDoEstudio(f: FotoDaIdeia, agora: Date): VezDoEstudio | null {
  // o atendente responde a ideia na sessão ao vivo; o turno da fila fica de reserva
  if (f.estado !== 'explorando' || f.turnoEmCurso || f.naSessao) return null
  const t = f.ultimoTurno
  if (f.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
    // avisa uma vez: já houve aviso depois do último turno
    const marco = t?.em.getTime() ?? 0
    return f.ultimoAvisoEm !== null && f.ultimoAvisoEm.getTime() >= marco
      ? null
      : { tipo: 'avisar_dono', texto: AVISO_DE_FALHAS }
  }
  if (t?.falhou && t.tentarDepoisDe !== null && t.tentarDepoisDe > agora) return null
  if (f.donoNaoLido) {
    return f.aguardandoTranscricao ? null : { tipo: 'conversar', motivo: 'mensagem' }
  }
  // o texto do áudio longo é fala do dono: vale em qualquer autonomia
  if (f.transcricaoChegou) return { tipo: 'conversar', motivo: 'continuar' }
  // pergunta sem resposta: a vez é do dono, em qualquer autonomia
  if (f.perguntaAberta) return null
  if (f.ultimaRespostaPediuContinuar && f.turnosSemODono < MAX_SEGUIDOS_SEM_O_DONO[f.autonomia]) {
    return { tipo: 'conversar', motivo: 'continuar' }
  }
  return null
}

/**
 * A vez do turno `desenhar` (E8a): o pedido de mudança aberto mais antigo da ideia, um turno por ideia por vez,
 * antes do `conversar` da mesma ideia. Falha recente espera o recuo; depois de 3 falhas seguidas o pedido já
 * foi dado por falho (e o dono avisado) quando a terceira chegou.
 */
export function vezDoDesenho(
  f: {
    ideiaExplorando: boolean
    turnoEmCurso: boolean
    pedidoAberto: { id: string; criadoEm: Date } | null
    ultimoTurno: FotoDaIdeia['ultimoTurno']
    falhasSeguidas: number
  },
  agora: Date,
): { tipo: 'desenhar'; pedidoId: string } | null {
  if (!f.ideiaExplorando || f.turnoEmCurso || f.pedidoAberto === null) return null
  if (f.falhasSeguidas >= MAX_FALHAS_SEGUIDAS) return null
  const t = f.ultimoTurno
  if (t?.falhou && t.tentarDepoisDe !== null && t.tentarDepoisDe > agora) return null
  return { tipo: 'desenhar', pedidoId: f.pedidoAberto.id }
}

// ---------------------------------------------------------------- consolidar

/** O último motivo de `podeConsolidar` antes do motor: a folha de consolidar pede o projeto. */
export const MOTIVO_SEM_PROJETO = 'Escolha o projeto onde a demanda vai nascer.'

/**
 * Ideia sem projeto consolida só num projeto de todos os clientes que a conversa leu (`escopo.clientes`):
 * decisões e materiais de um cliente nunca vão para a demanda de outro.
 */
export const projetoServeAoEscopo = (
  escopo: { clientes: readonly string[] },
  clientesDoProjeto: readonly string[],
): boolean => escopo.clientes.every((c) => clientesDoProjeto.includes(c))

export function podeConsolidar(f: {
  estado: EstadoDaIdeia
  turnoEmCurso: boolean
  mensagensDoDono: number
  pendenciasQueBloqueiam: number
  projeto: { motorPadrao: string } | null
}): { ok: true } | { ok: false; motivo: string } {
  const nao = (motivo: string) => ({ ok: false as const, motivo })
  if (f.estado === 'consolidada') return nao('Esta ideia já virou demanda.')
  if (f.estado === 'arquivada') return nao('Esta ideia está arquivada.')
  if (f.turnoEmCurso) return nao('Espere o parceiro terminar a resposta.')
  if (f.mensagensDoDono === 0) return nao('Converse um pouco antes de consolidar.')
  if (f.pendenciasQueBloqueiam > 0) {
    return nao('Responda o que está esperando você antes de consolidar.')
  }
  if (f.projeto === null) return nao(MOTIVO_SEM_PROJETO)
  if (f.projeto.motorPadrao !== 'v2') {
    return nao('Este projeto ainda usa o motor antigo; mude o motor do projeto para consolidar.')
  }
  return { ok: true }
}

// ---------------------------------------------------------------- Central

const DIA_MS = 24 * 60 * 60_000
/** Sem atividade por este tempo, a ideia aparece como "Parada". */
export const PARADA_DEPOIS_DE_MS = 3 * DIA_MS

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

export function resumoDaIdeia(
  i: {
    estado: EstadoDaIdeia
    turnoEmCurso: boolean
    perguntaAberta: boolean
    pendenciasAbertas: number
    decisoesAprovadas: number
    atualizadaEm: Date
  },
  agora: Date,
): { selo: { texto: string; tom: TomDeEstado }; linha: string } {
  const linha =
    i.decisoesAprovadas === 0
      ? 'Só conversa, nada decidido'
      : plural(i.decisoesAprovadas, 'decisão aprovada', 'decisões aprovadas')
  const selo = (texto: string, tom: TomDeEstado) => ({ selo: { texto, tom }, linha })
  if (i.estado === 'consolidada') return selo('Virou demanda', 'sucesso')
  if (i.estado === 'arquivada') return selo('Arquivada', 'neutro')
  if (i.turnoEmCurso) return selo('Parceiro respondendo', 'execucao')
  if (i.perguntaAberta) return selo('Espera você', 'atencao')
  if (i.pendenciasAbertas > 0) {
    return selo(plural(i.pendenciasAbertas, 'pendência', 'pendências'), 'atencao')
  }
  if (agora.getTime() - i.atualizadaEm.getTime() >= PARADA_DEPOIS_DE_MS) {
    return selo('Parada', 'neutro')
  }
  if (i.estado === 'rascunho') return selo('Rascunho', 'neutro')
  return selo('Em conversa', 'informacao')
}

// ---------------------------------------------------------------- conversa

export function esperaDaConversa(
  e: {
    vezDoParceiro: boolean
    turnoEmCurso: boolean
    ocupando: { rotulo: string; desde: Date; previsaoMs: number | null } | null
  },
  agora: Date,
): string | null {
  if (e.turnoEmCurso) return 'O parceiro está pensando…'
  if (!e.vezDoParceiro) return null
  const o = e.ocupando
  if (o === null) return 'Na fila, começa em instantes.'
  if (o.previsaoMs !== null) {
    const falta = o.desde.getTime() + o.previsaoMs - agora.getTime()
    // previsão estourada não fica presa em "~1 min": vale o tempo que já passou
    if (falta > 0) {
      return `Na fila: a Fábrica termina ${o.rotulo} em ~${Math.ceil(falta / 60_000)} min.`
    }
  }
  const ha = Math.max(1, Math.floor((agora.getTime() - o.desde.getTime()) / 60_000))
  return `Na fila: a Fábrica está em ${o.rotulo} há ${ha} min.`
}

// ---------------------------------------------------------------- demanda

export const MAX_DESCRICAO = 4000

/** Descrição da demanda consolidada: o que foi decidido, o que ficou aberto e os materiais. */
export function descricaoDaIdeia(p: {
  decisoes: string[]
  pendencias: string[]
  materiais: string[]
}): string {
  const lista = (itens: string[]) =>
    itens.length === 0 ? '- nenhuma' : itens.map((t) => `- ${t}`).join('\n')
  const partes = [`Decisões aprovadas no Estúdio:\n${lista(p.decisoes)}`]
  if (p.pendencias.length > 0) partes.push(`Ficou em aberto:\n${lista(p.pendencias)}`)
  if (p.materiais.length > 0) partes.push(`Materiais:\n${lista(p.materiais)}`)
  const texto = partes.join('\n\n')
  return texto.length <= MAX_DESCRICAO ? texto : `${texto.slice(0, MAX_DESCRICAO - 1)}…`
}

/**
 * O que a ideia aberta a partir de uma demanda leva na primeira mensagem do dono: título, descrição e, da última
 * revisão do plano, o objetivo e as entregas. Partes vazias ficam de fora.
 */
export function textoDaIdeiaDaDemanda(d: {
  titulo: string
  descricao: string | null
  revisao: { objetivo?: unknown; entregas?: unknown } | null
}): string {
  const partes = [d.titulo.trim()]
  const descricao = d.descricao?.trim() ?? ''
  if (descricao !== '') partes.push(descricao)
  const objetivo = typeof d.revisao?.objetivo === 'string' ? d.revisao.objetivo.trim() : ''
  if (objetivo !== '') partes.push(`Objetivo: ${objetivo}`)
  const entregas = Array.isArray(d.revisao?.entregas)
    ? d.revisao.entregas
        .filter((e): e is string => typeof e === 'string')
        .map((e) => e.trim())
        .filter((e) => e !== '')
    : []
  if (entregas.length > 0) partes.push(`Entregas:\n${entregas.map((e) => `- ${e}`).join('\n')}`)
  return partes.join('\n\n')
}

/** "Levar ao Estúdio" só vale para demanda da Fábrica 2.0 ainda aberta e não entregue. */
export const podeLevarAoEstudio = (d: {
  motor: string
  encerrada: string | null
  entregueEm: Date | null
}): boolean => d.motor === 'v2' && d.encerrada === null && d.entregueEm === null

const ORDEM_DO_AMBIENTE: Record<string, number> = { PROD: 0, QA: 1, DEV: 2 }

/** Host que só existe na rede da oficina ou da máquina: o chip "Abrir site" nunca manda o agente para lá. */
function hostInterno(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.ts.net')) return true
  if (h.startsWith('[')) {
    const v6 = h.slice(1, -1)
    return (
      v6 === '::1' ||
      v6 === '::' ||
      /^f[cd]/.test(v6) ||
      /^fe[89ab]/.test(v6) ||
      v6.startsWith('::ffff:')
    )
  }
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!ip) return !h.includes('.')
  const [a, b] = [Number(ip[1]), Number(ip[2])]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

/**
 * O endereço para o chip "Abrir site" (E17): o do ambiente de produção, depois QA e DEV, só http(s), sem usuário
 * e senha, e só com host público (nada de localhost, rede privada, `.local`, `.internal` ou Tailscale `*.ts.net`).
 */
export function siteParaAbrir(
  ambientes: readonly { tipo: string; url: string | null }[],
): string | null {
  const ordenados = [...ambientes].sort(
    (x, y) => (ORDEM_DO_AMBIENTE[x.tipo] ?? 9) - (ORDEM_DO_AMBIENTE[y.tipo] ?? 9),
  )
  for (const { url } of ordenados) {
    const texto = url?.trim()
    if (!texto || /\s/.test(texto)) continue
    let u: URL
    try {
      u = new URL(texto)
    } catch {
      continue
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue
    if (u.username !== '' || u.password !== '' || hostInterno(u.hostname)) continue
    return texto
  }
  return null
}
