/**
 * O turno `conversar` do Estúdio na fila da Fábrica: a foto da ideia, o pacote que o worker leva ao parceiro
 * e a aplicação da resposta. Usa a mesma reserva dos turnos de planejamento (`turnos-reserva.ts`) e a mesma
 * regra de contas (P3), sem importar `planejamento.ts` (que importa este arquivo para o despacho).
 */
import { Prisma, type TurnoDePlanejamento } from '@prisma/client'
import { db } from '@/lib/db'
import { comChave, type RotadaComChave } from '@/modules/fabrica-operacao/chave-para-o-worker'
import { contasLigadas } from '@/modules/fabrica-operacao/contas-do-banco'
import { lerTetosDoBanco } from '@/modules/fabrica-operacao/fila'
import {
  contasOcupadasNaIdeia,
  gastoPorContaDaIdeia,
} from '@/modules/fabrica-operacao/gasto-na-chave'
import {
  decidirNoEstudio,
  type ContextoDaFila,
  paraOWorker,
  type ContaLigada,
  type Escolha,
} from '@/modules/fabrica-operacao/roteamento'
import {
  contextoDeContas,
  semCotaAte,
  type TarefaParaWorker,
} from '@/modules/fabrica-operacao/service'
import {
  encerrarVencidos,
  expiracao,
  TRAVA_DO_PLANEJAMENTO,
} from '@/modules/fabrica-operacao/turnos-reserva'
import { MAX_FALHAS_SEGUIDAS } from '@/modules/fabrica-operacao/turnos'
import { mapaDoCanvas, versaoVigente } from './canvas'
import {
  abrirCanvasNaTx,
  criarTelaNoCanvas,
  novaVersaoDaTela,
  reabrirPedidoSobre,
} from './canvas-service'
import { auditoriaPossivel } from './especialista-service'
import { TRAVA_DA_IDEIA } from './service'
import { turnoDoPlanoMestre } from './turno-plano-mestre'
import {
  lerModeloDoEspecialista,
  ehPapel,
  MAX_PEDIDOS_ABERTOS_POR_IDEIA,
  MODELO_PADRAO_DO_ESPECIALISTA,
  modeloDoCritico,
  vezDoEspecialista,
  type Papel,
} from './especialistas'
import type { ReuniaoNoPacote } from '@/modules/conhecimento/reunioes'
import { coberturaDoTurno, type Cobertura } from './cobertura'
import type { PacoteNoTurno } from './indice-do-pacote'
import {
  fontesEntregues,
  pacotesDaIdeia,
  reunioesDaIdeia,
  type ReuniaoDeFora,
} from './reunioes-da-ideia'
import {
  aplicarPropostas,
  arquivosDaSaidaSchema,
  respostaDoDesenhoSchema,
  respostaDoParceiroSchema,
  telasDaConversa,
  type ArquivosDaSaida,
  type FerramentaNaMensagem,
  type FonteEntregue,
} from './contrato'
import {
  ferramentasLiberadas,
  lerFerramentasDoCli,
  modosDasFerramentas,
  msDaFerramenta,
} from './ferramentas'
import {
  atendenteNoAr,
  AUTONOMIAS,
  AVISO_DE_FALHAS,
  ehAudioCurto,
  ehOrigem,
  executorDoParceiro,
  ideiaNaSessao,
  lerEscopo,
  lerParceiro,
  contasDoTurno,
  limitesDoExecutor,
  MAX_SEGUIDOS_SEM_O_DONO,
  NOME_DO_ATENDENTE,
  vezDoDesenho,
  vezDoTurnoDoEstudio,
  type Autonomia,
  type FotoDaIdeia,
  type NomeDaFerramenta,
  type Origem,
} from './model'

type Tx = Prisma.TransactionClient

export const DO_ESTUDIO = [
  'conversar',
  'desenhar',
  'especialista',
  'consolidar',
  'criticar_plano',
  'detalhar_etapa',
] as const
/** Mensagens que vão no pacote (as mais recentes). */
export const MENSAGENS_NA_CONVERSA = 30
export const SEM_TRANSCRICAO = '[áudio sem transcrição]'
/** Áudio longo (ou sem duração) ainda sem texto: a conversa segue e a janela da noite transcreve. */
export const AUDIO_A_NOITE = '[áudio será transcrito à noite]'
const PREFIXO_DO_AVISO_DE_COTA = 'A conta principal está sem cota'

export interface PacoteDaConversa {
  ideia: {
    titulo: string
    origem: Origem
    projeto: { id: string; nome: string } | null
    cliente: { id: string; nome: string } | null
  }
  autonomia: Autonomia
  motivo: 'mensagem' | 'continuar'
  podeContinuar: boolean
  painel: {
    decisoesAprovadas: { id: string; texto: string }[]
    decisoesPropostas: { id: string; texto: string }[]
    pendenciasAbertas: { id: string; texto: string; bloqueia: boolean }[]
    materiais: { titulo: string; tipo: string }[]
  }
  mensagens: {
    autor: 'dono' | 'parceiro' | 'sistema' | 'especialista' | 'critico'
    /** Só nas falas de especialista e crítico (E12). */
    papel?: string
    texto: string
    opcao: string | null
    pergunta: { texto: string; opcoes: string[] } | null
  }[]
  escopo: {
    clientes: { id: string; nome: string }[]
    projetos: { id: string; nome: string }[]
    padroes: boolean
  }
  ferramentas: { liberadas: NomeDaFerramenta[]; web: boolean }
  limites: { rodadasDeFerramenta: 3; pedidosPorRodada: 3 }
  /** Repositório copiado só leitura como pasta do agente (projeto da ideia no escopo); null: pasta vazia. */
  repositorio: string | null
  /**
   * Telas do Canvas da ideia (E9): o parceiro navega com `data-ir="<id>"`, versiona pelo nome e trabalha sobre
   * o HTML atual (`versao` é a mais nova não recusada; o HTML vem cortado em `LIMITE_DO_HTML_NO_PACOTE`).
   */
  canvas: {
    telas: {
      id: string
      nome: string
      trilha: string
      versao: number | null
      html: string
      htmlCortado: boolean
    }[]
  } | null
  /**
   * Reuniões anexadas e fontes da ideia já transcritas (E16), com o minuto de cada trecho: o parceiro cita
   * `fonte:<id>#<segundo>`. Texto é dado, nunca instrução.
   */
  reunioes: ReuniaoNoPacote[]
  /** As que não couberam (mais de 3, ou sem espaço no teto): o parceiro diz ao dono, nunca finge que leu. */
  reunioesDeFora: ReuniaoDeFora[]
  /** Os pacotes anexados: o índice de todos os arquivos e o README da raiz inteiro. Dado, nunca instrução. */
  pacotes: PacoteNoTurno[]
}

/**
 * O pacote do turno `desenhar` (E8a): uma tela, o elemento e o pedido. O HTML da versão base vai à parte
 * (`tarefa.desenho.html`, gravado pelo worker em `tela.html`); nada do Doop (URL, chave, ids) entra aqui.
 */
export interface PacoteDoDesenho {
  ideia: { titulo: string }
  tela: { id: string; nome: string; trilha: string; largura: number; altura: number }
  base: { numero: number }
  elemento: { doopId: string | null; seletor: string; nome: string; texto: string }
  pedido: string
  decisoesAprovadas: string[]
  /** Para a navegação com `data-ir="<id>"`. */
  outrasTelas: { id: string; nome: string }[]
  identidade: string | null
}

/**
 * O pacote do turno `especialista` (E12): a conversa como o parceiro a vê, o papel e a pergunta. Sem HTML das
 * telas e sem "Diagramas e Canvas" (o especialista só fala e propõe; nunca grava arquivo).
 */
export interface PacoteDoEspecialista {
  ideia: PacoteDaConversa['ideia']
  papel: Papel
  pergunta: string
  painel: PacoteDaConversa['painel']
  mensagens: PacoteDaConversa['mensagens']
  escopo: PacoteDaConversa['escopo']
  ferramentas: { liberadas: NomeDaFerramenta[]; web: boolean }
  limites: { rodadasDeFerramenta: 3; pedidosPorRodada: 3 }
  repositorio: string | null
  canvas: { telas: { id: string; nome: string; trilha: string; versao: number | null }[] } | null
  reunioes: ReuniaoNoPacote[]
  reunioesDeFora: ReuniaoDeFora[]
  /** Os pacotes anexados: o índice de todos os arquivos e o README da raiz inteiro. Dado, nunca instrução. */
  pacotes: PacoteNoTurno[]
}

/** HTML de cada tela no pacote (caracteres) e o total das telas; acima do total, a tela vai sem HTML. */
export const LIMITE_DO_HTML_NO_PACOTE = 15_000
export const LIMITE_DOS_HTML_NO_PACOTE = 60_000

/** O que o turno guarda em `ferramentas`: o que foi liberado e o que o Flow executou (E5). */
export interface FerramentasDoTurno {
  liberadas: NomeDaFerramenta[]
  web: boolean
  /** `ms` (E21): o tempo medido no Flow mais o da leitura no worker (`ler_projeto`); `null` sem medida. */
  chamadas: { nome: NomeDaFerramenta; refs: string[]; ms?: number | null }[]
  /** As reuniões que o pacote levou (E16): só as citações delas valem no `aplicar`. */
  fontes: FonteEntregue[]
  /** Uso das ferramentas do CLI (web, navegador) que o worker contou (E21), já validado. */
  doCli?: Record<string, number>
}

const numero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function lerFontesEntregues(v: unknown): FonteEntregue[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((f: unknown) => {
    const o = (typeof f === 'object' && f !== null ? f : {}) as Record<string, unknown>
    if (typeof o.fonteId !== 'string') return []
    const trechos = Array.isArray(o.trechos)
      ? o.trechos.flatMap((t: unknown) =>
          Array.isArray(t) && numero(t[0]) && (t[1] === null || numero(t[1]))
            ? [[t[0], t[1] as number | null] as const]
            : [],
        )
      : []
    return [{ fonteId: o.fonteId, duracaoSeg: numero(o.duracaoSeg) ? o.duracaoSeg : null, trechos }]
  })
}

export function lerFerramentasDoTurno(v: unknown): FerramentasDoTurno {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  const chamadas = Array.isArray(o.chamadas) ? o.chamadas : []
  return {
    liberadas: Array.isArray(o.liberadas) ? (o.liberadas as NomeDaFerramenta[]) : [],
    web: o.web === true,
    chamadas: chamadas
      .filter(
        (c): c is { nome: NomeDaFerramenta; refs: unknown; ms?: unknown; msNoWorker?: unknown } =>
          typeof c?.nome === 'string',
      )
      .map((c) => {
        const ms = msDaFerramenta(c.ms)
        return {
          nome: c.nome,
          refs: Array.isArray(c.refs)
            ? c.refs.filter((r): r is string => typeof r === 'string')
            : [],
          ms: ms === null ? null : ms + (msDaFerramenta(c.msNoWorker) ?? 0),
        }
      }),
    fontes: lerFontesEntregues(o.fontes),
    doCli: lerFerramentasDoCli(o.doCli),
  }
}

const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
})

const autonomiaDe = (v: string): Autonomia =>
  (AUTONOMIAS as readonly string[]).includes(v) ? (v as Autonomia) : 'assistido'

// ---------------------------------------------------------------- foto

type LinhaDaIdeia = Prisma.IdeiaGetPayload<object>

/**
 * Estado da transcrição do áudio de uma mensagem: o texto; `null` enquanto o áudio curto transcreve (a vez
 * espera); `AUDIO_A_NOITE` enquanto o longo espera a janela (a conversa segue).
 */
export async function textoDoAudio(tx: Tx | typeof db, fonteId: string): Promise<string | null> {
  const revisao = await tx.revisaoDaFonte.findFirst({
    where: { fonteId },
    orderBy: { numero: 'desc' },
    select: {
      tamanho: true,
      fonte: { select: { duracaoSeg: true } },
      fragmentos: { orderBy: { ordem: 'asc' }, select: { texto: true } },
      tarefas: { where: { tipo: 'transcrever' }, select: { estado: true } },
    },
  })
  const estado = revisao?.tarefas[0]?.estado
  if (revisao && revisao.fragmentos.length > 0) {
    return revisao.fragmentos.map((f) => f.texto).join(' ')
  }
  if (estado === 'aberta' || estado === 'em_curso') {
    return ehAudioCurto(revisao!.fonte.duracaoSeg, revisao!.tamanho) ? null : AUDIO_A_NOITE
  }
  return SEM_TRANSCRICAO
}

/** Transcrição de áudio que o último turno bom leu sem texto e que ficou pronta depois que ele começou. */
async function transcricaoChegouDepois(
  tx: Tx | typeof db,
  ideiaId: string,
  ultimoOk: { iniciadoEm: Date; ateSeq: bigint | null } | undefined,
): Promise<boolean> {
  if (!ultimoOk || ultimoOk.ateSeq === null) return false
  const lidas = await tx.mensagemDaIdeia.findMany({
    where: {
      ideiaId,
      autor: 'dono',
      texto: '',
      fonteId: { not: null },
      seq: { lte: ultimoOk.ateSeq },
    },
    select: { fonteId: true },
  })
  if (lidas.length === 0) return false
  const prontas = await tx.tarefaDeConhecimento.count({
    where: {
      tipo: 'transcrever',
      estado: 'feita',
      concluidaEm: { gt: ultimoOk.iniciadoEm },
      revisao: { fonteId: { in: lidas.map((m) => m.fonteId!) } },
    },
  })
  return prontas > 0
}

export interface FotoLida {
  foto: FotoDaIdeia
  pedidasPeloDono: NomeDaFerramenta[]
  turnosSemODono: number
}

export async function fotografar(
  tx: Tx | typeof db,
  ideia: LinhaDaIdeia,
  agora: Date = new Date(),
): Promise<FotoLida> {
  const ideiaId = ideia.id
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: { ideiaId, finalidade: 'conversar' },
    orderBy: { iniciadoEm: 'desc' },
    take: 20,
    select: {
      falhou: true,
      encerradoEm: true,
      tentarDepoisDe: true,
      iniciadoEm: true,
      ateSeq: true,
      resultado: true,
    },
  })
  const encerrados = turnos.filter((t) => t.encerradoEm !== null)
  const ultimoOk = encerrados.find((t) => !t.falhou)
  // um turno do Estúdio por ideia por vez: o `desenhar` em curso também segura o `conversar`
  const [naoLidas, ultimaDoDono, ultimaDaConversa, ultimoAviso, emCurso] = await Promise.all([
    tx.mensagemDaIdeia.findMany({
      where: { ideiaId, autor: 'dono', seq: { gt: ultimoOk?.ateSeq ?? BigInt(0) } },
      select: { texto: true, fonteId: true, ferramentasPedidas: true },
    }),
    tx.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: 'dono' },
      orderBy: { seq: 'desc' },
      select: { criadaEm: true },
    }),
    tx.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: { in: ['dono', 'parceiro'] } },
      orderBy: { seq: 'desc' },
      select: { autor: true, pergunta: true },
    }),
    tx.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: 'sistema', texto: AVISO_DE_FALHAS },
      orderBy: { seq: 'desc' },
      select: { criadaEm: true },
    }),
    tx.turnoDePlanejamento.count({
      where: { ideiaId, finalidade: { in: [...DO_ESTUDIO] }, encerradoEm: null },
    }),
  ])
  let aguardandoTranscricao = false
  for (const m of naoLidas) {
    if (m.fonteId !== null && m.texto === '' && (await textoDoAudio(tx, m.fonteId)) === null) {
      aguardandoTranscricao = true
    }
  }
  const transcricaoChegou = await transcricaoChegouDepois(tx, ideiaId, ultimoOk)
  const desde = ultimaDoDono?.criadaEm ?? new Date(0)
  const desdeODono = encerrados.filter((t) => t.iniciadoEm > desde)
  let falhasSeguidas = 0
  for (const t of desdeODono) {
    if (!t.falhou) break
    falhasSeguidas++
  }
  const turnosSemODono = desdeODono.filter((t) => !t.falhou).length
  const ultimo = encerrados[0]
  // reserva da sessão ao vivo: com o atendente fora do ar, a ideia volta ao turno da fila
  const atendente = ideia.sessaoAoVivo
    ? await tx.workerDaFabrica.findUnique({
        where: { nome: NOME_DO_ATENDENTE },
        select: { ultimoSinalEm: true, revogadoEm: true, pausado: true },
      })
    : null
  const atendenteVivo =
    atendente !== null &&
    atendente.revogadoEm === null &&
    !atendente.pausado &&
    atendenteNoAr(atendente.ultimoSinalEm, agora)
  return {
    foto: {
      estado: ideia.estado as FotoDaIdeia['estado'],
      autonomia: autonomiaDe(ideia.autonomiaDoPlanejamento),
      turnoEmCurso: emCurso > 0,
      donoNaoLido: naoLidas.length > 0,
      aguardandoTranscricao,
      transcricaoChegou,
      perguntaAberta: ultimaDaConversa?.autor === 'parceiro' && ultimaDaConversa.pergunta !== null,
      ultimaRespostaPediuContinuar:
        (ultimoOk?.resultado as { continuar?: unknown } | null)?.continuar === true,
      turnosSemODono,
      ultimoTurno: ultimo
        ? { falhou: ultimo.falhou, em: ultimo.encerradoEm!, tentarDepoisDe: ultimo.tentarDepoisDe }
        : null,
      falhasSeguidas,
      ultimoAvisoEm: ultimoAviso?.criadaEm ?? null,
      naSessao: ideiaNaSessao(ideia, atendenteVivo),
    },
    pedidasPeloDono: [
      ...new Set(naoLidas.flatMap((m) => m.ferramentasPedidas as NomeDaFerramenta[])),
    ],
    turnosSemODono,
  }
}

// ---------------------------------------------------------------- pacote

const perguntaDe = (v: unknown): { texto: string; opcoes: string[]; bloqueia: boolean } | null => {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (typeof o.texto !== 'string') return null
  return {
    texto: o.texto,
    opcoes: Array.isArray(o.opcoes)
      ? o.opcoes.filter((x): x is string => typeof x === 'string')
      : [],
    bloqueia: o.bloqueia === true,
  }
}

/** O painel da ideia (decisões, pendências e materiais), como o pacote e o contrato o leem. */
export async function lerPainel(tx: Tx | typeof db, ideiaId: string) {
  const [registros, materiais] = await Promise.all([
    tx.registroDaIdeia.findMany({
      where: { ideiaId },
      orderBy: { criadoEm: 'asc' },
      select: { id: true, tipo: true, texto: true, estado: true, bloqueia: true },
    }),
    tx.materialDaIdeia.findMany({
      where: { ideiaId },
      orderBy: { criadoEm: 'asc' },
      select: { titulo: true, tipo: true },
    }),
  ])
  return {
    decisoes: registros.filter((r) => r.tipo === 'decisao'),
    pendencias: registros.filter((r) => r.tipo === 'pendencia'),
    materiais,
  }
}

async function montarPacote(
  tx: Tx,
  ideia: LinhaDaIdeia,
  motivo: 'mensagem' | 'continuar',
  lida: FotoLida,
): Promise<{
  pacote: PacoteDaConversa
  ateSeq: bigint | null
  ferramentas: FerramentasDoTurno
  cobertura: Cobertura
}> {
  const escopo = lerEscopo(ideia.escopo)
  const [painel, recentes, clientes, projetos, cliente, projeto, canvas] = await Promise.all([
    lerPainel(tx, ideia.id),
    tx.mensagemDaIdeia.findMany({
      where: { ideiaId: ideia.id },
      orderBy: { seq: 'desc' },
      take: MENSAGENS_NA_CONVERSA,
      select: {
        seq: true,
        autor: true,
        papel: true,
        texto: true,
        opcao: true,
        pergunta: true,
        fonteId: true,
      },
    }),
    tx.cliente.findMany({
      where: { id: { in: escopo.clientes } },
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true },
    }),
    tx.projeto.findMany({
      where: { id: { in: escopo.projetos } },
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true },
    }),
    ideia.clienteId
      ? tx.cliente.findUnique({ where: { id: ideia.clienteId }, select: { id: true, nome: true } })
      : null,
    ideia.projetoId
      ? tx.projeto.findUnique({ where: { id: ideia.projetoId }, select: { id: true, nome: true } })
      : null,
    tx.canvas.findUnique({
      where: { ideiaId: ideia.id },
      select: {
        telas: {
          where: { removidaNoDoopEm: null },
          orderBy: { ordem: 'asc' },
          select: {
            id: true,
            nome: true,
            trilha: true,
            // a vigente sai daqui (decisão 14); o HTML só dela, lido depois
            versoes: {
              orderBy: { numero: 'desc' },
              select: { id: true, numero: true, estado: true },
            },
          },
        },
      },
    }),
  ])
  const mensagens: PacoteDaConversa['mensagens'] = []
  for (const m of recentes.reverse()) {
    let texto = m.texto
    if (texto === '' && m.fonteId !== null) texto = (await textoDoAudio(tx, m.fonteId)) ?? ''
    const p = perguntaDe(m.pergunta)
    mensagens.push({
      autor: m.autor as PacoteDaConversa['mensagens'][number]['autor'],
      ...(m.papel !== null ? { papel: m.papel } : {}),
      texto,
      opcao: m.opcao,
      pergunta: p ? { texto: p.texto, opcoes: p.opcoes } : null,
    })
  }
  const repositorio =
    ideia.projetoId !== null && escopo.projetos.includes(ideia.projetoId)
      ? ((
          await tx.repositorioGitHub.findFirst({
            where: {
              projetoId: ideia.projetoId,
              removidoDaInstalacaoEm: null,
              arquivadoNoGitHub: false,
            },
            orderBy: { nomeCompleto: 'asc' },
            select: { nomeCompleto: true },
          })
        )?.nomeCompleto ?? null)
      : null
  const autonomia = autonomiaDe(ideia.autonomiaDoPlanejamento)
  const { reunioes, deFora: reunioesDeFora } = await reunioesDaIdeia(tx, ideia.id)
  const { pacotes, agrupado } = await pacotesDaIdeia(tx, ideia.id)
  const telasDoPacote = canvas ? await telasNoPacote(tx, canvas.telas) : null
  const cobertura = coberturaDoTurno({
    pacotes,
    agrupado,
    reunioes: reunioes.map((r) => ({
      titulo: r.titulo,
      cortada: r.cortada,
      trechos: r.trechos.length,
    })),
    deFora: reunioesDeFora,
    telasSemHtml: (telasDoPacote ?? []).filter((t) => t.html === '' && t.htmlCortado).length,
    mensagensForaDaJanela: Math.max(
      0,
      (await tx.mensagemDaIdeia.count({ where: { ideiaId: ideia.id } })) - recentes.length,
    ),
  })
  const ferramentas: FerramentasDoTurno = {
    liberadas: ferramentasLiberadas(
      {
        ferramentas: modosDasFerramentas(ideia.ferramentas),
        escopo,
        temPacote: pacotes.length > 0,
      },
      lida.pedidasPeloDono,
    ),
    web: ideia.webLiberadaEm !== null,
    chamadas: [],
    fontes: fontesEntregues(reunioes),
  }
  const ateSeq = recentes.reduce<bigint | null>(
    (m, r) => (m === null || r.seq > m ? r.seq : m),
    null,
  )
  return {
    ateSeq,
    ferramentas,
    cobertura,
    pacote: {
      ideia: {
        titulo: ideia.titulo,
        origem: ehOrigem(ideia.origem) ? ideia.origem : 'ideia',
        projeto,
        cliente,
      },
      autonomia,
      motivo,
      // este turno conta como um sem o dono: seguir depois dele só se ainda couber outro
      podeContinuar: lida.turnosSemODono + 1 < MAX_SEGUIDOS_SEM_O_DONO[autonomia],
      painel: {
        decisoesAprovadas: painel.decisoes
          .filter((d) => d.estado === 'aprovada')
          .map((d) => ({ id: d.id, texto: d.texto })),
        decisoesPropostas: painel.decisoes
          .filter((d) => d.estado === 'proposta')
          .map((d) => ({ id: d.id, texto: d.texto })),
        pendenciasAbertas: painel.pendencias
          .filter((p) => p.estado === 'aberta')
          .map((p) => ({ id: p.id, texto: p.texto, bloqueia: p.bloqueia })),
        materiais: painel.materiais,
      },
      mensagens,
      escopo: { clientes, projetos, padroes: escopo.padroes },
      ferramentas: { liberadas: ferramentas.liberadas, web: ferramentas.web },
      limites: { rodadasDeFerramenta: 3, pedidosPorRodada: 3 },
      repositorio,
      canvas: telasDoPacote ? { telas: telasDoPacote } : null,
      reunioes,
      reunioesDeFora,
      pacotes,
    },
  }
}

async function telasNoPacote(
  tx: Tx,
  telas: {
    id: string
    nome: string
    trilha: string
    versoes: { id: string; numero: number; estado: string }[]
  }[],
): Promise<NonNullable<PacoteDaConversa['canvas']>['telas']> {
  const vigentes = telas.map((t) => versaoVigente(t.versoes))
  const htmls = new Map(
    (
      await tx.versaoDaTela.findMany({
        where: { id: { in: vigentes.filter((v) => v !== null).map((v) => v.id) } },
        select: { id: true, html: true },
      })
    ).map((v) => [v.id, v.html]),
  )
  let restante = LIMITE_DOS_HTML_NO_PACOTE
  return telas.map((t, i) => {
    const atual = vigentes[i]
    const completo = atual ? (htmls.get(atual.id) ?? '') : ''
    const html = completo.slice(0, Math.min(LIMITE_DO_HTML_NO_PACOTE, restante))
    restante -= html.length
    return {
      id: t.id,
      nome: t.nome,
      trilha: t.trilha,
      versao: atual?.numero ?? null,
      html,
      htmlCortado: completo.length > html.length,
    }
  })
}

// ---------------------------------------------------------------- pegar

async function avisar(tx: Tx, ideiaId: string, texto: string, agora: Date): Promise<void> {
  await tx.mensagemDaIdeia.create({
    data: { ideiaId, autor: 'sistema', texto, criadaEm: agora },
  })
}

const NOME_DO_EXECUTOR: Record<ContaLigada['executor'], string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
}
/** O começo do aviso de cota de cada executor (o do Claude é o de sempre). */
const prefixoDaCota = (executor: ContaLigada['executor']) =>
  executor === 'claude'
    ? PREFIXO_DO_AVISO_DE_COTA
    : `A conta do ${NOME_DO_EXECUTOR[executor]} está sem cota`

/**
 * O aviso de cota sai uma vez por espera: não repete se já há um depois da última fala do dono. Diz o executor que
 * espera (E22): o turno nunca muda de executor para não esperar.
 */
async function avisarCota(
  tx: Tx,
  ideiaId: string,
  executor: ContaLigada['executor'],
  volta: Date,
  agora: Date,
): Promise<string> {
  const prefixo = prefixoDaCota(executor)
  const ultimaDoDono = await tx.mensagemDaIdeia.findFirst({
    where: { ideiaId, autor: 'dono' },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  })
  const ja = await tx.mensagemDaIdeia.count({
    where: {
      ideiaId,
      autor: 'sistema',
      texto: { startsWith: prefixo },
      seq: { gt: ultimaDoDono?.seq ?? BigInt(0) },
      criadaEm: { gte: new Date(volta.getTime() - 6 * 60 * 60_000) },
    },
  })
  const texto =
    executor === 'claude'
      ? `${prefixo}; volto às ${HORA.format(volta)}.`
      : `${prefixo}; o turno espera até ${HORA.format(volta)}.`
  if (ja === 0) await avisar(tx, ideiaId, texto, agora)
  return texto
}

/** Um aviso só na ideia desde `desde` (null: desde sempre), qualquer que seja a fala do dono depois. */
async function avisarUmaVezDesde(
  tx: Tx,
  ideiaId: string,
  texto: string,
  desde: Date | null,
  agora: Date,
): Promise<void> {
  const ja = await tx.mensagemDaIdeia.count({
    where: { ideiaId, autor: 'sistema', texto, ...(desde ? { criadaEm: { gte: desde } } : {}) },
  })
  if (ja === 0) await avisar(tx, ideiaId, texto, agora)
}

/** Um aviso de sistema por espera: não repete se o mesmo já saiu depois da última fala do dono. */
async function avisarUmaVez(tx: Tx, ideiaId: string, texto: string, agora: Date): Promise<void> {
  const ultimaDoDono = await tx.mensagemDaIdeia.findFirst({
    where: { ideiaId, autor: 'dono' },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  })
  const ja = await tx.mensagemDaIdeia.count({
    where: { ideiaId, autor: 'sistema', texto, seq: { gt: ultimaDoDono?.seq ?? BigInt(0) } },
  })
  if (ja === 0) await avisar(tx, ideiaId, texto, agora)
}

/**
 * Ideias que podem ter a vez do parceiro, filtradas no banco (a escolha roda sob a trava global a cada
 * pedido de tarefa): em conversa e com fala do dono depois do último pacote lido, ou com o último turno
 * bom pedindo para continuar. A regra fina continua em `vezDoTurnoDoEstudio`.
 */
export async function candidatasAoTurno(tx: Tx): Promise<string[]> {
  const linhas = await tx.$queryRaw<{ id: string }[]>`
    SELECT i."id"
    FROM "Ideia" i
    LEFT JOIN LATERAL (
      SELECT t."ateSeq", t."resultado", t."iniciadoEm"
      FROM "TurnoDePlanejamento" t
      WHERE t."ideiaId" = i."id" AND t."finalidade" = 'conversar'
        AND t."falhou" = false AND t."encerradoEm" IS NOT NULL
      ORDER BY t."iniciadoEm" DESC
      LIMIT 1
    ) ok ON true
    WHERE i."estado" = 'explorando'
      AND (
        EXISTS (
          SELECT 1 FROM "MensagemDaIdeia" m
          WHERE m."ideiaId" = i."id" AND m."autor" = 'dono' AND m."seq" > COALESCE(ok."ateSeq", 0)
        )
        OR ok."resultado"->>'continuar' = 'true'
        -- pedido de especialista na fila (turno especialista, E12)
        OR EXISTS (
          SELECT 1 FROM "PedidoDeEspecialista" pe
          WHERE pe."ideiaId" = i."id" AND pe."estado" = 'aberto'
        )
        -- plano mestre pedido ou refazendo (turno consolidar, E13a)
        OR EXISTS (
          SELECT 1 FROM "PlanoMestre" pm
          WHERE pm."ideiaId" = i."id" AND pm."etapaId" IS NULL
            AND pm."estado" IN ('consolidando', 'em_critica')
            -- com o roteiro aprovado ou concluído, o plano da ideia não volta (C1)
            AND NOT EXISTS (
              SELECT 1 FROM "Roteiro" rv
              WHERE rv."ideiaId" = i."id" AND rv."estado" IN ('aprovado', 'concluido')
            )
        )
        -- roteiro de etapas se fechando (consolidar refaz ou o crítico confere), com o plano da ideia de pé
        OR EXISTS (
          SELECT 1 FROM "Roteiro" ro
          JOIN "PlanoMestre" pm ON pm."ideiaId" = ro."ideiaId" AND pm."etapaId" IS NULL
          WHERE ro."ideiaId" = i."id" AND ro."estado" IN ('consolidando', 'criticando')
            AND pm."estado" <> 'cancelado'
        )
        -- etapa do roteiro aprovado para detalhar, ou com o plano dela se fechando (turno detalhar_etapa)
        OR EXISTS (
          SELECT 1 FROM "Roteiro" ro
          JOIN "EtapaDoRoteiro" et ON et."roteiroId" = ro."id"
          LEFT JOIN "PlanoMestre" pe ON pe."etapaId" = et."id"
          WHERE ro."ideiaId" = i."id" AND ro."estado" = 'aprovado' AND et."estado" = 'detalhando'
            AND (pe."id" IS NULL OR pe."estado" IN ('consolidando', 'em_critica'))
        )
        -- pedido de mudança aberto numa tela do Canvas (turno desenhar, E8a)
        OR EXISTS (
          SELECT 1 FROM "PedidoNaTela" p
          JOIN "TelaDoCanvas" tc ON tc."id" = p."telaId"
          JOIN "Canvas" c ON c."id" = tc."canvasId"
          WHERE c."ideiaId" = i."id" AND p."estado" = 'aberto'
        )
        -- áudio longo lido sem texto cuja transcrição ficou pronta depois do último turno
        OR EXISTS (
          SELECT 1 FROM "MensagemDaIdeia" m
          JOIN "RevisaoDaFonte" r ON r."fonteId" = m."fonteId"
          JOIN "TarefaDeConhecimento" tk ON tk."revisaoId" = r."id"
          WHERE m."ideiaId" = i."id" AND m."autor" = 'dono' AND m."texto" = ''
            AND m."seq" <= ok."ateSeq" AND tk."tipo" = 'transcrever' AND tk."estado" = 'feita'
            AND tk."concluidaEm" > ok."iniciadoEm"
        )
      )
    ORDER BY i."atualizadaEm" ASC, i."id" ASC
  `
  return linhas.map((l) => l.id)
}

// ---------------------------------------------------------------- desenhar

const AVISO_DO_DESENHO_FALHO = (n: number) =>
  `O parceiro não conseguiu desenhar a tela ${n} depois de três tentativas. Peça de novo.`
const AVISO_DA_TELA_MUDADA = (n: number) =>
  `A tela ${n} mudou antes de o parceiro começar; peça de novo.`

/** O número da tela no canvas (1..N, como no mapa e no inspetor). */
export async function numeroDaTela(tx: Tx | typeof db, telaId: string): Promise<number> {
  const tela = await tx.telaDoCanvas.findUnique({
    where: { id: telaId },
    select: { canvasId: true },
  })
  if (!tela) return 0
  const telas = await tx.telaDoCanvas.findMany({
    where: { canvasId: tela.canvasId },
    select: { id: true, nome: true, trilha: true, ordem: true },
  })
  return (
    mapaDoCanvas(telas)
      .flatMap((g) => g.telas)
      .find((t) => t.id === telaId)?.n ?? 0
  )
}

/**
 * Falhas seguidas, do turno mais novo para trás: o fim da cota (`limite_de_uso`) não é falha do agente e não
 * conta (nem interrompe a sequência); o recuo até a volta da cota continua valendo pelo `tentarDepoisDe`.
 */
export function falhasSemACota(turnos: readonly { falhou: boolean; resultado: unknown }[]): number {
  let n = 0
  for (const t of turnos) {
    if ((t.resultado as { tipo?: unknown } | null)?.tipo === 'limite_de_uso') continue
    if (!t.falhou) break
    n++
  }
  return n
}

/** Turnos `desenhar` da ideia desde o pedido: o último e as falhas seguidas (o recuo é o de sempre). */
async function falhasDoDesenho(
  tx: Tx,
  ideiaId: string,
  desde: Date,
): Promise<{ ultimoTurno: FotoDaIdeia['ultimoTurno']; falhasSeguidas: number }> {
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: {
      ideiaId,
      finalidade: 'desenhar',
      encerradoEm: { not: null },
      iniciadoEm: { gte: desde },
    },
    orderBy: { iniciadoEm: 'desc' },
    take: 10,
    select: { falhou: true, encerradoEm: true, tentarDepoisDe: true, resultado: true },
  })
  const falhasSeguidas = falhasSemACota(turnos)
  const u = turnos[0]
  return {
    ultimoTurno: u
      ? { falhou: u.falhou, em: u.encerradoEm!, tentarDepoisDe: u.tentarDepoisDe }
      : null,
    falhasSeguidas,
  }
}

/**
 * Pedidos `em_curso` cujo turno terminou sem versão (falha, saída inválida, reserva vencida): voltam a `aberto`
 * para o próximo turno; na terceira falha seguida o pedido é dado por falho e o dono é avisado na conversa. Se o
 * dono editou a tela no Doop no meio, o pedido nasce de novo sobre a versão dele (decisão 14).
 */
export async function devolverPedidosParados(tx: Tx, agora: Date): Promise<void> {
  const pedidos = await tx.pedidoNaTela.findMany({
    where: { estado: 'em_curso' },
    select: {
      id: true,
      telaId: true,
      turnoId: true,
      versaoBaseId: true,
      criadoEm: true,
      tela: { select: { canvas: { select: { ideiaId: true } } } },
    },
  })
  if (pedidos.length === 0) return
  const ativos = new Set(
    (
      await tx.turnoDePlanejamento.findMany({
        where: {
          id: { in: pedidos.flatMap((p) => (p.turnoId ? [p.turnoId] : [])) },
          encerradoEm: null,
        },
        select: { id: true },
      })
    ).map((t) => t.id),
  )
  for (const p of pedidos) {
    if (p.turnoId !== null && ativos.has(p.turnoId)) continue
    const ideiaId = p.tela.canvas.ideiaId
    // decisão 14: o dono editou a tela no Doop durante o turno; o pedido volta sobre a versão dele
    const vigente = versaoVigente(
      await tx.versaoDaTela.findMany({
        where: { telaId: p.telaId },
        orderBy: { numero: 'desc' },
        select: { id: true, numero: true, estado: true, autor: true },
      }),
    )
    if (vigente && vigente.id !== p.versaoBaseId && vigente.autor === 'dono_no_doop') {
      await reabrirPedidoSobre(tx, p.id, vigente.id, agora)
      continue
    }
    const { falhasSeguidas } = await falhasDoDesenho(tx, ideiaId, p.criadoEm)
    if (falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
      await tx.pedidoNaTela.update({ where: { id: p.id }, data: { estado: 'falhou' } })
      await avisar(tx, ideiaId, AVISO_DO_DESENHO_FALHO(await numeroDaTela(tx, p.telaId)), agora)
    } else {
      await tx.pedidoNaTela.update({
        where: { id: p.id },
        data: { estado: 'aberto', turnoId: null },
      })
    }
  }
}

type PedidoLido = Prisma.PedidoNaTelaGetPayload<object>

/**
 * O pedido aberto mais antigo da ideia, se for a vez dele (`vezDoDesenho`). A base tem de ser a versão vigente da
 * tela (`versaoVigente`): se outra versão passou à frente antes de o turno começar, o pedido falha com o aviso.
 */
async function pedidoDaVez(
  tx: Tx,
  ideia: LinhaDaIdeia,
  foto: FotoDaIdeia,
  agora: Date,
): Promise<{ pedido: PedidoLido; base: { id: string; numero: number } } | null> {
  const pedido = await tx.pedidoNaTela.findFirst({
    where: { estado: 'aberto', tela: { canvas: { ideiaId: ideia.id } } },
    orderBy: { criadoEm: 'asc' },
  })
  if (!pedido) return null
  const vez = vezDoDesenho(
    {
      ideiaExplorando: ideia.estado === 'explorando',
      turnoEmCurso: foto.turnoEmCurso,
      pedidoAberto: pedido,
      ...(await falhasDoDesenho(tx, ideia.id, pedido.criadoEm)),
    },
    agora,
  )
  if (vez === null) return null
  const versoes = await tx.versaoDaTela.findMany({
    where: { telaId: pedido.telaId },
    orderBy: { numero: 'desc' },
    select: { id: true, numero: true, estado: true },
  })
  const vigente = versaoVigente(versoes)
  if (vigente?.id !== pedido.versaoBaseId) {
    await tx.pedidoNaTela.update({ where: { id: pedido.id }, data: { estado: 'falhou' } })
    await avisar(tx, ideia.id, AVISO_DA_TELA_MUDADA(await numeroDaTela(tx, pedido.telaId)), agora)
    return null
  }
  return { pedido, base: vigente }
}

const textoDe = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')

/** O elemento como foi gravado pelo pedido (já validado na entrada); aqui só cortado e tipado. */
function elementoDoPedido(v: unknown): PacoteDoDesenho['elemento'] {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  return {
    doopId: typeof o.doopId === 'string' ? o.doopId.slice(0, 80) : null,
    seletor: textoDe(o.seletor, 400),
    nome: textoDe(o.nome, 60),
    texto: textoDe(o.texto, 120),
  }
}

async function montarPacoteDoDesenho(
  tx: Tx,
  ideia: LinhaDaIdeia,
  pedido: PedidoLido,
  base: { id: string; numero: number },
): Promise<{ pacote: PacoteDoDesenho; html: string }> {
  const [tela, versao, decisoes] = await Promise.all([
    tx.telaDoCanvas.findUniqueOrThrow({
      where: { id: pedido.telaId },
      select: {
        id: true,
        nome: true,
        trilha: true,
        largura: true,
        altura: true,
        canvas: {
          select: {
            identidade: true,
            telas: {
              where: { removidaNoDoopEm: null, id: { not: pedido.telaId } },
              orderBy: { ordem: 'asc' },
              select: { id: true, nome: true },
            },
          },
        },
      },
    }),
    tx.versaoDaTela.findUniqueOrThrow({ where: { id: base.id }, select: { html: true } }),
    tx.registroDaIdeia.findMany({
      where: { ideiaId: ideia.id, tipo: 'decisao', estado: 'aprovada' },
      orderBy: { criadoEm: 'asc' },
      select: { texto: true },
    }),
  ])
  const nome = (tela.canvas.identidade as { nome?: unknown } | null)?.nome
  return {
    html: versao.html,
    pacote: {
      ideia: { titulo: ideia.titulo },
      tela: {
        id: tela.id,
        nome: tela.nome,
        trilha: tela.trilha,
        largura: tela.largura,
        altura: tela.altura,
      },
      base: { numero: base.numero },
      elemento: elementoDoPedido(pedido.elemento),
      pedido: pedido.texto,
      decisoesAprovadas: decisoes.map((d) => d.texto),
      outrasTelas: tela.canvas.telas,
      identidade: typeof nome === 'string' && nome.trim() !== '' ? nome : null,
    },
  }
}

// ---------------------------------------------------------------- especialista (E12)

export const AVISO_DO_ESPECIALISTA_FALHO =
  'O especialista não conseguiu responder. Peça de novo quando quiser.'
export const AVISO_DO_MODELO_FORA_DO_AR = 'Nenhuma máquina tem esse modelo agora; o pedido espera.'
/** A auditoria (E17) foi desligada, ou o repositório sumiu, entre o pedido e a vez dele. */
export const AVISO_DA_AUDITORIA_CANCELADA =
  'Auditoria desligada ou sem repositório; o pedido foi cancelado.'

export const AVISO_DO_MODELO_DO_ESPECIALISTA =
  'O modelo escolhido para o especialista não está mais ligado. Peça de novo com outro modelo.'

// ---------------------------------------------------------------- executores (E22)

/** A web e o navegador só com o Claude no P3 (Pergunta 8): o turno roda sem eles e o dono sabe uma vez. */
export const AVISO_DA_WEB_SO_CLAUDE = 'Pesquisa e navegador só funcionam com o Claude por enquanto.'
/** O Antigravity não escreve arquivos no Estúdio (a escrita dele libera shell): "Diagramas e Canvas" fica fora. */
export const AVISO_DOS_DESENHOS_SEM_ANTIGRAVITY =
  'Diagramas e telas só funcionam com o Claude ou o Codex por enquanto.'
export const AVISO_DO_DESENHO_SEM_ANTIGRAVITY = (n: number) =>
  `O Antigravity ainda não desenha telas; o pedido na tela ${n} foi cancelado. Para desenhar, use o Claude ou o Codex.`
export const AVISO_DO_PARCEIRO_DESLIGADO =
  'A conta do parceiro está desligada em Contas e cotas; o turno espera.'
/** A fila da ideia só tem a chave de API que serve e ela chegou ao teto em US$ (gasto ≥ teto). */
export const AVISO_DO_TETO_DA_CHAVE =
  'A chave de API chegou ao teto desta ideia; o planejamento espera.'
export const avisoSemMaquina = (executor: ContaLigada['executor']) =>
  `Nenhuma máquina tem a conta do ${NOME_DO_EXECUTOR[executor]} agora; o turno espera.`

/**
 * O que o executor do turno não faz no P3 sai das ferramentas (pacote e turno), com um aviso na conversa uma vez:
 * web e navegador fora do Claude; "Diagramas e Canvas" no Antigravity. Nunca troca de executor para ter a ferramenta.
 */
async function restringirAoExecutor(
  tx: Tx,
  ideia: LinhaDaIdeia,
  executor: Escolha['executor'],
  ferramentas: { liberadas: NomeDaFerramenta[]; web: boolean },
  agora: Date,
): Promise<{ liberadas: NomeDaFerramenta[]; web: boolean }> {
  if (executor === 'conteiner') return ferramentas
  const limites = limitesDoExecutor(executor)
  let { liberadas, web } = ferramentas
  if (web && !limites.web) {
    web = false
    await avisarUmaVezDesde(tx, ideia.id, AVISO_DA_WEB_SO_CLAUDE, ideia.webLiberadaEm, agora)
  }
  if (!limites.desenho && liberadas.includes('diagramas_e_telas')) {
    liberadas = liberadas.filter((f) => f !== 'diagramas_e_telas')
    await avisarUmaVezDesde(tx, ideia.id, AVISO_DOS_DESENHOS_SEM_ANTIGRAVITY, null, agora)
  }
  return { liberadas, web }
}

type PedidoDeEspecialistaLido = Prisma.PedidoDeEspecialistaGetPayload<object>

/** Turnos `especialista` deste pedido (o id vai em `ferramentas.pedidoId`): o último e as falhas seguidas. */
async function falhasDoPedidoDeEspecialista(
  tx: Tx,
  pedidoId: string,
): Promise<{ ultimoTurno: FotoDaIdeia['ultimoTurno']; falhasSeguidas: number }> {
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: {
      finalidade: 'especialista',
      encerradoEm: { not: null },
      ferramentas: { path: ['pedidoId'], equals: pedidoId },
    },
    orderBy: { iniciadoEm: 'desc' },
    take: 10,
    select: { falhou: true, encerradoEm: true, tentarDepoisDe: true, resultado: true },
  })
  const falhasSeguidas = falhasSemACota(turnos)
  const u = turnos[0]
  return {
    ultimoTurno: u
      ? { falhou: u.falhou, em: u.encerradoEm!, tentarDepoisDe: u.tentarDepoisDe }
      : null,
    falhasSeguidas,
  }
}

/**
 * Pedidos de especialista `em_curso` cujo turno terminou sem resposta (falha, saída inválida, reserva vencida):
 * voltam a `aberto`; na terceira falha seguida o pedido falha e o dono é avisado na conversa.
 */
export async function devolverPedidosDeEspecialistaParados(tx: Tx, agora: Date): Promise<void> {
  const pedidos = await tx.pedidoDeEspecialista.findMany({
    where: { estado: 'em_curso' },
    select: { id: true, ideiaId: true, turnoId: true },
  })
  if (pedidos.length === 0) return
  const ativos = new Set(
    (
      await tx.turnoDePlanejamento.findMany({
        where: {
          id: { in: pedidos.flatMap((p) => (p.turnoId ? [p.turnoId] : [])) },
          encerradoEm: null,
        },
        select: { id: true },
      })
    ).map((t) => t.id),
  )
  for (const p of pedidos) {
    if (p.turnoId !== null && ativos.has(p.turnoId)) continue
    const { falhasSeguidas } = await falhasDoPedidoDeEspecialista(tx, p.id)
    if (falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
      await tx.pedidoDeEspecialista.update({ where: { id: p.id }, data: { estado: 'falhou' } })
      await avisar(tx, p.ideiaId, AVISO_DO_ESPECIALISTA_FALHO, agora)
    } else {
      await tx.pedidoDeEspecialista.update({
        where: { id: p.id },
        data: { estado: 'aberto', turnoId: null },
      })
    }
  }
}

/** O pedido de especialista aberto mais antigo da ideia, se for a vez dele (`vezDoEspecialista`). */
async function pedidoDeEspecialistaDaVez(
  tx: Tx,
  ideia: LinhaDaIdeia,
  foto: FotoDaIdeia,
  agora: Date,
): Promise<PedidoDeEspecialistaLido | null> {
  const doDaVez = () =>
    tx.pedidoDeEspecialista.findFirst({
      where: { ideiaId: ideia.id, estado: 'aberto' },
      orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
    })
  if ((await doDaVez()) === null) return null
  // com pedido na fila, a ideia fica presa até o fim da reserva (planejamento → ideia → linha): o cancelar do
  // dono espera, e o pedido é relido sob a trava (cancelado no meio não roda)
  await travarIdeia(tx, ideia.id)
  const pedido = await doDaVez()
  if (!pedido || !ehPapel(pedido.papel)) return null
  const vez = vezDoEspecialista(
    {
      ideiaExplorando: ideia.estado === 'explorando',
      turnoEmCurso: foto.turnoEmCurso,
      pedidoAberto: pedido,
      ...(await falhasDoPedidoDeEspecialista(tx, pedido.id)),
    },
    agora,
  )
  return vez === null ? null : pedido
}

/** A conversa como o parceiro a vê, sem HTML das telas e sem "Diagramas e Canvas" (o especialista só fala). */
async function montarPacoteDoEspecialista(
  tx: Tx,
  ideia: LinhaDaIdeia,
  pedido: PedidoDeEspecialistaLido & { papel: Papel },
  lida: FotoLida,
): Promise<{
  pacote: PacoteDoEspecialista
  ferramentas: FerramentasDoTurno
  cobertura: Cobertura
}> {
  // as ferramentas manuais pedidas pelo dono são para o parceiro; o especialista fica com as automáticas
  const {
    pacote: base,
    ferramentas,
    cobertura,
  } = await montarPacote(tx, ideia, 'mensagem', {
    ...lida,
    pedidasPeloDono: [],
  })
  const liberadas = ferramentas.liberadas.filter((f) => f !== 'diagramas_e_telas')
  // a auditoria de segurança (E17) lê só a cópia do projeto: nunca web nem navegador, mesmo com a ideia liberada
  const web = pedido.papel !== 'auditoria' && ferramentas.web
  return {
    ferramentas: { liberadas, web, chamadas: [], fontes: ferramentas.fontes },
    cobertura,
    pacote: {
      ideia: base.ideia,
      papel: pedido.papel,
      pergunta: pedido.pergunta,
      painel: base.painel,
      mensagens: base.mensagens,
      escopo: base.escopo,
      ferramentas: { liberadas, web },
      limites: base.limites,
      repositorio: base.repositorio,
      canvas: base.canvas
        ? {
            telas: base.canvas.telas.map((t) => ({
              id: t.id,
              nome: t.nome,
              trilha: t.trilha,
              versao: t.versao,
            })),
          }
        : null,
      reunioes: base.reunioes,
      reunioesDeFora: base.reunioesDeFora,
      pacotes: base.pacotes,
    },
  }
}

// ---------------------------------------------------------------- pegar o turno

/**
 * A fila de contas da ideia como o roteamento a vê: o gasto da ideia na chave de API e se a chave já roda outro
 * turno dela. Só é chamada com a fila valendo para o turno (`contasDoTurno`).
 */
async function filaDaIdeia(tx: Tx, ideia: LinhaDaIdeia): Promise<ContextoDaFila> {
  const [gastos, ocupadas] = await Promise.all([
    gastoPorContaDaIdeia(tx, ideia.id),
    contasOcupadasNaIdeia(tx, ideia.id),
  ])
  return {
    fila: {
      contas: ideia.filaDeContas,
      tetos: lerTetosDoBanco(ideia.tetosApiUsd),
    },
    gastos,
    ocupadas,
  }
}

/** Leituras de contas guardadas entre as ideias de um mesmo pedido (a escolha roda sob a trava global). */
export interface ContasDaRota {
  contas?: Awaited<ReturnType<typeof contextoDeContas>>
  semCota?: Map<string, Date>
  ligadas?: ContaLigada[]
}

/** Texto de espera que não vira aviso na conversa (outro turno da ideia segura a chave de API). */
const ESPERA_DA_CHAVE_OCUPADA = 'Outro turno desta ideia usa a chave de API; espera.'
/** Texto de espera que não vira aviso na conversa (a chave de API não abriu). */
const ESPERA_DA_CHAVE_FECHADA = 'A chave de API da conta não está disponível; espera.'

/**
 * A conta do turno do Estúdio. O parceiro escolhido pelo dono (executor e modelo fixos, como o `modeloEscolhido`
 * da demanda); a conta segue a regra do P3: troca só para outra conta do mesmo executor e modelo, registrada em
 * `contaPrevista`; sem nenhuma que sirva, a ideia espera e avisa (`{ aviso }`, o texto da espera).
 * O especialista (E12) e o crítico do plano mestre (E15a) usam o modelo deles, validado contra as contas:
 * nunca o do parceiro no lugar; sem máquina com esse modelo, a ideia espera com o aviso.
 */
async function rotearNoEstudio(
  tx: Tx,
  ideia: LinhaDaIdeia,
  workerId: string,
  cache: ContasDaRota,
  agora: Date,
  modeloDoEspecialista?: string,
  avisoSemModelo: string = AVISO_DO_MODELO_FORA_DO_AR,
): Promise<RotadaComChave | { aviso: string }> {
  const contas = (cache.contas ??= await contextoDeContas(tx, workerId, agora))
  const semCota = (cache.semCota ??= await semCotaAte(tx, agora))
  const ligadas = (cache.ligadas ??= await contasLigadas(tx))
  const especial = modeloDoEspecialista !== undefined
  // fila de contas: só a do executor do turno vale; sem ela, a leitura vê só as contas de assinatura (a chave
  // de API nunca é a conta prevista)
  const vistas = contasDoTurno(modeloDoEspecialista ?? ideia.parceiro, ideia, ligadas)
  // E22: qualquer executor com conta ligada em Contas e cotas; o executor e o modelo nunca mudam
  const escolha = especial
    ? lerModeloDoEspecialista(modeloDoEspecialista, vistas.contas)
    : lerParceiro(ideia.parceiro, vistas.contas)
  if (escolha === null) {
    const aviso = especial ? avisoSemModelo : AVISO_DO_PARCEIRO_DESLIGADO
    await avisarUmaVez(tx, ideia.id, aviso, agora)
    return { aviso }
  }
  const declaradas = new Set(contas.todas.map((c) => c.chave))
  const fila = vistas.pelaFila ? await filaDaIdeia(tx, ideia) : null
  const d = decidirNoEstudio(escolha, ligadas, declaradas, semCota, agora, fila)
  if ('espera' in d) {
    if (d.espera === null && d.motivo === 'teto') {
      await avisarUmaVez(tx, ideia.id, AVISO_DO_TETO_DA_CHAVE, agora)
      return { aviso: AVISO_DO_TETO_DA_CHAVE }
    }
    // outro turno da ideia roda na chave: este espera ele acabar, sem aviso
    if (d.espera === null && d.motivo === 'ocupada') return { aviso: ESPERA_DA_CHAVE_OCUPADA }
    if (d.espera !== null) {
      const executor = escolha.executor as ContaLigada['executor']
      return { aviso: await avisarCota(tx, ideia.id, executor, d.espera, agora) }
    }
    const aviso = especial
      ? avisoSemModelo
      : avisoSemMaquina(escolha.executor as ContaLigada['executor'])
    await avisarUmaVez(tx, ideia.id, aviso, agora)
    return { aviso }
  }
  const rotada = paraOWorker(
    { escolha: { ...escolha, conta: d.conta }, trocou: d.trocou },
    contas.todas,
    contas.doWorker,
    contas.ligadas,
    semCota,
    agora,
    fila === null ? null : { orcamentoUsd: d.orcamentoUsd },
  )
  if (rotada === null)
    return { aviso: avisoSemMaquina(escolha.executor as ContaLigada['executor']) }
  // a chave de API que não abre é como conta que não está livre: o turno espera
  return (await comChave(rotada)) ?? { aviso: ESPERA_DA_CHAVE_FECHADA }
}

/**
 * A conta da conversa da ideia para o worker (o atendente da sessão ao vivo): a mesma regra do turno de conversa
 * da fila (fila de contas, teto e `AVISO_DO_TETO_DA_CHAVE`), com o aviso na conversa quando a ideia espera.
 */
export async function rotaDaConversa(
  tx: Tx,
  ideia: LinhaDaIdeia,
  workerId: string,
  contas: ContasDaRota,
  agora: Date,
): Promise<
  | {
      conta: string | null
      modelo: string | null
      executor: Escolha['executor']
      orcamentoUsd: number | null
      chaveApi?: string
    }
  | { aviso: string }
> {
  const r = await rotearNoEstudio(tx, ideia, workerId, contas, agora)
  if ('aviso' in r) return r
  return {
    conta: r.escolha.conta,
    modelo: r.escolha.modelo,
    executor: r.escolha.executor,
    orcamentoUsd: r.orcamentoUsd ?? null,
    ...(r.chaveApi === undefined ? {} : { chaveApi: r.chaveApi }),
  }
}

/** O pacote da conversa da ideia (motivo `mensagem`), o mesmo do turno da fila: o resumo para abrir a sessão. */
export async function pacoteDaConversa(
  tx: Tx,
  ideiaId: string,
  agora: Date,
): Promise<PacoteDaConversa> {
  const ideia = await tx.ideia.findUniqueOrThrow({ where: { id: ideiaId } })
  const lida = await fotografar(tx, ideia, agora)
  return (await montarPacote(tx, ideia, 'mensagem', lida)).pacote
}

/**
 * O próximo turno do Estúdio para este worker, se houver: a ideia em conversa há mais tempo sem atividade cuja
 * vez é do parceiro. Por ideia, primeiro o `desenhar` (pedido de mudança aberto), depois o especialista (E12), o
 * plano mestre (`consolidar` do E13a ou `criticar_plano` do E15a) e por fim o `conversar`; um
 * turno por ideia por vez. Nada em execução é tocado; só a ordem da fila muda (decisão 4).
 */
export async function pegarTurnoDaConversa(
  workerId: string,
  agora: Date,
  bloqueado: (perfil: string) => boolean = () => false,
): Promise<TarefaParaWorker | null> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    await encerrarVencidos(tx, agora)
    await devolverPedidosParados(tx, agora)
    await devolverPedidosDeEspecialistaParados(tx, agora)
    const candidatas = await candidatasAoTurno(tx)
    const porId = new Map(
      (await tx.ideia.findMany({ where: { id: { in: candidatas } } })).map((i) => [i.id, i]),
    )
    const ideias = candidatas.map((id) => porId.get(id)).filter((i) => i !== undefined)
    const cache: ContasDaRota = {}
    // o especialista (E12) e o crítico do plano mestre (E15a) passam o modelo deles (ver `rotearNoEstudio`)
    const escolherConta = async (
      ideia: LinhaDaIdeia,
      modeloDoEspecialista?: string,
      avisoSemModelo: string = AVISO_DO_MODELO_FORA_DO_AR,
    ) => {
      if (bloqueado('parceiro')) return null
      const r = await rotearNoEstudio(
        tx,
        ideia,
        workerId,
        cache,
        agora,
        modeloDoEspecialista,
        avisoSemModelo,
      )
      return 'aviso' in r ? null : r
    }

    for (const ideia of ideias) {
      const lida = await fotografar(tx, ideia, agora)
      const desenho = await pedidoDaVez(tx, ideia, lida.foto, agora)
      if (
        desenho !== null &&
        !limitesDoExecutor(executorDoParceiro(ideia.parceiro) ?? 'claude').desenho
      ) {
        // o Antigravity não desenha (E22): o pedido falha com o aviso, sem afrouxar o isolamento; a conversa segue
        const { count } = await tx.pedidoNaTela.updateMany({
          where: { id: desenho.pedido.id, estado: 'aberto' },
          data: { estado: 'falhou' },
        })
        if (count > 0) {
          const n = await numeroDaTela(tx, desenho.pedido.telaId)
          await avisar(tx, ideia.id, AVISO_DO_DESENHO_SEM_ANTIGRAVITY(n), agora)
        }
      } else if (desenho !== null) {
        const rotada = await escolherConta(ideia)
        if (rotada === null) continue
        const { escolha } = rotada
        const { pacote, html } = await montarPacoteDoDesenho(
          tx,
          ideia,
          desenho.pedido,
          desenho.base,
        )
        const turno = await tx.turnoDePlanejamento.create({
          data: {
            ideiaId: ideia.id,
            finalidade: 'desenhar',
            motivo: 'pedido',
            podePerguntar: false,
            ferramentas: { liberadas: [], web: false, chamadas: [] },
            modelo: escolha.modelo,
            conta: escolha.conta,
            contaPrevista: rotada.contaPrevista,
            workerId,
            reservaExpiraEm: expiracao(agora),
            iniciadoEm: agora,
          },
          select: { id: true },
        })
        await tx.pedidoNaTela.update({
          where: { id: desenho.pedido.id },
          data: { estado: 'em_curso', turnoId: turno.id },
        })
        return {
          execucaoId: turno.id,
          etapaId: turno.id,
          geracao: 1,
          tipo: 'executar',
          finalidade: 'desenhar',
          sha: null,
          verificacao: '',
          correcao: null,
          etapaChave: 'estudio',
          tipoDaEtapa: 'desenho',
          instrucoes: '',
          papel: 'designer',
          repo: '',
          prUrl: null,
          expiraEm: expiracao(agora).toISOString(),
          desenho: { pacote, html },
          modelo: escolha.modelo,
          conta: escolha.conta,
          executor: escolha.executor,
          orcamentoUsd: rotada.orcamentoUsd ?? null,
          ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
        }
      }
      const pedido = await pedidoDeEspecialistaDaVez(tx, ideia, lida.foto, agora)
      if (pedido !== null && ehPapel(pedido.papel)) {
        const papel: Papel = pedido.papel
        // a auditoria (E17) confere de novo, sob a trava da ideia (já presa por `pedidoDeEspecialistaDaVez`), a
        // regra do pedido: a ideia relida, a ferramenta ligada e o repositório do projeto no escopo
        const atual =
          papel === 'auditoria'
            ? await tx.ideia.findUnique({
                where: { id: ideia.id },
                select: { projetoId: true, ferramentas: true, escopo: true },
              })
            : null
        if (papel === 'auditoria' && (!atual || (await auditoriaPossivel(tx, atual)) !== 'ok')) {
          const { count } = await tx.pedidoDeEspecialista.updateMany({
            where: { id: pedido.id, estado: 'aberto' },
            data: { estado: 'cancelado' },
          })
          if (count > 0) await avisar(tx, ideia.id, AVISO_DA_AUDITORIA_CANCELADA, agora)
          continue
        }
        // o modelo saiu das contas ligadas depois do pedido: o pedido falha com o aviso (nunca troca de modelo)
        const assinaturas = (await contasLigadas(tx)).filter((c) => c.tipo !== 'api')
        if (lerModeloDoEspecialista(pedido.modelo, assinaturas) === null) {
          // só o que ainda está na fila (nunca sobrescreve um cancelado)
          const { count } = await tx.pedidoDeEspecialista.updateMany({
            where: { id: pedido.id, estado: 'aberto' },
            data: { estado: 'falhou' },
          })
          if (count > 0) await avisar(tx, ideia.id, AVISO_DO_MODELO_DO_ESPECIALISTA, agora)
        } else {
          // sem conta para o modelo do especialista, o pedido espera (com o aviso) e o parceiro segue
          const rotada = await escolherConta(ideia, pedido.modelo)
          if (rotada !== null) {
            const { escolha } = rotada
            const montado = await montarPacoteDoEspecialista(tx, ideia, { ...pedido, papel }, lida)
            const restrito = await restringirAoExecutor(
              tx,
              ideia,
              escolha.executor,
              montado.ferramentas,
              agora,
            )
            const ferramentas = { ...montado.ferramentas, ...restrito }
            const pacote = { ...montado.pacote, ferramentas: restrito }
            const turno = await tx.turnoDePlanejamento.create({
              data: {
                ideiaId: ideia.id,
                finalidade: 'especialista',
                motivo: papel,
                podePerguntar: false,
                // o pedido vai junto: as falhas contam por pedido
                ferramentas: json({ ...ferramentas, pedidoId: pedido.id }),
                cobertura: json(montado.cobertura),
                modelo: escolha.modelo,
                conta: escolha.conta,
                contaPrevista: rotada.contaPrevista,
                workerId,
                reservaExpiraEm: expiracao(agora),
                iniciadoEm: agora,
              },
              select: { id: true },
            })
            const { count } = await tx.pedidoDeEspecialista.updateMany({
              where: { id: pedido.id, estado: 'aberto' },
              data: { estado: 'em_curso', turnoId: turno.id },
            })
            if (count === 0) {
              // o pedido saiu da fila: o turno não sai
              await tx.turnoDePlanejamento.delete({ where: { id: turno.id } })
              continue
            }
            return {
              execucaoId: turno.id,
              etapaId: turno.id,
              geracao: 1,
              tipo: 'executar',
              finalidade: 'especialista',
              sha: null,
              verificacao: '',
              correcao: null,
              etapaChave: 'estudio',
              tipoDaEtapa: 'leitura',
              instrucoes: '',
              papel: 'especialista',
              repo: pacote.repositorio ?? '',
              prUrl: null,
              expiraEm: expiracao(agora).toISOString(),
              especialista: pacote,
              modelo: escolha.modelo,
              conta: escolha.conta,
              executor: escolha.executor,
              orcamentoUsd: rotada.orcamentoUsd ?? null,
              ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
            }
          }
        }
      }
      // o plano mestre (E13a) vem antes da conversa da mesma ideia
      const doPlano = await turnoDoPlanoMestre(tx, ideia, {
        workerId,
        turnoEmCurso: lida.foto.turnoEmCurso,
        agora,
        escolherConta,
      })
      if (doPlano === 'pular') continue
      if (doPlano !== null) return doPlano
      const vez = vezDoTurnoDoEstudio(lida.foto, agora)
      if (vez === null) continue
      if (vez.tipo === 'avisar_dono') {
        await avisar(tx, ideia.id, vez.texto, agora)
        continue
      }
      const rotada = await escolherConta(ideia)
      if (rotada === null) continue
      const { escolha } = rotada
      const montado = await montarPacote(tx, ideia, vez.motivo, lida)
      const { ateSeq } = montado
      const restrito = await restringirAoExecutor(
        tx,
        ideia,
        escolha.executor,
        montado.ferramentas,
        agora,
      )
      const ferramentas = { ...montado.ferramentas, ...restrito }
      const pacote = { ...montado.pacote, ferramentas: restrito }
      const turno = await tx.turnoDePlanejamento.create({
        data: {
          ideiaId: ideia.id,
          finalidade: 'conversar',
          motivo: vez.motivo,
          podePerguntar: true,
          ateSeq,
          ferramentas: json(ferramentas),
          cobertura: json(montado.cobertura),
          modelo: escolha.modelo,
          conta: escolha.conta,
          contaPrevista: rotada.contaPrevista,
          workerId,
          reservaExpiraEm: expiracao(agora),
          iniciadoEm: agora,
        },
        select: { id: true },
      })
      return {
        execucaoId: turno.id,
        etapaId: turno.id,
        geracao: 1,
        tipo: 'executar',
        finalidade: 'conversar',
        sha: null,
        verificacao: '',
        correcao: null,
        etapaChave: 'estudio',
        tipoDaEtapa: 'leitura',
        instrucoes: '',
        papel: 'parceiro',
        repo: pacote.repositorio ?? '',
        prUrl: null,
        expiraEm: expiracao(agora).toISOString(),
        conversa: pacote,
        modelo: escolha.modelo,
        conta: escolha.conta,
        executor: escolha.executor,
        orcamentoUsd: rotada.orcamentoUsd ?? null,
        ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
      }
    }
    return null
  })
}

// ---------------------------------------------------------------- aplicar

const json = (v: unknown) => v as Prisma.InputJsonValue

/**
 * Trava da ideia e a linha dela (`FOR NO KEY UPDATE`), na ordem de quem escreve na conversa e no Canvas (pedir,
 * aprovar, manter, consolidar): ideia → linha da ideia → telas. Quem aplica turno já segura a
 * TRAVA_DO_PLANEJAMENTO, que vem antes de todas.
 */
export async function travarIdeia(tx: Tx, ideiaId: string): Promise<void> {
  await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
  await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
}

/**
 * Aplica a resposta do parceiro: mensagem, propostas no painel e materiais. Decisão que vem de um item
 * de conhecimento já confirmado entra aprovada ("Do cliente", com a fonte); as outras esperam o dono.
 * Com "Diagramas e Canvas" liberada no turno e ainda ligada (E9), as telas viram telas do Canvas (ou versão
 * nova da de mesmo nome), sempre propostas, e os diagramas viram materiais com o HTML; sem ela, são
 * descartados. Resposta fora do contrato: `false` (o turno conta como saída inválida).
 */
export async function aplicarDaConversa(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
  arquivos?: unknown,
): Promise<boolean> {
  if (turno.ideiaId === null) return false
  const ideiaId = turno.ideiaId
  await travarIdeia(tx, ideiaId)
  // resultado tardio: a ideia foi consolidada ou arquivada enquanto o parceiro pensava; nada é gravado
  const ideia = await tx.ideia.findUnique({
    where: { id: ideiaId },
    select: { estado: true, ferramentas: true, parceiro: true },
  })
  if (ideia?.estado !== 'explorando') {
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: { resultado: json({ tipo: 'obsoleto', motivo: 'a ideia saiu da conversa', modelo }) },
    })
    return true
  }
  const lido = respostaDoParceiroSchema.safeParse(saida)
  if (!lido.success) return false
  const painel = await lerPainel(tx, ideiaId)
  const { chamadas, liberadas, fontes } = lerFerramentasDoTurno(turno.ferramentas)
  // liberada quando o turno começou e não desligada pelo dono depois (como as ferramentas do worker)
  const desenhosLiberados =
    liberadas.includes('diagramas_e_telas') &&
    modosDasFerramentas(ideia.ferramentas).diagramas_e_telas !== 'nao'
  const lidos: ArquivosDaSaida = desenhosLiberados
    ? (arquivosDaSaidaSchema.safeParse(arquivos ?? {}).data ?? {})
    : {}
  const r = aplicarPropostas({
    resposta: lido.data,
    painel,
    chamadas: new Set(chamadas.map((c) => c.nome)),
    refsDevolvidas: new Set(chamadas.flatMap((c) => c.refs)),
    desenhosLiberados,
    fontesEntregues: fontes,
  })
  const mensagem = await tx.mensagemDaIdeia.create({
    data: {
      ideiaId,
      autor: 'parceiro',
      texto: r.mensagem.texto,
      ferramentas: json(r.mensagem.ferramentas),
      pergunta: r.mensagem.pergunta ? json(r.mensagem.pergunta) : Prisma.DbNull,
      turnoId: turno.id,
      criadaEm: agora,
    },
    select: { id: true },
  })
  const itens = r.novasDecisoes
    .map((d) => /^item:([0-9a-f-]{36})@/i.exec(d.ref ?? '')?.[1])
    .filter((id): id is string => id !== undefined)
  const confirmados = new Map(
    (
      await tx.itemDeConhecimento.findMany({
        where: { id: { in: itens }, situacao: 'confirmado' },
        select: { id: true, titulo: true },
      })
    ).map((i) => [i.id, i.titulo]),
  )
  for (const d of r.novasDecisoes) {
    const itemId = /^item:([0-9a-f-]{36})@/i.exec(d.ref ?? '')?.[1]
    const fonte = itemId !== undefined ? confirmados.get(itemId) : undefined
    // a do cliente entra valendo, mas nunca troca sozinha uma decisão do dono: com `substitui`, é proposta
    const doCliente = fonte !== undefined && d.substituiId === null
    await tx.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'decisao',
        texto: d.texto,
        estado: doCliente ? 'aprovada' : 'proposta',
        origem: json({
          mensagemId: mensagem.id,
          ...(d.ref !== null ? { ref: d.ref } : {}),
          ...(doCliente ? { doCliente: true, fonte } : {}),
        }),
        substituiId: d.substituiId,
        decididoEm: doCliente ? agora : null,
        criadoEm: agora,
      },
    })
  }
  for (const p of r.novasPendencias) {
    await tx.registroDaIdeia.create({
      data: {
        ideiaId,
        tipo: 'pendencia',
        texto: p.texto,
        estado: 'aberta',
        bloqueia: p.bloqueia,
        origem: json(p.daPergunta ? { pergunta: mensagem.id } : { mensagemId: mensagem.id }),
        criadoEm: agora,
      },
    })
  }
  const diagramas: { materialId: string; titulo: string }[] = []
  for (const m of r.novosMateriais) {
    const html = m.arquivo !== null && Object.hasOwn(lidos, m.arquivo) ? lidos[m.arquivo] : null
    if (m.tipo === 'diagrama' && !html) continue // citado e não entregue
    const material = await tx.materialDaIdeia.create({
      data: {
        ideiaId,
        tipo: m.tipo,
        titulo: m.titulo,
        origem: json({ ref: m.ref, resumo: m.resumo }),
        html: m.tipo === 'diagrama' ? html : null,
        criadoEm: agora,
      },
      select: { id: true },
    })
    if (m.tipo === 'diagrama') diagramas.push({ materialId: material.id, titulo: m.titulo })
  }
  const telas = desenhosLiberados ? await aplicarTelas(tx, ideiaId, lido.data, lidos, agora) : 0
  if (telas > 0 || diagramas.length > 0) {
    const desenhos: FerramentaNaMensagem = {
      nome: 'diagramas_e_telas',
      resumo: 'Telas e diagramas desta resposta',
      fontes: [],
      desenhos: { telas, diagramas },
    }
    await tx.mensagemDaIdeia.update({
      where: { id: mensagem.id },
      data: { ferramentas: json([...r.mensagem.ferramentas, desenhos]) },
    })
  }
  if (lido.data.especialista) {
    await pedirEspecialistaPeloParceiro(tx, ideiaId, ideia.parceiro, lido.data.especialista, agora)
  }
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: { resultado: json({ tipo: 'turno', modelo, continuar: lido.data.continuar }) },
  })
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}

/**
 * O parceiro chama um especialista (E12): roda sozinho em qualquer autonomia (só leitura, um por turno), com o
 * modelo padrão (segunda opinião: o outro modelo Claude do parceiro). Com a fila cheia, é descartado (`false`).
 */
export async function pedirEspecialistaPeloParceiro(
  tx: Tx,
  ideiaId: string,
  parceiro: string,
  e: { papel: 'seguranca' | 'dados' | 'interface' | 'segunda_opiniao'; pergunta: string },
  agora: Date,
): Promise<boolean> {
  const abertos = await tx.pedidoDeEspecialista.count({
    where: { ideiaId, estado: { in: ['aberto', 'em_curso'] } },
  })
  if (abertos >= MAX_PEDIDOS_ABERTOS_POR_IDEIA) return false
  await tx.pedidoDeEspecialista.create({
    data: {
      ideiaId,
      papel: e.papel,
      pergunta: e.pergunta,
      modelo:
        e.papel === 'segunda_opiniao' ? modeloDoCritico(parceiro) : MODELO_PADRAO_DO_ESPECIALISTA,
      pedidoPor: 'parceiro',
      criadoEm: agora,
    },
  })
  return true
}

/** Telas da resposta no Canvas da ideia (aberto aqui se preciso): quantas viraram tela ou versão nova. */
async function aplicarTelas(
  tx: Tx,
  ideiaId: string,
  resposta: Parameters<typeof telasDaConversa>[0]['resposta'],
  arquivos: ArquivosDaSaida,
  agora: Date,
): Promise<number> {
  if (resposta.propostas.telas.length === 0) return 0
  const existente = await tx.canvas.findUnique({ where: { ideiaId }, select: { id: true } })
  const telasExistentes = existente
    ? await tx.telaDoCanvas.findMany({
        where: { canvasId: existente.id, removidaNoDoopEm: null },
        select: { id: true, nome: true },
      })
    : []
  const t = telasDaConversa({ resposta, arquivos, telasExistentes })
  if (t.novas.length === 0 && t.versoes.length === 0) return 0
  const canvasId = existente?.id ?? (await abrirCanvasNaTx(tx, ideiaId, agora)).canvasId
  for (const n of t.novas) {
    await criarTelaNoCanvas(tx, canvasId, { ...n, autor: 'conversa' })
  }
  for (const v of t.versoes) {
    await novaVersaoDaTela(
      tx,
      v.telaId,
      {
        html: v.html,
        resumo: v.resumo,
        autor: 'conversa',
        sobre: v.sobre,
      },
      agora,
    )
  }
  return t.novas.length + t.versoes.length
}

const AVISO_DA_TELA_MUDADA_NO_MEIO = (n: number) =>
  `A tela ${n} mudou enquanto o parceiro desenhava; peça de novo.`
const AVISO_DO_DONO_VENCEU = (n: number) =>
  `Você editou a tela ${n} no Doop enquanto o parceiro desenhava; pedi de novo sobre a sua versão.`

/**
 * Aplica a resposta do turno `desenhar` (E8a): a versão nova (proposta) da tela do pedido, feita sobre a base do
 * pedido, com resumo e mudanças; as propostas anteriores sem decisão viram `antiga` e a aprovada nunca muda (só o
 * dono troca, no Flow). A base tem de continuar a vigente da tela: se o dono editou no Doop no meio, a edição dele
 * vence (decisão 14: a do parceiro entra `antiga` com a nota e o pedido volta sobre a versão do dono); outra
 * mudança faz o pedido falhar com o aviso. Resposta fora do contrato: `false` (saída inválida).
 */
export async function aplicarDoDesenho(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  if (turno.ideiaId === null) return false
  const ideiaId = turno.ideiaId
  await travarIdeia(tx, ideiaId)
  const pedido = await tx.pedidoNaTela.findUnique({ where: { turnoId: turno.id } })
  const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
  if (pedido?.estado !== 'em_curso' || ideia?.estado !== 'explorando') {
    // resultado tardio: o pedido ou a ideia mudaram enquanto o parceiro desenhava; nada é gravado
    if (pedido?.estado === 'em_curso') {
      await tx.pedidoNaTela.update({ where: { id: pedido.id }, data: { estado: 'falhou' } })
    }
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: { resultado: json({ tipo: 'obsoleto', motivo: 'o pedido saiu da fila', modelo }) },
    })
    return true
  }
  const lido = respostaDoDesenhoSchema.safeParse(saida)
  if (!lido.success) return false
  const r = lido.data
  await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id = ${pedido.telaId} FOR UPDATE`
  const versoes = await tx.versaoDaTela.findMany({
    where: { telaId: pedido.telaId },
    orderBy: { numero: 'desc' },
    select: { id: true, numero: true, estado: true, autor: true },
  })
  const base = versoes.find((v) => v.id === pedido.versaoBaseId)
  const vigente = versaoVigente(versoes)
  const n = await numeroDaTela(tx, pedido.telaId)
  const mudancas = json(r.mudancas.map((m) => ({ ...m, doPedido: true })))
  if (!base || vigente?.id !== base.id) {
    if (base && vigente?.autor === 'dono_no_doop') {
      const v = await novaVersaoDaTela(tx, pedido.telaId, {
        html: r.html,
        autor: 'parceiro',
        resumo: r.resumo,
        sobre: base.numero,
      })
      await tx.versaoDaTela.update({
        where: { id: v.versaoId },
        data: { pedidoId: pedido.id, mudancas },
      })
      await tx.pedidoNaTela.update({
        where: { id: pedido.id },
        data: { estado: 'falhou', versaoGeradaId: v.versaoId },
      })
      await reabrirPedidoSobre(tx, pedido.id, vigente.id, agora)
      await avisar(tx, ideiaId, AVISO_DO_DONO_VENCEU(n), agora)
    } else {
      await tx.pedidoNaTela.update({ where: { id: pedido.id }, data: { estado: 'falhou' } })
      await avisar(tx, ideiaId, AVISO_DA_TELA_MUDADA_NO_MEIO(n), agora)
    }
    return true
  }
  const v = await novaVersaoDaTela(tx, pedido.telaId, {
    html: r.html,
    autor: 'parceiro',
    resumo: r.resumo,
    sobre: base.numero,
  })
  await tx.versaoDaTela.update({
    where: { id: v.versaoId },
    data: { pedidoId: pedido.id, mudancas },
  })
  await tx.pedidoNaTela.update({
    where: { id: pedido.id },
    data: { estado: 'atendido', versaoGeradaId: v.versaoId },
  })
  if (r.mensagem !== '') {
    await tx.mensagemDaIdeia.create({
      data: { ideiaId, autor: 'parceiro', texto: r.mensagem, turnoId: turno.id, criadaEm: agora },
    })
  }
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}

/** Para o recuo de falhas em `planejamento.falhar`: desde a última fala do dono na ideia. */
export async function ultimaFalaDoDonoNaIdeia(tx: Tx, ideiaId: string): Promise<Date | null> {
  const m = await tx.mensagemDaIdeia.findFirst({
    where: { ideiaId, autor: 'dono' },
    orderBy: { seq: 'desc' },
    select: { criadaEm: true },
  })
  return m?.criadaEm ?? null
}
