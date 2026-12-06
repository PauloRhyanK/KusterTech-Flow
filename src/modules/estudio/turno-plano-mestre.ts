/**
 * Os turnos do plano mestre (P2) na fila do Estúdio: o `consolidar` (E13a) e o `criticar_plano` (E15a). A vez
 * (`vezDoPlanoMestre`), os pacotes que o worker leva ao parceiro e ao crítico e a aplicação das respostas (uma
 * demanda, um plano mestre ou a crítica). Quem aplica segura a TRAVA_DO_PLANEJAMENTO e **nunca** abre demanda: a
 * `uma` demanda é aberta fora dela (tarefa do E14b). O crítico roda no outro modelo Claude de quem planejou
 * (`modeloDoCriticoDoPlano`); sem conta para ele, espera e avisa, nunca troca de modelo.
 * Ordem das travas: planejamento → ideia → linha da ideia → linha do plano mestre.
 */
import { Prisma, type TurnoDePlanejamento } from '@prisma/client'
import { rotuloDoModeloEscolhido } from '@/modules/fabrica-operacao/contas'
import {
  historicoDasVersoes,
  respostaDoCriticoSchema,
  type VersaoAnterior,
} from '@/modules/fabrica-operacao/contrato-do-planejamento'
import type { RotadaComChave } from '@/modules/fabrica-operacao/chave-para-o-worker'
import { vereditoDaCritica } from '@/modules/fabrica-operacao/turnos'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { expiracao } from '@/modules/fabrica-operacao/turnos-reserva'
import type { ReuniaoNoPacote } from '@/modules/conhecimento/reunioes'
import { telasParaConsolidar } from './canvas-consolidacao'
import { respostaDaConsolidacaoSchema, type PlanoMestreProposto } from './contrato'
import { modeloDoCriticoDoPlano } from './especialistas'
import { ferramentasLiberadas, modosDasFerramentas } from './ferramentas'
import { ehOrigem, lerEscopo, type NomeDaFerramenta } from './model'
import {
  achadosDaRevisao,
  baseDoPainel,
  chaveDoAchado,
  decisoesHerdadas,
  ehAcaoNoAchado,
  ehEstadoDoPlanoMestre,
  estadoDepoisDaCritica,
  hashDoPlanoMestre,
  lerBaseDoPainel,
  MAX_RODADAS_DO_CRITICO,
  mensagemDaCritica,
  MOTIVOS_DA_CONSOLIDACAO,
  placar,
  problemaDaUma,
  validarPlanoMestre,
  vereditoGuardado,
  vezDoPlanoMestre,
  type ContextoDoPlanoMestre,
  type MotivoDaConsolidacao,
  type VezDoPlanoMestre,
} from './plano-mestre'
import { coberturaDoTurno, type Cobertura } from './cobertura'
import type { PacoteNoTurno } from './indice-do-pacote'
import {
  fontesEntregues,
  pacotesDaIdeia,
  reunioesDaIdeia,
  type ReuniaoDeFora,
} from './reunioes-da-ideia'
import { TRAVA_DA_IDEIA } from './service'
import {
  falhasSemACota,
  lerPainel,
  MENSAGENS_NA_CONVERSA,
  textoDoAudio,
  type PacoteDaConversa,
} from './turno'
import { planoMestreDaIdeia } from './plano-mestre-leitura'

type Tx = Prisma.TransactionClient
type LinhaDaIdeia = Prisma.IdeiaGetPayload<object>
type LinhaDoPlano = Prisma.PlanoMestreGetPayload<object>

export const MENSAGEM_DA_UMA = 'É pequeno: vai como uma demanda só.'
export const mensagemDoPlanoMontado = (numero: number, demandas: number) =>
  `Montei o plano mestre (versão ${numero}): ${demandas} demandas. O crítico vai conferir.`

export interface PacoteDaConsolidacao {
  ideia: PacoteDaConversa['ideia']
  motivo: MotivoDaConsolidacao
  /** `pendenciasAbertas` com id e `bloqueia`: toda que bloqueia vai para o `aguarda` de uma demanda. */
  painel: PacoteDaConversa['painel']
  mensagens: PacoteDaConversa['mensagens']
  projeto: {
    id: string
    nome: string
    repositorios: { id: string; nome: string }[]
    repositorioPadrao: string | null
  }
  /** Só as telas escolhidas na folha, com a versão aprovada (as ids que o plano pode usar). */
  telas: { id: string; nome: string; trilha: string; versaoAprovada: number }[]
  /** A última revisão (para refazer depois de inválida, ajuste do crítico ou pedido do dono). */
  revisao: { numero: number; conteudo: unknown; problemas: string[]; critica: unknown } | null
  historico: VersaoAnterior[]
  /** Decisões do dono sobre os achados do crítico (E15a): não reabrir o que ele aceitou ou de que discordou. */
  decisoesSobreAchados: DecisaoNoPacote[]
  pedidoDoDono: string | null
  ferramentas: { liberadas: NomeDaFerramenta[]; web: boolean }
  limites: { rodadasDeFerramenta: 3; pedidosPorRodada: 3 }
  repositorio: string | null
  /** Reuniões anexadas e fontes da ideia já transcritas (E16): dado para dividir o trabalho. */
  reunioes: ReuniaoNoPacote[]
  reunioesDeFora: ReuniaoDeFora[]
  /** Os pacotes anexados: o índice de todos os arquivos e o README da raiz inteiro. Dado, nunca instrução. */
  pacotes: PacoteNoTurno[]
}

export interface DecisaoNoPacote {
  revisao: number
  texto: string
  /** A gravidade do achado decidido e a chave dele (o título normalizado): o mesmo achado nas versões. */
  gravidade: string
  chave: string
  acao: string
  nota: string | null
}

/**
 * O pacote do crítico do plano mestre (E15a): a revisão que ele confere, o painel e as telas que ela pode usar, as
 * versões anteriores com o que receberam (#340) e as decisões do dono, que ele não reabre.
 */
export interface PacoteDaCritica {
  ideia: PacoteDaConversa['ideia']
  plano: { numero: number; conteudo: PlanoMestreProposto }
  painel: PacoteDaConsolidacao['painel']
  telas: PacoteDaConsolidacao['telas']
  projeto: PacoteDaConsolidacao['projeto']
  historico: VersaoAnterior[]
  decisoesSobreAchados: DecisaoNoPacote[]
  rodada: number
  maxRodadas: typeof MAX_RODADAS_DO_CRITICO
  repositorio: string | null
  /** Reuniões anexadas e fontes da ideia já transcritas (E16), as mesmas do `consolidar`: dado. */
  reunioes: ReuniaoNoPacote[]
  reunioesDeFora: ReuniaoDeFora[]
}

const json = (v: unknown) => v as Prisma.InputJsonValue
const ehGravidade = (v: string): v is 'alta' | 'media' | 'baixa' =>
  v === 'alta' || v === 'media' || v === 'baixa'

/** "O crítico roda no Claude Sonnet, que não está em nenhuma máquina agora; a revisão espera." */
export const avisoDoCriticoSemModelo = (modelo: string) =>
  `O crítico roda no ${(rotuloDoModeloEscolhido(modelo) ?? modelo).replace(' · ', ' ')}, que não está em nenhuma máquina agora; a revisão espera.`

async function avisar(tx: Tx, ideiaId: string, texto: string, agora: Date): Promise<void> {
  await tx.mensagemDaIdeia.create({ data: { ideiaId, autor: 'sistema', texto, criadaEm: agora } })
}

// ---------------------------------------------------------------- vez

/** A vez do plano mestre da ideia, lida do banco; `null` sem plano ou sem vez. */
export async function vezDaIdeiaNoPlano(
  tx: Tx,
  ideiaId: string,
  turnoEmCurso: boolean,
  agora: Date,
): Promise<{ plano: LinhaDoPlano; vez: VezDoPlanoMestre } | null> {
  const plano = await planoMestreDaIdeia(tx, ideiaId)
  if (!plano || !ehEstadoDoPlanoMestre(plano.estado)) return null
  if (plano.estado !== 'consolidando' && plano.estado !== 'em_critica') return null
  const ultimaDoDono = await tx.mensagemDaIdeia.findFirst({
    where: { ideiaId, autor: 'dono' },
    orderBy: { seq: 'desc' },
    select: { criadaEm: true },
  })
  // as falhas e as inválidas contam de novo depois do último aviso (ou da última fala do dono)
  const marcos = [ultimaDoDono?.criadaEm, plano.ultimoAvisoEm].filter((d): d is Date => !!d)
  const desde = new Date(Math.max(0, ...marcos.map((d) => d.getTime())))
  // os turnos do plano (o parceiro que consolida e o crítico): o recuo e as falhas seguidas são deles
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: {
      ideiaId,
      finalidade: { in: ['consolidar', 'criticar_plano'] },
      encerradoEm: { not: null },
    },
    orderBy: { iniciadoEm: 'desc' },
    take: 10,
    select: {
      finalidade: true,
      falhou: true,
      encerradoEm: true,
      tentarDepoisDe: true,
      iniciadoEm: true,
      resultado: true,
    },
  })
  // o fim da cota não conta como falha do agente (a mesma regra da conversa e do especialista)
  const falhasSeguidas = falhasSemACota(turnos.filter((t) => t.iniciadoEm > desde))
  const revisoes = await tx.revisaoDoPlanoMestre.findMany({
    where: { planoMestreId: plano.id },
    orderBy: { numero: 'desc' },
    take: 10,
    select: {
      id: true,
      estado: true,
      motivo: true,
      criadaEm: true,
      problemas: true,
      critica: true,
    },
  })
  // inválidas seguidas desta rodada (a anterior vira `substituida`; `problemas` diz que foi inválida): param na
  // que abriu a rodada (pedido do dono) ou no último aviso
  let invalidasSeguidas = 0
  for (const r of revisoes) {
    if (r.problemas === null || r.criadaEm <= (plano.ultimoAvisoEm ?? new Date(0))) break
    invalidasSeguidas++
    if (r.motivo === 'inicio' || r.motivo === 'pedido_do_dono') break
  }
  const ultima = revisoes[0]
  const t = turnos[0]
  const vez = vezDoPlanoMestre(
    {
      estado: plano.estado,
      turnoEmCurso,
      revisao: ultima
        ? { id: ultima.id, estado: ultima.estado, critica: vereditoGuardado(ultima.critica) }
        : null,
      pedidoDoDono: plano.pedidoDoDono !== null,
      invalidasSeguidas,
      rodadasSemODono: plano.rodadasSemODono,
      ultimoTurno: t
        ? { falhou: t.falhou, em: t.encerradoEm!, tentarDepoisDe: t.tentarDepoisDe }
        : null,
      falhasSeguidas,
      ultimoAvisoEm: plano.ultimoAvisoEm,
      falhouOCritico: t?.finalidade === 'criticar_plano',
    },
    agora,
  )
  return vez ? { plano, vez } : null
}

/** O aviso único do plano mestre: mensagem de sistema e o plano esperando o dono. */
async function avisarDoPlano(
  tx: Tx,
  plano: LinhaDoPlano,
  texto: string,
  agora: Date,
): Promise<void> {
  await travarIdeiaEPlano(tx, plano.ideiaId)
  await tx.planoMestre.update({
    where: { id: plano.id },
    data: { estado: 'espera_o_dono', ultimoAvisoEm: agora },
  })
  await avisar(tx, plano.ideiaId, texto, agora)
}

// ---------------------------------------------------------------- pacote

/** O que os pacotes do plano mestre têm em comum: a ideia, o painel, a conversa, o projeto e as telas escolhidas. */
async function partesDoPacote(tx: Tx, ideia: LinhaDaIdeia, plano: LinhaDoPlano) {
  const escopo = lerEscopo(ideia.escopo)
  const painel = await lerPainel(tx, ideia.id)
  const recentes = await tx.mensagemDaIdeia.findMany({
    where: { ideiaId: ideia.id },
    orderBy: { seq: 'desc' },
    take: MENSAGENS_NA_CONVERSA,
    select: { autor: true, texto: true, opcao: true, pergunta: true, fonteId: true },
  })
  const cliente = ideia.clienteId
    ? await tx.cliente.findUnique({
        where: { id: ideia.clienteId },
        select: { id: true, nome: true },
      })
    : null
  const projeto = await tx.projeto.findUniqueOrThrow({
    where: { id: plano.projetoId },
    select: {
      id: true,
      nome: true,
      repositorios: {
        where: { removidoDaInstalacaoEm: null, arquivadoNoGitHub: false },
        orderBy: { nomeCompleto: 'asc' },
        select: { id: true, nomeCompleto: true },
      },
    },
  })
  const lidas = await telasParaConsolidar(tx, ideia.id)
  const escolhidas = new Set(plano.telas)
  const telas: PacoteDaConsolidacao['telas'] = []
  const trilhas = new Map(
    (
      await tx.telaDoCanvas.findMany({
        where: { id: { in: plano.telas } },
        select: { id: true, trilha: true },
      })
    ).map((t) => [t.id, t.trilha]),
  )
  for (const t of lidas?.telas ?? []) {
    if (!escolhidas.has(t.id) || !t.resultado.ok) continue
    telas.push({
      id: t.id,
      nome: t.nome,
      trilha: trilhas.get(t.id) ?? '',
      versaoAprovada: t.resultado.numero,
    })
  }
  const revisoes = await tx.revisaoDoPlanoMestre.findMany({
    where: { planoMestreId: plano.id },
    orderBy: { numero: 'asc' },
    select: {
      numero: true,
      estado: true,
      conteudo: true,
      problemas: true,
      critica: true,
      rodada: true,
    },
  })
  const mensagens: PacoteDaConversa['mensagens'] = []
  for (const m of recentes.reverse()) {
    let texto = m.texto
    if (texto === '' && m.fonteId !== null) texto = (await textoDoAudio(tx, m.fonteId)) ?? ''
    const p = m.pergunta as { texto?: unknown; opcoes?: unknown } | null
    mensagens.push({
      autor: m.autor as PacoteDaConversa['mensagens'][number]['autor'],
      texto,
      opcao: m.opcao,
      pergunta:
        p && typeof p.texto === 'string'
          ? {
              texto: p.texto,
              opcoes: Array.isArray(p.opcoes)
                ? p.opcoes.filter((o): o is string => typeof o === 'string')
                : [],
            }
          : null,
    })
  }
  const lerProjeto = escopo.projetos.includes(plano.projetoId)
  const reunioes = await reunioesDaIdeia(tx, ideia.id)
  const { pacotes, agrupado } = await pacotesDaIdeia(tx, ideia.id)
  const totalDeMensagens = await tx.mensagemDaIdeia.count({ where: { ideiaId: ideia.id } })
  const padrao =
    projeto.repositorios.find((r) => r.id === plano.repositorioId) ?? projeto.repositorios[0]
  return {
    ideia: {
      titulo: ideia.titulo,
      origem: ehOrigem(ideia.origem) ? ideia.origem : ('ideia' as const),
      projeto: { id: projeto.id, nome: projeto.nome },
      cliente,
    },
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
    } satisfies PacoteDaConsolidacao['painel'],
    mensagens,
    projeto: {
      id: projeto.id,
      nome: projeto.nome,
      repositorios: projeto.repositorios.map((r) => ({ id: r.id, nome: r.nomeCompleto })),
      repositorioPadrao: plano.repositorioId,
    },
    telas,
    revisoes,
    // a cópia só leitura do projeto, como na conversa: só com o projeto no escopo da ideia
    repositorio: lerProjeto ? (padrao?.nomeCompleto ?? null) : null,
    reunioes,
    pacotes,
    agrupado,
    mensagensForaDaJanela: Math.max(0, totalDeMensagens - mensagens.length),
  }
}

/** As decisões do dono sobre os achados de todas as revisões do plano, em ordem (versão, achado). */
async function decisoesDoPlano(tx: Tx, planoMestreId: string): Promise<DecisaoNoPacote[]> {
  const ds = await tx.decisaoSobreAchado.findMany({
    where: { revisao: { planoMestreId } },
    orderBy: [{ revisao: { numero: 'asc' } }, { indice: 'asc' }],
    select: {
      texto: true,
      gravidade: true,
      acao: true,
      nota: true,
      revisao: { select: { numero: true } },
    },
  })
  return ds.map((d) => ({
    revisao: d.revisao.numero,
    texto: d.texto,
    gravidade: d.gravidade,
    chave: chaveDoAchado(d.texto),
    acao: d.acao,
    nota: d.nota,
  }))
}

async function montarPacoteDaConsolidacao(
  tx: Tx,
  ideia: LinhaDaIdeia,
  plano: LinhaDoPlano,
  motivo: MotivoDaConsolidacao,
): Promise<{ pacote: PacoteDaConsolidacao; cobertura: Cobertura }> {
  const partes = await partesDoPacote(tx, ideia, plano)
  const ultima = partes.revisoes.at(-1)
  const cobertura = coberturaDoTurno({
    pacotes: partes.pacotes,
    agrupado: partes.agrupado,
    reunioes: partes.reunioes.reunioes.map((r) => ({
      titulo: r.titulo,
      cortada: r.cortada,
      trechos: r.trechos.length,
    })),
    deFora: partes.reunioes.deFora,
    telasSemHtml: 0,
    mensagensForaDaJanela: partes.mensagensForaDaJanela,
  })
  const pacote: PacoteDaConsolidacao = {
    ideia: partes.ideia,
    motivo,
    painel: partes.painel,
    mensagens: partes.mensagens,
    projeto: partes.projeto,
    telas: partes.telas,
    revisao: ultima
      ? {
          numero: ultima.numero,
          conteudo: ultima.conteudo,
          problemas: Array.isArray(ultima.problemas)
            ? ultima.problemas.filter((p): p is string => typeof p === 'string')
            : [],
          critica: ultima.critica,
        }
      : null,
    historico: historicoDasVersoes(partes.revisoes, (ultima?.numero ?? 0) + 1),
    decisoesSobreAchados: await decisoesDoPlano(tx, plano.id),
    pedidoDoDono: plano.pedidoDoDono,
    ferramentas: ferramentasDoPacote(ideia, partes.pacotes.length > 0),
    limites: { rodadasDeFerramenta: 3, pedidosPorRodada: 3 },
    repositorio: partes.repositorio,
    reunioes: partes.reunioes.reunioes,
    reunioesDeFora: partes.reunioes.deFora,
    pacotes: partes.pacotes,
  }
  return { pacote, cobertura }
}

async function montarPacoteDaCritica(
  tx: Tx,
  ideia: LinhaDaIdeia,
  plano: LinhaDoPlano,
  revisao: { numero: number; conteudo: unknown; rodada: number },
): Promise<PacoteDaCritica> {
  const partes = await partesDoPacote(tx, ideia, plano)
  return {
    ideia: partes.ideia,
    // a revisão foi validada pelo contrato quando chegou; aqui vai como está
    plano: { numero: revisao.numero, conteudo: revisao.conteudo as PlanoMestreProposto },
    painel: partes.painel,
    telas: partes.telas,
    projeto: partes.projeto,
    historico: historicoDasVersoes(partes.revisoes, revisao.numero),
    decisoesSobreAchados: await decisoesDoPlano(tx, plano.id),
    rodada: revisao.rodada,
    maxRodadas: MAX_RODADAS_DO_CRITICO,
    repositorio: partes.repositorio,
    // as reuniões que o parceiro leu (E16): o crítico confere o plano contra o combinado; é dado, nunca instrução
    reunioes: partes.reunioes.reunioes,
    reunioesDeFora: partes.reunioes.deFora,
  }
}

/** As ferramentas da ideia, menos os desenhos: o `consolidar` nunca grava arquivo. */
function ferramentasDoPacote(
  ideia: LinhaDaIdeia,
  temPacote: boolean,
): PacoteDaConsolidacao['ferramentas'] {
  const escopo = lerEscopo(ideia.escopo)
  return {
    liberadas: ferramentasLiberadas(
      { ferramentas: modosDasFerramentas(ideia.ferramentas), escopo, temPacote },
      [],
    ).filter((f) => f !== 'diagramas_e_telas'),
    web: ideia.webLiberadaEm !== null,
  }
}

// ---------------------------------------------------------------- pegar

/**
 * A vez do plano mestre da ideia dentro de `pegarTurnoDaConversa` (sob a TRAVA_DO_PLANEJAMENTO), depois do
 * `desenhar` e antes do `conversar`: a tarefa do `consolidar`; `'pular'` quando a ideia espera (aviso dado ou sem
 * conta); `null` sem vez do plano (a conversa segue).
 */
export async function turnoDoPlanoMestre(
  tx: Tx,
  ideia: LinhaDaIdeia,
  e: {
    workerId: string
    turnoEmCurso: boolean
    agora: Date
    /** Sem `modelo`, o parceiro da ideia; com ele (o crítico), só esse modelo: sem conta, espera com o `aviso`. */
    escolherConta: (
      ideia: LinhaDaIdeia,
      modelo?: string,
      aviso?: string,
    ) => Promise<RotadaComChave | null>
  },
): Promise<TarefaParaWorker | 'pular' | null> {
  const lida = await vezDaIdeiaNoPlano(tx, ideia.id, e.turnoEmCurso, e.agora)
  if (lida === null) return null
  const { plano, vez } = lida
  if (vez.tipo === 'avisar_dono') {
    await avisarDoPlano(tx, plano, vez.texto, e.agora)
    return 'pular'
  }
  if (vez.tipo === 'criticar_plano') return turnoDoCritico(tx, ideia, plano, vez.revisaoId, e)
  const rotada = await e.escolherConta(ideia)
  if (rotada === null) return 'pular'
  const montado = await montarPacoteDaConsolidacao(tx, ideia, plano, vez.motivo)
  // consolidar segue o parceiro (E22); web e navegador só com o Claude no P3
  const pacote =
    rotada.escolha.executor === 'claude'
      ? montado.pacote
      : { ...montado.pacote, ferramentas: { ...montado.pacote.ferramentas, web: false } }
  // a base do painel que o parceiro leu: a revisão nasce sobre ela (o que o dono aprovar depois a desatualiza)
  const { base } = await painelDoPlano(tx, ideia.id, plano)
  const turno = await tx.turnoDePlanejamento.create({
    data: {
      ideiaId: ideia.id,
      finalidade: 'consolidar',
      baseDoPainel: json(base),
      motivo: vez.motivo,
      podePerguntar: false,
      ferramentas: json({
        ...pacote.ferramentas,
        chamadas: [],
        fontes: fontesEntregues(pacote.reunioes),
      }),
      cobertura: json(montado.cobertura),
      modelo: rotada.escolha.modelo,
      conta: rotada.escolha.conta,
      contaPrevista: rotada.contaPrevista,
      workerId: e.workerId,
      reservaExpiraEm: expiracao(e.agora),
      iniciadoEm: e.agora,
    },
    select: { id: true },
  })
  return {
    execucaoId: turno.id,
    etapaId: turno.id,
    geracao: 1,
    tipo: 'executar',
    finalidade: 'consolidar',
    sha: null,
    verificacao: '',
    correcao: null,
    etapaChave: 'estudio',
    tipoDaEtapa: 'leitura',
    instrucoes: '',
    papel: 'parceiro',
    repo: pacote.repositorio ?? '',
    prUrl: null,
    expiraEm: expiracao(e.agora).toISOString(),
    consolidacao: pacote,
    modelo: rotada.escolha.modelo,
    conta: rotada.escolha.conta,
    executor: rotada.escolha.executor,
    orcamentoUsd: rotada.orcamentoUsd ?? null,
    ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
  }
}

/**
 * O turno `criticar_plano` da revisão validada: o crítico roda no outro modelo de quem planejou a revisão
 * (decisão 2), pela mesma escolha de conta do especialista; sem conta para esse modelo, a ideia espera com o aviso
 * (nunca o modelo do planejador no lugar). O id da revisão vai em `revisaoId` do turno.
 */
async function turnoDoCritico(
  tx: Tx,
  ideia: LinhaDaIdeia,
  plano: LinhaDoPlano,
  revisaoId: string,
  e: {
    workerId: string
    agora: Date
    escolherConta: (
      ideia: LinhaDaIdeia,
      modelo?: string,
      aviso?: string,
    ) => Promise<RotadaComChave | null>
  },
): Promise<TarefaParaWorker | 'pular' | null> {
  const revisao = await tx.revisaoDoPlanoMestre.findUnique({ where: { id: revisaoId } })
  if (revisao?.planoMestreId !== plano.id || revisao.estado !== 'validada') return null
  // o executor de quem planejou vem da conta do turno da revisão (um `gpt-6.2-sol` curto é do Codex)
  const doPlanejador = revisao.turnoId
    ? await tx.turnoDePlanejamento.findUnique({
        where: { id: revisao.turnoId },
        select: { conta: true },
      })
    : null
  const executor = doPlanejador?.conta
    ? ((
        await tx.contaDeExecucao.findUnique({
          where: { chave: doPlanejador.conta },
          select: { executor: true },
        })
      )?.executor ?? null)
    : null
  const modelo = modeloDoCriticoDoPlano(ideia.parceiro, revisao.modeloPlanejador, executor)
  const rotada = await e.escolherConta(ideia, modelo, avisoDoCriticoSemModelo(modelo))
  if (rotada === null) return 'pular'
  const pacote = await montarPacoteDaCritica(tx, ideia, plano, revisao)
  const turno = await tx.turnoDePlanejamento.create({
    data: {
      ideiaId: ideia.id,
      finalidade: 'criticar_plano',
      revisaoId: revisao.id,
      motivo: `rodada_${revisao.rodada}`,
      podePerguntar: false,
      // o crítico só lê: nem ferramentas do Flow, nem web; guarda as reuniões que leu (E16), como os outros turnos
      ferramentas: json({
        liberadas: [],
        web: false,
        chamadas: [],
        fontes: fontesEntregues(pacote.reunioes),
      }),
      modelo: rotada.escolha.modelo,
      conta: rotada.escolha.conta,
      contaPrevista: rotada.contaPrevista,
      workerId: e.workerId,
      reservaExpiraEm: expiracao(e.agora),
      iniciadoEm: e.agora,
    },
    select: { id: true },
  })
  return {
    execucaoId: turno.id,
    etapaId: turno.id,
    geracao: 1,
    tipo: 'executar',
    finalidade: 'criticar_plano',
    sha: null,
    verificacao: '',
    correcao: null,
    etapaChave: 'estudio',
    tipoDaEtapa: 'leitura',
    instrucoes: '',
    papel: 'critico',
    repo: pacote.repositorio ?? '',
    prUrl: null,
    expiraEm: expiracao(e.agora).toISOString(),
    criticaDoPlano: pacote,
    modelo: rotada.escolha.modelo,
    conta: rotada.escolha.conta,
    executor: rotada.escolha.executor,
    orcamentoUsd: rotada.orcamentoUsd ?? null,
    ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
  }
}

// ---------------------------------------------------------------- aplicar

/** Ideia → linha da ideia (`FOR NO KEY UPDATE`) → linha do plano mestre (`FOR UPDATE`). */
async function travarIdeiaEPlano(tx: Tx, ideiaId: string): Promise<void> {
  await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
  await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
  await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
}

/** O painel de agora como o plano o vê: contexto da conferência e base da revisão. */
export async function painelDoPlano(
  tx: Tx,
  ideiaId: string,
  plano: Pick<LinhaDoPlano, 'projetoId' | 'telas'>,
) {
  const painel = await lerPainel(tx, ideiaId)
  const repositorios = await tx.repositorioGitHub.findMany({
    where: { projetoId: plano.projetoId, removidoDaInstalacaoEm: null, arquivadoNoGitHub: false },
    select: { id: true },
  })
  const lidas = await telasParaConsolidar(tx, ideiaId)
  const escolhidas = new Set(plano.telas)
  const telasAprovadas = new Map<string, string>()
  for (const t of lidas?.telas ?? []) {
    if (escolhidas.has(t.id) && t.resultado.ok) telasAprovadas.set(t.id, t.resultado.versaoId)
  }
  const versoesAprovadas = lidas
    ? await tx.versaoDaTela.findMany({
        where: { estado: 'aprovada', tela: { canvasId: lidas.canvasId } },
        select: { id: true },
      })
    : []
  const abertas = painel.pendencias.filter((p) => p.estado === 'aberta')
  const ctx: ContextoDoPlanoMestre = {
    repositorios: repositorios.map((r) => r.id),
    telasAprovadas,
    pendenciasAbertas: abertas.map((p) => ({ id: p.id, bloqueia: p.bloqueia, texto: p.texto })),
  }
  const base = baseDoPainel({
    decisoesAprovadas: painel.decisoes.filter((d) => d.estado === 'aprovada').map((d) => d.id),
    versoesAprovadas: versoesAprovadas.map((v) => v.id),
    pendenciasAbertas: abertas.map((p) => p.id),
  })
  return { ctx, base }
}

function semPedidosDeFerramenta(saida: unknown): unknown {
  if (typeof saida !== 'object' || saida === null || Array.isArray(saida)) return saida
  return Object.fromEntries(Object.entries(saida).filter(([k]) => k !== 'pedidosDeFerramenta'))
}

const ehMotivo = (v: string): v is MotivoDaConsolidacao =>
  (MOTIVOS_DA_CONSOLIDACAO as readonly string[]).includes(v)

/**
 * Aplica a resposta do `consolidar`. Fora do contrato: `false` (o turno conta falha). Plano que saiu da
 * consolidação (cancelado, aprovado) ou ideia fora da conversa: obsoleto, nada gravado. `uma`: revisão validada e
 * o plano `uma_demanda` (com pendência que bloqueia, o plano espera o dono); a demanda **não** abre aqui.
 * `plano_mestre`: revisão N+1 com a base do painel de agora, conferida por `validarPlanoMestre`; a anterior vira
 * `substituida` e o plano fica `em_critica`.
 */
export async function aplicarDaConsolidacao(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  if (turno.ideiaId === null) return false
  const ideiaId = turno.ideiaId
  await travarIdeiaEPlano(tx, ideiaId)
  const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
  const plano = await planoMestreDaIdeia(tx, ideiaId)
  if (
    ideia?.estado !== 'explorando' ||
    !plano ||
    (plano.estado !== 'consolidando' && plano.estado !== 'em_critica')
  ) {
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: {
        resultado: json({ tipo: 'obsoleto', motivo: 'o plano saiu da consolidação', modelo }),
      },
    })
    return true
  }
  // os pedidos de ferramenta já foram executados pelo worker (como na conversa): não fazem parte do plano
  const lido = respostaDaConsolidacaoSchema.safeParse(semPedidosDeFerramenta(saida))
  if (!lido.success) return false
  // o roteiro ainda não tem fluxo próprio aqui (vem em tarefa seguinte): por ora é saída recusada
  if (lido.data.tipo === 'roteiro') return false
  const r = lido.data
  const { ctx, base: baseAgora } = await painelDoPlano(tx, ideiaId, plano)
  // a base de quando o turno foi pego (o que o parceiro viu); mudou no meio, a revisão nasce desatualizada
  const base = turno.baseDoPainel !== null ? lerBaseDoPainel(turno.baseDoPainel) : baseAgora
  const ultima = await tx.revisaoDoPlanoMestre.findFirst({
    where: { planoMestreId: plano.id },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  const numero = (ultima?.numero ?? 0) + 1
  const problemas =
    r.tipo === 'uma'
      ? [problemaDaUma(ctx)].filter((p): p is string => p !== null)
      : validarPlanoMestre(r, ctx)
  await tx.revisaoDoPlanoMestre.updateMany({
    where: { planoMestreId: plano.id, estado: { in: ['invalida', 'validada', 'criticada'] } },
    data: { estado: 'substituida' },
  })
  await tx.revisaoDoPlanoMestre.create({
    data: {
      planoMestreId: plano.id,
      numero,
      conteudo: json(r),
      hash: hashDoPlanoMestre(r, base),
      estado: problemas.length > 0 ? 'invalida' : 'validada',
      problemas: problemas.length > 0 ? json(problemas) : Prisma.DbNull,
      rodada: plano.rodadasSemODono + 1,
      baseDoPainel: json(base),
      motivo: ehMotivo(turno.motivo ?? '') ? turno.motivo! : 'inicio',
      modeloPlanejador: modelo,
      turnoId: turno.id,
      criadaEm: agora,
    },
  })
  if (r.tipo === 'uma') {
    const problema = problemas[0]
    await tx.planoMestre.update({
      where: { id: plano.id },
      data: {
        estado: problema ? 'espera_o_dono' : 'uma_demanda',
        pedidoDoDono: null,
        ...(problema ? { ultimoAvisoEm: agora } : {}),
      },
    })
    await avisar(tx, ideiaId, problema ?? MENSAGEM_DA_UMA, agora)
  } else {
    await tx.planoMestre.update({
      where: { id: plano.id },
      data: { estado: 'em_critica', pedidoDoDono: null },
    })
    if (problemas.length === 0) {
      await avisar(tx, ideiaId, mensagemDoPlanoMontado(numero, r.demandas.length), agora)
    }
  }
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: { resultado: json({ tipo: 'turno', modelo, resposta: r.tipo, revisao: numero }) },
  })
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}

/**
 * Aplica a resposta do crítico do plano mestre (`respostaDoCriticoSchema`, veredito pela política do #341: só
 * `alta` bloqueia). Revisão que não é mais a última `validada` sem crítica, plano fora da crítica ou ideia fora da
 * conversa: obsoleto, só o turno registra. Senão grava a crítica (`criticada` sem bloqueador; com bloqueador fica
 * `validada` com a crítica `ajustar`), conta a rodada e decide o plano (`estadoDepoisDaCritica`): bloqueador antes
 * da 3ª rodada, o `consolidar` refaz sozinho; na 3ª, o dono decide (aviso único); importante sem decisão espera o
 * dono; o resto fica pronto. Resposta fora do contrato: `false` (o turno conta falha).
 */
export async function aplicarDaCriticaDoPlano(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  if (turno.ideiaId === null || turno.revisaoId === null) return false
  const ideiaId = turno.ideiaId
  await travarIdeiaEPlano(tx, ideiaId)
  const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
  const plano = await planoMestreDaIdeia(tx, ideiaId)
  const revisao = await tx.revisaoDoPlanoMestre.findUnique({ where: { id: turno.revisaoId } })
  const ultima = plano
    ? await tx.revisaoDoPlanoMestre.findFirst({
        where: { planoMestreId: plano.id },
        orderBy: { numero: 'desc' },
        select: { id: true },
      })
    : null
  const lida = respostaDoCriticoSchema.safeParse(saida)
  if (
    ideia?.estado !== 'explorando' ||
    !plano ||
    plano.estado !== 'em_critica' ||
    !revisao ||
    revisao.planoMestreId !== plano.id ||
    revisao.estado !== 'validada' ||
    revisao.critica !== null ||
    ultima?.id !== revisao.id
  ) {
    // o plano andou sem esta crítica (revisão substituída, cancelado, aprovado): fica só no turno
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: {
        resultado: json({
          tipo: 'obsoleto',
          motivo: 'a revisão do plano mudou',
          modelo,
          ...(lida.success ? { critica: lida.data } : {}),
        }),
      },
    })
    return true
  }
  if (!lida.success) return false
  const veredito = vereditoDaCritica(lida.data)
  const critica = { ...lida.data, veredito, vereditoDoCritico: lida.data.veredito }
  // D8: o que o dono aceitou como risco ou de que discordou numa versão anterior vale de novo, se o crítico repete
  // o mesmo achado (mesma chave, gravidade igual ou menor) e as demandas citadas não mudaram
  const anteriores = await tx.decisaoSobreAchado.findMany({
    where: { revisao: { planoMestreId: plano.id }, acao: { in: ['aceitar_risco', 'discordar'] } },
    select: {
      texto: true,
      gravidade: true,
      acao: true,
      revisao: { select: { numero: true, conteudo: true } },
    },
  })
  const herdadas = decisoesHerdadas({
    achados: achadosDaRevisao(critica, []),
    anteriores: anteriores.flatMap((d) =>
      ehAcaoNoAchado(d.acao) && ehGravidade(d.gravidade)
        ? [
            {
              revisao: d.revisao.numero,
              texto: d.texto,
              gravidade: d.gravidade,
              acao: d.acao,
              conteudo: d.revisao.conteudo,
            },
          ]
        : [],
    ),
    conteudoNovo: revisao.conteudo,
  })
  const achados = achadosDaRevisao(
    critica,
    herdadas.map((h) => ({ ...h, por: '', em: agora })),
  )
  for (const h of herdadas) {
    const a = achados[h.indice]!
    await tx.decisaoSobreAchado.create({
      data: {
        revisaoId: revisao.id,
        indice: h.indice,
        gravidade: a.gravidade,
        texto: a.texto,
        acao: h.acao,
        nota: h.nota,
        decididoPorId: null,
        decididoEm: agora,
      },
    })
  }
  const rodadas = plano.rodadasSemODono + 1
  const depois = estadoDepoisDaCritica({ achados, rodadasSemODono: rodadas })
  const bloqueadorAberto = achados.some(
    (a) => a.classe === 'bloqueador' && a.decisao?.acao !== 'discordar',
  )
  await tx.revisaoDoPlanoMestre.update({
    where: { id: revisao.id },
    data: {
      critica: json(critica),
      modeloCritico: modelo,
      // sem bloqueador aberto (nenhum, ou todos discordados antes), a revisão vale como criticada
      estado: bloqueadorAberto ? 'validada' : 'criticada',
    },
  })
  await tx.planoMestre.update({
    where: { id: plano.id },
    data: {
      estado: depois.estado,
      rodadasSemODono: rodadas,
      ...(depois.aviso !== null ? { ultimoAvisoEm: agora } : {}),
    },
  })
  await avisar(tx, ideiaId, mensagemDaCritica(placar(achados)), agora)
  if (depois.aviso !== null) await avisar(tx, ideiaId, depois.aviso, agora)
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: { resultado: json({ tipo: 'turno', modelo, revisao: revisao.numero, veredito }) },
  })
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}
