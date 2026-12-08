import { lerAnaliseGravada } from '@/modules/fabrica-operacao/analise'
import { autorizar, exigirPermissao, ErroDeAutorizacao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import { podeVerVisaoGlobal } from '@/modules/clientes/model'
import type { Retrato } from '@/modules/fabrica/contrato'
import { resolvidasNaSemana } from '@/modules/fabrica/model'
import { lerRetratoMaisRecente, obterRetratoMaisRecente } from '@/modules/fabrica/queries'
import { avisosParaODecidir } from '@/modules/fila-de-publicacao/queries'
import { resumirErroParaLog } from '@/modules/github/model'
import { PLANO_EM_CURSO } from '@/modules/inicio/model'
import { detalheDaTravaSchema, triagemSchema } from '@/modules/demandas/contrato'
import { contarResolvidosSozinhos, inicioDoDiaEmSaoPaulo } from '@/modules/fabrica-operacao/falhas'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import {
  etapasParadasEsperandoODono,
  filhasSegurasEsperandoODono,
} from '@/modules/estudio/liberacao'
import {
  reunioesParaODecidir,
  type ConflitoDeReunioes,
  type ReuniaoComPropostas,
} from '@/modules/conhecimento/reunioes'
import {
  planejamentosEsperandoODono,
  type PlanejamentoEsperandoODono,
} from '@/modules/fabrica-operacao/queries-do-planejamento'
import {
  desfechoDaTrava,
  type EtapaDefinida,
  type Espera,
  type Origem,
  type Nivel,
  type TipoDeDemanda,
} from '@/modules/demandas/model'
import type { Cartao } from './cartao'
import {
  chaveValida,
  montarPilha,
  separarPilha,
  travasDaManutencaoNoPlantao,
  type AvisoDaPublicacaoNaPilha,
  type EtapaParadaNaPilha,
  type DecisaoDoRetrato,
  type DemandaEsperando,
  type ItemDaPilha,
} from './model'

const minusculo = <T extends string>(v: string) => v.toLowerCase() as T

/** As demandas que esperam o Paulo (mesmo filtro do "Espera você" do Início). */
export async function demandasEsperando(ids?: readonly string[]): Promise<DemandaEsperando[]> {
  const linhas = await db.demanda.findMany({
    where: {
      encerrada: null,
      espera: { not: null },
      projeto: { arquivadoEm: null },
      ...(ids ? { id: { in: [...ids] } } : {}),
    },
    select: {
      id: true,
      titulo: true,
      tipo: true,
      origem: true,
      nivel: true,
      espera: true,
      esperaMotivo: true,
      esperaDesde: true,
      atualizadaEm: true,
      versaoDoDesenho: true,
      etapaAtual: true,
      etapas: true,
      descricao: true,
      triagem: true,
      analiseDoPedido: true,
      projeto: { select: { nome: true } },
      repositorio: { select: { nomeCompleto: true } },
      _count: { select: { arquivos: { where: { tipo: 'ANEXO', apagadoEm: null } } } },
    },
  })
  // O link de cada trava vem do último `travada` da demanda (o PR da correção, quando há).
  const travadas = linhas.filter((d) => d.espera === 'travada').map((d) => d.id)
  const eventos =
    travadas.length > 0
      ? await db.eventoDaDemanda.findMany({
          where: { demandaId: { in: travadas }, tipo: 'travada' },
          orderBy: { seq: 'desc' },
          distinct: ['demandaId'],
          select: { demandaId: true, dados: true },
        })
      : []
  const urlDaTrava = new Map(
    eventos.map((e) => {
      const url = (e.dados as { url?: unknown } | null)?.url
      return [e.demandaId, typeof url === 'string' ? url : null] as const
    }),
  )
  const desfecho = new Map(eventos.map((e) => [e.demandaId, desfechoDaTrava(e.dados)] as const))
  // os fatos da trava do motor v2 (D3); torto ou ausente, a trava aparece como antes
  const detalhe = new Map(
    eventos.map((e) => {
      const lido = detalheDaTravaSchema.safeParse(
        (e.dados as { detalhe?: unknown } | null)?.detalhe,
      )
      return [e.demandaId, lido.success ? lido.data : null] as const
    }),
  )
  return linhas.map((d) => {
    const triagem = triagemSchema.safeParse(d.triagem)
    return {
      id: d.id,
      titulo: d.titulo,
      projeto: d.projeto.nome,
      repositorio: d.repositorio.nomeCompleto,
      tipo: d.tipo ? minusculo<TipoDeDemanda>(d.tipo) : null,
      origem: minusculo<Origem>(d.origem),
      nivel: minusculo<Nivel>(d.nivel),
      espera: d.espera as Espera,
      esperaMotivo: d.esperaMotivo,
      urlDaTrava: urlDaTrava.get(d.id) ?? null,
      desfecho: desfecho.get(d.id) ?? null,
      detalheDaTrava: detalhe.get(d.id) ?? null,
      esperaDesde: d.esperaDesde ?? d.atualizadaEm,
      ...(d.esperaDesde === null ? { esperaDesdeEstimada: true } : {}),
      versaoDoDesenho: d.versaoDoDesenho,
      etapaAtual: d.etapaAtual,
      rotuloDaEtapa:
        (d.etapas as unknown as EtapaDefinida[]).find((e) => e.chave === d.etapaAtual)?.rotulo ??
        d.etapaAtual,
      descricao: d.descricao,
      anexos: d._count.arquivos,
      triagem: triagem.success
        ? {
            tamanho: triagem.data.tamanho,
            mexeEm: triagem.data.mexeEm,
            motivo: triagem.data.motivo,
            destino: triagem.data.destino,
            plano: triagem.data.plano ?? null,
          }
        : null,
      analiseDoPedido: lerAnaliseGravada(d.analiseDoPedido),
    }
  })
}

/** As decisões abertas dos planos em curso, com as raias da fase atual (ou do plano, sem fase atual). */
export function decisoesDoRetrato(retrato: Retrato | null): DecisaoDoRetrato[] {
  if (retrato === null) return []
  return retrato.planos.flatMap((plano) => {
    if (!PLANO_EM_CURSO.includes(plano.estado)) return []
    const fase = plano.fases.find((f) => f.id === plano.faseAtual)
    const raias = fase ? fase.raias : plano.fases.flatMap((f) => f.raias)
    return plano.decisoes.map((d) => ({
      titulo: d.titulo,
      url: d.url,
      planoId: plano.id,
      repo: plano.repo,
      feature: plano.feature,
      faseAtual: plano.faseAtual,
      raias: {
        concluidas: raias.filter((r) => r.estado === 'concluida').length,
        total: raias.length,
      },
    }))
  })
}

async function nomesDosProjetos(repos: readonly string[]): Promise<Map<string, string>> {
  if (repos.length === 0) return new Map()
  const linhas = await db.repositorioGitHub.findMany({
    where: {
      nomeCompleto: { in: [...repos], mode: 'insensitive' },
      projeto: { isNot: null },
      removidoDaInstalacaoEm: null,
    },
    select: { nomeCompleto: true, projeto: { select: { nome: true } } },
  })
  return new Map(linhas.map((r) => [r.nomeCompleto.toLowerCase(), r.projeto!.nome]))
}

const CHAVE_DE_DEMANDA = /^demanda:([^:\s]+):/

/**
 * Os avisos da fila de publicação (falhou, parou, dispensou) entram na pilha com o módulo ativo.
 * `null` quando a leitura falhou: a pilha segue sem eles, e o arquivamento não encerra nenhuma
 * conversa de publicação por isso.
 */
export async function publicacoesNaPilha(agora: Date): Promise<AvisoDaPublicacaoNaPilha[] | null> {
  if (!moduloAtivo('fila-de-publicacao')) return []
  try {
    return await avisosParaODecidir(agora)
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'decidir: avisos da publicação não lidos')
    return null
  }
}

/**
 * As conversas de planejamento na vez do dono entram na pilha com o módulo ativo. `null` quando a
 * leitura falhou: a pilha segue sem elas, e o arquivamento não encerra nenhuma por isso.
 */
export async function planejamentosNaPilha(
  agora: Date,
): Promise<PlanejamentoEsperandoODono[] | null> {
  if (!moduloAtivo('fabrica-operacao')) return []
  void agora // a espera sai do estado atual da conversa, sem janela de tempo
  try {
    // filha de plano mestre segura por uma anterior encerrada sem ir ao ar (E14b, Pergunta 7)
    const seguras = moduloAtivo('estudio') ? await filhasSegurasEsperandoODono() : []
    return [...(await planejamentosEsperandoODono()), ...seguras]
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'decidir: planejamentos não lidos')
    return null
  }
}

/**
 * As etapas paradas dos roteiros do Estúdio (spec 3.5), com o módulo ativo. `null` quando a leitura falhou: a
 * pilha segue sem elas.
 */
export async function etapasNaPilha(): Promise<EtapaParadaNaPilha[] | null> {
  if (!moduloAtivo('estudio')) return []
  try {
    return await etapasParadasEsperandoODono()
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'decidir: etapas paradas não lidas')
    return null
  }
}

/**
 * O que saiu das reuniões (K2) e espera o dono: decisões e regras por reunião e os conflitos entre reuniões. Só
 * com o módulo do conhecimento e para quem lê o conhecimento; falha de leitura não derruba a pilha.
 */
export async function reunioesNaPilha(
  sujeito: Sujeito,
): Promise<{ reunioes: ReuniaoComPropostas[]; conflitos: ConflitoDeReunioes[] }> {
  const nada = { reunioes: [], conflitos: [] }
  if (!moduloAtivo('conhecimento') || !autorizar(sujeito, 'conhecimento.ler')) return nada
  try {
    return await reunioesParaODecidir(await escopoDoLeitor(sujeito))
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'decidir: reuniões não lidas')
    return nada
  }
}

export interface ItemLocalizado {
  item: ItemDaPilha
  demanda: DemandaEsperando | null
  decisao: DecisaoDoRetrato | null
}

/**
 * O item atual dessa chave, com a fonte que o gerou; `null` quando não está mais na pilha (a
 * demanda saiu da espera, a decisão saiu do retrato ou a conversa foi encerrada). Adiados e
 * guardados continuam valendo: só saem da vista, não da pilha.
 */
export async function localizarItem(
  chave: string,
  agora: Date,
  retrato?: Retrato | null,
): Promise<ItemLocalizado | null> {
  if (!chaveValida(chave)) return null
  const conversa = await db.conversa.findUnique({
    where: { chave },
    select: { encerradaEm: true },
  })
  if (conversa?.encerradaEm) return null

  const id = CHAVE_DE_DEMANDA.exec(chave)?.[1]
  const demandas = id ? await demandasEsperando([id]) : []
  const decisoes = chave.startsWith('issue:')
    ? decisoesDoRetrato(
        retrato !== undefined ? retrato : ((await lerRetratoMaisRecente())?.retrato ?? null),
      )
    : []
  const publicacoes = chave.startsWith('publicacao:')
    ? ((await publicacoesNaPilha(agora)) ?? [])
    : []
  const planejamentos = chave.startsWith('planejamento:')
    ? ((await planejamentosNaPilha(agora)) ?? [])
    : []
  const etapas = chave.startsWith('etapa:') ? ((await etapasNaPilha()) ?? []) : []
  const nomes = await nomesDosProjetos([...new Set(decisoes.map((d) => d.repo))])
  // Só a marca de encerrada tira o item; ela já foi conferida acima.
  const { itens, ocultos } = montarPilha({
    demandas,
    decisoes,
    publicacoes,
    planejamentos,
    etapas,
    marcas: [],
    agora,
    nomeDoProjeto: (repo) => nomes.get(repo.toLowerCase()) ?? null,
  })
  // O oculto (a demanda tem item próprio) continua valendo, como o adiado.
  const item = [...itens, ...ocultos].find((i) => i.chave === chave)
  if (!item) return null
  const ref = item.ref
  return {
    item,
    demanda: ref.tipo === 'demanda' ? (demandas.find((d) => d.id === ref.demandaId) ?? null) : null,
    decisao: ref.tipo === 'issue' ? (decisoes.find((d) => d.url === ref.url) ?? null) : null,
  }
}

/** Ver a pilha e a conversa: `desenvolvimento.ler` e visão global (a pilha mistura projetos). */
export function exigirLeituraDoDecidir(sujeito: Sujeito): void {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  if (!podeVerVisaoGlobal(sujeito)) throw new ErroDeAutorizacao('desenvolvimento.ler')
}

export async function obterItem(
  sujeito: Sujeito,
  chave: string,
  agora: Date,
): Promise<ItemDaPilha | null> {
  exigirLeituraDoDecidir(sujeito)
  const retrato = chave.startsWith('issue:')
    ? ((await obterRetratoMaisRecente(sujeito))?.retrato ?? null)
    : null
  return (await localizarItem(chave, agora, retrato))?.item ?? null
}

// ---------------------------------------------------------------------------------------------
// Pilha, contador e conversa da tela

export interface PilhaDoDecidir {
  /** D93: só o que é do dono (negócio, aprovar plano, conferir tela). */
  itens: ItemDaPilha[]
  /** O mesmo array de `itens` (nome do contrato da F0). */
  doDono: ItemDaPilha[]
  guardados: ItemDaPilha[]
  /** D93: o que é técnico; não aparece no Decidir nem no menu, o plantão avisa uma vez. */
  doPlantao: ItemDaPilha[]
  /** Chave do item → id da conversa aberta dele. */
  conversas: Record<string, string>
  /** Perguntas técnicas que a Fábrica resolveu sozinha nos últimos 7 dias (do último retrato). */
  resolvidasSemVoce: number
  /** Etapas com falha da máquina hoje que a Fábrica resolveu tentando de novo (D9). */
  resolvidosSozinhosHoje: number
  /** Publicações, planejamentos ou etapas não foram lidos: a pilha está incompleta, não vazia. */
  leituraIncompleta: boolean
}

/** D9: as execuções encerradas hoje; a regra pura acha as falhas da máquina seguidas de sucesso. */
export async function resolvidosSozinhosHoje(agora: Date): Promise<number> {
  const execucoes = await db.execucaoOperacional.findMany({
    where: { encerradaEm: { gte: inicioDoDiaEmSaoPaulo(agora) } },
    select: { etapaId: true, resultado: true, encerradaEm: true },
  })
  return contarResolvidosSozinhos(
    execucoes.flatMap((x) => (x.encerradaEm ? [{ ...x, encerradaEm: x.encerradaEm }] : [])),
  )
}

/** A pilha do Paulo: o que espera resposta (demandas, decisões do retrato e planejamentos), na ordem do model. */
export async function obterPilha(sujeito: Sujeito, agora: Date): Promise<PilhaDoDecidir> {
  exigirLeituraDoDecidir(sujeito)
  return lerPilha(agora, {
    retrato: () => obterRetratoMaisRecente(sujeito),
    reunioes: () => reunioesNaPilha(sujeito),
  })
}

/**
 * O que é técnico, para o plantão avisar uma vez (D93). Roda no worker, sem sujeito: reuniões e conflitos são
 * sempre do dono, então não entram aqui.
 */
export async function itensDoPlantao(agora: Date): Promise<ItemDaPilha[]> {
  const pilha = await lerPilha(agora, {
    retrato: () => lerRetratoMaisRecente(),
    reunioes: async () => ({ reunioes: [], conflitos: [] }),
  })
  return pilha.doPlantao
}

async function lerPilha(
  agora: Date,
  fontes: {
    retrato: () => Promise<Awaited<ReturnType<typeof obterRetratoMaisRecente>>>
    reunioes: () => ReturnType<typeof reunioesNaPilha>
  },
): Promise<PilhaDoDecidir> {
  const [
    demandas,
    recebido,
    lidas,
    planejamentosLidos,
    { reunioes, conflitos },
    sozinhos,
    etapasLidas,
  ] = await Promise.all([
    demandasEsperando(),
    fontes.retrato(),
    publicacoesNaPilha(agora),
    planejamentosNaPilha(agora),
    fontes.reunioes(),
    resolvidosSozinhosHoje(agora),
    etapasNaPilha(),
  ])
  const publicacoes = lidas ?? []
  const planejamentos = planejamentosLidos ?? []
  const etapas = etapasLidas ?? []
  const decisoes = decisoesDoRetrato(recebido?.retrato ?? null)
  const nomes = await nomesDosProjetos([...new Set(decisoes.map((d) => d.repo))])
  const nomeDoProjeto = (repo: string) => nomes.get(repo.toLowerCase()) ?? null

  // Só as conversas dos itens candidatos são lidas: a leitura não cresce com o histórico.
  const candidatos = montarPilha({
    demandas,
    decisoes,
    publicacoes,
    planejamentos,
    reunioes,
    conflitos,
    etapas,
    marcas: [],
    agora,
    nomeDoProjeto,
  })
  // Os ocultos também: encerrado o item da demanda, a marca do planejamento volta a valer.
  const chaves = [...candidatos.itens, ...candidatos.guardados, ...candidatos.ocultos].map(
    (i) => i.chave,
  )
  const linhas =
    chaves.length === 0
      ? []
      : await db.conversa.findMany({
          where: { chave: { in: chaves } },
          select: {
            id: true,
            chave: true,
            encerradaEm: true,
            guardadaEm: true,
            adiadaAte: true,
            puladaEm: true,
          },
        })
  const montada = montarPilha({
    demandas,
    decisoes,
    publicacoes,
    planejamentos,
    reunioes,
    conflitos,
    etapas,
    marcas: linhas.map((c) => ({
      chave: c.chave,
      encerrada: c.encerradaEm !== null,
      guardadaEm: c.guardadaEm,
      adiadaAte: c.adiadaAte,
      puladaEm: c.puladaEm,
    })),
    agora,
    nomeDoProjeto,
  })
  const { doDono: itens } = separarPilha(montada.itens)
  // o técnico que o dono guardou também é do plantão: não some em silêncio
  const guardados = separarPilha(montada.guardados).doDono
  const { doPlantao } = separarPilha([...montada.itens, ...montada.guardados])
  // a trava da máquina e da configuração não vai ao Decidir, mas o plantão avisa e o Início mostra
  doPlantao.push(...travasDaManutencaoNoPlantao(demandas, agora))
  const naPilha = new Set([...itens, ...guardados].map((i) => i.chave))
  const conversas: Record<string, string> = {}
  for (const c of linhas) {
    if (c.encerradaEm === null && naPilha.has(c.chave)) conversas[c.chave] = c.id
  }
  return {
    itens,
    doDono: itens,
    guardados,
    doPlantao,
    conversas,
    resolvidasSemVoce: resolvidasNaSemana(recebido?.retrato.arbitragens, agora),
    resolvidosSozinhosHoje: sozinhos,
    leituraIncompleta: lidas === null || planejamentosLidos === null || etapasLidas === null,
  }
}

/** O número do menu; `null` sem permissão, sem o módulo ou com falha de leitura (nunca quebra o layout). */
export async function contarPilha(sujeito: Sujeito, agora: Date): Promise<number | null> {
  if (!moduloAtivo('decidir')) return null
  if (!autorizar(sujeito, 'desenvolvimento.ler') || !podeVerVisaoGlobal(sujeito)) return null
  try {
    return (await obterPilha(sujeito, agora)).itens.length
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'contador do Decidir falhou')
    return null
  }
}

export interface MensagemDaTela {
  seq: string
  id: string
  autor: 'paulo' | 'agente' | 'flow'
  texto: string
  respostaRapida: string | null
  respostasRapidas: string[]
  anexos: { id: string; nome: string }[]
  em: Date
}

export interface CartaoDaTela {
  id: string
  conteudo: Cartao
  erro: string | null
  estado: 'PROPOSTO' | 'CONFIRMANDO'
}

export interface ConversaDaTela {
  mensagens: MensagemDaTela[]
  cartao: CartaoDaTela | null
  aguardaAgenteDesde: Date | null
  atendenteBuscouEm: Date | null
  encerrada: boolean
}

const LIMITE_DE_MENSAGENS_NA_TELA = 200

/** As mensagens depois de `depois` (seq), o cartão aberto e os sinais de vida do atendente. */
export async function obterConversaDaTela(
  sujeito: Sujeito,
  conversaId: string,
  depois: bigint,
  agora: Date,
): Promise<ConversaDaTela | null> {
  exigirLeituraDoDecidir(sujeito)
  void agora // a tela decide os avisos de espera; a consulta só devolve os instantes
  const conversa = await db.conversa.findUnique({
    where: { id: conversaId },
    select: { aguardaAgenteDesde: true, encerradaEm: true },
  })
  if (!conversa) return null

  const [mensagens, cartao, busca] = await Promise.all([
    db.mensagem.findMany({
      where: { conversaId, seq: { gt: depois } },
      orderBy: { seq: 'asc' },
      take: LIMITE_DE_MENSAGENS_NA_TELA,
    }),
    db.cartaoDeFecho.findFirst({
      where: { conversaId, estado: { in: ['PROPOSTO', 'CONFIRMANDO'] } },
      select: { id: true, conteudo: true, erro: true, estado: true },
    }),
    db.fonteDaFabrica.aggregate({
      where: { revogadaEm: null },
      _max: { conversasBuscadasEm: true },
    }),
  ])
  const anexos =
    mensagens.length === 0
      ? []
      : await db.anexoDaMensagem.findMany({
          where: { conversaId, mensagemId: { in: mensagens.map((m) => m.id) } },
          orderBy: { criadoEm: 'asc' },
          select: { id: true, nome: true, mensagemId: true },
        })

  return {
    mensagens: mensagens.map((m) => ({
      seq: m.seq.toString(),
      id: m.id,
      autor: minusculo<'paulo' | 'agente' | 'flow'>(m.autor),
      texto: m.texto,
      respostaRapida: m.respostaRapida,
      respostasRapidas: Array.isArray(m.respostasRapidas)
        ? m.respostasRapidas.filter((r): r is string => typeof r === 'string')
        : [],
      anexos: anexos.filter((a) => a.mensagemId === m.id).map((a) => ({ id: a.id, nome: a.nome })),
      em: m.criadaEm,
    })),
    cartao:
      cartao && (cartao.estado === 'PROPOSTO' || cartao.estado === 'CONFIRMANDO')
        ? {
            id: cartao.id,
            conteudo: cartao.conteudo as unknown as Cartao,
            erro: cartao.erro,
            estado: cartao.estado,
          }
        : null,
    aguardaAgenteDesde: conversa.aguardaAgenteDesde,
    atendenteBuscouEm: busca._max.conversasBuscadasEm,
    encerrada: conversa.encerradaEm !== null,
  }
}

/** A imagem de uma mensagem para a tela (o conteúdo é o tipo MIME; o caminho nunca sai daqui). */
export async function obterAnexoParaExibir(
  sujeito: Sujeito,
  anexoId: string,
): Promise<{ conversaId: string; nome: string; conteudo: string } | null> {
  exigirLeituraDoDecidir(sujeito)
  return db.anexoDaMensagem.findUnique({
    where: { id: anexoId },
    select: { conversaId: true, nome: true, conteudo: true },
  })
}
