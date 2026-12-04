/**
 * Leituras do plano mestre (P2). E14b: o andamento das filhas depois de aprovado (dados da tela 6; a tela vem
 * com o desenho aprovado) e as pendências que seguram filhas ("bloqueia a demanda 4 do plano", no painel).
 * Leitor sem `desenvolvimento.ler` não lê; ideia que ele não vê responde `null` (a página dá 404).
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { rotuloDoModeloEscolhido } from '@/modules/fabrica-operacao/contas'
import { telasParaConsolidar } from './canvas-consolidacao'
import { respostaDaConsolidacaoSchema } from './contrato'
import { ehOrigemExterna, ehPedidoDoCliente, podeVerIdeia } from './model'
import {
  achadosDaRevisao,
  andamentoDaFilha,
  ehEstadoDoPlanoMestre,
  lerBaseDoPainel,
  lerCritica,
  mesmaBase,
  podeAprovarPlanoMestre,
  resumoDoPlanoMestre,
  rotuloDaPendenciaNoPlano,
  type AcaoNoAchado,
  type AndamentoDaFilha,
  type EstadoDoPlanoMestre,
  type FilhaNaFoto,
  type ResumoDoPlanoMestre,
} from './plano-mestre'
import {
  botaoDaAprovacao,
  conferenciasDaAprovacao,
  demandasNaTela,
  fraseDoDepois,
  type Conferencia,
  type DemandaNoPlano,
} from './plano-mestre-tela'
import { painelDoPlano } from './turno-plano-mestre'

const DATA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

export interface AndamentoDoPlano {
  /** "Plano mestre · aprovado em 01/12". */
  cabecalho: string
  aprovadoEm: Date
  filhas: {
    id: string
    ordem: number
    titulo: string
    /** A demanda na Fábrica (o cartão leva a ela). */
    href: string
    /** A página de acompanhamento da filha no Estúdio. */
    acompanhar: string
    andamento: AndamentoDaFilha
  }[]
  /** Pendências abertas que seguram filhas, com o rótulo do painel e o atalho para responder. */
  pendencias: { id: string; texto: string; rotulo: string }[]
}

export async function obterAndamentoDoPlano(
  s: Sujeito,
  ideiaId: string,
): Promise<AndamentoDoPlano | null> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) return null
  const plano = await db.planoMestre.findUnique({
    where: { ideiaId },
    select: {
      estado: true,
      aprovadoEm: true,
      demandas: {
        orderBy: { ordemNoPlano: 'asc' },
        select: {
          id: true,
          titulo: true,
          ordemNoPlano: true,
          liberadaEm: true,
          encerrada: true,
          noArEm: true,
          dependeDe: true,
          aguardaDecisao: true,
        },
      },
    },
  })
  if (!plano || plano.estado !== 'aprovado' || plano.aprovadoEm === null) return null
  const abertas = await db.registroDaIdeia.findMany({
    where: { ideiaId, tipo: 'pendencia', estado: 'aberta' },
    orderBy: { criadoEm: 'asc' },
    select: { id: true, texto: true },
  })
  const textos = new Map(abertas.map((p) => [p.id, p.texto]))
  const filhas: FilhaNaFoto[] = plano.demandas.map((d) => ({
    id: d.id,
    ordem: d.ordemNoPlano ?? 0,
    liberadaEm: d.liberadaEm,
    encerrada: d.encerrada,
    noArEm: d.noArEm,
    dependeDe: d.dependeDe,
    aguardaDecisao: d.aguardaDecisao,
  }))
  const ids = new Set(textos.keys())
  const pendencias = abertas.flatMap((p) => {
    // só as filhas que ainda esperam (liberada ou encerrada não é mais segurada pela pendência)
    const ordens = filhas
      .filter(
        (f) => f.liberadaEm === null && f.encerrada === null && f.aguardaDecisao.includes(p.id),
      )
      .map((f) => f.ordem)
    const rotulo = rotuloDaPendenciaNoPlano(ordens)
    return rotulo === null ? [] : [{ id: p.id, texto: p.texto, rotulo }]
  })
  return {
    cabecalho: `Plano mestre · aprovado em ${DATA.format(plano.aprovadoEm)}`,
    aprovadoEm: plano.aprovadoEm,
    filhas: plano.demandas.map((d, i) => ({
      id: d.id,
      ordem: filhas[i]!.ordem,
      titulo: d.titulo,
      href: `/demandas/${d.id}`,
      acompanhar: `/estudio/demandas/${d.id}`,
      andamento: andamentoDaFilha(filhas[i]!, filhas, ids, textos),
    })),
    pendencias,
  }
}

// ---------------------------------------------------------------- tela 6 (E13b) e tela 8 (E14)

const ehTexto = (x: unknown): x is string => typeof x === 'string'
const nomeCurto = (nomeCompleto: string) => nomeCompleto.split('/').at(-1) ?? nomeCompleto

export const MONTANDO = 'O parceiro está montando o plano…'

export interface DemandaNaTela extends DemandaNoPlano {
  /** Depois de aprovado: o estado vivo da filha e o link para ela (Task 24). */
  andamento: {
    tipo: AndamentoDaFilha['tipo']
    rotulo: string
    href: string
    acompanhar?: string
  } | null
}

export interface PlanoMestreNaTela {
  ideia: { id: string; titulo: string }
  estado: EstadoDoPlanoMestre
  /** "Plano mestre · v1 do planejador" | "Plano mestre · aprovado em 01/12" | "Plano mestre". */
  rotulo: string
  titulo: string
  resumo: string | null
  demandas: DemandaNaTela[]
  /** "O que vai para a Fábrica"; `null` sem versão de plano mestre. */
  leva: ResumoDoPlanoMestre | null
  /** O painel mudou depois desta versão (aprovar recusa). */
  desatualizado: boolean
  /** A versão inválida e o parceiro está refazendo (`em_critica`). */
  problemas: string[]
  /**
   * A versão inválida e o plano parado esperando o dono (`espera_o_dono`: uma demanda com pendência que bloqueia,
   * ou três inválidas seguidas): "Espera você: …", responder no painel e consolidar de novo.
   */
  esperaVoce: string[]
  esperando: string | null
  umaDemanda: { demandaId: string | null } | null
  /** O que a folha de consolidar escolheu, para "Consolidar de novo". */
  refazer: {
    projetoId: string
    repositorioId: string | null
    temTela: boolean
    titulo: string
    telas: string[]
  }
  /** Depois de aprovado: as pendências que ainda seguram filhas (atalho para responder no painel). */
  aprovado: { pendencias: AndamentoDoPlano['pendencias'] } | null
}

async function ideiaVisivel(s: Sujeito, ideiaId: string) {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      id: true,
      titulo: true,
      clienteId: true,
      projetoId: true,
      pedidoDoCliente: true,
      origemExterna: true,
      modeloEscolhido: true,
    },
  })
  return ideia && podeVerIdeia(ideia, leitor) ? ideia : null
}

/** Tela 6. `null`: ideia sem plano mestre (ou cancelado) ou que o leitor não vê (a página dá 404). */
export async function obterPlanoMestre(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<PlanoMestreNaTela | null> {
  const ideia = await ideiaVisivel(s, ideiaId)
  if (!ideia) return null
  const plano = await db.planoMestre.findUnique({ where: { ideiaId } })
  if (!plano || !ehEstadoDoPlanoMestre(plano.estado) || plano.estado === 'cancelado') return null
  const estado = plano.estado
  const aprovado = estado === 'aprovado'
  const revisao = await db.revisaoDoPlanoMestre.findFirst({
    where:
      aprovado && plano.revisaoAprovadaId
        ? { id: plano.revisaoAprovadaId }
        : { planoMestreId: plano.id },
    orderBy: { numero: 'desc' },
  })
  const lida = respostaDaConsolidacaoSchema.safeParse(revisao?.conteudo)
  const conteudo = lida.success ? lida.data : null
  const { ctx, base } = await painelDoPlano(db, ideiaId, plano)

  let demandas: DemandaNaTela[] = []
  let leva: ResumoDoPlanoMestre | null = null
  if (conteudo?.tipo === 'plano_mestre') {
    const [repos, telas, materiais] = await Promise.all([
      db.repositorioGitHub.findMany({
        where: { id: { in: conteudo.demandas.map((d) => d.repositorioId) } },
        select: { id: true, nomeCompleto: true },
      }),
      telasParaConsolidar(db, ideiaId),
      db.materialDaIdeia.count({ where: { ideiaId } }),
    ])
    const andamento = aprovado ? await obterAndamentoDoPlano(s, ideiaId) : null
    const porOrdem = new Map(andamento?.filhas.map((f) => [f.ordem, f]) ?? [])
    demandas = demandasNaTela(conteudo, {
      repositorios: new Map(repos.map((r) => [r.id, nomeCurto(r.nomeCompleto)])),
      numeroDaTela: new Map(telas?.telas.map((t) => [t.id, t.n]) ?? []),
      pendenciasAbertas: new Map(ctx.pendenciasAbertas.map((p) => [p.id, p.texto ?? ''])),
    }).map((d) => {
      const f = porOrdem.get(d.numero)
      return {
        ...d,
        andamento: f
          ? {
              tipo: f.andamento.tipo,
              rotulo: f.andamento.rotulo,
              href: f.href,
              acompanhar: f.acompanhar,
            }
          : null,
      }
    })
    leva = resumoDoPlanoMestre(conteudo, {
      decisoes: base.decisoes.length,
      materiais,
    })
    if (andamento) {
      return {
        ...montar(),
        rotulo: andamento.cabecalho,
        aprovado: { pendencias: andamento.pendencias },
      }
    }
  }

  function montar(): PlanoMestreNaTela {
    const invalida = revisao?.estado === 'invalida'
    const valida = revisao !== null && ['validada', 'criticada'].includes(revisao.estado)
    const problemasDaRevisao =
      invalida && Array.isArray(revisao!.problemas) ? revisao!.problemas.filter(ehTexto) : []
    return {
      ideia: { id: ideia!.id, titulo: ideia!.titulo },
      estado,
      rotulo: revisao ? `Plano mestre · v${revisao.numero} do planejador` : 'Plano mestre',
      titulo: plano!.titulo,
      resumo: conteudo?.resumo ? conteudo.resumo : null,
      demandas,
      leva,
      desatualizado:
        // pedido de novo (`consolidando`): a versão nova já vem; aprovado ou uma demanda: não se aplica
        ['em_critica', 'espera_o_dono', 'pronto'].includes(estado) &&
        valida &&
        !mesmaBase(lerBaseDoPainel(revisao!.baseDoPainel), base),
      problemas: estado === 'espera_o_dono' ? [] : problemasDaRevisao,
      esperaVoce: estado === 'espera_o_dono' ? problemasDaRevisao : [],
      esperando: null,
      umaDemanda: null,
      refazer: {
        projetoId: plano!.projetoId,
        repositorioId: plano!.repositorioId,
        temTela: plano!.temTela,
        titulo: plano!.titulo,
        telas: [...plano!.telas].sort(),
      },
      aprovado: null,
    }
  }

  const tela = montar()
  if (estado === 'consolidando' || estado === 'em_critica') {
    const consolidando = await db.turnoDePlanejamento.count({
      where: {
        ideiaId,
        finalidade: 'consolidar',
        encerradoEm: null,
        reservaExpiraEm: { gt: agora },
      },
    })
    if (estado === 'consolidando' || consolidando > 0) tela.esperando = MONTANDO
  }
  if (estado === 'uma_demanda') {
    const d = await db.demanda.findFirst({
      where: { ideiaId, planoMestreId: null },
      orderBy: { criadaEm: 'desc' },
      select: { id: true },
    })
    tela.umaDemanda = { demandaId: d?.id ?? null }
  }
  return tela
}

export interface AprovacaoNaTela {
  ideia: { id: string; titulo: string }
  conferencias: Conferencia[]
  quemFaz: { implementacao: string; revisao: string; cota: string }
  /** Linha "Ideia de cliente" (desenho 9 E). */
  pedidoDoCliente: boolean
  botao: string
  depois: string
  revisao: { id: string; hash: string }
  pode: { ok: true } | { ok: false; motivo: string }
  aprovado: { demandas: number } | null
}

/** Tela 8. `null`: sem versão de plano mestre, plano cancelado ou uma demanda só, ou leitor sem acesso. */
export async function obterAprovacao(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<AprovacaoNaTela | null> {
  const ideia = await ideiaVisivel(s, ideiaId)
  if (!ideia) return null
  const plano = await db.planoMestre.findUnique({
    where: { ideiaId },
    include: { projeto: { select: { motorPadrao: true } }, _count: { select: { demandas: true } } },
  })
  if (!plano || !ehEstadoDoPlanoMestre(plano.estado) || plano.estado === 'cancelado') return null
  const revisao = await db.revisaoDoPlanoMestre.findFirst({
    where: { planoMestreId: plano.id },
    orderBy: { numero: 'desc' },
    include: { decisoes: true },
  })
  const lida = respostaDaConsolidacaoSchema.safeParse(revisao?.conteudo)
  if (!revisao || !lida.success || lida.data.tipo !== 'plano_mestre') return null
  const conteudo = lida.data

  const { ctx, base } = await painelDoPlano(db, ideiaId, plano)
  const turnos = await db.turnoDePlanejamento.count({
    where: { ideiaId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
  })
  const achados = achadosDaRevisao(
    revisao.critica,
    revisao.decisoes.map((d) => ({
      indice: d.indice,
      acao: d.acao as AcaoNoAchado,
      nota: d.nota,
      por: d.decididoPorId ?? '',
      em: d.decididoEm,
    })),
  )
  const pode = podeAprovarPlanoMestre({
    plano: { estado: plano.estado },
    revisao: {
      estado: revisao.estado,
      hash: revisao.hash,
      base: lerBaseDoPainel(revisao.baseDoPainel),
    },
    ultima: true,
    baseAgora: base,
    achados,
    turnoEmCurso: turnos > 0,
    moduloFabrica: moduloAtivo('fabrica-operacao'),
    motorV2: plano.projeto.motorPadrao === 'v2',
  })

  const abertas = new Map(ctx.pendenciasAbertas.map((p) => [p.id, p.texto ?? '']))
  const cartoes = demandasNaTela(conteudo, {
    repositorios: new Map(),
    numeroDaTela: new Map(),
    pendenciasAbertas: abertas,
  })
  const porChave = new Map(conteudo.demandas.map((d) => [d.chave, d]))
  const numero = new Map(cartoes.map((c) => [c.chave, c.numero]))
  const liberadas = cartoes.filter((c) => c.comeca).map((c) => c.numero)
  const proximas = cartoes
    .filter((c) => {
      const d = porChave.get(c.chave)!
      return (
        !c.comeca &&
        c.espera === null &&
        d.dependeDe.length > 0 &&
        d.dependeDe.every((x) => liberadas.includes(numero.get(x) ?? 0))
      )
    })
    .map((c) => c.numero)
  const seguradas = conteudo.demandas.flatMap((d) =>
    d.aguarda.some((a) => abertas.has(a)) ? [numero.get(d.chave) ?? 0] : [],
  )
  const pendenciasQueSeguram = new Set(
    conteudo.demandas.flatMap((d) => d.aguarda.filter((a) => abertas.has(a))),
  )
  const telasDoPlano = [...new Set(conteudo.demandas.flatMap((d) => d.telas))]
  const decisoesAprovadas = await db.registroDaIdeia.count({
    where: { ideiaId, tipo: 'decisao', estado: 'aprovada' },
  })
  const criticada = lerCritica(revisao.critica) !== null

  return {
    ideia: { id: ideia.id, titulo: ideia.titulo },
    conferencias: conferenciasDaAprovacao({
      ideiaId,
      decisoes: decisoesAprovadas,
      pendencias: { abertas: pendenciasQueSeguram.size, demandas: seguradas },
      desenhos: {
        aprovados: telasDoPlano.filter((t) => ctx.telasAprovadas.has(t)).length,
        total: telasDoPlano.length,
      },
      demandas: conteudo.demandas.length,
      criterios: conteudo.demandas.reduce((n, d) => n + d.criterios.length, 0),
      critica: {
        revisada: criticada,
        bloqueadores: achados.filter(
          (a) => a.classe === 'bloqueador' && a.decisao?.acao !== 'discordar',
        ).length,
        riscosAceitos: achados.filter(
          (a) => a.classe === 'importante' && a.decisao?.acao === 'aceitar_risco',
        ).length,
      },
    }),
    quemFaz: {
      implementacao:
        (ideia.modeloEscolhido ? rotuloDoModeloEscolhido(ideia.modeloEscolhido) : null) ??
        'A Fábrica escolhe pela regra (P3)',
      revisao: 'Independente, pela regra de sempre',
      cota: 'Espera e avisa. Nada troca sozinho.',
    },
    // a mesma regra do service (`ehPedidoDoCliente`): marcada pelo dono, ou vinda de relato ou ticket
    pedidoDoCliente: ehPedidoDoCliente({
      marcadaPeloDono: ideia.pedidoDoCliente,
      origemExterna: ehOrigemExterna(ideia.origemExterna) ? ideia.origemExterna : null,
    }),
    botao: botaoDaAprovacao(liberadas),
    depois: fraseDoDepois(liberadas, proximas),
    revisao: { id: revisao.id, hash: revisao.hash },
    pode,
    aprovado: plano.estado === 'aprovado' ? { demandas: plano._count.demandas } : null,
  }
}

/**
 * A conversa troca "Consolidar plano" pelo link do plano mestre quando a ideia tem um (não cancelado). O plano
 * parado numa versão inválida esperando o dono (uma demanda com pendência que bloqueia, três inválidas) devolve o
 * botão: o dono responde e consolida de novo pela folha.
 */
export async function temPlanoMestre(s: Sujeito, ideiaId: string): Promise<boolean> {
  if ((await ideiaVisivel(s, ideiaId)) === null) return false
  const plano = await db.planoMestre.findUnique({
    where: { ideiaId },
    select: {
      estado: true,
      revisoes: { orderBy: { numero: 'desc' }, take: 1, select: { estado: true } },
    },
  })
  if (plano === null || plano.estado === 'cancelado') return false
  return !(plano.estado === 'espera_o_dono' && plano.revisoes[0]?.estado === 'invalida')
}
