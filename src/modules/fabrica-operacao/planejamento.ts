/**
 * Conversa de planejamento da Fábrica 2.0 ("Planejar comigo") no Postgres do Flow: as mensagens do dono e
 * da Fábrica, e os turnos do planejador e do crítico que o worker da oficina roda (com reserva, como as
 * execuções). A decisão de quem fala é `turnos.ts`; o plano é gravado e aprovado pelas mesmas funções de
 * `service.ts` (validação, versão exata, mudança material).
 */
import { MOTIVO_ORCAMENTO } from './orcamento'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { Andamento } from './mudanca'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { LIMITE_DAS_COMPARACOES, jsonCanonico } from '@/modules/demandas/transicoes'
import { termosDaBusca } from '@/modules/conhecimento/model'
import {
  reuniaoParaAnexar,
  reunioesParaOPlanejador,
  textoDoAnexo,
  type ReuniaoNoPacote,
} from '@/modules/conhecimento/reunioes'
import {
  buscarParaDemanda,
  trechosParaDemanda,
  type ItemParaOPlanejador,
  type TrechoParaOPlanejador,
} from '@/modules/conhecimento/service'
import { comChave } from './chave-para-o-worker'
import { ehDaRodadaDaNoite } from './rodada-service'
import { proximaTentativa, proximaTentativaDeAmbiente } from './agenda'
import { contaParaOTetoDoTeste, ehFalhaDeAmbiente, testeEsgotado } from './falhas'
import { registrarEventoNa, usadoNaDemanda } from '@/modules/demandas/service'
import {
  historicoDasVersoes,
  ESPACO_MINIMO_DAS_COMPARACOES,
  aprovadasParaOTeste,
  comparacoesDoResultado,
  nomeDaImagemDaComparacao,
  resultadoDoTesteSchema,
  semLinks,
  type ComparacaoPedida,
  VERSOES_NO_HISTORICO,
  type VersaoAnterior,
  respostaDoCriticoSchema,
  respostaDoDonoSchema,
  respostaDoPlanejadorSchema,
  type Pergunta,
} from './contrato-do-planejamento'
import type { ResultadoDaExecucao } from './etapas'
import { encerrarVencidos, expiracao, TRAVA_DO_PLANEJAMENTO } from './turnos-reserva'
import {
  aplicarDaConversa,
  aplicarDoDesenho,
  devolverPedidosDeEspecialistaParados,
  devolverPedidosParados,
  DO_ESTUDIO,
  lerFerramentasDoTurno,
  ultimaFalaDoDonoNaIdeia,
} from '@/modules/estudio/turno'
import { lerFerramentasDoCli } from '@/modules/estudio/ferramentas'
import {
  aplicarDaConsolidacao,
  aplicarDaCriticaDoPlano,
} from '@/modules/estudio/turno-plano-mestre'
import { aplicarDetalhamento } from '@/modules/estudio/turno-da-etapa'
import { mascararTextos } from '@/modules/estudio/especialistas'
import { aplicarDoEspecialista } from '@/modules/estudio/turno-especialista'
import { telasDaDemanda } from '@/modules/estudio/telas-da-demanda'
import { semMetaHttpEquiv } from '@/modules/estudio/visualizador'
import { log } from '@/lib/log'
import { resumirErroParaLog } from '@/modules/github/model'
import {
  andamentoDaDemanda,
  aprovarRevisaoNa,
  avisarTetoDaFila,
  avisarTrocaNaFila,
  contaAtualDaDemanda,
  filaDaDemanda,
  pedidoNaoLidoPelaVersao,
  proporRevisaoNa,
  rotaNaFilaDoWorker,
  type RotaNaFila,
  type TarefaParaWorker,
} from './service'
import { parteDoTeste } from './teste'
import { ESPERA_DO_ATENDENTE_MS } from '@/modules/decidir/atendente-v2'
import {
  FINALIDADE_DO_ATENDIMENTO,
  aplicarDoAtendente,
  depoisDaFalhaDoAtendimento,
  pegarAtendimento,
} from './atendimento'
import { FINALIDADE_DA_ANALISE } from './analise'
import { aplicarDaAnalise, depoisDaFalhaDaAnalise, pegarAnalise } from './analise-service'
import {
  MAX_PERGUNTAS,
  aprovavelPelaPolitica,
  aprovavelPeloPlanoMestre,
  lerEscopoDoPlano,
  type EscopoDoPlanoMestre,
  vereditoDaCritica,
  proximoTurno,
  type DecisaoDoTurno,
  type EstadoDaRevisao,
  type FotoDoPlanejamento,
  type NivelDaDemanda,
  MAX_REVISOES_SEM_O_DONO,
  estadoDepoisDaCritica,
} from './turnos'

type Tx = Prisma.TransactionClient

/** Turnos da conversa de planejamento; `testar` (o QA no navegador, M5b) corre à parte. */
const DO_PLANEJAMENTO = ['planejar', 'criticar'] as const
/** Falhas técnicas do teste no mesmo commit antes de a demanda travar para o dono. */
export const MAX_FALHAS_DO_TESTE = 3

/** Mensagens mandadas ao agente em cada turno (as mais recentes). */
const MENSAGENS_NO_PACOTE = 40

export interface PacoteDoTurno {
  motivo: string | null
  podePerguntar: boolean
  perguntasRestantes: number
  repositorioId: string
  /** Repositórios do projeto (M5c): as etapas podem ir para qualquer um. */
  repositorios: { id: string; nome: string }[]
  demanda: {
    titulo: string
    descricao: string | null
    tipo: string | null
    nivel: NivelDaDemanda
    temTela: boolean
    /**
     * As telas já aprovadas no Estúdio (E10), sem o HTML: não há etapa de desenho para elas, e o executor as
     * recebe em `.fabrica-telas/<arquivo>`. Ausente quando a demanda não tem.
     */
    telas?: {
      /** O id para `conteudo.qa[].tela` (E20): a rota do teste no navegador que implementa esta tela. */
      telaId: string
      nome: string
      trilha: string
      numero: number
      resumo: string
      arquivo: string
    }[]
  }
  mensagens: {
    autor: 'dono' | 'fabrica'
    tipo: string
    texto: string
    opcoes: string[] | null
    opcao: string | null
  }[]
  revisao: {
    numero: number
    estado: string
    conteudo: unknown
    etapas: unknown
    problemas: unknown
    critica: unknown
  } | null
  /** Versões anteriores à atual, com os problemas e a crítica de cada uma (as mais recentes). */
  historico: VersaoAnterior[]
  /** Itens do catálogo que esta demanda pode usar (escopo do cliente), os mais próximos do pedido. */
  conhecimento: ItemParaOPlanejador[]
  /** Trechos das fontes do conhecimento (K1) que casam com o pedido, no escopo da demanda. */
  fontes: TrechoParaOPlanejador[]
  /** Reuniões que o dono anexou na conversa (K2), com a transcrição minuto a minuto. */
  reunioes: ReuniaoNoPacote[]
  /** Com o plano aprovado: a situação de cada etapa (pronta, em andamento, não começou, travada). */
  andamento: Andamento[] | null
  /**
   * F3: turno com o motivo `orcamento`: a parte que estourou e o que deu errado nas últimas tentativas. O
   * planejador refaz ou divide só ela; o resto do plano fica.
   */
  etapaEstourada?: EtapaEstourada
  /**
   * Demanda consolidada no Estúdio (E6): as decisões que o dono aprovou na conversa, as pendências que
   * ficaram abertas (nenhuma bloqueia) e os materiais da ideia. `null` para as demais demandas.
   */
  estudio: EstudioNoPacote | null
  /**
   * Filha de um plano mestre aprovado (E14b): a parte dela, os critérios e o escopo aprovados (o planejador copia
   * os critérios e fica no escopo) e as anteriores de que depende. Ausente nas demais demandas.
   */
  planoMestre?: PlanoMestreNoPacote
}

export interface PlanoMestreNoPacote {
  parte: number
  total: number
  criterios: string[]
  foraDoEscopo: string[]
  repositorios: string[]
  toca: EscopoDoPlanoMestre['toca']
  anteriores: { titulo: string; noAr: boolean }[]
}

export interface EstudioNoPacote {
  decisoes: string[]
  pendencias: string[]
  materiais: { titulo: string; tipo: string; resumo: string | null }[]
  /** Pendências que o dono já respondeu (as mais recentes): a resposta vale como decisão. */
  respostas: { pendencia: string; resposta: string }[]
  /** Quantos itens de cada lista ficaram fora do pacote (só vão os mais recentes). */
  omitidos: { decisoes: number; pendencias: number; materiais: number }
}

/** Tetos do que a ideia leva ao planejador; os mais recentes primeiro. */
export const LIMITES_DO_ESTUDIO_NO_PACOTE = {
  decisoes: 50,
  pendencias: 30,
  materiais: 30,
  respostas: 30,
} as const

/** O que a ideia ligada à demanda leva ao planejador. */
async function estudioDaDemanda(tx: Tx, ideiaId: string | null): Promise<EstudioNoPacote | null> {
  if (ideiaId === null) return null
  const L = LIMITES_DO_ESTUDIO_NO_PACOTE
  const recentes = { criadoEm: 'desc' as const }
  const decisao = { ideiaId, tipo: 'decisao', estado: 'aprovada' }
  const pendencia = { ideiaId, tipo: 'pendencia', estado: 'aberta' }
  // em sequência: dentro da transação as consultas usam uma conexão só
  const decisoes = await tx.registroDaIdeia.findMany({
    where: decisao,
    orderBy: recentes,
    take: L.decisoes,
    select: { texto: true },
  })
  const pendencias = await tx.registroDaIdeia.findMany({
    where: pendencia,
    orderBy: recentes,
    take: L.pendencias,
    select: { texto: true },
  })
  const materiais = await tx.materialDaIdeia.findMany({
    where: { ideiaId },
    orderBy: recentes,
    take: L.materiais,
    select: { titulo: true, tipo: true, origem: true },
  })
  const respondidas = await tx.registroDaIdeia.findMany({
    where: { ideiaId, tipo: 'pendencia', estado: 'resolvida', resposta: { not: null } },
    orderBy: [{ decididoEm: 'desc' }, { criadoEm: 'desc' }],
    take: L.respostas,
    select: { texto: true, resposta: true },
  })
  const fora = async (total: Promise<number>, levados: number) =>
    Math.max(0, (await total) - levados)
  return {
    decisoes: decisoes.map((r) => r.texto),
    pendencias: pendencias.map((r) => r.texto),
    materiais: materiais.map((m) => {
      const resumo = (m.origem as { resumo?: unknown } | null)?.resumo
      return { titulo: m.titulo, tipo: m.tipo, resumo: typeof resumo === 'string' ? resumo : null }
    }),
    respostas: respondidas.map((r) => ({ pendencia: r.texto, resposta: r.resposta! })),
    omitidos: {
      decisoes: await fora(tx.registroDaIdeia.count({ where: decisao }), decisoes.length),
      pendencias: await fora(tx.registroDaIdeia.count({ where: pendencia }), pendencias.length),
      materiais: await fora(tx.materialDaIdeia.count({ where: { ideiaId } }), materiais.length),
    },
  }
}

export type ResultadoDoTurno =
  | {
      tipo: 'turno'
      modelo: string
      saida: unknown
      arquivos?: Record<string, string>
      /** E21: uso das ferramentas do CLI contado pelo worker (dado de fora; `lerFerramentasDoCli`). */
      ferramentasDoCli?: unknown
    }
  | Exclude<ResultadoDaExecucao, { tipo: 'pr_aberto' } | { tipo: 'sem_pr' }>

const nivelDe = (n: string) => n.toLowerCase() as NivelDaDemanda

// ---------------------------------------------------------------- foto

/**
 * As demandas do motor novo em planejamento. A filha de plano mestre só entra liberada (decisão 10, Pergunta 2):
 * o plano dela depende do código das anteriores no ar.
 */
async function demandasEmPlanejamento(tx: Tx) {
  return tx.demanda.findMany({
    where: {
      motor: 'v2',
      encerrada: null,
      entregueEm: null,
      AND: [
        { OR: [{ planoMestreId: null }, { liberadaEm: { not: null } }] },
        // o pedido de usuário em triagem só planeja depois da análise e do sim do dono (F4); `espera` é
        // nula na maioria, e `not` sozinho deixaria as nulas de fora
        { OR: [{ espera: null }, { espera: { not: 'triagem' } }] },
      ],
    },
    orderBy: { criadaEm: 'asc' },
    select: { id: true },
  })
}

async function fotografar(tx: Tx, demandaId: string): Promise<FotoDoPlanejamento | null> {
  const d = await tx.demanda.findUnique({
    where: { id: demandaId },
    select: {
      nivel: true,
      encerrada: true,
      entregueEm: true,
      planoOperacional: {
        select: {
          revisoes: {
            orderBy: { numero: 'desc' },
            take: 1,
            select: { id: true, estado: true, criadaEm: true, critica: true },
          },
        },
      },
    },
  })
  if (!d) return null
  const ultimaMensagem = await tx.mensagemDoPlanejamento.findFirst({
    where: { demandaId },
    orderBy: { seq: 'desc' },
    select: { autor: true, tipo: true, criadaEm: true },
  })
  // o que o planejador já leu: o pacote do último turno dele que terminou bem
  const lido = await tx.turnoDePlanejamento.findFirst({
    where: { demandaId, finalidade: 'planejar', falhou: false, encerradoEm: { not: null } },
    orderBy: { iniciadoEm: 'desc' },
    select: { ateSeq: true },
  })
  const donoNaoLido =
    (await tx.mensagemDoPlanejamento.count({
      where: { demandaId, autor: 'dono', seq: { gt: lido?.ateSeq ?? BigInt(0) } },
    })) > 0
  const ultimaDoDono = await tx.mensagemDoPlanejamento.findFirst({
    where: { demandaId, autor: 'dono' },
    orderBy: { seq: 'desc' },
    select: { criadaEm: true },
  })
  const desde = ultimaDoDono?.criadaEm ?? new Date(0)
  const [perguntasFeitas, ultimoAviso, revisoesDesdeODono, emCurso, turnos] = await Promise.all([
    tx.mensagemDoPlanejamento.count({ where: { demandaId, tipo: 'pergunta' } }),
    tx.mensagemDoPlanejamento.findFirst({
      where: { demandaId, tipo: 'aviso' },
      orderBy: { seq: 'desc' },
      select: { criadaEm: true },
    }),
    tx.revisaoDoPlano.count({
      where: { plano: { demandaId }, criadaEm: { gt: desde } },
    }),
    tx.turnoDePlanejamento.count({
      where: { demandaId, encerradoEm: null, finalidade: { in: [...DO_PLANEJAMENTO] } },
    }),
    tx.turnoDePlanejamento.findMany({
      where: {
        demandaId,
        encerradoEm: { not: null },
        iniciadoEm: { gt: desde },
        finalidade: { in: [...DO_PLANEJAMENTO] },
      },
      orderBy: { iniciadoEm: 'desc' },
      take: 10,
      select: { falhou: true, encerradoEm: true, tentarDepoisDe: true },
    }),
  ])
  let falhasSeguidas = 0
  for (const t of turnos) {
    if (!t.falhou) break
    falhasSeguidas++
  }
  const ultimo = turnos[0]
  const revisao = d.planoOperacional?.revisoes[0] ?? null
  const critica = (revisao?.critica as { veredito?: unknown } | null)?.veredito
  // F3: etapa do plano aprovado bloqueada por orçamento estourado (a Fábrica refaz a parte)
  const etapaEstourada =
    revisao?.estado === 'aprovada' &&
    (await tx.etapaOperacional.count({
      where: {
        revisaoId: revisao.id,
        estado: 'bloqueada',
        motivo: { startsWith: MOTIVO_ORCAMENTO },
      },
    })) > 0
  return {
    nivel: nivelDe(d.nivel),
    encerrada: d.encerrada !== null || d.entregueEm !== null,
    ultimaMensagem: ultimaMensagem
      ? {
          autor: ultimaMensagem.autor as 'dono' | 'fabrica',
          tipo: ultimaMensagem.tipo as 'resposta' | 'pergunta' | 'plano' | 'aviso',
          em: ultimaMensagem.criadaEm,
        }
      : null,
    donoNaoLido,
    etapaEstourada,
    perguntasFeitas,
    revisao: revisao
      ? {
          id: revisao.id,
          estado: revisao.estado as EstadoDaRevisao,
          criadaEm: revisao.criadaEm,
          critica: critica === 'aprovado' || critica === 'ajustar' ? critica : null,
        }
      : null,
    revisoesDesdeODono,
    turnoEmCurso: emCurso > 0,
    ultimoTurno: ultimo
      ? { falhou: ultimo.falhou, em: ultimo.encerradoEm!, tentarDepoisDe: ultimo.tentarDepoisDe }
      : null,
    falhasSeguidas,
    ultimoAvisoEm: ultimoAviso?.criadaEm ?? null,
  }
}

// ---------------------------------------------------------------- turnos para o worker

async function pacote(
  tx: Tx,
  demandaId: string,
  decisao: Extract<DecisaoDoTurno, { tipo: 'planejar' | 'criticar' }>,
  perguntasFeitas: number,
  agora: Date,
): Promise<{ pacote: PacoteDoTurno; repo: string; ateSeq: bigint | null }> {
  const d = await tx.demanda.findUniqueOrThrow({
    where: { id: demandaId },
    select: {
      titulo: true,
      descricao: true,
      tipo: true,
      nivel: true,
      temTela: true,
      telasAprovadas: true,
      ideiaId: true,
      planoMestreId: true,
      ordemNoPlano: true,
      dependeDe: true,
      criteriosDoPlano: true,
      escopoDoPlano: true,
      repositorioId: true,
      repositorio: { select: { nomeCompleto: true } },
      projeto: { select: { repositorios: { select: { id: true, nomeCompleto: true } } } },
    },
  })
  const mensagens = (
    await tx.mensagemDoPlanejamento.findMany({
      where: { demandaId },
      orderBy: { seq: 'desc' },
      take: MENSAGENS_NO_PACOTE,
      select: { seq: true, autor: true, tipo: true, texto: true, pergunta: true, opcao: true },
    })
  ).reverse()
  const revisao = await tx.revisaoDoPlano.findFirst({
    where: decisao.tipo === 'criticar' ? { id: decisao.revisaoId } : { plano: { demandaId } },
    orderBy: { numero: 'desc' },
    select: {
      numero: true,
      estado: true,
      conteudo: true,
      etapasPropostas: true,
      problemas: true,
      critica: true,
    },
  })
  const anteriores = revisao
    ? await tx.revisaoDoPlano.findMany({
        where: { plano: { demandaId }, numero: { lt: revisao.numero } },
        orderBy: { numero: 'desc' },
        take: VERSOES_NO_HISTORICO * 2,
        select: { numero: true, estado: true, problemas: true, critica: true },
      })
    : []
  const telas = await telasDaDemanda(tx, d.telasAprovadas)
  const termos = termosDaBusca(`${d.titulo} ${d.descricao ?? ''}`)
  const conhecimento = await buscarParaDemanda(tx, demandaId, termos, agora)
  return {
    repo: d.repositorio!.nomeCompleto,
    ateSeq: mensagens.at(-1)?.seq ?? null,
    pacote: {
      motivo: decisao.tipo === 'planejar' ? decisao.motivo : null,
      podePerguntar: decisao.tipo === 'planejar' && decisao.podePerguntar,
      perguntasRestantes: Math.max(0, MAX_PERGUNTAS - perguntasFeitas),
      repositorioId: d.repositorioId!,
      repositorios: d.projeto.repositorios.map((r) => ({ id: r.id, nome: r.nomeCompleto })),
      demanda: {
        titulo: d.titulo,
        descricao: d.descricao,
        tipo: d.tipo?.toLowerCase() ?? null,
        nivel: nivelDe(d.nivel),
        temTela: d.temTela,
        ...(telas.length > 0
          ? {
              telas: telas.map((t) => ({
                telaId: t.telaId,
                nome: t.nome,
                trilha: t.trilha,
                numero: t.numero,
                resumo: t.resumo,
                arquivo: t.arquivo,
              })),
            }
          : {}),
      },
      mensagens: mensagens.map((m) => ({
        autor: m.autor as 'dono' | 'fabrica',
        tipo: m.tipo,
        texto: m.texto,
        opcoes: m.pergunta
          ? ((m.pergunta as { opcoes?: { rotulo: string }[] }).opcoes ?? []).map((o) => o.rotulo)
          : null,
        opcao: m.opcao,
      })),
      revisao: revisao
        ? {
            numero: revisao.numero,
            estado: revisao.estado,
            conteudo: revisao.conteudo,
            etapas: revisao.etapasPropostas,
            problemas: revisao.problemas,
            critica: revisao.critica,
          }
        : null,
      historico: historicoDasVersoes(anteriores, revisao?.numero ?? null),
      conhecimento,
      fontes: await trechosParaDemanda(tx, demandaId, termos),
      reunioes: await reunioesParaOPlanejador(
        tx,
        (
          await tx.mensagemDoPlanejamento.findMany({
            where: { demandaId, fonteId: { not: null } },
            orderBy: { seq: 'asc' },
            select: { fonteId: true },
          })
        ).map((m) => m.fonteId!),
      ),
      andamento: await andamentoDaDemanda(tx, demandaId),
      // o turno do orçamento e os ajustes que vêm depois dele (crítico, plano inválido) veem a parte estourada
      ...(decisao.tipo === 'planejar'
        ? { etapaEstourada: await etapaEstourada(tx, demandaId) }
        : {}),
      estudio: await estudioDaDemanda(tx, d.ideiaId),
      ...(d.planoMestreId !== null ? { planoMestre: await planoMestreDaFilha(tx, d) } : {}),
    },
  }
}

export type EtapaEstourada = {
  chave: string
  instrucoes: string
  arquivos: string[]
  motivo: string | null
  /** Os porquês das últimas tentativas (motivo, fim da verificação, achados da revisão), cada um cortado. */
  tentativas: string[]
}

const TENTATIVAS_NO_PACOTE = 6
const CORTE_DA_TENTATIVA = 500

async function etapaEstourada(tx: Tx, demandaId: string): Promise<EtapaEstourada | undefined> {
  const e = await tx.etapaOperacional.findFirst({
    where: {
      revisao: { plano: { demandaId }, estado: 'aprovada' },
      estado: 'bloqueada',
      motivo: { startsWith: MOTIVO_ORCAMENTO },
    },
    select: {
      chave: true,
      instrucoes: true,
      arquivos: true,
      motivo: true,
      execucoes: {
        where: { encerradaEm: { not: null } },
        orderBy: { iniciadaEm: 'desc' },
        take: TENTATIVAS_NO_PACOTE,
        select: { finalidade: true, resultado: true },
      },
    },
  })
  if (!e) return undefined
  const tentativas = e.execucoes.map((x) => {
    const r = (x.resultado ?? {}) as {
      motivo?: unknown
      saida?: unknown
      resumo?: unknown
      veredito?: { achados?: { motivo?: unknown }[] }
    }
    const partes = [
      r.motivo,
      r.resumo,
      r.saida,
      ...(r.veredito?.achados ?? []).map((a) => a.motivo),
    ].filter((t): t is string => typeof t === 'string' && t.trim() !== '')
    return `${x.finalidade}: ${partes.join(' | ') || 'sem detalhe'}`.slice(0, CORTE_DA_TENTATIVA)
  })
  return {
    chave: e.chave,
    instrucoes: e.instrucoes,
    arquivos: e.arquivos,
    motivo: e.motivo,
    tentativas,
  }
}

/** O plano mestre como a filha o leva ao planejador e ao crítico. */
async function planoMestreDaFilha(
  tx: Tx,
  d: {
    planoMestreId: string | null
    ordemNoPlano: number | null
    dependeDe: string[]
    criteriosDoPlano: string[]
    escopoDoPlano: unknown
  },
): Promise<PlanoMestreNoPacote> {
  const escopo = lerEscopoDoPlano(d.escopoDoPlano)
  const total = await tx.demanda.count({ where: { planoMestreId: d.planoMestreId } })
  const anteriores = await tx.demanda.findMany({
    where: { id: { in: d.dependeDe } },
    orderBy: { ordemNoPlano: 'asc' },
    select: { titulo: true, noArEm: true },
  })
  return {
    parte: d.ordemNoPlano ?? 0,
    total,
    criterios: d.criteriosDoPlano,
    foraDoEscopo: escopo?.foraDoEscopo ?? [],
    repositorios: escopo?.repositorios ?? [],
    toca: escopo?.toca ?? {
      dados: 'nenhum',
      autorizacao: false,
      dependencias: false,
      infra: false,
    },
    anteriores: anteriores.map((x) => ({ titulo: x.titulo, noAr: x.noArEm !== null })),
  }
}

const resumoDaMudanca = (conteudo: unknown): string | null => {
  const r = (conteudo as { mudanca?: { resumo?: unknown } } | null)?.mudanca?.resumo
  return typeof r === 'string' && r.trim() !== '' ? r.trim().slice(0, 300) : null
}

async function avisar(tx: Tx, demandaId: string, texto: string, agora: Date): Promise<void> {
  await tx.mensagemDoPlanejamento.create({
    data: { demandaId, autor: 'fabrica', tipo: 'aviso', texto, criadaEm: agora },
  })
}

/**
 * O próximo turno de planejamento para o worker, se houver: a mais antiga demanda do motor novo cuja vez é
 * do planejador ou do crítico. Avisos ao dono são gravados no caminho.
 */
export async function pegarTurno(
  workerId: string,
  agora: Date,
  bloqueado: (perfil: string) => boolean = () => false,
  testa = false,
  planeja = true,
  /** Sites que este worker sabe testar (null: todos). */
  reposDoTeste: readonly string[] | null = null,
  /** O worker sobe o app do commit num ambiente temporário (projetos com `qa` na config). */
  testaTemporario = false,
): Promise<TarefaParaWorker | null> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    await encerrarVencidos(tx, agora)
    let rotaLida: RotaNaFila | null = null
    const rota = async () => (rotaLida ??= await rotaNaFilaDoWorker(tx, workerId, agora))
    // o atendente do Decidir antes de tudo: o dono está esperando a resposta (D8); as ferramentas são as do crítico
    if (planeja && !bloqueado('critico')) {
      const atendimento = await pegarAtendimento(tx, workerId, agora, rota)
      if (atendimento) return atendimento
      // o pedido de usuário em triagem (F4): a análise vem antes do planejamento (e é curta)
      const analise = await pegarAnalise(tx, workerId, agora, rota)
      if (analise) return analise
    }
    for (const { id } of planeja ? await demandasEmPlanejamento(tx) : []) {
      const foto = await fotografar(tx, id)
      if (foto === null) continue
      const decisao = proximoTurno(foto, agora)
      if (decisao === null) continue
      if (decisao.tipo === 'avisar_dono') {
        await avisar(tx, id, decisao.texto, agora)
        continue
      }
      // este worker não tem as ferramentas do perfil: deixa para outro
      if (bloqueado(decisao.tipo === 'planejar' ? 'planejador' : 'critico')) continue
      // quem pensa é escolhido pela regra; sem conta Claude com cota neste worker, a vez espera (planejar
      // e criticar nunca saem do Claude, D1); o risco só sai do plano que vai nascer. Com fila na demanda, a
      // conta sai dela (F4), com o orçamento da chave
      const demanda = await tx.demanda.findUniqueOrThrow({
        where: { id },
        select: { id: true, modeloEscolhido: true, filaDeContas: true, tetosApiUsd: true },
      })
      const fila = await filaDaDemanda(tx, demanda)
      const roteamento = fila
        ? (await rota())(decisao.tipo, { risco: 'medio' }, demanda.modeloEscolhido, fila)
        : (await rota())(decisao.tipo, { risco: 'medio' })
      if (fila && roteamento.esperaDaFila?.motivo === 'teto') {
        await avisarTetoDaFila(tx, id, fila, agora)
      }
      const semChave = roteamento.rotada
      if (semChave === null) continue
      // chave de API que não abre: como sem conta livre, o turno espera
      const rotada = await comChave(semChave)
      if (rotada === null) continue
      const { escolha } = rotada
      const contaAnterior = fila ? await contaAtualDaDemanda(tx, id) : null
      const { pacote: p, repo, ateSeq } = await pacote(tx, id, decisao, foto.perguntasFeitas, agora)
      const turno = await tx.turnoDePlanejamento.create({
        data: {
          demandaId: id,
          finalidade: decisao.tipo,
          revisaoId: decisao.tipo === 'criticar' ? decisao.revisaoId : null,
          motivo: decisao.tipo === 'planejar' ? decisao.motivo : null,
          podePerguntar: p.podePerguntar,
          ateSeq,
          // o que o pacote leva do catálogo: a versão do plano grava exatamente isto (K1)
          conhecimento: p.conhecimento.map((c) => ({ itemId: c.id, versao: c.versao })),
          modelo: escolha.modelo,
          conta: escolha.conta,
          contaPrevista: rotada.contaPrevista,
          workerId,
          reservaExpiraEm: expiracao(agora),
          iniciadoEm: agora,
        },
        select: { id: true },
      })
      if (fila && escolha.conta !== null) {
        await avisarTrocaNaFila(tx, id, contaAnterior, escolha.conta, agora)
      }
      return {
        execucaoId: turno.id,
        etapaId: turno.id,
        geracao: 1,
        tipo: 'executar',
        finalidade: decisao.tipo,
        sha: null,
        verificacao: '',
        correcao: null,
        etapaChave: 'planejamento',
        tipoDaEtapa: 'leitura',
        instrucoes: '',
        papel: decisao.tipo === 'planejar' ? 'planejador' : 'critico',
        repo,
        prUrl: null,
        expiraEm: expiracao(agora).toISOString(),
        planejamento: p,
        modelo: escolha.modelo,
        conta: escolha.conta,
        executor: escolha.executor,
        orcamentoUsd: rotada.orcamentoUsd ?? null,
        ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
      }
    }
    return testa || testaTemporario
      ? oferecerTeste(tx, workerId, agora, testa ? reposDoTeste : false, testaTemporario)
      : null
  })
}

/** Desde quando contam as tentativas do teste: a última vez que o dono retomou ou destravou a demanda. */
export async function inicioDasTentativas(tx: Tx | typeof db, demandaId: string): Promise<Date> {
  const e = await tx.eventoDaDemanda.findFirst({
    where: { demandaId, tipo: { in: ['retomada', 'destravada'] } },
    orderBy: { seq: 'desc' },
    select: { em: true },
  })
  return e?.em ?? new Date(0)
}

/** Erro de configuração do teste (login, endereço, site subindo) espera antes de gastar outra tentativa. */
const ESPERA_DA_CONFIGURACAO_DO_TESTE_MS = 15 * 60_000

/**
 * Teste no navegador: a demanda chegou em "testada" com as telas do plano (`conteudo.qa`). Com `qa` na
 * config do repositório, o worker sobe o commit mergeado num ambiente temporário (não espera o ar);
 * sem ela, o repositório que se publica sozinho é testado no site, quando a versão no ar já tem o merge.
 * Um turno por commit; falha técnica tenta de novo com recuo (até 3).
 */
async function oferecerTeste(
  tx: Tx,
  workerId: string,
  agora: Date,
  /** Sites que o worker testa (null: todos; false: nenhum). */
  sites: readonly string[] | null | false,
  temporario: boolean,
): Promise<TarefaParaWorker | null> {
  const candidatas = await tx.demanda.findMany({
    // `entregueEm` já existe aqui: todas as partes feitas e a versão no ar vêm antes do teste
    where: { motor: 'v2', encerrada: null, etapaAtual: 'testada', espera: null },
    orderBy: { atualizadaEm: 'asc' },
    select: {
      id: true,
      telasAprovadas: true,
      partes: {
        where: { estado: { not: 'DESCARTADA' } },
        orderBy: { ordem: 'asc' },
        select: {
          estado: true,
          chegaAoAr: true,
          commitAlvo: true,
          repositorio: {
            select: {
              nomeCompleto: true,
              qaNaConfig: true,
              configuracaoDePublicacao: { select: { deployAutomatico: true, versaoNoAr: true } },
            },
          },
        },
      },
      planoOperacional: {
        select: {
          revisoes: {
            where: { aprovadaEm: { not: null } },
            orderBy: { numero: 'desc' },
            take: 1,
            select: { conteudo: true },
          },
        },
      },
    },
  })
  for (const d of candidatas) {
    const escolha = parteDoTeste(
      d.partes.map((p) => ({
        ...p,
        deployAutomatico: p.repositorio.configuracaoDePublicacao?.deployAutomatico === true,
        qaNaConfig: p.repositorio.qaNaConfig,
      })),
    )
    const rotas = (d.planoOperacional?.revisoes[0]?.conteudo as { qa?: unknown } | null)?.qa
    if (!escolha?.parte.commitAlvo || !Array.isArray(rotas) || rotas.length === 0) continue
    const { parte, modo } = escolha
    if (modo === 'ambiente' && !temporario) continue // outro worker sobe o ambiente
    if (modo === 'site') {
      const config = parte.repositorio.configuracaoDePublicacao
      // no ar: a versão conferida contém o commit (pode ser mais nova, com outras demandas depois)
      if (parte.estado !== 'NO_AR' && config?.versaoNoAr !== parte.commitAlvo) continue
      if (sites === false) continue
      if (sites !== null && !sites.includes(parte.repositorio.nomeCompleto)) continue // outro worker testa
    }
    const motivo = `commit:${parte.commitAlvo}`
    // retomar ou destravar a demanda recomeça as tentativas no mesmo commit
    const desde = await inicioDasTentativas(tx, d.id)
    const anteriores = await tx.turnoDePlanejamento.findMany({
      where: { demandaId: d.id, finalidade: 'testar', motivo, iniciadoEm: { gt: desde } },
      orderBy: { iniciadoEm: 'desc' },
      select: { encerradoEm: true, falhou: true, tentarDepoisDe: true, resultado: true },
    })
    if (anteriores.some((t) => t.encerradoEm === null || !t.falhou)) continue // em curso ou já testado
    // a sincronização trava para o dono; falha da máquina não gasta tentativa (D2)
    if (testeEsgotado(anteriores, MAX_FALHAS_DO_TESTE)) continue
    const ultimo = anteriores[0]
    if (ultimo?.tentarDepoisDe && ultimo.tentarDepoisDe > agora) continue
    // comparação visual (E20): a versão aprovada vigente de cada rota com tela, lida agora
    const comparacao = await aprovadasDoTeste(tx, d.id, rotas, d.telasAprovadas)
    const turno = await tx.turnoDePlanejamento.create({
      data: {
        demandaId: d.id,
        finalidade: 'testar',
        motivo,
        ...(comparacao.pedidas.length > 0
          ? { comparacoes: comparacao.pedidas as unknown as Prisma.InputJsonValue }
          : {}),
        modelo: 'playwright',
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
      finalidade: 'testar',
      sha: parte.commitAlvo,
      verificacao: '',
      correcao: null,
      etapaChave: 'teste-no-navegador',
      tipoDaEtapa: 'leitura',
      instrucoes: '',
      papel: 'qa',
      repo: parte.repositorio.nomeCompleto,
      prUrl: null,
      expiraEm: expiracao(agora).toISOString(),
      qa: {
        rotas: rotas as { rota: string; conferir: string }[],
        ...(modo === 'ambiente' ? { ambiente: true } : {}),
        ...(comparacao.enviadas.length > 0 ? { aprovadas: comparacao.enviadas } : {}),
      },
      modelo: null,
    }
  }
  return null
}

/** As telas aprovadas que o teste compara (E20): só as da demanda, na versão aprovada vigente. */
async function aprovadasDoTeste(
  tx: Tx,
  demandaId: string,
  rotas: unknown[],
  telasAprovadas: readonly string[],
) {
  const lidas = rotas.map((r) => {
    const tela = (r as { tela?: unknown } | null)?.tela
    return typeof tela === 'string' ? { tela } : {}
  })
  const pedidas = [...new Set(lidas.flatMap((r) => (r.tela ? [r.tela] : [])))]
  if (pedidas.length === 0) return { enviadas: [], pedidas: [] }
  const daDemanda = new Set((await telasDaDemanda(tx, telasAprovadas)).map((t) => t.telaId))
  const versoes = await tx.versaoDaTela.findMany({
    where: { telaId: { in: pedidas.filter((t) => daDemanda.has(t)) }, estado: 'aprovada' },
    select: { id: true, telaId: true, html: true },
  })
  const vigentes = new Map(
    versoes.map((v) => [v.telaId, { telaId: v.telaId, versaoId: v.id, html: v.html }]),
  )
  const livre = LIMITE_DAS_COMPARACOES - (await usadoNaDemanda(tx, demandaId, 'comparacao'))
  const r = aprovadasParaOTeste(lidas, vigentes, daDemanda, {
    semEspaco: livre < ESPACO_MINIMO_DAS_COMPARACOES,
  })
  return {
    // o HTML é conteúdo de fora: sem `<meta http-equiv>` (refresh, CSP), como no visualizador do Flow, e sem
    // `<link>` (preconnect e dns-prefetch resolveriam nomes fora da rota bloqueada)
    enviadas: r.enviadas.map((a) => ({ ...a, html: semLinks(semMetaHttpEquiv(a.html)) })),
    // a rota vai junto: o plano pode mudar até o resultado chegar
    pedidas: r.pedidas.map((p) => ({ ...p, rota: rotaDoQa(rotas[p.indice]) })),
  }
}

const rotaDoQa = (r: unknown) => {
  const rota = (r as { rota?: unknown } | null)?.rota
  return typeof rota === 'string' ? rota.slice(0, 200) : ''
}

/**
 * Grava a comparação visual do teste (E20), uma linha por tela pedida: `pronta` só com as três imagens desta
 * rota guardadas na demanda; o resto vira `falhou` com o motivo. Informação para o dono: nada aqui muda o
 * resultado do teste, e nada lança (a transação do teste não pode cair por causa da comparação).
 */
async function gravarComparacoes(
  tx: Tx,
  turno: LinhaDoTurno,
  demandaId: string,
  saida: unknown,
  capturas: readonly string[],
  agora: Date,
): Promise<void> {
  if (!Array.isArray(turno.comparacoes) || turno.comparacoes.length === 0) return
  const { linhas, descartadas } = comparacoesDoResultado(
    saida,
    turno.comparacoes as unknown as ComparacaoPedida[],
  )
  if (descartadas > 0) {
    log.warn({ turnoId: turno.id, descartadas }, 'teste no navegador: comparação fora do pedido')
  }
  const ids = linhas.flatMap((l) =>
    l.estado === 'pronta' ? [l.implementadaId, l.aprovadaId, l.diferencaId] : [],
  )
  const arquivos =
    ids.length === 0
      ? []
      : await tx.arquivoDaDemanda.findMany({
          where: { id: { in: ids }, demandaId, apagadoEm: null },
          select: { id: true, tipo: true, nome: true, tela: true },
        })
  const porId = new Map(arquivos.map((a) => [a.id, a]))
  const confere = (id: string, tipo: 'CAPTURA' | 'COMPARACAO', nome: string) => {
    const a = porId.get(id)
    return a !== undefined && a.tipo === tipo && a.nome === nome && a.tela === 'desktop'
  }
  await tx.comparacaoVisual.createMany({
    skipDuplicates: true,
    data: linhas.map((l) => {
      const base = {
        demandaId,
        turnoId: turno.id,
        telaId: l.telaId,
        versaoId: l.versaoId,
        rota: l.rota,
        criadaEm: agora,
      }
      if (l.estado === 'falhou') return { ...base, estado: 'falhou', motivo: l.motivo }
      const imagensCertas =
        capturas.includes(l.implementadaId) &&
        confere(l.implementadaId, 'CAPTURA', 'desktop.png') &&
        confere(l.aprovadaId, 'COMPARACAO', nomeDaImagemDaComparacao(l.indice, 'aprovada')) &&
        confere(l.diferencaId, 'COMPARACAO', nomeDaImagemDaComparacao(l.indice, 'diferenca'))
      if (!imagensCertas) {
        return { ...base, estado: 'falhou', motivo: 'as imagens da comparação não chegaram' }
      }
      return {
        ...base,
        estado: 'pronta',
        percentual: l.percentual,
        regioes: l.regioes,
        alturaAprovada: l.alturaAprovada,
        alturaImplementada: l.alturaImplementada,
        alturaComparada: l.alturaComparada,
        larguraComparada: l.larguraComparada ?? null,
        larguraImplementada: l.larguraImplementada ?? null,
        implementadaId: l.implementadaId,
        aprovadaId: l.aprovadaId,
        diferencaId: l.diferencaId,
      }
    }),
  })
}

export async function ehTurno(id: string): Promise<boolean> {
  return (await db.turnoDePlanejamento.count({ where: { id } })) > 0
}

export async function sinalizarTurno(
  workerId: string,
  turnoId: string,
  geracao: number,
  agora: Date,
): Promise<'renovado' | 'obsoleto'> {
  if (geracao !== 1) return 'obsoleto'
  const { count } = await db.turnoDePlanejamento.updateMany({
    where: { id: turnoId, workerId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
    data: { reservaExpiraEm: expiracao(agora) },
  })
  if (count === 0) return 'obsoleto'
  await db.workerDaFabrica.update({ where: { id: workerId }, data: { ultimoSinalEm: agora } })
  return 'renovado'
}

// ---------------------------------------------------------------- resultados

const ehUnicoRepetido = (erro: unknown) =>
  erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002'

type LinhaDoTurno = Prisma.TurnoDePlanejamentoGetPayload<object>

/** Turno da Fábrica: sempre de uma demanda (o do Estúdio é de uma ideia e não passa por aqui). */
function demandaDoTurno(turno: { demandaId: string | null }): string {
  if (turno.demandaId === null) throw new Error('turno sem demanda')
  return turno.demandaId
}

/** Falha do turno: o planejamento tenta de novo depois do recuo (ou do horário de volta da cota). */
async function falhar(
  tx: Tx,
  turno: LinhaDoTurno,
  resultado: Exclude<ResultadoDoTurno, { tipo: 'turno' }>,
  agora: Date,
): Promise<void> {
  // recuo pelas falhas seguidas desde a última mensagem do dono (a resposta dele zera a conta); turno do
  // Estúdio conta pela ideia
  let desde: Date | null
  let doMesmoAssunto: Prisma.TurnoDePlanejamentoWhereInput
  if (turno.ideiaId !== null) {
    desde = await ultimaFalaDoDonoNaIdeia(tx, turno.ideiaId)
    // cada turno do Estúdio (`conversar`, `desenhar`, `especialista`, `consolidar`, `criticar_plano`) conta as
    // falhas dele
    doMesmoAssunto = { ideiaId: turno.ideiaId, finalidade: turno.finalidade }
  } else {
    const demandaId = demandaDoTurno(turno)
    const doDono = await tx.mensagemDoPlanejamento.findFirst({
      where: { demandaId, autor: 'dono' },
      orderBy: { seq: 'desc' },
      select: { criadaEm: true },
    })
    desde = doDono?.criadaEm ?? null
    doMesmoAssunto =
      turno.finalidade === FINALIDADE_DO_ATENDIMENTO
        ? // cada mensagem do dono conta as falhas dela
          { finalidade: FINALIDADE_DO_ATENDIMENTO, motivo: turno.motivo }
        : turno.finalidade === FINALIDADE_DA_ANALISE
          ? { demandaId, finalidade: FINALIDADE_DA_ANALISE }
          : {
              demandaId,
              finalidade: turno.finalidade === 'testar' ? 'testar' : { in: [...DO_PLANEJAMENTO] },
            }
  }
  const recentes = await tx.turnoDePlanejamento.findMany({
    where: {
      ...doMesmoAssunto,
      id: { not: turno.id },
      encerradoEm: { not: null },
      iniciadoEm: { gt: desde ?? new Date(0) },
    },
    orderBy: { iniciadoEm: 'desc' },
    take: 10,
    select: { falhou: true, resultado: true },
  })
  let anteriores = 0
  for (const t of recentes) {
    if (!t.falhou) break
    anteriores++
  }
  // teste no navegador: a falha da máquina espera pela própria sequência (D2), sem gastar tentativa
  let deAmbiente = 0
  for (const t of recentes) {
    if (contaParaOTetoDoTeste(t) || !t.falhou) break
    deAmbiente++
  }
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: {
      encerradoEm: agora,
      reservaExpiraEm: null,
      falhou: true,
      tentarDepoisDe:
        // o atendente: o dono está esperando na conversa (D8)
        turno.finalidade === FINALIDADE_DO_ATENDIMENTO
          ? new Date(agora.getTime() + ESPERA_DO_ATENDENTE_MS)
          : turno.finalidade === 'testar' && resultado.tipo === 'erro_de_configuracao'
            ? new Date(agora.getTime() + ESPERA_DA_CONFIGURACAO_DO_TESTE_MS)
            : turno.finalidade === 'testar' && ehFalhaDeAmbiente(resultado)
              ? proximaTentativaDeAmbiente(deAmbiente + 1, agora)
              : proximaTentativa(resultado, anteriores + 1, agora),
      resultado: resultado as Prisma.InputJsonValue,
    },
  })
  // o pedido de mudança do turno volta à fila (ou falha na terceira, com o aviso ao dono)
  if (turno.finalidade === 'desenhar') await devolverPedidosParados(tx, agora)
  // o atendente: na terceira falha da mesma mensagem, o Flow avisa na conversa (D8)
  if (turno.finalidade === FINALIDADE_DO_ATENDIMENTO) {
    await depoisDaFalhaDoAtendimento(tx, turno, resultado, agora)
  }
  // a análise do pedido (F4): na terceira falha a demanda vai ao Decidir sem a análise
  if (turno.finalidade === FINALIDADE_DA_ANALISE) await depoisDaFalhaDaAnalise(tx, turno, agora)
  // o pedido de especialista também (E12)
  if (turno.finalidade === 'especialista') await devolverPedidosDeEspecialistaParados(tx, agora)
}

async function aplicarDoPlanejador(
  tx: Tx,
  turno: LinhaDoTurno,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  const lida = respostaDoPlanejadorSchema.safeParse(saida)
  if (!lida.success) return false
  const r = lida.data
  const demandaId = demandaDoTurno(turno)
  // no "vai sozinho" ou depois do limite de perguntas, pergunta é saída fora do pedido
  if (r.tipo === 'pergunta' && !turno.podePerguntar) return false
  if (r.tipo === 'pergunta') {
    await tx.mensagemDoPlanejamento.create({
      data: {
        demandaId,
        autor: 'fabrica',
        tipo: 'pergunta',
        texto: r.texto,
        pergunta: {
          contexto: r.contexto,
          opcoes: r.opcoes,
          ...(r.rascunho ? { rascunho: r.rascunho } : {}),
        } satisfies Omit<Pergunta, 'tipo' | 'texto'>,
        turnoId: turno.id,
        criadaEm: agora,
      },
    })
    return true
  }
  // o que o pacote deste turno levou do catálogo fica gravado na versão (K1)
  const doTurno = await tx.turnoDePlanejamento.findUniqueOrThrow({
    where: { id: turno.id },
    select: { conhecimento: true },
  })
  const consultados = Array.isArray(doTurno.conhecimento)
    ? (doTurno.conhecimento as { itemId: string; versao: string }[])
    : []
  const revisao = await proporRevisaoNa(
    tx,
    {
      demandaId,
      conteudo: r.conteudo,
      etapas: r.etapas,
      origem: 'planejador',
      modeloPlanejador: modelo,
      conhecimentoConsultado: consultados,
      ...(turno.motivo === 'orcamento' ? { motivo: 'orcamento' } : {}),
    },
    agora,
  )
  const texto =
    revisao.estado === 'invalida'
      ? `A versão ${revisao.numero} do plano não passou na conferência automática; estou refazendo.`
      : revisao.estado === 'aprovada'
        ? `Ajustei o plano (versão ${revisao.numero}) sem mudar o que você aprovou.`
        : resumoDaMudanca(r.conteudo)
          ? `Versão ${revisao.numero}: ${resumoDaMudanca(r.conteudo)}`
          : r.resumo || `Montei a versão ${revisao.numero} do plano; o crítico vai conferir.`
  await tx.mensagemDoPlanejamento.create({
    data: {
      demandaId,
      autor: 'fabrica',
      tipo: 'plano',
      texto,
      turnoId: turno.id,
      criadaEm: agora,
    },
  })
  // tela aprovada sem rota no teste no navegador (E20): não reprova, mas o dono fica sabendo
  if (revisao.estado !== 'invalida' && revisao.avisos.length > 0) {
    await avisar(tx, demandaId, revisao.avisos.join(' '), agora)
  }
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: { revisaoId: revisao.revisaoId },
  })
  return true
}

/** " Aprovado pelo plano mestre com 2 riscos médios: a; b." (decisão 3: o médio não para, mas fica visível). */
function riscosMedios(achados: readonly { gravidade: string; texto: string }[]): string {
  const medios = achados.filter((a) => a.gravidade === 'media').map((a) => a.texto.trim())
  if (medios.length === 0) return ''
  const n = medios.length === 1 ? '1 risco médio' : `${medios.length} riscos médios`
  return ` Aprovado pelo plano mestre com ${n}: ${medios.join('; ')}`
}

/** Versões do plano desde a última mensagem do dono (a mesma conta da foto do planejamento). */
async function revisoesDesdeODono(tx: Tx, demandaId: string): Promise<number> {
  const ultimaDoDono = await tx.mensagemDoPlanejamento.findFirst({
    where: { demandaId, autor: 'dono' },
    orderBy: { seq: 'desc' },
    select: { criadaEm: true },
  })
  return tx.revisaoDoPlano.count({
    where: { plano: { demandaId }, criadaEm: { gt: ultimaDoDono?.criadaEm ?? new Date(0) } },
  })
}

async function aplicarDoCritico(
  tx: Tx,
  turno: LinhaDoTurno,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  const lida = respostaDoCriticoSchema.safeParse(saida)
  if (!lida.success || turno.revisaoId === null) return false
  // a política decide pelo que os achados dizem; o veredito do agente fica registrado ao lado
  const critica = {
    ...lida.data,
    veredito: vereditoDaCritica(lida.data),
    vereditoDoCritico: lida.data.veredito,
  }
  const revisao = await tx.revisaoDoPlano.findUniqueOrThrow({
    where: { id: turno.revisaoId },
    select: {
      id: true,
      numero: true,
      estado: true,
      hash: true,
      conteudo: true,
      etapasPropostas: true,
      criadaEm: true,
      plano: {
        select: {
          demandaId: true,
          demanda: {
            select: {
              nivel: true,
              temTela: true,
              planoMestreId: true,
              criteriosDoPlano: true,
              escopoDoPlano: true,
            },
          },
        },
      },
    },
  })
  // o planejador já mandou outra versão: a crítica desta fica só registrada no turno
  if (revisao.estado !== 'validada') return true
  // no limite de versões sem o dono, a reprovada para de dar voltas: fica para ele aprovar assim mesmo ou ajustar
  const estado = estadoDepoisDaCritica(
    critica.veredito,
    await revisoesDesdeODono(tx, revisao.plano.demandaId),
  )
  const paraODonoDecidir = critica.veredito !== 'aprovado' && estado === 'criticada'
  await tx.revisaoDoPlano.update({
    where: { id: revisao.id },
    data: { critica: critica as Prisma.InputJsonValue, modeloCritico: modelo, estado },
  })
  // pedido do dono que esta versão não leu: a política não aprova; o planejador volta com a resposta dele
  const pedidoPendente = await pedidoNaoLidoPelaVersao(tx, revisao.plano.demandaId, revisao.id)
  const demanda = revisao.plano.demanda
  // o pedido de cliente fica gravado no escopo na aprovação do plano mestre (sem escopo legível, conta como dele)
  const escopo = lerEscopoDoPlano(demanda.escopoDoPlano)
  const filhaDeCliente = demanda.planoMestreId !== null && (escopo?.pedidoDoCliente ?? true)
  // filha de pedido de cliente nunca é aprovada sozinha. D88: a política geral (motivo técnico não chama o dono)
  // vale para a demanda avulsa; a filha de plano mestre segue o escopo que o dono aprovou nele (critérios,
  // repositórios e o que o plano declarou tocar), conferido logo abaixo
  // D92: o conserto da rodada da noite segue com crítico "ajustar" também; só arquivo de SEMPRE_O_DONO o segura
  const daRodadaDaNoite =
    !filhaDeCliente &&
    demanda.planoMestreId === null &&
    (await ehDaRodadaDaNoite(tx, revisao.plano.demandaId))
  const politica =
    !filhaDeCliente &&
    demanda.planoMestreId === null &&
    (critica.veredito === 'aprovado' || daRodadaDaNoite) &&
    !pedidoPendente &&
    aprovavelPelaPolitica({
      daRodadaDaNoite,
      nivel: nivelDe(revisao.plano.demanda.nivel),
      temTela: revisao.plano.demanda.temTela,
      conteudo: revisao.conteudo,
      critica: critica.veredito,
      achadosMedios: critica.achados.filter((a) => a.gravidade === 'media').map((a) => a.texto),
      etapas: (revisao.etapasPropostas ?? []) as {
        arquivos: string[]
        verificacao: string
        tipo: string
      }[],
    })
  // filha de plano mestre aprovado (decisão 3): dentro do escopo, sem bloqueador, a Fábrica segue sozinha;
  // achado médio não impede (fica como risco na crítica, visível na demanda)
  const doPlanoMestre =
    !politica &&
    critica.veredito === 'aprovado' &&
    !pedidoPendente &&
    demanda.planoMestreId !== null &&
    escopo !== null &&
    aprovavelPeloPlanoMestre({
      planoMestre: {
        pedidoDoCliente: escopo.pedidoDoCliente,
        criterios: demanda.criteriosDoPlano,
        repositorios: escopo.repositorios,
        toca: escopo.toca,
      },
      critica: critica.veredito,
      conteudo: revisao.conteudo,
      etapas: (revisao.etapasPropostas ?? []) as {
        arquivos: string[]
        verificacao: string
        tipo: string
        repositorioId: string
      }[],
    })
  if (politica || doPlanoMestre) {
    await aprovarRevisaoNa(
      tx,
      // crítico "ajustar" da rodada deixa a versão "validada": a política a aprova sem a crítica
      { revisaoId: revisao.id, hash: revisao.hash, semCritica: estado === 'validada' },
      { aprovadaPorId: null, politica: true, qual: politica ? 'vai_sozinho' : 'plano_mestre' },
      agora,
    )
  }
  const texto = politica
    ? `Aprovei a versão ${revisao.numero} pela política (${daRodadaDaNoite && critica.veredito !== 'aprovado' ? 'conserto da rodada da noite, sem esperar você' : 'vai sozinho, crítica aprovada'}) e comecei.${riscosMedios(critica.achados)}`
    : doPlanoMestre
      ? `Aprovei a versão ${revisao.numero} pela política do plano mestre aprovado (dentro do escopo, sem bloqueador) e comecei.${riscosMedios(critica.achados)}`
      : pedidoPendente
        ? `O crítico conferiu a versão ${revisao.numero}; vou incluir o que você pediu numa versão nova.`
        : critica.veredito === 'aprovado'
          ? `O plano (versão ${revisao.numero}) passou pela crítica e está pronto para você aprovar.`
          : paraODonoDecidir
            ? `O crítico ainda vê problemas na versão ${revisao.numero}, depois de ${MAX_REVISOES_SEM_O_DONO} versões. Você pode aprovar assim mesmo ou me dizer o que mudar.`
            : `O crítico pediu ajustes na versão ${revisao.numero}; estou refazendo.`
  await tx.mensagemDoPlanejamento.create({
    data: {
      demandaId: revisao.plano.demandaId,
      autor: 'fabrica',
      tipo: 'plano',
      texto,
      turnoId: turno.id,
      criadaEm: agora,
    },
  })
  return true
}

/**
 * O teste no navegador terminou: vira o evento `teste` da demanda (passou com capturas de computador e
 * celular conclui "testada"; falhou fica na "testada" esperando o dono, pela regra do Flow). Evento recusado (por
 * exemplo, sem as duas capturas) conta como falha do turno.
 */
async function aplicarDoTeste(
  tx: Tx,
  turno: LinhaDoTurno,
  _modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  const lida = resultadoDoTesteSchema.safeParse(saida)
  if (!lida.success) return false
  const demandaId = demandaDoTurno(turno)
  const r = await registrarEventoNa(tx, {
    demandaId,
    idExterno: `v2:${demandaId}:teste:${turno.id}`,
    evento: { tipo: 'teste', ator: 'fabrica', dados: lida.data },
    origem: 'fabrica',
    em: agora,
    contrato: 2,
  })
  const aceito = r.resultado === 'aplicado' || r.resultado === 'repetido'
  // a comparação visual (E20) só acompanha o teste aceito, e nunca muda o resultado dele
  if (r.resultado === 'aplicado') {
    // num savepoint: um erro aqui volta só a comparação, nunca o evento do teste
    await tx.$executeRaw`SAVEPOINT comparacao_visual`
    try {
      await gravarComparacoes(tx, turno, demandaId, saida, lida.data.capturas, agora)
      await tx.$executeRaw`RELEASE SAVEPOINT comparacao_visual`
    } catch (erro) {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT comparacao_visual`
      log.error(
        { turnoId: turno.id, erro: resumirErroParaLog(erro) },
        'teste no navegador: a comparação visual não foi gravada',
      )
    }
  }
  return aceito
}

/**
 * O evento guarda o resumo dos arquivos do turno (E9), não o HTML: caminho → sha256 e tamanho. O mesmo envio
 * repetido continua dando o mesmo resumo (`repetido`).
 */
function semOHtmlDosArquivos(r: ResultadoDoTurno): unknown {
  if (r.tipo !== 'turno' || r.arquivos === undefined) return r
  const arquivos = Object.fromEntries(
    Object.entries(r.arquivos).map(([caminho, html]) => [
      caminho,
      { sha256: createHash('sha256').update(html).digest('hex'), tamanho: html.length },
    ]),
  )
  return { ...r, arquivos }
}

/** Grava em `ferramentas.doCli` o uso do CLI que o worker contou (E21), validado; nada quando não há web. */
async function gravarFerramentasDoCli(tx: Tx, turnoId: string, r: ResultadoDoTurno): Promise<void> {
  if (r.tipo !== 'turno' || r.ferramentasDoCli === undefined) return
  const doCli = lerFerramentasDoCli(r.ferramentasDoCli)
  if (Object.keys(doCli).length === 0) return
  const atual = await tx.turnoDePlanejamento.findUnique({
    where: { id: turnoId },
    select: { ferramentas: true },
  })
  const f = atual?.ferramentas
  if (typeof f !== 'object' || f === null || Array.isArray(f)) return
  if (!lerFerramentasDoTurno(f).web) return
  await tx.turnoDePlanejamento.update({
    where: { id: turnoId },
    data: { ferramentas: { ...f, doCli } as Prisma.InputJsonValue },
  })
}

/**
 * Aplica o resultado de um turno uma única vez (mesmo `idExterno` e conteúdo: `repetido`). Saída fora do
 * formato conta como falha do turno; o planejamento tenta de novo e avisa o dono depois de 3 seguidas.
 */
export async function receberResultadoDoTurno(
  workerId: string,
  envio: {
    idExterno: string
    turnoId: string
    geracao: number
    resultado: ResultadoDoTurno
    tokens?: number
    /** Custo em US$ que o executor informou; ausente, `custoUsd` do turno fica nulo (conta como zero no gasto). */
    custoUsd?: number
  },
  agora: Date,
): Promise<'aplicado' | 'repetido' | 'conflito' | 'obsoleto'> {
  const dados = {
    turnoId: envio.turnoId,
    geracao: envio.geracao,
    resultado: semOHtmlDosArquivos(envio.resultado),
  }
  const jaRecebido = async (tx: Tx | typeof db) => {
    const anterior = await tx.eventoOperacional.findUnique({
      where: { idExterno: envio.idExterno },
      select: { tipo: true, dados: true, origem: true },
    })
    if (!anterior) return null
    const mesmo =
      anterior.tipo === 'resultado_do_turno' &&
      anterior.origem === `worker:${workerId}` &&
      jsonCanonico(anterior.dados) === jsonCanonico(dados)
    return mesmo ? 'repetido' : 'conflito'
  }
  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
      const anterior = await jaRecebido(tx)
      if (anterior !== null) return anterior
      const turno = await tx.turnoDePlanejamento.findUnique({ where: { id: envio.turnoId } })
      if (
        turno === null ||
        turno.encerradoEm !== null ||
        turno.workerId !== workerId ||
        envio.geracao !== 1
      ) {
        return 'obsoleto'
      }
      let r = envio.resultado
      if (r.tipo === 'turno') {
        // a conversa do Estúdio vai para o módulo dela antes do despacho da Fábrica (que exige demanda)
        const conversa = turno.finalidade === 'conversar'
        // a conversa, o especialista, o consolidar e o crítico do plano mestre gravam o resultado deles (o
        // `continuar`, os achados do crítico, a revisão do plano mestre, a crítica dela)
        const gravaOResultado =
          conversa ||
          turno.finalidade === 'especialista' ||
          turno.finalidade === 'consolidar' ||
          turno.finalidade === 'criticar_plano' ||
          turno.finalidade === 'detalhar_etapa'
        const aplicar = conversa
          ? aplicarDaConversa
          : turno.finalidade === FINALIDADE_DO_ATENDIMENTO
            ? aplicarDoAtendente
            : turno.finalidade === FINALIDADE_DA_ANALISE
              ? aplicarDaAnalise
              : turno.finalidade === 'especialista'
                ? aplicarDoEspecialista
                : turno.finalidade === 'desenhar'
                  ? aplicarDoDesenho
                  : turno.finalidade === 'consolidar'
                    ? aplicarDaConsolidacao
                    : turno.finalidade === 'criticar_plano'
                      ? aplicarDaCriticaDoPlano
                      : turno.finalidade === 'detalhar_etapa'
                        ? aplicarDetalhamento
                        : turno.finalidade === 'planejar'
                          ? aplicarDoPlanejador
                          : turno.finalidade === 'testar'
                            ? aplicarDoTeste
                            : aplicarDoCritico
        // revisão do #384: o agente do Estúdio pode ter lido um segredo (código do projeto, reunião) e copiado na
        // resposta; todo texto livre sai mascarado antes de gravar (o HTML de tela e os arquivos ficam como vieram)
        // o atendente leu o repositório: a resposta dele também sai mascarada
        const saida =
          (DO_ESTUDIO as readonly string[]).includes(turno.finalidade) ||
          turno.finalidade === FINALIDADE_DO_ATENDIMENTO ||
          turno.finalidade === FINALIDADE_DA_ANALISE
            ? mascararTextos(r.saida)
            : r.saida
        const ok = await aplicar(tx, turno, r.modelo, saida, agora, r.arquivos)
        if (ok) {
          await tx.turnoDePlanejamento.update({
            where: { id: turno.id },
            data: {
              encerradoEm: agora,
              reservaExpiraEm: null,
              modelo: r.modelo,
              // a conversa já gravou o resultado com o `continuar` do parceiro
              ...(gravaOResultado
                ? {}
                : { resultado: { tipo: 'turno', modelo: r.modelo } as Prisma.InputJsonValue }),
            },
          })
        } else {
          r = { tipo: 'saida_invalida', motivo: 'a resposta do agente não está no formato pedido' }
        }
      }
      if (r.tipo === 'incerto') r = { tipo: 'falha_tecnica', motivo: 'resultado incerto' }
      if (r.tipo !== 'turno') await falhar(tx, turno, r, agora)
      // E21: uso das ferramentas do CLI contado pelo worker, só com a web liberada no turno e só nomes conhecidos
      if (r.tipo === 'turno' && (DO_ESTUDIO as readonly string[]).includes(turno.finalidade)) {
        await gravarFerramentasDoCli(tx, turno.id, envio.resultado)
      }
      // tokens e custo gastos contam mesmo quando o turno falhou
      if (envio.tokens || envio.custoUsd !== undefined) {
        await tx.turnoDePlanejamento.update({
          where: { id: turno.id },
          data: {
            ...(envio.tokens ? { tokens: envio.tokens } : {}),
            ...(envio.custoUsd !== undefined ? { custoUsd: envio.custoUsd } : {}),
          },
        })
      }
      await tx.eventoOperacional.create({
        data: {
          idExterno: envio.idExterno,
          entidade: 'turno',
          entidadeId: turno.id,
          tipo: 'resultado_do_turno',
          origem: `worker:${workerId}`,
          dados: dados as Prisma.InputJsonValue,
          em: agora,
        },
      })
      return 'aplicado'
    })
  } catch (erro) {
    if (ehUnicoRepetido(erro)) return (await jaRecebido(db)) ?? 'conflito'
    throw erro
  }
}

// ---------------------------------------------------------------- dono

/**
 * O dono responde na conversa (texto livre e/ou uma opção da última pergunta). A resposta é a vez do
 * planejador: o próximo pedido de tarefa do worker leva o turno.
 */
/** A mensagem do dono quando ele só anexou a reunião (a mesma no Estúdio, E16). */
export { textoDoAnexo }

/**
 * `naTransacao`: grava dentro da transação de quem chama (que já tem a TRAVA_DO_PLANEJAMENTO, a primeira da
 * ordem das travas), para a resposta e o resto da escrita confirmarem ou desfazerem juntos.
 */
export async function responderNoPlanejamento(
  sujeito: Sujeito,
  demandaId: string,
  entrada: unknown,
  agora: Date = new Date(),
  naTransacao?: Prisma.TransactionClient,
): Promise<{ mensagemId: string }> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const lida = respostaDoDonoSchema.safeParse(entrada)
  if (!lida.success) throw new ErroDeDominio('Escreva uma resposta ou escolha uma opção.')
  const { texto, opcao, fonteId } = lida.data
  // a reunião anexada (K2): do projeto da demanda, visível para quem anexa e já transcrita
  let anexo: { titulo: string; data: Date } | null = null
  if (fonteId !== null) {
    const projeto = await (naTransacao ?? db).demanda.findUnique({
      where: { id: demandaId },
      select: { projetoId: true },
    })
    if (!projeto) throw new ErroDeDominio('Demanda não encontrada.')
    anexo = await reuniaoParaAnexar(sujeito, projeto.projetoId, fonteId)
  }
  const gravar = async (tx: Prisma.TransactionClient) => {
    const d = await tx.demanda.findUnique({
      where: { id: demandaId },
      select: { motor: true, encerrada: true, entregueEm: true },
    })
    if (!d || d.motor !== 'v2') throw new ErroDeDominio('Demanda não encontrada.')
    if (d.encerrada !== null || d.entregueEm !== null) {
      throw new ErroDeDominio('A demanda já foi entregue ou encerrada.')
    }
    if (opcao !== null) {
      // opção só vale para a pergunta ainda aberta (a última mensagem da conversa)
      const ultima = await tx.mensagemDoPlanejamento.findFirst({
        where: { demandaId },
        orderBy: { seq: 'desc' },
        select: { pergunta: true, tipo: true },
      })
      if (ultima?.tipo !== 'pergunta') {
        throw new ErroDeDominio('Essa pergunta já foi respondida.')
      }
      const opcoes = (
        (ultima?.pergunta as { opcoes?: { rotulo: string }[] } | null)?.opcoes ?? []
      ).map((o) => o.rotulo)
      if (!opcoes.includes(opcao))
        throw new ErroDeDominio('Essa opção não está na última pergunta.')
    }
    const m = await tx.mensagemDoPlanejamento.create({
      data: {
        demandaId,
        autor: 'dono',
        tipo: 'resposta',
        texto: texto || opcao || textoDoAnexo(anexo!),
        opcao,
        fonteId,
        usuarioId: sujeito.usuarioId,
        criadaEm: agora,
      },
      select: { id: true },
    })
    return { mensagemId: m.id }
  }
  if (naTransacao) return gravar(naTransacao)
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    return gravar(tx)
  })
}
