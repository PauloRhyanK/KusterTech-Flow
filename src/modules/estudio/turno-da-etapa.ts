/**
 * O turno `detalhar_etapa` (pacotes grandes, spec 3.4): com o roteiro aprovado, cada etapa que pode começar
 * (`detalhando`, ver `etapas-do-roteiro.ts`) é detalhada sozinha, uma por vez por ideia, pelo mesmo parceiro do
 * `consolidar`. A resposta é um plano mestre (2–8 demandas), `uma` demanda ou `dividir` a etapa em 2 ou 3. O plano
 * da etapa nasce como um `PlanoMestre` com `etapaId` e segue o caminho de sempre (`gravarRevisaoDoPlano`, o crítico
 * `criticar_plano`); aprovado pelo crítico, as filhas abrem sozinhas em `etapa-automatica.ts`. `dividir` só avisa
 * o dono; a terceira divisão da mesma origem para a etapa. O turno guarda a etapa no `motivo` (`etapa:<id>:<motivo>`).
 */
import { Prisma, type TurnoDePlanejamento } from '@prisma/client'
import type { RotadaComChave } from '@/modules/fabrica-operacao/chave-para-o-worker'
import type { TarefaParaWorker } from '@/modules/fabrica-operacao/service'
import { expiracao } from '@/modules/fabrica-operacao/turnos-reserva'
import { EVENTOS_DA_RESSALVA, ressalvaDaDemanda } from '@/modules/demandas/ressalva'
import { respostaDoDetalhamentoSchema, type EtapaDoRoteiro } from './contrato'
import { comoGuardadas, etapasParaDetalhar, pararEtapa } from './etapas-do-roteiro'
import {
  MOTIVOS_DA_CONSOLIDACAO,
  telasSemDesenho,
  vezDoPlanoMestre,
  type MotivoDaConsolidacao,
  type VezDoPlanoMestre,
} from './plano-mestre'
import { planoMestreDaEtapa, planoMestreDaIdeia } from './plano-mestre-leitura'
import {
  antecessoras,
  aplicarDivisao,
  MAX_DIVISOES,
  mensagemDaParada,
  type EtapaGuardada,
  type MotivoDaParada,
} from './roteiro'
import type { PacoteNoTurno } from './indice-do-pacote'
import { fontesEntregues } from './reunioes-da-ideia'
import { falhasSemACota } from './turno'
import {
  avisar,
  avisarDoPlano,
  gravarRevisaoDoPlano,
  montarPacoteDaConsolidacao,
  painelDoPlano,
  semPedidosDeFerramenta,
  travarIdeiaEPlano,
  turnoDoCritico,
  type TurnosDoPlano,
  vezDoPlano,
  type PacoteDaConsolidacao,
} from './turno-plano-mestre'

type Tx = Prisma.TransactionClient
type LinhaDaIdeia = Prisma.IdeiaGetPayload<object>
type LinhaDoPlano = Prisma.PlanoMestreGetPayload<object>
type LinhaDaEtapa = Prisma.EtapaDoRoteiroGetPayload<object>

/** Um pacote com os materiais da etapa marcados (`daEtapa`) no índice ou nas pastas. Dado, nunca instrução. */
export type PacoteDaEtapaNoTurno = Omit<PacoteNoTurno, 'indice' | 'pastas'> & {
  indice: (NonNullable<PacoteNoTurno['indice']>[number] & { daEtapa: boolean })[] | null
  pastas: (NonNullable<PacoteNoTurno['pastas']>[number] & { daEtapa: boolean })[] | null
}

export interface PacoteDoDetalhamento extends Omit<PacoteDaConsolidacao, 'pacotes'> {
  /** O roteiro aprovado: o resumo e todas as etapas (as substituídas dizem as mudanças já feitas). */
  roteiro: {
    resumo: string
    etapas: Pick<
      EtapaGuardada,
      'chave' | 'titulo' | 'objetivo' | 'dependeDe' | 'estado' | 'origem'
    >[]
  }
  /** A etapa que este turno detalha, e quantas divisões ainda restam à origem dela. */
  etapa: EtapaDoRoteiro & { divisoesRestantes: number }
  pacotes: PacoteDaEtapaNoTurno[]
  /** O que já foi feito: as demandas filhas das etapas de que esta depende (direta ou indiretamente) (título, critérios, quando foi ao ar, ressalva). */
  feito: {
    etapa: { chave: string; titulo: string; objetivo: string }
    demandas: { titulo: string; criterios: string[]; noArEm: Date | null; ressalva?: string }[]
  }[]
  /** As pendências abertas (`daEtapa`: no `aguarda` desta etapa) e as decisões aprovadas do dono. */
  pendenciasAbertas: { id: string; texto: string; bloqueia: boolean; daEtapa: boolean }[]
  decisoes: { id: string; texto: string }[]
}

export const mensagemDaDivisao = (chave: string, novas: readonly string[], motivo: string) =>
  `Dividi a etapa ${chave} em ${novas.join(', ')}: ${motivo}`
export const avisoDasDivisoesEsgotadas = (chave: string) =>
  `A etapa ${chave} pediu para ser dividida mais uma vez, além do limite de divisões. Ela parou e espera você.`

const json = (v: unknown) => v as Prisma.InputJsonValue
const numero = (chave: string) => Number(chave.slice(1))
/** O plano que ainda não existe (a etapa nunca foi detalhada): nenhuma revisão nem decisão tem este id. */
const SEM_PLANO = '00000000-0000-0000-0000-000000000000'

const MOTIVO_DO_TURNO = /^etapa:([0-9a-f-]{36}):([a-z_]+)$/
const motivoDoTurno = (etapaId: string, motivo: MotivoDaConsolidacao) =>
  `etapa:${etapaId}:${motivo}`
function lerMotivoDoTurno(
  motivo: string | null,
): { etapaId: string; motivo: MotivoDaConsolidacao } | null {
  const m = MOTIVO_DO_TURNO.exec(motivo ?? '')
  if (!m || !(MOTIVOS_DA_CONSOLIDACAO as readonly string[]).includes(m[2]!)) return null
  return { etapaId: m[1]!, motivo: m[2] as MotivoDaConsolidacao }
}

const emAberto = (estado: string) => estado === 'consolidando' || estado === 'em_critica'

// ---------------------------------------------------------------- vez

/**
 * A etapa da vez no roteiro aprovado da ideia: a primeira (pela chave) em `detalhando` ainda sem plano ou com o
 * plano se fechando (o parceiro refaz ou o crítico confere). As que esperam o dono ou a aprovação não seguram as
 * outras.
 */
async function etapaDaVez(
  tx: Tx,
  ideiaId: string,
): Promise<{ etapa: LinhaDaEtapa; plano: LinhaDoPlano | null } | null> {
  const roteiro = await tx.roteiro.findUnique({
    where: { ideiaId },
    select: { id: true, estado: true },
  })
  if (roteiro?.estado !== 'aprovado') return null
  const etapas = await tx.etapaDoRoteiro.findMany({
    where: { roteiroId: roteiro.id, estado: 'detalhando' },
    include: { planoMestre: true },
  })
  const achada = etapas
    .sort((x, y) => numero(x.chave) - numero(y.chave))
    .find((e) => e.planoMestre === null || emAberto(e.planoMestre.estado))
  if (!achada) return null
  const { planoMestre, ...etapa } = achada
  return { etapa, plano: planoMestre }
}

/**
 * Os turnos que contam para a etapa (nunca os das outras etapas da ideia): os `detalhar_etapa` dela e os
 * `criticar_plano` das revisões do plano dela. O último dá o recuo; as falhas seguidas contam desde que a etapa
 * entrou (de novo) em `detalhando` e depois do último aviso do plano dela.
 */
async function turnosDaEtapa(
  tx: Tx,
  ideiaId: string,
  etapa: LinhaDaEtapa,
  plano: LinhaDoPlano | null,
): Promise<TurnosDoPlano> {
  const revisoes = plano
    ? (
        await tx.revisaoDoPlanoMestre.findMany({
          where: { planoMestreId: plano.id },
          select: { id: true },
        })
      ).map((r) => r.id)
    : []
  const turnos = await tx.turnoDePlanejamento.findMany({
    where: {
      ideiaId,
      encerradoEm: { not: null },
      OR: [
        { finalidade: 'detalhar_etapa', motivo: { startsWith: `etapa:${etapa.id}:` } },
        ...(revisoes.length > 0
          ? [{ finalidade: 'criticar_plano', revisaoId: { in: revisoes } }]
          : []),
      ],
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
  const desde = etapa.detalhandoDesde ?? new Date(0)
  const aviso = plano?.ultimoAvisoEm ?? null
  const contam = turnos.filter((t) => t.iniciadoEm >= desde && (!aviso || t.iniciadoEm > aviso))
  const t = turnos[0]
  return {
    ultimoTurno: t
      ? { falhou: t.falhou, em: t.encerradoEm!, tentarDepoisDe: t.tentarDepoisDe }
      : null,
    falhasSeguidas: falhasSemACota(contam),
    falhouOCritico: t?.finalidade === 'criticar_plano',
  }
}

/** A vez da etapa sem plano: como um plano recém-pedido (`consolidando`), com o recuo e as falhas dela. */
async function vezSemPlano(
  tx: Tx,
  ideiaId: string,
  etapa: LinhaDaEtapa,
  turnoEmCurso: boolean,
  agora: Date,
): Promise<VezDoPlanoMestre | null> {
  return vezDoPlanoMestre(
    {
      estado: 'consolidando',
      turnoEmCurso,
      revisao: null,
      pedidoDoDono: false,
      invalidasSeguidas: 0,
      rodadasSemODono: 0,
      ...(await turnosDaEtapa(tx, ideiaId, etapa, null)),
      ultimoAvisoEm: null,
    },
    agora,
  )
}

/** Trava a linha do roteiro da etapa (depois da ideia e dos planos) e relê a etapa: nada de etapa antes do roteiro. */
async function travarRoteiroERelerEtapa(tx: Tx, etapa: LinhaDaEtapa): Promise<LinhaDaEtapa | null> {
  await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "id" = ${etapa.roteiroId} FOR UPDATE`
  return tx.etapaDoRoteiro.findUnique({ where: { id: etapa.id } })
}

/** Alguma pendência do `aguarda` da etapa está aberta e bloqueia? */
async function pendenciaQueBloqueia(tx: Tx, ideiaId: string, etapa: LinhaDaEtapa) {
  if (etapa.aguarda.length === 0) return false
  const abertas = await tx.registroDaIdeia.count({
    where: {
      ideiaId,
      id: { in: etapa.aguarda },
      tipo: 'pendencia',
      estado: 'aberta',
      bloqueia: true,
    },
  })
  return abertas > 0
}

/** Para a etapa da vez sob as travas (ideia → planos → roteiro), relida, e avisa na conversa. */
async function pararNaVez(
  tx: Tx,
  ideiaId: string,
  etapa: LinhaDaEtapa,
  motivo: MotivoDaParada,
  agora: Date,
): Promise<void> {
  await travarIdeiaEPlano(tx, ideiaId)
  const atual = await travarRoteiroERelerEtapa(tx, etapa)
  if (atual?.estado !== 'detalhando') return
  await pararEtapa(tx, etapa.id, motivo, agora)
  await avisar(tx, ideiaId, mensagemDaParada(etapa.chave, motivo), agora)
}

// ---------------------------------------------------------------- pacote

/** Marca no índice (ou nas pastas, em pacote grande) os caminhos dos `materiais` da etapa; `/` no fim é pasta. */
function marcarMateriais(
  pacotes: readonly PacoteNoTurno[],
  materiais: readonly string[],
): PacoteDaEtapaNoTurno[] {
  const cobre = (caminho: string) =>
    materiais.some((m) => (m.endsWith('/') ? caminho.startsWith(m) : caminho === m))
  const naPasta = (pasta: string) =>
    materiais.some(
      (m) => m.startsWith(`${pasta}/`) || (m.endsWith('/') && `${pasta}/`.startsWith(m)),
    )
  return pacotes.map((p) => ({
    ...p,
    indice: p.indice?.map((e) => ({ ...e, daEtapa: cobre(e.caminho) })) ?? null,
    pastas: p.pastas?.map((x) => ({ ...x, daEtapa: naPasta(x.pasta) })) ?? null,
  }))
}

/** As demandas filhas das etapas `chaves` (as de que a etapa depende), por etapa, na ordem das chaves. */
async function feitoNoRoteiro(
  tx: Tx,
  roteiroId: string,
  chaves: readonly string[],
): Promise<PacoteDoDetalhamento['feito']> {
  if (chaves.length === 0) return []
  const etapas = await tx.etapaDoRoteiro.findMany({
    where: { roteiroId, chave: { in: [...chaves] }, planoMestre: { demandas: { some: {} } } },
    select: {
      chave: true,
      titulo: true,
      objetivo: true,
      planoMestre: {
        select: {
          demandas: {
            orderBy: [{ ordemNoPlano: 'asc' }, { criadaEm: 'asc' }],
            select: {
              titulo: true,
              criteriosDoPlano: true,
              noArEm: true,
              encerrada: true,
              eventos: {
                where: { tipo: { in: [...EVENTOS_DA_RESSALVA] } },
                orderBy: { seq: 'asc' },
                select: { tipo: true, dados: true, em: true },
              },
            },
          },
        },
      },
    },
  })
  return etapas
    .sort((x, y) => numero(x.chave) - numero(y.chave))
    .map((e) => ({
      etapa: { chave: e.chave, titulo: e.titulo, objetivo: e.objetivo },
      demandas: (e.planoMestre?.demandas ?? []).map((d) => {
        const ressalva = d.encerrada === 'no_ar' ? ressalvaDaDemanda(d.eventos) : null
        return {
          titulo: d.titulo,
          criterios: d.criteriosDoPlano,
          noArEm: d.noArEm,
          ...(ressalva ? { ressalva: ressalva.motivo } : {}),
        }
      }),
    }))
}

async function montarPacoteDoDetalhamento(
  tx: Tx,
  ideia: LinhaDaIdeia,
  etapa: LinhaDaEtapa,
  plano: LinhaDoPlano,
  motivo: MotivoDaConsolidacao,
) {
  const montado = await montarPacoteDaConsolidacao(tx, ideia, plano, motivo, null)
  const todas = comoGuardadas(
    await tx.etapaDoRoteiro.findMany({ where: { roteiroId: etapa.roteiroId } }),
  )
  const aprovada = await tx.revisaoDoRoteiro.findFirst({
    where: { roteiroId: etapa.roteiroId, estado: 'aprovada' },
    orderBy: { numero: 'desc' },
    select: { conteudo: true },
  })
  const resumo = (aprovada?.conteudo as { resumo?: unknown } | null)?.resumo
  const guardada = todas.find((e) => e.chave === etapa.chave)!
  const raiz = todas.find((e) => e.chave === (guardada.origem ?? guardada.chave))
  const aguarda = new Set(etapa.aguarda)
  const { painel } = montado.pacote
  const pacote: PacoteDoDetalhamento = {
    ...montado.pacote,
    roteiro: {
      resumo: typeof resumo === 'string' ? resumo : '',
      etapas: todas.map((e) => ({
        chave: e.chave,
        titulo: e.titulo,
        objetivo: e.objetivo,
        dependeDe: e.dependeDe,
        estado: e.estado,
        origem: e.origem,
      })),
    },
    etapa: {
      chave: guardada.chave,
      titulo: guardada.titulo,
      objetivo: guardada.objetivo,
      materiais: guardada.materiais,
      telas: guardada.telas,
      dependeDe: guardada.dependeDe,
      criteriosDeSaida: guardada.criteriosDeSaida,
      aguarda: guardada.aguarda,
      foraDoEscopo: guardada.foraDoEscopo,
      divisoesRestantes: Math.max(0, MAX_DIVISOES - (raiz?.divisoes ?? 0)),
    },
    pacotes: marcarMateriais(montado.pacote.pacotes, etapa.materiais),
    feito: await feitoNoRoteiro(tx, etapa.roteiroId, antecessoras(todas, etapa.chave)),
    pendenciasAbertas: painel.pendenciasAbertas.map((p) => ({ ...p, daEtapa: aguarda.has(p.id) })),
    decisoes: painel.decisoesAprovadas,
  }
  return { pacote, cobertura: montado.cobertura }
}

// ---------------------------------------------------------------- pegar

/**
 * A vez do roteiro aprovado dentro de `turnoDoPlanoMestre` (sob a TRAVA_DO_PLANEJAMENTO): a etapa da vez é
 * detalhada (`detalhar_etapa`) ou o plano dela vai ao crítico (`criticar_plano`). Falhas seguidas avisam o dono uma
 * vez: com plano, ele espera o dono como sempre; sem plano, a etapa para. `'pular'`: a ideia espera; `null`: sem
 * etapa da vez (o resto da ideia segue).
 */
export async function turnoDaEtapa(
  tx: Tx,
  ideia: LinhaDaIdeia,
  e: {
    workerId: string
    turnoEmCurso: boolean
    agora: Date
    escolherConta: (
      ideia: LinhaDaIdeia,
      modelo?: string,
      aviso?: string,
    ) => Promise<RotadaComChave | null>
  },
): Promise<TarefaParaWorker | 'pular' | null> {
  const achada = await etapaDaVez(tx, ideia.id)
  if (achada === null) return null
  const { etapa, plano } = achada
  // a pendência que bloqueia no `aguarda` da etapa para o detalhamento até o dono responder e retomar (spec 3.5)
  if (!e.turnoEmCurso && (await pendenciaQueBloqueia(tx, ideia.id, etapa))) {
    await pararNaVez(tx, ideia.id, etapa, 'pendencia_bloqueante', e.agora)
    return 'pular'
  }
  const vez = plano
    ? await vezDoPlano(
        tx,
        plano,
        e.turnoEmCurso,
        e.agora,
        await turnosDaEtapa(tx, ideia.id, etapa, plano),
      )
    : await vezSemPlano(tx, ideia.id, etapa, e.turnoEmCurso, e.agora)
  if (vez === null) return null
  if (vez.tipo === 'avisar_dono') {
    // 3 falhas seguidas ou 3 versões inválidas: o plano (se houver) espera o dono e a etapa para com o cartão
    if (plano) await avisarDoPlano(tx, plano, vez.texto, e.agora)
    else await travarIdeiaEPlano(tx, ideia.id)
    const atual = await travarRoteiroERelerEtapa(tx, etapa)
    if (atual?.estado !== 'detalhando') return 'pular'
    await pararEtapa(tx, etapa.id, 'falhas_seguidas', e.agora)
    if (!plano) await avisar(tx, ideia.id, vez.texto, e.agora)
    return 'pular'
  }
  if (vez.tipo === 'criticar_plano') {
    return plano ? turnoDoCritico(tx, ideia, plano, null, vez.revisaoId, e) : null
  }
  const base = plano ?? (await planoVirtual(tx, etapa))
  if (base === null) return null
  const rotada = await e.escolherConta(ideia)
  if (rotada === null) return 'pular'
  const montado = await montarPacoteDoDetalhamento(tx, ideia, etapa, base, vez.motivo)
  // como no consolidar: web e navegador só com o Claude no P3
  const pacote: PacoteDoDetalhamento =
    rotada.escolha.executor === 'claude'
      ? montado.pacote
      : { ...montado.pacote, ferramentas: { ...montado.pacote.ferramentas, web: false } }
  const { base: baseDoPainel } = await painelDoPlano(tx, ideia.id, base)
  const turno = await tx.turnoDePlanejamento.create({
    data: {
      ideiaId: ideia.id,
      finalidade: 'detalhar_etapa',
      baseDoPainel: json(baseDoPainel),
      motivo: motivoDoTurno(etapa.id, vez.motivo),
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
    finalidade: 'detalhar_etapa',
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
    detalhamento: pacote,
    modelo: rotada.escolha.modelo,
    conta: rotada.escolha.conta,
    executor: rotada.escolha.executor,
    orcamentoUsd: rotada.orcamentoUsd ?? null,
    ...(rotada.chaveApi === undefined ? {} : { chaveApi: rotada.chaveApi }),
  }
}

/**
 * O plano da etapa como será criado (projeto, repositório padrão e título vêm do plano da ideia; as telas, da
 * etapa), para montar o pacote antes de o plano existir. `null` sem o plano da ideia.
 */
async function planoVirtual(tx: Tx, etapa: LinhaDaEtapa): Promise<LinhaDoPlano | null> {
  const roteiro = await tx.roteiro.findUniqueOrThrow({
    where: { id: etapa.roteiroId },
    select: { ideiaId: true },
  })
  const daIdeia = await planoMestreDaIdeia(tx, roteiro.ideiaId)
  if (!daIdeia) return null
  return {
    ...daIdeia,
    id: SEM_PLANO,
    estado: 'consolidando',
    etapaId: etapa.id,
    titulo: etapa.titulo,
    telas: etapa.telas,
    temTela: etapa.telas.length > 0,
    rodadasSemODono: 0,
    pedidoDoDono: null,
    ultimoAvisoEm: null,
    pedidoPorId: null,
    aprovadoPorId: null,
    aprovadoEm: null,
    revisaoAprovadaId: null,
    aprovadoAutomaticamente: false,
  }
}

// ---------------------------------------------------------------- aplicar

/**
 * Aplica a resposta do `detalhar_etapa`. Fora do contrato: `false` (o turno conta falha). Etapa que saiu do
 * detalhamento (roteiro fora de `aprovado`, etapa parada ou substituída, plano dela fora da consolidação) ou ideia
 * fora da conversa: obsoleto, nada gravado. `uma`/`plano_mestre`: cria o plano da etapa na primeira vez e grava a
 * revisão como no `consolidar` (as pendências que contam são as do `aguarda` da etapa). `dividir`: troca a etapa
 * pelas novas (`aplicarDivisao`), avisa o dono e a primeira nova passa a detalhar; na terceira divisão da mesma
 * origem, a etapa para (`divisoes_esgotadas`).
 */
export async function aplicarDetalhamento(
  tx: Tx,
  turno: TurnoDePlanejamento,
  modelo: string,
  saida: unknown,
  agora: Date,
): Promise<boolean> {
  const lido = lerMotivoDoTurno(turno.motivo)
  if (turno.ideiaId === null || lido === null) return false
  const ideiaId = turno.ideiaId
  await travarIdeiaEPlano(tx, ideiaId)
  // a linha do roteiro da etapa antes de ler ou mudar qualquer etapa (dividir, parar, detalhar a próxima)
  const doTurno = await tx.etapaDoRoteiro.findUnique({
    where: { id: lido.etapaId },
    select: { roteiroId: true },
  })
  if (doTurno) {
    await tx.$executeRaw`SELECT 1 FROM "Roteiro" WHERE "id" = ${doTurno.roteiroId} FOR UPDATE`
  }
  const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
  const etapa = await tx.etapaDoRoteiro.findUnique({
    where: { id: lido.etapaId },
    include: { roteiro: { select: { ideiaId: true, estado: true } } },
  })
  const plano = etapa ? await planoMestreDaEtapa(tx, etapa.id) : null
  if (
    ideia?.estado !== 'explorando' ||
    !etapa ||
    etapa.roteiro.ideiaId !== ideiaId ||
    etapa.roteiro.estado !== 'aprovado' ||
    etapa.estado !== 'detalhando' ||
    (plano !== null && !emAberto(plano.estado))
  ) {
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: {
        resultado: json({ tipo: 'obsoleto', motivo: 'a etapa saiu do detalhamento', modelo }),
      },
    })
    return true
  }
  const r = respostaDoDetalhamentoSchema.safeParse(semPedidosDeFerramenta(saida))
  if (!r.success) return false
  // retomada depois de esgotar as divisões: só `plano_mestre` ou `uma` valem (dividir conta como falha)
  if (r.data.tipo === 'dividir' && etapa.motivoDaParada === 'divisoes_esgotadas') return false
  if (r.data.tipo === 'dividir') {
    await dividirEtapa(tx, turno, etapa, plano, r.data, { modelo, agora, ideiaId })
  } else {
    const doPlano =
      plano ??
      (await tx.planoMestre.create({
        data: dadosDoPlanoDaEtapa((await planoVirtual(tx, etapa))!),
      }))
    await gravarRevisaoDoPlano(tx, turno, doPlano, r.data, {
      modelo,
      agora,
      motivo: lido.motivo,
      pendencias: etapa.aguarda,
    })
    // o plano usa tela sem desenho aprovado: desenho antes (D74), a etapa para até o dono aprovar e retomar
    if (r.data.tipo === 'plano_mestre') {
      const { ctx } = await painelDoPlano(tx, ideiaId, doPlano)
      if (telasSemDesenho(r.data, ctx).length > 0) {
        await pararEtapa(tx, etapa.id, 'tela_nova', agora)
        await avisar(tx, ideiaId, mensagemDaParada(etapa.chave, 'tela_nova'), agora)
      }
    }
  }
  await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
  return true
}

/** O plano da etapa como nasce: o que o plano virtual já leva, sem a identidade nem as datas dele. */
function dadosDoPlanoDaEtapa(p: LinhaDoPlano): Prisma.PlanoMestreUncheckedCreateInput {
  return {
    ideiaId: p.ideiaId,
    etapaId: p.etapaId,
    estado: p.estado,
    projetoId: p.projetoId,
    repositorioId: p.repositorioId,
    telas: p.telas,
    titulo: p.titulo,
    temTela: p.temTela,
  }
}

async function dividirEtapa(
  tx: Tx,
  turno: TurnoDePlanejamento,
  etapa: LinhaDaEtapa,
  plano: LinhaDoPlano | null,
  r: { motivo: string; etapas: EtapaDoRoteiro[] },
  e: { modelo: string; agora: Date; ideiaId: string },
): Promise<void> {
  const linhas = await tx.etapaDoRoteiro.findMany({ where: { roteiroId: etapa.roteiroId } })
  let depois: EtapaGuardada[]
  try {
    depois = aplicarDivisao(comoGuardadas(linhas), etapa.chave, r.etapas)
  } catch (erro) {
    if (!(erro instanceof Error) || erro.message !== 'divisoes_esgotadas') throw erro
    await pararEtapa(tx, etapa.id, 'divisoes_esgotadas', e.agora)
    await avisar(tx, e.ideiaId, avisoDasDivisoesEsgotadas(etapa.chave), e.agora)
    await tx.turnoDePlanejamento.update({
      where: { id: turno.id },
      data: {
        resultado: json({ tipo: 'turno', modelo: e.modelo, resposta: 'dividir', parada: true }),
      },
    })
    return
  }
  const porChave = new Map(linhas.map((l) => [l.chave, l]))
  const novas: string[] = []
  for (const g of depois) {
    const l = porChave.get(g.chave)
    if (l) {
      const mudou =
        l.estado !== g.estado ||
        l.divisoes !== g.divisoes ||
        l.dependeDe.join(',') !== g.dependeDe.join(',')
      if (mudou) {
        await tx.etapaDoRoteiro.update({
          where: { id: l.id },
          data: { estado: g.estado, divisoes: g.divisoes, dependeDe: g.dependeDe },
        })
      }
      continue
    }
    novas.push(g.chave)
    await tx.etapaDoRoteiro.create({
      data: {
        roteiroId: etapa.roteiroId,
        chave: g.chave,
        titulo: g.titulo,
        objetivo: g.objetivo,
        materiais: g.materiais,
        telas: g.telas,
        dependeDe: g.dependeDe,
        criteriosDeSaida: json(g.criteriosDeSaida),
        aguarda: g.aguarda,
        foraDoEscopo: json(g.foraDoEscopo),
        estado: g.estado,
        origemId: porChave.get(g.origem!)!.id,
        divisoes: g.divisoes,
      },
    })
  }
  // um plano da etapa dividida (uma versão inválida antes do dividir) sai de cena com ela
  if (plano) {
    await tx.revisaoDoPlanoMestre.updateMany({
      where: { planoMestreId: plano.id, estado: { in: ['invalida', 'validada', 'criticada'] } },
      data: { estado: 'substituida' },
    })
    await tx.planoMestre.update({ where: { id: plano.id }, data: { estado: 'cancelado' } })
  }
  // mudar o roteiro não para nada: o dono só fica sabendo (spec 3.5)
  await avisar(tx, e.ideiaId, mensagemDaDivisao(etapa.chave, novas, r.motivo), e.agora)
  await tx.turnoDePlanejamento.update({
    where: { id: turno.id },
    data: { resultado: json({ tipo: 'turno', modelo: e.modelo, resposta: 'dividir', novas }) },
  })
  await etapasParaDetalhar(tx, etapa.roteiroId, e.agora)
}
