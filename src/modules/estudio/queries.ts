/** Leituras das telas do Estúdio. Exigem `desenvolvimento.ler`. */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { podeLer, type EscopoDoLeitor } from '@/modules/conhecimento/escopo'
import { contasLigadas } from '@/modules/fabrica-operacao/contas-do-banco'
import { desenhosDaIdeia, type DesenhosDaConversa } from './canvas-queries'
import type { FerramentaNaMensagem } from './contrato'
import type { NaoEntrou } from './pacote'
import { FERRAMENTAS_DO_PARCEIRO, modosDasFerramentas } from './ferramentas'
import { AUDIO_A_NOITE, fotografar, textoDoAudio } from './turno'
import { telasParaConsolidar } from './canvas-consolidacao'
import { auditoriaPossivel } from './especialista-service'
import {
  ehPapel,
  modelosDaFolha,
  nomeDoModelo,
  origemNoPainel,
  papeisDaFolha,
  ROTULO_DO_PAPEL,
  rotuloDaFala,
  valorDoModelo,
  type ModeloNaFolha,
  type Papel,
  type PapelNaFolha,
} from './especialistas'
import { achadosDaRevisao, rotuloDaPendenciaNoPlano, type ClasseDoAchado } from './plano-mestre'
import { lerCobertura, resumoDaCobertura } from './cobertura'
import { fontesCitadasNaIdeia, type FonteCitada } from './reunioes-da-ideia'
import type { GastoDaIdeia } from './gasto'
import {
  APROVACOES_VISUAIS,
  AUTONOMIAS,
  ehOrigem,
  esperaDaConversa,
  executorDoParceiro,
  limitesDoExecutor,
  ESTADOS_DA_IDEIA,
  lerEscopo,
  nivelDaTela,
  parceirosDaTela,
  podeConsolidar,
  podeVerIdeia,
  projetoServeAoEscopo,
  resumoDaIdeia,
  ROTULO_DA_ORIGEM,
  rotuloDoParceiro,
  vezDoTurnoDoEstudio,
  type AprovacaoVisual,
  type Autonomia,
  type EscopoDaIdeia,
  type EstadoDaIdeia,
  type ModoDaFerramenta,
  type NivelDeExecucao,
  type NomeDaFerramenta,
  type Origem,
  ehAudioCurto,
  siteParaAbrir,
  atendenteNoAr as sinalNoAr,
  NOME_DO_ATENDENTE,
  SEM_SINAL_DEPOIS_MS,
} from './model'
import { lerPassos, type EstadoDoPasso } from './resposta-ao-vivo'
import type { TomDeEstado } from '@/lib/ui/badge-de-estado'

export interface IdeiaNaCentral {
  id: string
  titulo: string
  origem: string
  estado: EstadoDaIdeia
  projeto: string | null
  demandaTitulo: string | null
  parceiro: string
  resumo: ReturnType<typeof resumoDaIdeia>
  atualizadaEm: Date
}

const MAX_NA_CENTRAL = 30

const estadoDe = (v: string): EstadoDaIdeia =>
  (ESTADOS_DA_IDEIA as readonly string[]).includes(v) ? (v as EstadoDaIdeia) : 'explorando'

/**
 * A regra de `podeVerIdeia` como filtro do Prisma (o SQL conta só o que o leitor vê; quem lê confere de novo com
 * `podeVerIdeia`). Global: sem filtro.
 */
export function ideiasDoLeitor(leitor: EscopoDoLeitor): Prisma.IdeiaWhereInput {
  if (leitor.global) return {}
  return {
    OR: [
      {
        clienteId: { in: leitor.clientes },
        OR: [{ projetoId: null }, { projetoId: { in: leitor.projetos } }],
      },
      { clienteId: null, projetoId: { in: leitor.projetos } },
    ],
  }
}

/** Ideias não arquivadas, a mais recente primeiro (até 30), com o selo e a linha da Central. */
export async function listarIdeias(
  s: Sujeito,
  agora: Date = new Date(),
): Promise<IdeiaNaCentral[]> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  if (!leitor.global && leitor.clientes.length === 0) return []
  // a mesma regra de `podeVerIdeia` no SQL (para o limite de 30 contar só o que o leitor vê)
  const doLeitor = ideiasDoLeitor(leitor)
  const visiveis = await db.ideia.findMany({
    where: { estado: { not: 'arquivada' }, ...doLeitor },
    orderBy: [{ atualizadaEm: 'desc' }, { id: 'asc' }],
    take: MAX_NA_CENTRAL,
    select: {
      id: true,
      titulo: true,
      origem: true,
      estado: true,
      parceiro: true,
      atualizadaEm: true,
      clienteId: true,
      projetoId: true,
      projeto: { select: { nome: true } },
      demandaDeOrigem: { select: { titulo: true } },
      mensagens: {
        orderBy: { seq: 'desc' },
        take: 1,
        select: { autor: true, pergunta: true },
      },
    },
  })
  const ideias = visiveis.filter((i) => podeVerIdeia(i, leitor))
  if (ideias.length === 0) return []
  const ids = ideias.map((i) => i.id)
  const [registros, turnos] = await Promise.all([
    db.registroDaIdeia.groupBy({
      by: ['ideiaId', 'tipo', 'estado'],
      where: {
        ideiaId: { in: ids },
        OR: [
          { tipo: 'pendencia', estado: 'aberta' },
          { tipo: 'decisao', estado: 'aprovada' },
        ],
      },
      _count: { _all: true },
    }),
    db.turnoDePlanejamento.findMany({
      where: { ideiaId: { in: ids }, encerradoEm: null },
      select: { ideiaId: true },
    }),
  ])
  const contar = (ideiaId: string, tipo: string) =>
    registros
      .filter((r) => r.ideiaId === ideiaId && r.tipo === tipo)
      .reduce((n, r) => n + r._count._all, 0)
  const emCurso = new Set(turnos.map((t) => t.ideiaId))

  return ideias.map((i) => {
    const ultima = i.mensagens[0]
    return {
      id: i.id,
      titulo: i.titulo,
      origem: i.origem,
      estado: estadoDe(i.estado),
      projeto: i.projeto?.nome ?? null,
      demandaTitulo: i.demandaDeOrigem?.titulo ?? null,
      parceiro: i.parceiro,
      atualizadaEm: i.atualizadaEm,
      resumo: resumoDaIdeia(
        {
          estado: estadoDe(i.estado),
          turnoEmCurso: emCurso.has(i.id),
          perguntaAberta: ultima?.autor === 'parceiro' && ultima.pergunta !== null,
          pendenciasAbertas: contar(i.id, 'pendencia'),
          decisoesAprovadas: contar(i.id, 'decisao'),
          atualizadaEm: i.atualizadaEm,
        },
        agora,
      ),
    }
  })
}

export interface ConfiguracaoDaTela {
  ideia: {
    id: string
    titulo: string
    origem: string
    estado: EstadoDaIdeia
    clienteId: string | null
    projetoId: string | null
    parceiro: string
    autonomiaDoPlanejamento: Autonomia
    aprovacaoVisual: AprovacaoVisual
    nivelDeExecucao: NivelDeExecucao
    escopo: EscopoDaIdeia
    ferramentas: Record<NomeDaFerramenta, ModoDaFerramenta>
    /** Chave "Pedido do cliente" (decisão 12). */
    pedidoDoCliente: boolean
    /** relato | ticket: a chave fica ligada. */
    origemExterna: string | null
    /** O interruptor "Sessão ao vivo (em teste)". */
    sessaoAoVivo: boolean
  }
  clientes: { id: string; nome: string }[]
  projetos: { id: string; nome: string }[]
  parceiros: { valor: string; rotulo: string; ajuda: string; ligado: boolean }[]
}

/**
 * "Como vamos trabalhar": a ideia (só se o leitor pode vê-la, `podeVerIdeia`; senão `null`, a página dá
 * 404 sem dizer se existe), os clientes e projetos ativos que o leitor lê e os parceiros.
 */
export async function obterConfiguracao(
  s: Sujeito,
  ideiaId: string,
): Promise<ConfiguracaoDaTela | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const i = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      id: true,
      titulo: true,
      origem: true,
      estado: true,
      clienteId: true,
      projetoId: true,
      parceiro: true,
      autonomiaDoPlanejamento: true,
      aprovacaoVisual: true,
      nivelDeExecucao: true,
      escopo: true,
      ferramentas: true,
      pedidoDoCliente: true,
      origemExterna: true,
      sessaoAoVivo: true,
    },
  })
  if (!i || !podeVerIdeia(i, leitor)) return null

  const [clientes, projetos] = await Promise.all([
    db.cliente.findMany({
      where: { arquivadoEm: null },
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true },
    }),
    db.projeto.findMany({
      // evolução de um cliente: o projeto a evoluir e os marcáveis são só os desse cliente
      where: {
        arquivadoEm: null,
        ...(i.origem === 'evolucao' && i.clienteId !== null
          ? { clientes: { some: { clienteId: i.clienteId } } }
          : {}),
      },
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true },
    }),
  ])
  return {
    ideia: {
      ...i,
      estado: estadoDe(i.estado),
      autonomiaDoPlanejamento: (AUTONOMIAS as readonly string[]).includes(i.autonomiaDoPlanejamento)
        ? (i.autonomiaDoPlanejamento as Autonomia)
        : 'assistido',
      aprovacaoVisual: (APROVACOES_VISUAIS as readonly string[]).includes(i.aprovacaoVisual)
        ? (i.aprovacaoVisual as AprovacaoVisual)
        : 'cada_tela',
      nivelDeExecucao: nivelDaTela(i.nivelDeExecucao),
      escopo: lerEscopo(i.escopo),
      ferramentas: modosDasFerramentas(i.ferramentas),
    },
    clientes: clientes.filter((c) => podeLer({ clienteId: c.id, projetoId: null }, leitor)),
    projetos: projetos.filter((p) => podeLer({ clienteId: null, projetoId: p.id }, leitor)),
    parceiros: parceirosDaTela(await contasLigadas()),
  }
}

// ---------------------------------------------------------------- conversa

export interface RegistroNoPainel {
  id: string
  texto: string
  selo: { texto: string; tom: TomDeEstado }
  detalhe: string | null
  /** Decisão proposta: Aprovar/Recusar. */
  decidir: boolean
  /** Pendência aberta: Resolver. */
  resolver: boolean
  /** A reunião ou fonte que a decisão cita (E16): "reunião 12/11 · min 14", com o trecho para ouvir. */
  fonte?: FonteCitada | null
}

/** A linha da cobertura do turno; sem nada a dizer (ou turno antigo), nada aparece. */
function coberturaNaMensagem(v: unknown): Pick<MensagemNaConversa, 'cobertura'> {
  const c = lerCobertura(v)
  const resumo = c ? resumoDaCobertura(c) : null
  return resumo && resumo.texto !== '' ? { cobertura: resumo } : {}
}

export interface MensagemNaConversa {
  id: string
  autor: 'dono' | 'parceiro' | 'sistema' | 'especialista' | 'critico'
  /** Especialista e crítico (E12): o papel e o rótulo da fala ("Especialista em segurança · Claude Sonnet · …"). */
  papel?: Papel | null
  rotulo?: string | null
  texto: string
  quando: Date
  quem: string
  audio: {
    duracaoSeg: number
    estado: 'transcrevendo' | 'transcrito' | 'sem_transcricao'
    /** Longo, grande ou sem duração: a transcrição espera a janela da noite (decisão 5). */
    aNoite: boolean
  } | null
  ferramentas: FerramentaNaMensagem[]
  pergunta: { texto: string; opcoes: string[]; bloqueia: boolean } | null
  /** A pergunta ainda espera o dono (a última, sem resposta depois). */
  aberta: boolean
  /** As fontes citadas no cartão de ferramentas (E16), pela `ref`: "reunião 12/11 · min 14" e o trecho. */
  citacoes?: Record<string, FonteCitada>
  /** Pacote de especificação anexado (zip ou vários arquivos): o que entrou e o que ficou de fora. */
  pacote?: { titulo: string; total: number; caminhos: string[]; naoEntraram: NaoEntrou[] }
  /** O que o agente viu neste turno (pacotes grandes): a linha discreta sob a resposta; `aviso` só quando algo ficou sem cobertura. */
  cobertura?: { texto: string; tom: 'neutro' | 'aviso' }
  /** Crítico da conversa (E15b): os achados, que a tela agrupa em bloqueadores, importantes e sugestões. */
  achados?: { classe: ClasseDoAchado; titulo: string; detalhe: string }[]
  /** Resposta da sessão ao vivo: o que o parceiro fez ("Passos (n)", recolhido). */
  passos?: { rotulo: string; estado: EstadoDoPasso }[]
  /** Resposta da sessão ao vivo: o custo do turno ligado (US$), ao lado do horário. */
  custoUsd?: number | null
}

/** Um pedido de especialista ou do crítico ainda na fila ou respondendo (E12): "… está na fila…" e Cancelar. */
export interface PedidoNaFila {
  id: string
  papel: Papel
  /** "Especialista em segurança", "Crítico". */
  rotulo: string
  /** Só o que está na fila se cancela; o que já começou a responder segue. */
  estado: 'aberto' | 'em_curso'
}

export interface TelaDaConversa {
  ideia: {
    id: string
    titulo: string
    origem: Origem
    origemRotulo: string
    projeto: string | null
    parceiroRotulo: string
    autonomiaRotulo: string
    webLiberada: boolean
    /** O parceiro não é Claude (E22): web e navegador não rodam; a tela diz "Pesquisa só com Claude". */
    pesquisaSoComClaude: boolean
    /** O endereço público do projeto (produção, depois QA e DEV) para o chip "Abrir site" (E17). */
    siteDoProjeto: string | null
    estado: EstadoDaIdeia
  }
  mensagens: MensagemNaConversa[]
  painel: {
    decisoes: RegistroNoPainel[]
    pendencias: RegistroNoPainel[]
    materiais: { id: string; titulo: string; selo: string }[]
    /** "Gasto até agora" (E21); ausente nas telas que não o leem, null sem acesso. */
    custo?: GastoDaIdeia | null
  }
  /** Com a sessão ligada e o atendente no ar, é null: a resposta aparece ao vivo (`aoVivo`). */
  espera: string | null
  /** A sessão ao vivo da ideia (o estado inicial; o SSE manda as mudanças). */
  aoVivo: AoVivoNaTela
  consolidar: ReturnType<typeof podeConsolidar>
  ferramentasManuais: { nome: NomeDaFerramenta; rotulo: string }[]
  /** Modo de "Diagramas e Canvas" (chips Diagrama e Desenhar tela). */
  desenhos: ModoDaFerramenta
  /** As telas do Canvas da ideia (botão Canvas e aba Desenhos); null sem canvas. */
  canvas: DesenhosDaConversa | null
  /** A folha "Chamar especialista" (desenho 9 A) e os pedidos na fila. */
  especialistas: {
    papeis: PapelNaFolha[]
    modelos: ModeloNaFolha[]
    padrao: string | null
    fila: PedidoNaFila[]
  }
}

const MENSAGENS_NA_TELA = 200

// ---------------------------------------------------------------- sessão ao vivo

export interface AoVivoNaTela {
  /** O interruptor da ideia. */
  ligada: boolean
  /** O atendente pediu mensagens há até 60 s (e não está revogado nem pausado). */
  atendenteNoAr: boolean
  resposta: {
    estado: string
    texto: string
    passos: { rotulo: string; estado: EstadoDoPasso }[]
    iniciadaEm: string
    /** O último evento do atendente (ISO): o "há N min" do sem sinal. */
    ultimoEventoEm: string
    /** Nenhum evento há mais de 2 min: a tela mostra "Sem sinal" e o Retomar. */
    semSinal: boolean
  } | null
  /** Sobe a cada evento da resposta em curso; 0 sem resposta. */
  versao: number
}

async function aoVivoDaIdeia(
  ideia: { id: string; sessaoAoVivo: boolean },
  agora: Date,
): Promise<AoVivoNaTela> {
  const [atendente, r] = await Promise.all([
    db.workerDaFabrica.findUnique({
      where: { nome: NOME_DO_ATENDENTE },
      select: { ultimoSinalEm: true, revogadoEm: true, pausado: true },
    }),
    db.respostaAoVivo.findUnique({ where: { ideiaId: ideia.id } }),
  ])
  return {
    ligada: ideia.sessaoAoVivo,
    atendenteNoAr:
      atendente !== null &&
      atendente.revogadoEm === null &&
      !atendente.pausado &&
      sinalNoAr(atendente.ultimoSinalEm, agora),
    resposta:
      r === null
        ? null
        : {
            estado: r.estado,
            texto: r.texto,
            // as refs das leituras ficam no servidor
            passos: lerPassos(r.passos).map((p) => ({ rotulo: p.rotulo, estado: p.estado })),
            iniciadaEm: r.iniciadaEm.toISOString(),
            ultimoEventoEm: r.ultimoEventoEm.toISOString(),
            semSinal: agora.getTime() - r.ultimoEventoEm.getTime() > SEM_SINAL_DEPOIS_MS,
          },
    versao: r?.versao ?? 0,
  }
}

/** A sessão ao vivo de uma ideia que o leitor vê (o SSE da tela); `null` sem acesso ou sem a ideia. */
export async function respostaAoVivoDaIdeia(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<AoVivoNaTela | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, clienteId: true, projetoId: true, sessaoAoVivo: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  return aoVivoDaIdeia(ideia, agora)
}
const ROTULO_DA_AUTONOMIA: Record<Autonomia, string> = {
  colaborativo: 'Colaborativo',
  assistido: 'Assistido',
  autonomo: 'Autônomo',
}
const SELO_DO_MATERIAL: Record<string, string> = {
  audio: 'Áudio',
  documento: 'Documento',
  reuniao: 'Reunião',
  referencia: 'Referência',
  pesquisa: 'Pesquisa',
  diagrama: 'Archify',
}
const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
})

const objeto = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

const MOTIVOS_QUE_NAO_ENTRARAM: readonly string[] = [
  'tipo_nao_aceito',
  'caminho_invalido',
  'grande_demais',
]

/** O `Json` do banco como lista de `NaoEntrou`; o que não tem o formato é descartado. */
function naoEntraramDe(v: unknown): NaoEntrou[] {
  if (!Array.isArray(v)) return []
  return v.filter(
    (x): x is NaoEntrou =>
      typeof x === 'object' &&
      x !== null &&
      typeof (x as NaoEntrou).caminho === 'string' &&
      MOTIVOS_QUE_NAO_ENTRARAM.includes((x as NaoEntrou).motivo),
  )
}

function perguntaDe(v: unknown): MensagemNaConversa['pergunta'] {
  const o = objeto(v)
  if (typeof o.texto !== 'string') return null
  return {
    texto: o.texto,
    opcoes: Array.isArray(o.opcoes)
      ? o.opcoes.filter((x): x is string => typeof x === 'string')
      : [],
    bloqueia: o.bloqueia === true,
  }
}

const ferramentasDe = (v: unknown): FerramentaNaMensagem[] =>
  Array.isArray(v) ? (v as FerramentaNaMensagem[]) : []

/** Mediana da duração das últimas 20 execuções encerradas do papel; null com menos de 3. */
async function previsaoDoPapel(papel: string): Promise<number | null> {
  const feitas = await db.execucaoOperacional.findMany({
    where: { papel, encerradaEm: { not: null } },
    orderBy: { encerradaEm: 'desc' },
    take: 20,
    select: { iniciadaEm: true, encerradaEm: true },
  })
  if (feitas.length < 3) return null
  const d = feitas
    .map((e) => e.encerradaEm!.getTime() - e.iniciadaEm.getTime())
    .sort((a, b) => a - b)
  const meio = Math.floor(d.length / 2)
  return d.length % 2 === 1 ? d[meio]! : Math.round((d[meio - 1]! + d[meio]!) / 2)
}

/** O que a Fábrica está fazendo há mais tempo (para dizer ao dono por que a conversa espera). */
async function ocupando(): Promise<{
  rotulo: string
  desde: Date
  previsaoMs: number | null
} | null> {
  const [execucao, turno] = await Promise.all([
    db.execucaoOperacional.findFirst({
      where: { encerradaEm: null },
      orderBy: { iniciadaEm: 'asc' },
      select: { papel: true, iniciadaEm: true, etapa: { select: { chave: true } } },
    }),
    db.turnoDePlanejamento.findFirst({
      where: { encerradoEm: null, demandaId: { not: null } },
      orderBy: { iniciadoEm: 'asc' },
      select: { iniciadoEm: true, demanda: { select: { titulo: true } } },
    }),
  ])
  if (execucao && (!turno || execucao.iniciadaEm <= turno.iniciadoEm)) {
    return {
      rotulo: execucao.etapa.chave,
      desde: execucao.iniciadaEm,
      previsaoMs: await previsaoDoPapel(execucao.papel),
    }
  }
  if (turno) {
    return {
      rotulo: `planejamento de ${turno.demanda?.titulo ?? 'uma demanda'}`,
      desde: turno.iniciadoEm,
      previsaoMs: null,
    }
  }
  return null
}

/**
 * Conversa + painel de uma ideia. Só se o leitor pode vê-la (`podeVerIdeia`); senão `null`, e a página dá
 * 404 sem dizer se existe.
 */
export async function obterConversa(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<TelaDaConversa | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    include: {
      projeto: {
        select: {
          nome: true,
          motorPadrao: true,
          ambientes: { select: { tipo: true, url: true } },
        },
      },
    },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const estado = estadoDe(ideia.estado)
  const siteDoProjeto = siteParaAbrir(ideia.projeto?.ambientes ?? [])

  const [recentes, registros, materiais, turnos, lida, pedidos] = await Promise.all([
    db.mensagemDaIdeia.findMany({
      where: { ideiaId },
      orderBy: { seq: 'desc' },
      take: MENSAGENS_NA_TELA,
    }),
    db.registroDaIdeia.findMany({ where: { ideiaId }, orderBy: { criadoEm: 'asc' } }),
    db.materialDaIdeia.findMany({ where: { ideiaId }, orderBy: { criadoEm: 'asc' } }),
    db.turnoDePlanejamento.findMany({
      where: { ideiaId, finalidade: { in: ['conversar', 'especialista'] } },
      select: {
        id: true,
        modelo: true,
        conta: true,
        contaPrevista: true,
        resultado: true,
        cobertura: true,
        custoUsd: true,
      },
    }),
    fotografar(db, ideia, agora),
    db.pedidoDeEspecialista.findMany({
      where: { ideiaId, estado: { in: ['aberto', 'em_curso'] } },
      orderBy: { criadoEm: 'asc' },
      select: { id: true, papel: true, estado: true },
    }),
  ])
  const mensagens = recentes.reverse()
  const usuarios = new Map(
    (
      await db.usuario.findMany({
        where: { id: { in: mensagens.map((m) => m.usuarioId).filter((u): u is string => !!u) } },
        select: { id: true, nome: true },
      })
    ).map((u) => [u.id, u.nome]),
  )
  const fontesLidas = await db.fonteDeConhecimento.findMany({
    where: {
      id: {
        in: [...mensagens, ...materiais].map((m) => m.fonteId).filter((f): f is string => !!f),
      },
    },
    select: {
      id: true,
      duracaoSeg: true,
      tipo: true,
      revisoes: {
        orderBy: { numero: 'desc' },
        take: 1,
        select: { tamanho: true, _count: { select: { fragmentos: true } } },
      },
    },
  })
  const fontes = new Map(fontesLidas.map((f) => [f.id, f.duracaoSeg ?? 0]))
  const idsDosPacotes = mensagens.map((m) => m.pacoteId).filter((p): p is string => !!p)
  const pacotesLidos =
    idsDosPacotes.length === 0
      ? []
      : await db.pacoteDaIdeia.findMany({
          where: { ideiaId, id: { in: idsDosPacotes } },
          select: {
            id: true,
            titulo: true,
            naoEntraram: true,
            fontes: { select: { caminho: true }, orderBy: { caminho: 'asc' } },
          },
        })
  const pacotes = new Map(
    pacotesLidos.map((p) => [
      p.id,
      {
        titulo: p.titulo,
        total: p.fontes.length,
        caminhos: p.fontes.map((f) => f.caminho ?? ''),
        naoEntraram: naoEntraramDe(p.naoEntraram),
      },
    ]),
  )
  const aNoite = new Set(
    fontesLidas
      .filter((f) => !ehAudioCurto(f.duracaoSeg, f.revisoes[0]?.tamanho ?? 0))
      .map((f) => f.id),
  )
  const tipoDaFonte = new Map(fontesLidas.map((f) => [f.id, f.tipo]))
  const trechosDaFonte = new Map(
    fontesLidas.map((f) => [f.id, f.revisoes[0]?._count.fragmentos ?? 0]),
  )
  // as fontes citadas (E16): no cartão de ferramentas e nas decisões do painel
  const refsCitadas = [
    ...mensagens.flatMap((m) =>
      ferramentasDe(m.ferramentas).flatMap((f) => f.fontes.map((x) => x.ref)),
    ),
    ...registros.map((r) => objeto(r.origem).ref).filter((r): r is string => typeof r === 'string'),
  ]
  // quem lê a reunião é a leitura do conhecimento (a mesma da rota de áudio)
  const citadas = await fontesCitadasNaIdeia(await escopoDoLeitor(s), ideiaId, refsCitadas)
  // o executor de cada turno vem da conta dele (E22): `gpt-6.2-sol` da `fabrica-codex` é o Codex
  const executorDaConta = new Map(
    (
      await db.contaDeExecucao.findMany({
        where: { chave: { in: turnos.map((t) => t.conta).filter((c): c is string => !!c) } },
        select: { chave: true, executor: true },
      })
    ).map((c) => [c.chave, c.executor]),
  )
  const modeloDoTurno = new Map(
    turnos.map((t) => [t.id, valorDoModelo(t.modelo, executorDaConta.get(t.conta ?? '') ?? null)]),
  )
  const turnoPorId = new Map(turnos.map((t) => [t.id, t]))
  const parceiroRotulo = rotuloDoParceiro(ideia.parceiro)
  const ultimaPergunta = [...mensagens]
    .reverse()
    .find((m) => m.autor === 'parceiro' && perguntaDe(m.pergunta) !== null)
  const respondida =
    ultimaPergunta !== undefined &&
    mensagens.some((m) => m.autor === 'dono' && m.seq > ultimaPergunta.seq)

  const naTela: MensagemNaConversa[] = []
  for (const m of mensagens) {
    const autor =
      m.autor === 'dono' ||
      m.autor === 'parceiro' ||
      m.autor === 'especialista' ||
      m.autor === 'critico'
        ? m.autor
        : 'sistema'
    const papel =
      (autor === 'especialista' || autor === 'critico') && ehPapel(m.papel) ? m.papel : null
    const doTurno = m.turnoId ? turnoPorId.get(m.turnoId) : undefined
    const rotulo =
      papel === null
        ? null
        : rotuloDaFala({
            papel,
            modelo: m.turnoId ? (modeloDoTurno.get(m.turnoId) ?? null) : null,
            contaTrocada:
              doTurno !== undefined &&
              doTurno.contaPrevista !== null &&
              doTurno.contaPrevista !== doTurno.conta,
          })
    let audio: MensagemNaConversa['audio'] = null
    let texto = m.texto
    const ferramentas = autor === 'parceiro' || papel !== null ? ferramentasDe(m.ferramentas) : []
    const citacoes: Record<string, FonteCitada> = {}
    for (const f of ferramentas) {
      for (const x of f.fontes) {
        const c = citadas.get(x.ref)
        if (c) citacoes[x.ref] = c
      }
    }
    if (m.fonteId !== null) {
      const transcrito = texto !== '' ? texto : await textoDoAudio(db, m.fonteId)
      audio = {
        duracaoSeg: fontes.get(m.fonteId) ?? 0,
        aNoite: aNoite.has(m.fonteId),
        estado:
          transcrito === null || (texto === '' && transcrito === AUDIO_A_NOITE)
            ? 'transcrevendo'
            : texto === '' && transcrito === '[áudio sem transcrição]'
              ? 'sem_transcricao'
              : 'transcrito',
      }
      texto = transcrito === null || transcrito === AUDIO_A_NOITE ? '' : transcrito
    }
    const modelo = m.turnoId ? modeloDoTurno.get(m.turnoId) : null
    naTela.push({
      id: m.id,
      autor,
      papel,
      rotulo,
      texto,
      quando: m.criadaEm,
      quem:
        autor === 'dono'
          ? (usuarios.get(m.usuarioId ?? '') ?? 'Você')
          : autor === 'parceiro'
            ? // a sessão ao vivo grava o id do modelo da conta (`claude-opus-5-5`): vale o parceiro da ideia
              doTurno && objeto(doTurno.resultado).via === 'sessao'
              ? parceiroRotulo
              : ((modelo ? nomeDoModelo(modelo) : null) ?? parceiroRotulo)
            : (rotulo ?? 'Estúdio'),
      audio,
      ferramentas,
      ...(Object.keys(citacoes).length > 0 ? { citacoes } : {}),
      ...(m.pacoteId !== null && pacotes.has(m.pacoteId)
        ? { pacote: pacotes.get(m.pacoteId)! }
        : {}),
      pergunta: autor === 'parceiro' ? perguntaDe(m.pergunta) : null,
      aberta: m.id === ultimaPergunta?.id && !respondida,
      ...(autor === 'parceiro' || papel !== null ? coberturaNaMensagem(doTurno?.cobertura) : {}),
      ...(papel === 'critico'
        ? { achados: achadosDoCritico(doTurno ? objeto(doTurno.resultado).achados : undefined) }
        : {}),
      // a resposta da sessão ao vivo: os passos e o custo do turno ligado
      ...(autor === 'parceiro' && m.passos !== null
        ? {
            passos: lerPassos(m.passos).map((p) => ({ rotulo: p.rotulo, estado: p.estado })),
            custoUsd:
              doTurno && objeto(doTurno.resultado).via === 'sessao' && doTurno.custoUsd !== null
                ? Number(doTurno.custoUsd)
                : null,
          }
        : {}),
    })
  }

  const decisoes: RegistroNoPainel[] = registros
    .filter((r) => r.tipo === 'decisao' && (r.estado === 'aprovada' || r.estado === 'proposta'))
    .map((r) => {
      const origem = objeto(r.origem)
      const fonte = typeof origem.ref === 'string' ? (citadas.get(origem.ref) ?? null) : null
      if (r.estado === 'proposta') {
        return {
          id: r.id,
          texto: r.texto,
          selo: { texto: 'Proposta', tom: 'atencao' as const },
          detalhe: origemNoPainel(origem) ?? 'proposta do parceiro',
          decidir: true,
          resolver: false,
          fonte,
        }
      }
      const doCliente = origem.doCliente === true
      return {
        id: r.id,
        texto: r.texto,
        selo: { texto: doCliente ? 'Do cliente' : 'Aprovada', tom: 'sucesso' as const },
        detalhe: doCliente
          ? `conhecimento · ${typeof origem.fonte === 'string' ? origem.fonte : 'item confirmado'}`
          : r.decididoEm
            ? `você · ${HORA.format(r.decididoEm)}`
            : null,
        decidir: false,
        resolver: false,
        fonte,
      }
    })
  // E14b: filhas do plano mestre aprovado que ainda esperam uma pendência ("bloqueia a demanda 4 do plano")
  const filhasQueEsperam = await db.demanda.findMany({
    where: { planoMestre: { ideiaId }, liberadaEm: null, encerrada: null },
    select: { ordemNoPlano: true, aguardaDecisao: true },
  })
  const noPlano = (id: string) =>
    rotuloDaPendenciaNoPlano(
      filhasQueEsperam.filter((f) => f.aguardaDecisao.includes(id)).map((f) => f.ordemNoPlano ?? 0),
    )
  const pendencias: RegistroNoPainel[] = registros
    .filter((r) => r.tipo === 'pendencia' && r.estado === 'aberta')
    .map((r) => {
      const origem = objeto(r.origem)
      // a pergunta do parceiro e o bloqueador do crítico da conversa (E15b) esperam o dono
      const daPergunta = typeof origem.pergunta === 'string' || typeof origem.critico === 'string'
      return {
        id: r.id,
        texto: r.texto,
        selo: daPergunta
          ? { texto: 'Espera você', tom: 'atencao' as const }
          : { texto: 'Aberta', tom: 'neutro' as const },
        detalhe: noPlano(r.id) ?? (r.bloqueia ? 'bloqueia o plano' : null),
        decidir: false,
        resolver: true,
      }
    })

  const vez = vezDoTurnoDoEstudio(lida.foto, agora)
  const vezDoParceiro = vez?.tipo === 'conversar'
  const aoVivo = await aoVivoDaIdeia(ideia, agora)
  const espera =
    aoVivo.ligada && aoVivo.atendenteNoAr
      ? null
      : esperaDaConversa(
          {
            vezDoParceiro,
            turnoEmCurso: lida.foto.turnoEmCurso,
            ocupando: vezDoParceiro && !lida.foto.turnoEmCurso ? await ocupando() : null,
          },
          agora,
        )
  const modos = modosDasFerramentas(ideia.ferramentas)
  const origem: Origem = ehOrigem(ideia.origem) ? ideia.origem : 'ideia'
  return {
    ideia: {
      id: ideia.id,
      titulo: ideia.titulo,
      origem,
      origemRotulo: ROTULO_DA_ORIGEM[origem],
      projeto: ideia.projeto?.nome ?? null,
      parceiroRotulo,
      autonomiaRotulo:
        ROTULO_DA_AUTONOMIA[
          (AUTONOMIAS as readonly string[]).includes(ideia.autonomiaDoPlanejamento)
            ? (ideia.autonomiaDoPlanejamento as Autonomia)
            : 'assistido'
        ],
      webLiberada: ideia.webLiberadaEm !== null,
      pesquisaSoComClaude: !limitesDoExecutor(executorDoParceiro(ideia.parceiro) ?? 'claude').web,
      siteDoProjeto,
      estado,
    },
    mensagens: naTela,
    painel: {
      decisoes,
      pendencias,
      materiais: materiais.map((m) => ({
        id: m.id,
        titulo: m.titulo,
        selo:
          m.fonteId !== null && tipoDaFonte.get(m.fonteId) === 'pdf'
            ? 'PDF ainda não é lido'
            : m.tipo === 'reuniao' && m.fonteId !== null
              ? `${trechosDaFonte.get(m.fonteId) ?? 0} ${(trechosDaFonte.get(m.fonteId) ?? 0) === 1 ? 'trecho' : 'trechos'}`
              : (SELO_DO_MATERIAL[m.tipo] ?? m.tipo),
      })),
    },
    espera,
    aoVivo,
    consolidar: podeConsolidar({
      estado,
      turnoEmCurso: lida.foto.turnoEmCurso,
      mensagensDoDono: mensagens.filter((m) => m.autor === 'dono').length,
      // P2: a pendência que bloqueia não impede pedir o plano; vai para o `aguarda` das demandas (pedirConsolidacao)
      pendenciasQueBloqueiam: 0,
      projeto: ideia.projeto ? { motorPadrao: ideia.projeto.motorPadrao } : null,
    }),
    // só as do parceiro viram chip; a auditoria (especialista, E17) não
    ferramentasManuais: FERRAMENTAS_DO_PARCEIRO.filter(
      (f) => f.naConfiguracao && f.perfis.includes('parceiro') && modos[f.nome] === 'manual',
    ).map((f) => ({ nome: f.nome, rotulo: f.rotulo })),
    desenhos: modos.diagramas_e_telas,
    canvas: await desenhosDaIdeia(ideia.id),
    especialistas: {
      papeis: papeisDaFolha((await auditoriaPossivel(db, ideia)) === 'ok'),
      ...(({ opcoes, padrao }) => ({ modelos: opcoes, padrao }))(
        modelosDaFolha(await contasLigadas()),
      ),
      fila: pedidos.flatMap((p) =>
        ehPapel(p.papel) && (p.estado === 'aberto' || p.estado === 'em_curso')
          ? [{ id: p.id, papel: p.papel, rotulo: ROTULO_DO_PAPEL[p.papel], estado: p.estado }]
          : [],
      ),
    },
  }
}

/** Os achados do crítico da conversa, guardados no resultado do turno (o mesmo contrato do crítico). */
function achadosDoCritico(v: unknown): NonNullable<MensagemNaConversa['achados']> {
  return achadosDaRevisao({ veredito: 'aprovado', achados: Array.isArray(v) ? v : [] }, []).map(
    (a) => ({ classe: a.classe, titulo: a.titulo, detalhe: a.detalhe }),
  )
}

// ---------------------------------------------------------------- consolidar

export interface DadosDaConsolidacao {
  /** A ideia nasceu de uma demanda: consolidar volta para ela, sem pedir projeto, repositório nem tela. */
  demandaId: string | null
  tituloPadrao: string
  /** "Tem tela?" dito no formulário de demanda; `null`: a folha começa em "Sim". */
  temTela: boolean | null
  /** O projeto da ideia; `null`: o dono escolhe na folha. */
  projetoDaIdeia: { id: string; nome: string } | null
  /**
   * Onde a demanda pode nascer, com os repositórios de cada projeto: o da ideia, ou (ideia sem projeto) os
   * projetos ativos do motor novo com repositório, só os do cliente da ideia quando ela tem cliente.
   */
  projetos: { id: string; nome: string; repositorios: { id: string; nome: string }[] }[]
  /**
   * As telas do Canvas para "Telas desta demanda" (E10), na ordem do mapa; `null` sem canvas. `versao` é o
   * número da aprovada que vai à demanda; sem ela, `motivo` diz por que a tela não pode ir.
   */
  telas:
    { id: string; n: number; nome: string; versao: number | null; motivo: string | null }[] | null
}

/** O que a folha "Consolidar plano" precisa. `null` quando o leitor não vê a ideia. */
export async function obterConsolidacao(
  s: Sujeito,
  ideiaId: string,
): Promise<DadosDaConsolidacao | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      titulo: true,
      clienteId: true,
      projetoId: true,
      escopo: true,
      temTela: true,
      demandaId: true,
      projeto: { select: { id: true, nome: true } },
    },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const projetos = await db.projeto.findMany({
    where:
      ideia.projetoId !== null
        ? { id: ideia.projetoId }
        : {
            arquivadoEm: null,
            motorPadrao: 'v2',
            repositorios: { some: {} },
            ...(ideia.clienteId !== null
              ? { clientes: { some: { clienteId: ideia.clienteId } } }
              : {}),
          },
    orderBy: { nome: 'asc' },
    select: {
      id: true,
      nome: true,
      clientes: { select: { clienteId: true } },
      repositorios: { orderBy: { nomeCompleto: 'asc' }, select: { id: true, nomeCompleto: true } },
    },
  })
  const doCanvas = await telasParaConsolidar(db, ideiaId)
  return {
    demandaId: ideia.demandaId,
    tituloPadrao: ideia.titulo,
    temTela: ideia.temTela,
    telas:
      doCanvas?.telas.map((t) => ({
        id: t.id,
        n: t.n,
        nome: t.nome,
        versao: t.resultado.ok ? t.resultado.numero : null,
        motivo: t.resultado.ok ? null : t.resultado.motivo,
      })) ?? null,
    projetoDaIdeia: ideia.projeto,
    projetos: projetos
      .filter((p) => podeLer({ clienteId: null, projetoId: p.id }, leitor))
      // a mesma regra do service: só projeto de todos os clientes que a conversa leu
      .filter(
        (p) =>
          ideia.projetoId !== null ||
          projetoServeAoEscopo(
            lerEscopo(ideia.escopo),
            p.clientes.map((c) => c.clienteId),
          ),
      )
      .map((p) => ({
        id: p.id,
        nome: p.nome,
        repositorios: p.repositorios.map((r) => ({ id: r.id, nome: r.nomeCompleto })),
      })),
  }
}
