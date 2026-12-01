/**
 * O turno `consolidar` do plano mestre (P2, E13a) na fila do Estúdio: a vez (`vezDoPlanoMestre`), o pacote que o
 * worker leva ao parceiro e a aplicação da resposta (uma demanda ou um plano mestre). Quem aplica segura a
 * TRAVA_DO_PLANEJAMENTO e **nunca** abre demanda: a `uma` demanda é aberta fora dela (tarefa do E14b).
 * Ordem das travas: planejamento → ideia → linha da ideia → linha do plano mestre.
 */
import { Prisma, type TurnoDePlanejamento } from '@prisma/client'
import {
  historicoDasVersoes,
  type VersaoAnterior,
} from '@/modules/fabrica-operacao/contrato-do-planejamento'
import type { Rotada } from '@/modules/fabrica-operacao/roteamento'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { expiracao } from '@/modules/fabrica-operacao/turnos-reserva'
import type { ReuniaoNoPacote } from '@/modules/conhecimento/reunioes'
import { telasParaConsolidar } from './canvas-consolidacao'
import { respostaDaConsolidacaoSchema } from './contrato'
import { ferramentasLiberadas, modosDasFerramentas } from './ferramentas'
import { ehOrigem, lerEscopo, type NomeDaFerramenta } from './model'
import {
  baseDoPainel,
  ehEstadoDoPlanoMestre,
  hashDoPlanoMestre,
  lerBaseDoPainel,
  MOTIVOS_DA_CONSOLIDACAO,
  problemaDaUma,
  validarPlanoMestre,
  vezDoPlanoMestre,
  type ContextoDoPlanoMestre,
  type MotivoDaConsolidacao,
  type VezDoPlanoMestre,
} from './plano-mestre'
import { fontesEntregues, reunioesDaIdeia, type ReuniaoDeFora } from './reunioes-da-ideia'
import { TRAVA_DA_IDEIA } from './service'
import {
  falhasSemACota,
  lerPainel,
  MENSAGENS_NA_CONVERSA,
  textoDoAudio,
  type PacoteDaConversa,
} from './turno'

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
  /** Decisões do dono sobre os achados do crítico (E15a); vazio até lá. */
  decisoesSobreAchados: { revisao: number; texto: string; acao: string; nota: string | null }[]
  pedidoDoDono: string | null
  ferramentas: { liberadas: NomeDaFerramenta[]; web: boolean }
  limites: { rodadasDeFerramenta: 3; pedidosPorRodada: 3 }
  repositorio: string | null
  /** Reuniões anexadas e fontes da ideia já transcritas (E16): dado para dividir o trabalho. */
  reunioes: ReuniaoNoPacote[]
  reunioesDeFora: ReuniaoDeFora[]
}

const json = (v: unknown) => v as Prisma.InputJsonValue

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
  const plano = await tx.planoMestre.findUnique({ where: { ideiaId } })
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
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: { ideiaId, finalidade: 'consolidar', encerradoEm: { not: null } },
    orderBy: { iniciadoEm: 'desc' },
    take: 10,
    select: {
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
    select: { id: true, estado: true, motivo: true, criadaEm: true, problemas: true },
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
      revisao: ultima ? { id: ultima.id, estado: ultima.estado, critica: null } : null,
      pedidoDoDono: plano.pedidoDoDono !== null,
      invalidasSeguidas,
      rodadasSemODono: plano.rodadasSemODono,
      ultimoTurno: t
        ? { falhou: t.falhou, em: t.encerradoEm!, tentarDepoisDe: t.tentarDepoisDe }
        : null,
      falhasSeguidas,
      ultimoAvisoEm: plano.ultimoAvisoEm,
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

async function montarPacoteDaConsolidacao(
  tx: Tx,
  ideia: LinhaDaIdeia,
  plano: LinhaDoPlano,
  motivo: MotivoDaConsolidacao,
): Promise<PacoteDaConsolidacao> {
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
    select: { numero: true, estado: true, conteudo: true, problemas: true, critica: true },
  })
  const ultima = revisoes.at(-1)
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
  const padrao =
    projeto.repositorios.find((r) => r.id === plano.repositorioId) ?? projeto.repositorios[0]
  return {
    ideia: {
      titulo: ideia.titulo,
      origem: ehOrigem(ideia.origem) ? ideia.origem : 'ideia',
      projeto: { id: projeto.id, nome: projeto.nome },
      cliente,
    },
    motivo,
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
    projeto: {
      id: projeto.id,
      nome: projeto.nome,
      repositorios: projeto.repositorios.map((r) => ({ id: r.id, nome: r.nomeCompleto })),
      repositorioPadrao: plano.repositorioId,
    },
    telas,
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
    historico: historicoDasVersoes(revisoes, (ultima?.numero ?? 0) + 1),
    decisoesSobreAchados: [],
    pedidoDoDono: plano.pedidoDoDono,
    ferramentas: ferramentasDoPacote(ideia),
    limites: { rodadasDeFerramenta: 3, pedidosPorRodada: 3 },
    // a cópia só leitura do projeto, como na conversa: só com o projeto no escopo da ideia
    repositorio: lerProjeto ? (padrao?.nomeCompleto ?? null) : null,
    reunioes: reunioes.reunioes,
    reunioesDeFora: reunioes.deFora,
  }
}

/** As ferramentas da ideia, menos os desenhos: o `consolidar` nunca grava arquivo. */
function ferramentasDoPacote(ideia: LinhaDaIdeia): PacoteDaConsolidacao['ferramentas'] {
  const escopo = lerEscopo(ideia.escopo)
  return {
    liberadas: ferramentasLiberadas(
      { ferramentas: modosDasFerramentas(ideia.ferramentas), escopo },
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
    escolherConta: (ideia: LinhaDaIdeia) => Promise<Rotada | null>
  },
): Promise<TarefaParaWorker | 'pular' | null> {
  const lida = await vezDaIdeiaNoPlano(tx, ideia.id, e.turnoEmCurso, e.agora)
  if (lida === null) return null
  const { plano, vez } = lida
  if (vez.tipo === 'avisar_dono') {
    await avisarDoPlano(tx, plano, vez.texto, e.agora)
    return 'pular'
  }
  // `criticar_plano` entra no E15a
  if (vez.tipo !== 'consolidar') return null
  const rotada = await e.escolherConta(ideia)
  if (rotada === null) return 'pular'
  const pacote = await montarPacoteDaConsolidacao(tx, ideia, plano, vez.motivo)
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
async function painelDoPlano(tx: Tx, ideiaId: string, plano: LinhaDoPlano) {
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
  const plano = await tx.planoMestre.findUnique({ where: { ideiaId } })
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
