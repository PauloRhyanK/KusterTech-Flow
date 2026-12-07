/**
 * Escritas do Estúdio. Toda escrita exige `configuracoes.gerenciar` e revalida o estado dentro da transação.
 */
import { ErroDeAutorizacao, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { removerFonte } from '@/modules/conhecimento/fontes'
import { lerArquivo } from '@/modules/demandas/arquivos'
import { criarDemanda } from '@/modules/demandas/service'
import { anexarNaIdeia } from './audio'
import { telasParaConsolidar, versoesEscolhidas } from './canvas-consolidacao'
import { cancelarRoteiroAberto, recusarComRoteiroAprovado } from './roteiro-service'
import { fecharRespostaOrfa } from './resposta-ao-vivo'
import { contasLigadas } from '@/modules/fabrica-operacao/contas-do-banco'
import { conferirFilaParaSalvar, herdarFilaDaIdeia } from '@/modules/fabrica-operacao/fila-do-banco'
import { TRAVA_DO_PLANEJAMENTO } from '@/modules/fabrica-operacao/turnos-reserva'
import {
  ehFerramentaDaConfiguracao,
  ehModoDaFerramenta,
  FERRAMENTAS_DO_PARCEIRO,
  modoAceito,
  modosDasFerramentas,
} from './ferramentas'
import {
  APROVACOES_VISUAIS,
  AUTONOMIAS,
  descricaoDaIdeia,
  ehOrigem,
  MAX_DESCRICAO,
  ehOrigemExterna,
  ehPedidoDoCliente,
  escopoPadrao,
  lerEscopo,
  lerParceiro,
  NIVEIS_DE_EXECUCAO,
  nivelDaTela,
  nivelDoBanco,
  podeConsolidar,
  podeLerOEscopoMarcado,
  podeLevarAoEstudio,
  projetoServeAoEscopo,
  textoDaIdeiaDaDemanda,
  podeVerIdeia,
  type AprovacaoVisual,
  type Autonomia,
  type EstadoDaIdeia,
  type EscopoDaIdeia,
  type ModoDaFerramenta,
  type NivelDeExecucao,
  type NomeDaFerramenta,
  type Origem,
  type OrigemExterna,
} from './model'

export const MAX_TITULO = 120
export const MAX_TEXTO_DA_MENSAGEM = 20_000
export const PEDIDO_DE_CLIENTE_FIXO =
  'Esta ideia veio de um relato ou ticket do cliente: continua pedido de cliente.'

/** As ferramentas da configuração, cada uma no modo padrão do catálogo. */
const FERRAMENTAS_PADRAO: Partial<Record<NomeDaFerramenta, ModoDaFerramenta>> = Object.fromEntries(
  FERRAMENTAS_DO_PARCEIRO.filter((f) => f.naConfiguracao).map((f) => [f.nome, f.modoPadrao]),
)

const DIA_E_MES = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
})

/** Primeira linha do texto, até 120; sem texto, "Ideia de dd/mm". */
export function tituloDaIdeia(texto: string, agora: Date): string {
  const primeira = texto.trim().split('\n')[0]!.trim()
  if (primeira === '') return `Ideia de ${DIA_E_MES.format(agora)}`
  return primeira.length > MAX_TITULO ? `${primeira.slice(0, MAX_TITULO - 1)}…` : primeira
}

/** Cliente e projeto ativos (arquivado conta como não encontrado). */
export async function conferirEscopo(e: {
  clienteId: string | null
  projetoId: string | null
}): Promise<void> {
  if (e.clienteId !== null) {
    const c = await db.cliente.findFirst({
      where: { id: e.clienteId, arquivadoEm: null },
      select: { id: true },
    })
    if (!c) throw new ErroDeDominio('Cliente não encontrado.')
  }
  if (e.projetoId !== null) {
    const p = await db.projeto.findFirst({
      where: { id: e.projetoId, arquivadoEm: null },
      select: { clientes: { select: { clienteId: true } } },
    })
    if (!p) throw new ErroDeDominio('Projeto não encontrado.')
    if (e.clienteId !== null && !p.clientes.some((c) => c.clienteId === e.clienteId)) {
      throw new ErroDeDominio('O projeto não é desse cliente.')
    }
  }
}

export async function criarIdeia(
  s: Sujeito,
  e: {
    origem: Origem
    texto: string
    clienteId?: string | null
    projetoId?: string | null
    /** Um áudio ou documento vem logo depois (`anexarNaIdeia`): a ideia pode começar sem texto. */
    comAnexo?: boolean
    /** Ideia aberta a partir de um relato ou ticket: nasce pedido de cliente (decisão 12). */
    origemExterna?: OrigemExterna | null
  },
  agora: Date = new Date(),
): Promise<{ ideiaId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  if (!ehOrigem(e.origem)) throw new ErroDeDominio('Escolha como a ideia começa.')
  const texto = e.texto.trim()
  if (texto === '' && !e.comAnexo) throw new ErroDeDominio('Conte a ideia ou grave um áudio.')
  if (texto.length > MAX_TEXTO_DA_MENSAGEM) {
    throw new ErroDeDominio('O texto passou do limite; anexe como documento.')
  }
  const escopo = { clienteId: e.clienteId ?? null, projetoId: e.projetoId ?? null }
  await conferirEscopo(escopo)

  const ideia = await db.$transaction(async (tx) => {
    const criada = await tx.ideia.create({
      data: {
        titulo: tituloDaIdeia(texto, agora),
        origem: e.origem,
        clienteId: escopo.clienteId,
        projetoId: escopo.projetoId,
        escopo: { ...escopoPadrao(escopo) },
        ferramentas: FERRAMENTAS_PADRAO,
        origemExterna: e.origemExterna ?? null,
        pedidoDoCliente: ehPedidoDoCliente({
          marcadaPeloDono: false,
          origemExterna: e.origemExterna ?? null,
        }),
        criadaPorId: s.usuarioId,
        criadaEm: agora,
        atualizadaEm: agora,
      },
      select: { id: true },
    })
    if (texto !== '') {
      await tx.mensagemDaIdeia.create({
        data: {
          ideiaId: criada.id,
          autor: 'dono',
          texto,
          usuarioId: s.usuarioId,
          criadaEm: agora,
        },
      })
    }
    return criada
  })
  return { ideiaId: ideia.id }
}

export async function arquivarIdeia(s: Sujeito, ideiaId: string): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    const ideia = await tx.ideia.findUnique({ where: { id: ideiaId }, select: { estado: true } })
    if (!ideia) throw new ErroDeDominio('Ideia não encontrada.')
    if (ideia.estado === 'arquivada') return
    // a mesma trava de quem pega e aplica o turno: o turno aberto termina aqui e o resultado tardio do
    // worker volta `obsoleto`, sem gravar nada na ideia arquivada
    await tx.$executeRaw(TRAVA_DO_PLANEJAMENTO)
    await tx.ideia.update({ where: { id: ideiaId }, data: { estado: 'arquivada' } })
    await tx.turnoDePlanejamento.updateMany({
      where: { ideiaId, encerradoEm: null },
      data: {
        encerradoEm: new Date(),
        reservaExpiraEm: null,
        resultado: { tipo: 'obsoleto', motivo: 'a ideia foi arquivada' },
      },
    })
  })
}

export interface ConfiguracaoDaIdeia {
  parceiro: string
  autonomiaDoPlanejamento: Autonomia
  aprovacaoVisual: AprovacaoVisual
  nivelDeExecucao: NivelDeExecucao
  escopo: { clientes: string[]; projetos: string[]; padroes: boolean }
  ferramentas: Partial<Record<NomeDaFerramenta, ModoDaFerramenta>>
  /** Evolução: o projeto que a ideia evolui (só quando a ideia ainda não tem projeto). */
  projetoId?: string | null
  /** A chave "Pedido do cliente" (decisão 12); ausente, fica o que estava. */
  pedidoDoCliente?: boolean
}

const umDe = <T extends string>(lista: readonly T[], v: string): v is T =>
  (lista as readonly string[]).includes(v)

/**
 * Clientes e projetos marcados existem e o sujeito lê o conhecimento de cada cliente (o do cliente marcado
 * ou os do projeto). A recusa não diz qual id falhou.
 */
async function conferirEscopoDaIdeia(s: Sujeito, e: EscopoDaIdeia): Promise<void> {
  const clientes = await db.cliente.findMany({
    where: { id: { in: e.clientes }, arquivadoEm: null },
    select: { id: true },
  })
  if (clientes.length !== e.clientes.length) throw new ErroDeDominio('Cliente não encontrado.')
  const projetos = await db.projeto.findMany({
    where: { id: { in: e.projetos }, arquivadoEm: null },
    select: { clientes: { select: { clienteId: true } } },
  })
  if (projetos.length !== e.projetos.length) throw new ErroDeDominio('Projeto não encontrado.')
  const marcado = {
    clientes: e.clientes,
    projetos: projetos.map((p) => ({ clientes: p.clientes.map((c) => c.clienteId) })),
  }
  if (!podeLerOEscopoMarcado(s, marcado)) throw new ErroDeAutorizacao('conhecimento.ler')
}

/**
 * "Como vamos trabalhar": guarda parceiro, autonomia, desenhos, depois do plano, escopo e ferramentas.
 * Rascunho vira explorando; explorando continua explorando (o turno em curso termina com o que levou).
 */
export async function configurarIdeia(
  s: Sujeito,
  ideiaId: string,
  e: ConfiguracaoDaIdeia,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  if (!umDe(AUTONOMIAS, e.autonomiaDoPlanejamento)) throw new ErroDeDominio('Escolha a autonomia.')
  if (!umDe(APROVACOES_VISUAIS, e.aprovacaoVisual)) {
    throw new ErroDeDominio('Escolha como aprovar os desenhos.')
  }
  if (!umDe(NIVEIS_DE_EXECUCAO, e.nivelDeExecucao)) {
    throw new ErroDeDominio('Escolha o que acontece depois do plano.')
  }
  for (const [nome, modo] of Object.entries(e.ferramentas)) {
    if (!ehFerramentaDaConfiguracao(nome) || !ehModoDaFerramenta(modo) || !modoAceito(nome, modo)) {
      throw new ErroDeDominio('Ferramenta inválida.')
    }
  }
  const projetoId = e.projetoId ?? null
  const escopo = lerEscopo({
    clientes: e.escopo.clientes,
    projetos: projetoId !== null ? [...e.escopo.projetos, projetoId] : e.escopo.projetos,
    padroes: e.escopo.padroes,
  })
  await conferirEscopoDaIdeia(s, escopo)
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')

  await db.$transaction(async (tx) => {
    // o parceiro é o `executor:modelo` de uma conta ligada agora em Contas e cotas (E22), conferido na transação
    // a chave de API nunca é parceiro (só entra pela fila da ideia)
    const assinaturas = (await contasLigadas(tx)).filter((c) => c.tipo !== 'api')
    if (lerParceiro(e.parceiro, assinaturas) === null) {
      throw new ErroDeDominio('Escolha um parceiro ligado.')
    }
    const ideia = await tx.ideia.findUnique({
      where: { id: ideiaId },
      select: {
        estado: true,
        origem: true,
        clienteId: true,
        projetoId: true,
        ferramentas: true,
        origemExterna: true,
      },
    })
    if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
    const origemExterna = ehOrigemExterna(ideia.origemExterna) ? ideia.origemExterna : null
    if (e.pedidoDoCliente === false && origemExterna !== null) {
      throw new ErroDeDominio(PEDIDO_DE_CLIENTE_FIXO)
    }
    if (ideia.estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
    if (ideia.estado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
    if (ideia.origem === 'evolucao' && ideia.projetoId === null && projetoId === null) {
      throw new ErroDeDominio('Escolha o projeto que vai evoluir.')
    }
    if (projetoId !== null && ideia.projetoId !== null && ideia.projetoId !== projetoId) {
      throw new ErroDeDominio('O projeto desta ideia já foi escolhido.')
    }
    if (projetoId !== null && ideia.projetoId === null) {
      await conferirEscopo({ clienteId: ideia.clienteId, projetoId })
    }
    // grava só se o estado ainda é o lido (consolidar ou arquivar no meio não é desfeito)
    const { count } = await tx.ideia.updateMany({
      where: { id: ideiaId, estado: ideia.estado },
      data: {
        parceiro: e.parceiro,
        autonomiaDoPlanejamento: e.autonomiaDoPlanejamento,
        aprovacaoVisual: e.aprovacaoVisual,
        nivelDeExecucao: nivelDoBanco(e.nivelDeExecucao),
        escopo: { ...escopo },
        ferramentas: { ...modosDasFerramentas(ideia.ferramentas), ...e.ferramentas },
        ...(projetoId !== null && ideia.projetoId === null ? { projetoId } : {}),
        ...(e.pedidoDoCliente !== undefined
          ? {
              pedidoDoCliente: ehPedidoDoCliente({
                marcadaPeloDono: e.pedidoDoCliente,
                origemExterna,
              }),
            }
          : {}),
        ...(ideia.estado === 'rascunho' ? { estado: 'explorando' } : {}),
        atualizadaEm: agora,
      },
    })
    if (count === 0)
      throw new ErroDeDominio('A ideia mudou enquanto você configurava; abra de novo.')
  })
}

// ---------------------------------------------------------------- o dono na conversa

type Tx = Prisma.TransactionClient

/** A ideia que o sujeito vê, lida dentro da transação; outra ideia (ou de outro cliente) é "não encontrada". */
async function ideiaDoSujeito(
  tx: Tx,
  s: Sujeito,
  ideiaId: string,
  naoEncontrada = 'Ideia não encontrada.',
) {
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await tx.ideia.findUnique({
    where: { id: ideiaId },
    select: { id: true, estado: true, clienteId: true, projetoId: true, ferramentas: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio(naoEncontrada)
  return ideia
}

function exigirConversa(estado: string): void {
  if (estado === 'rascunho') {
    throw new ErroDeDominio('Comece a conversa em "Como vamos trabalhar".')
  }
  if (estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
  if (estado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
}

export const TRAVA_DA_IDEIA = (ideiaId: string) =>
  Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`estudio-ideia:${ideiaId}`}))`

/**
 * O dono escreve na conversa (texto e/ou a opção da pergunta aberta). A opção só vale para a última
 * pergunta do parceiro ainda sem resposta; responder a pergunta resolve a pendência dela. Ferramenta
 * pedida por chip só fica se o modo dela é `manual`. A mensagem passa a vez ao parceiro.
 */
export async function responderNaIdeia(
  s: Sujeito,
  ideiaId: string,
  e: { texto: string; opcao: string | null; ferramentasPedidas: NomeDaFerramenta[] },
  agora: Date = new Date(),
): Promise<{ mensagemId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const texto = e.texto.trim()
  const opcao = e.opcao?.trim() || null
  if (texto === '' && opcao === null) throw new ErroDeDominio('Escreva uma mensagem.')
  if (texto.length > MAX_TEXTO_DA_MENSAGEM) {
    throw new ErroDeDominio('O texto passou do limite; anexe como documento.')
  }
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    const ideia = await ideiaDoSujeito(tx, s, ideiaId)
    exigirConversa(ideia.estado)
    // a pergunta aberta: a última mensagem do parceiro com pergunta, sem fala do dono depois
    const comPergunta = await tx.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: 'parceiro', pergunta: { not: Prisma.DbNull } },
      orderBy: { seq: 'desc' },
      select: { id: true, seq: true, pergunta: true },
    })
    const respondida =
      comPergunta !== null &&
      (await tx.mensagemDaIdeia.count({
        where: { ideiaId, autor: 'dono', seq: { gt: comPergunta.seq } },
      })) > 0
    const aberta = comPergunta !== null && !respondida ? comPergunta : null
    if (opcao !== null) {
      if (comPergunta !== null && respondida) {
        throw new ErroDeDominio('Essa pergunta já foi respondida.')
      }
      const opcoes = (aberta?.pergunta as { opcoes?: unknown } | null)?.opcoes
      if (!Array.isArray(opcoes) || !opcoes.includes(opcao)) {
        throw new ErroDeDominio('Essa opção não está na última pergunta.')
      }
    }
    const modos = modosDasFerramentas(ideia.ferramentas)
    const pedidas = [...new Set(e.ferramentasPedidas)].filter((f) => modos[f] === 'manual')
    const mensagem = await tx.mensagemDaIdeia.create({
      data: {
        ideiaId,
        autor: 'dono',
        texto: texto === '' ? opcao! : texto,
        opcao,
        ferramentasPedidas: pedidas,
        usuarioId: s.usuarioId,
        criadaEm: agora,
      },
      select: { id: true },
    })
    if (aberta !== null) {
      await tx.registroDaIdeia.updateMany({
        where: {
          ideiaId,
          tipo: 'pendencia',
          estado: 'aberta',
          origem: { path: ['pergunta'], equals: aberta.id },
        },
        data: {
          estado: 'resolvida',
          resposta: opcao ?? texto,
          decididoPorId: s.usuarioId,
          decididoEm: agora,
        },
      })
    }
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    return { mensagemId: mensagem.id }
  })
}

const REGISTRO_NAO_ENCONTRADO = 'Registro não encontrado.'

async function registroDoSujeito(tx: Tx, s: Sujeito, registroId: string) {
  const alvo = await tx.registroDaIdeia.findUnique({
    where: { id: registroId },
    select: { ideiaId: true },
  })
  if (!alvo) throw new ErroDeDominio(REGISTRO_NAO_ENCONTRADO)
  await tx.$executeRaw(TRAVA_DA_IDEIA(alvo.ideiaId))
  // registro de ideia fora do escopo responde igual ao inexistente: não revela que o id existe
  const ideia = await ideiaDoSujeito(tx, s, alvo.ideiaId, REGISTRO_NAO_ENCONTRADO)
  exigirConversa(ideia.estado)
  // lido depois da trava: outra aba pode ter decidido no meio
  return tx.registroDaIdeia.findUniqueOrThrow({ where: { id: registroId } })
}

/** Como `registroDoSujeito`, mas aceita a ideia consolidada quando a pendência segura uma filha não liberada. */
async function pendenciaDoSujeito(tx: Tx, s: Sujeito, registroId: string) {
  const alvo = await tx.registroDaIdeia.findUnique({
    where: { id: registroId },
    select: { ideiaId: true },
  })
  if (!alvo) throw new ErroDeDominio(REGISTRO_NAO_ENCONTRADO)
  await tx.$executeRaw(TRAVA_DA_IDEIA(alvo.ideiaId))
  const ideia = await ideiaDoSujeito(tx, s, alvo.ideiaId, REGISTRO_NAO_ENCONTRADO)
  const seguraFilha =
    ideia.estado === 'consolidada' &&
    (await tx.demanda.count({
      where: {
        ideiaId: ideia.id,
        planoMestreId: { not: null },
        liberadaEm: null,
        encerrada: null,
        aguardaDecisao: { has: registroId },
      },
    })) > 0
  if (!seguraFilha) exigirConversa(ideia.estado)
  return tx.registroDaIdeia.findUniqueOrThrow({ where: { id: registroId } })
}

/** O dono aprova ou recusa uma decisão proposta; aprovar a substituta marca a antiga como substituída. */
export async function decidirRegistro(
  s: Sujeito,
  registroId: string,
  decisao: 'aprovar' | 'recusar',
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    const r = await registroDoSujeito(tx, s, registroId)
    if (r.tipo !== 'decisao' || r.estado !== 'proposta') {
      throw new ErroDeDominio('Só uma decisão proposta pode ser aprovada ou recusada.')
    }
    await tx.registroDaIdeia.update({
      where: { id: r.id },
      data: {
        estado: decisao === 'aprovar' ? 'aprovada' : 'recusada',
        decididoPorId: s.usuarioId,
        decididoEm: agora,
      },
    })
    if (decisao === 'aprovar' && r.substituiId !== null) {
      await tx.registroDaIdeia.updateMany({
        where: { id: r.substituiId, ideiaId: r.ideiaId, estado: 'aprovada' },
        data: { estado: 'substituida' },
      })
    }
    await tx.ideia.update({ where: { id: r.ideiaId }, data: { atualizadaEm: agora } })
  })
}

/**
 * O dono dá uma pendência por resolvida (sem responder pela conversa), com a resposta opcional. Com a ideia já
 * `consolidada` num plano mestre (decisão 10), só vale para a pendência que segura uma filha ainda não liberada:
 * a resposta vai ao pacote da filha e a liberação vem no próximo ciclo.
 */
export async function resolverPendencia(
  s: Sujeito,
  registroId: string,
  agora: Date = new Date(),
  resposta?: string,
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const texto = resposta?.trim() || null
  if (texto !== null && texto.length > MAX_TEXTO_DA_MENSAGEM) {
    throw new ErroDeDominio('O texto passou do limite; anexe como documento.')
  }
  await db.$transaction(async (tx) => {
    const r = await pendenciaDoSujeito(tx, s, registroId)
    if (r.tipo !== 'pendencia') throw new ErroDeDominio(REGISTRO_NAO_ENCONTRADO)
    if (r.estado !== 'aberta') throw new ErroDeDominio('Esta pendência já foi resolvida.')
    await tx.registroDaIdeia.update({
      where: { id: r.id },
      data: {
        estado: 'resolvida',
        decididoPorId: s.usuarioId,
        decididoEm: agora,
        ...(texto !== null ? { resposta: texto } : {}),
      },
    })
    await tx.ideia.update({ where: { id: r.ideiaId }, data: { atualizadaEm: agora } })
  })
}

/**
 * "Liberar pesquisa e navegador" (decisão 8): a partir do próximo turno o worker deixa o parceiro usar
 * a busca e o navegador nesta ideia. Idempotente: a primeira liberação fica.
 */
export async function liberarWeb(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    const ideia = await ideiaDoSujeito(tx, s, ideiaId)
    exigirConversa(ideia.estado)
    await tx.ideia.updateMany({
      where: { id: ideiaId, webLiberadaEm: null },
      data: { webLiberadaEm: agora },
    })
  })
}

// ---------------------------------------------------------------- sessão ao vivo

/**
 * O interruptor "Sessão ao vivo (em teste)" da ideia. Ao ligar, as mensagens do dono que já existem contam como
 * entregues (o atendente não reenvia o histórico; ele chega pelo pacote). Ao desligar, a resposta em curso sai e
 * a conversa volta ao turno da fila.
 */
export async function definirSessaoAoVivo(
  s: Sujeito,
  ideiaId: string,
  ligada: boolean,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    const ideia = await ideiaDoSujeito(tx, s, ideiaId)
    if (ligada) exigirConversa(ideia.estado)
    await tx.ideia.update({ where: { id: ideiaId }, data: { sessaoAoVivo: ligada } })
    if (ligada) {
      // só o que a conversa já respondeu (até o último turno bom) não volta ao atendente; a mensagem do dono
      // ainda sem resposta fica para ele, que abre a sessão com ela
      const ultimoBom = await tx.turnoDePlanejamento.findFirst({
        where: { ideiaId, finalidade: 'conversar', falhou: false, encerradoEm: { not: null } },
        orderBy: { iniciadoEm: 'desc' },
        select: { ateSeq: true },
      })
      if (ultimoBom?.ateSeq != null) {
        await tx.mensagemDaIdeia.updateMany({
          where: {
            ideiaId,
            autor: 'dono',
            entregueAoAtendenteEm: null,
            seq: { lte: ultimoBom.ateSeq },
          },
          data: { entregueAoAtendenteEm: agora },
        })
      }
    } else {
      await tx.respostaAoVivo.deleteMany({ where: { ideiaId } })
    }
  })
}

/** "Parar": o atendente interrompe o passo atual da resposta em curso (a sessão continua aberta). */
export async function pedirParada(s: Sujeito, ideiaId: string): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    await ideiaDoSujeito(tx, s, ideiaId)
    await tx.respostaAoVivo.updateMany({ where: { ideiaId }, data: { pararPedido: true } })
  })
}

/**
 * "Retomar" depois de "sem sinal": a resposta órfã vira mensagem com a nota de erro e a última mensagem do dono
 * volta para a entrega ao atendente. Com uma resposta ainda viva (com sinal), nada muda.
 */
export async function retomarAoVivo(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    const ideia = await ideiaDoSujeito(tx, s, ideiaId)
    exigirConversa(ideia.estado)
    await fecharRespostaOrfa(tx, ideiaId, agora)
    if ((await tx.respostaAoVivo.count({ where: { ideiaId } })) > 0) return
    const ultima = await tx.mensagemDaIdeia.findFirst({
      where: { ideiaId, autor: 'dono' },
      orderBy: { seq: 'desc' },
      select: { id: true },
    })
    if (ultima) {
      await tx.mensagemDaIdeia.update({
        where: { id: ultima.id },
        data: { entregueAoAtendenteEm: null },
      })
    }
  })
}

// ---------------------------------------------------------------- consolidar

export const CLIENTES_FORA_DO_PROJETO =
  'Este projeto não é de todos os clientes que a conversa leu. Escolha um projeto desses clientes ou desmarque o cliente em "Como vamos trabalhar".'

/** Ideia sem projeto: o projeto escolhido tem de ser de todos os clientes do escopo da ideia. */
export async function conferirClientesDoEscopo(
  tx: Tx | typeof db,
  ideiaId: string,
  projetoId: string,
): Promise<void> {
  const ideia = await tx.ideia.findUniqueOrThrow({
    where: { id: ideiaId },
    select: { escopo: true },
  })
  const projeto = await tx.projeto.findUniqueOrThrow({
    where: { id: projetoId },
    select: { clientes: { select: { clienteId: true } } },
  })
  const clientes = projeto.clientes.map((c) => c.clienteId)
  if (!projetoServeAoEscopo(lerEscopo(ideia.escopo), clientes)) {
    throw new ErroDeDominio(CLIENTES_FORA_DO_PROJETO)
  }
}

export interface Consolidacao {
  /** Obrigatório quando a ideia não tem projeto. */
  projetoId: string | null
  /** Obrigatório quando o projeto tem mais de um repositório. */
  repositorioId: string | null
  temTela: boolean
  /** Padrão: o título da ideia. */
  titulo?: string
  /**
   * Ids de `TelaDoCanvas` escolhidas na folha (E10). Cada uma precisa de versão aprovada e de nenhuma proposta
   * mais nova; a demanda leva as aprovadas (`telasAprovadas`) e passa a ter tela.
   */
  telas?: string[]
}

/** O que a consolidação confere e o que a descrição da demanda leva, lidos com a mesma conexão. */
export async function fotoDaConsolidacao(
  tx: Tx | typeof db,
  ideiaId: string,
  projetoId: string,
  agora: Date,
) {
  // em sequência: dentro da transação as consultas usam uma conexão só
  const ideia = await tx.ideia.findUniqueOrThrow({
    where: { id: ideiaId },
    select: { estado: true },
  })
  const registros = await tx.registroDaIdeia.findMany({
    where: { ideiaId },
    orderBy: { criadoEm: 'asc' },
    select: { tipo: true, texto: true, estado: true, bloqueia: true },
  })
  const materiais = await tx.materialDaIdeia.findMany({
    where: { ideiaId },
    orderBy: { criadoEm: 'asc' },
    select: { titulo: true },
  })
  const mensagensDoDono = await tx.mensagemDaIdeia.count({ where: { ideiaId, autor: 'dono' } })
  // só o turno vivo segura: reserva vencida é turno morto que o worker não vai mais entregar
  const turnosEmCurso = await tx.turnoDePlanejamento.count({
    where: { ideiaId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
  })
  const projeto = await tx.projeto.findUnique({
    where: { id: projetoId },
    select: { motorPadrao: true },
  })
  const abertas = registros.filter((r) => r.tipo === 'pendencia' && r.estado === 'aberta')
  return {
    pode: podeConsolidar({
      estado: ideia.estado as EstadoDaIdeia,
      turnoEmCurso: turnosEmCurso > 0,
      mensagensDoDono,
      pendenciasQueBloqueiam: abertas.filter((r) => r.bloqueia).length,
      projeto,
    }),
    descricao: descricaoDaIdeia({
      decisoes: registros
        .filter((r) => r.tipo === 'decisao' && r.estado === 'aprovada')
        .map((r) => r.texto),
      pendencias: abertas.map((r) => r.texto),
      materiais: materiais.map((m) => m.titulo),
    }),
  }
}

/**
 * "Consolidar plano": a ideia vira uma demanda do motor v2 pelo `criarDemanda` de hoje, com o nível que o
 * dono escolheu para depois do plano (nunca `planejar_comigo`: a conversa já aconteceu) e a descrição das
 * decisões. Dentro da mesma transação a ideia é travada, conferida de novo e marcada `consolidada`; a
 * segunda chamada (clique duplo) falha com "Esta ideia já virou demanda." e desfaz a demanda dela.
 * O modelo da demanda é o que o dono escolheu no formulário (`Ideia.modeloEscolhido`) ou, vazio, a escolha da
 * Fábrica: o parceiro da conversa nunca decide quem executa.
 */
export async function consolidarIdeia(
  s: Sujeito,
  ideiaId: string,
  e: Consolidacao,
  agora: Date = new Date(),
): Promise<{ demandaId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: {
      titulo: true,
      estado: true,
      clienteId: true,
      projetoId: true,
      nivelDeExecucao: true,
      planejamentoPesado: true,
      modeloEscolhido: true,
      filaDeContas: true,
      tetosApiUsd: true,
    },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  // o roteiro aprovado vale no lugar do plano: a ideia não vira uma demanda só (C1)
  await recusarComRoteiroAprovado(db, ideiaId)
  if (ideia.projetoId !== null && e.projetoId !== null && e.projetoId !== ideia.projetoId) {
    throw new ErroDeDominio('O projeto desta ideia já foi escolhido.')
  }
  const projetoId = ideia.projetoId ?? e.projetoId
  if (projetoId === null) {
    // o mesmo motivo de `podeConsolidar`, depois dos que vêm antes dele
    const r = podeConsolidar({ ...(await semProjeto(ideiaId, agora)), projeto: null })
    throw new ErroDeDominio(r.ok ? 'Escolha o projeto onde a demanda vai nascer.' : r.motivo)
  }
  if (ideia.projetoId === null) {
    await conferirEscopo({ clienteId: ideia.clienteId, projetoId })
    await conferirClientesDoEscopo(db, ideiaId, projetoId)
  }
  // confere antes de abrir a demanda (mensagem certa sem custo); a conferência que vale é a da transação
  const antes = await fotoDaConsolidacao(db, ideiaId, projetoId, agora)
  if (!antes.pode.ok) throw new ErroDeDominio(antes.pode.motivo)
  const escolhidas = [...new Set(e.telas ?? [])]
  const telasAntes = versoesEscolhidas(await telasParaConsolidar(db, ideiaId), escolhidas)
  if (!telasAntes.ok) throw new ErroDeDominio(telasAntes.motivo)
  const titulo = (e.titulo ?? ideia.titulo).trim().slice(0, MAX_TITULO)
  // a demanda confere a fila de novo na transação; aqui só saem as contas que não estão mais ligadas
  const herdada = await herdarFilaDaIdeia(db, ideia)

  const { id } = await criarDemanda(
    s,
    {
      projetoId,
      repositorioId: e.repositorioId,
      titulo,
      descricao: antes.descricao,
      nivel: nivelDaTela(ideia.nivelDeExecucao),
      planejamentoPesado: ideia.planejamentoPesado,
      // o que o dono escolheu no formulário segue; vazio, a Fábrica escolhe (o parceiro não decide)
      modeloEscolhido: ideia.modeloEscolhido,
      // a fila de contas e os tetos da ideia seguem para a demanda (sem as contas desligadas); o gasto da
      // demanda começa do zero
      filaDeContas: herdada.filaDeContas,
      tetosApiUsd: herdada.tetosApiUsd,
      temTela: e.temTela || escolhidas.length > 0,
      anexos: [],
      ideiaId,
    },
    async (tx, demandaId) => {
      await consolidarNaTransacao(tx, demandaId, {
        ideiaId,
        projetoId,
        ideiaTinhaProjeto: ideia.projetoId !== null,
        descricaoLida: antes.descricao,
        escolhidas,
        agora,
      })
    },
  )
  return { demandaId: id }
}

/** Os critérios de aceite da `uma` demanda (turno `consolidar`, E13a) no fim da descrição, dentro do limite. */
export function descricaoComCriterios(descricao: string, criterios: readonly string[]): string {
  if (criterios.length === 0) return descricao
  const fim = `\n\nCritérios de aceite:\n${criterios.map((c) => `- ${c}`).join('\n')}`
  const espaco = MAX_DESCRICAO - fim.length
  if (espaco <= 0) return `${(descricao + fim).slice(0, MAX_DESCRICAO - 1)}…`
  return descricao.length <= espaco ? descricao + fim : `${descricao.slice(0, espaco - 1)}…${fim}`
}

/**
 * O corpo da transação que consolida a ideia na demanda recém-aberta (`criarDemanda`/`abrirDemanda`): trava a
 * ideia, confere de novo, leva o painel de agora (com os critérios da `uma` demanda do turno `consolidar`, E13a),
 * as telas aprovadas e o canvas, encerra os turnos abertos e marca a ideia `consolidada`. Usado por
 * `consolidarIdeia` e pela `uma` demanda do plano mestre.
 */
export async function consolidarNaTransacao(
  tx: Tx,
  demandaId: string,
  c: {
    ideiaId: string
    projetoId: string
    /** A ideia já tinha projeto (senão, o projeto entra nela e os clientes do escopo são conferidos). */
    ideiaTinhaProjeto: boolean
    /** A descrição com que a demanda foi aberta; o painel lido sob a trava a substitui se mudou. */
    descricaoLida: string
    escolhidas: readonly string[]
    agora: Date
    criterios?: readonly string[]
  },
): Promise<void> {
  const { ideiaId, projetoId, escolhidas, agora } = c
  // Quem serializa a consolidação é a TRAVA_DA_IDEIA (a mesma de quem escreve na conversa): o clique
  // duplo espera aqui e, ao entrar, já vê a ideia `consolidada`. A linha da ideia fica presa até o fim
  // com NO KEY UPDATE, porque a demanda já inserida segura a ideia em KEY SHARE (chave estrangeira) e
  // FOR UPDATE travaria com ela. Sem TRAVA_DO_PLANEJAMENTO de propósito: esta transação já segura a
  // trava compartilhada dos eventos, e quem aplica turno pega as duas na ordem inversa. Um turno de
  // conversa criado no mesmo instante (ainda não confirmado) escapa da contagem; o resultado dele
  // volta `obsoleto` e nada grava.
  await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
  await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
  await recusarComRoteiroAprovado(tx, ideiaId)
  // a linha do plano mestre vem depois da linha da ideia (ordem das travas, P2): consolidar direto deixa o
  // plano em andamento cancelado (o resultado tardio do turno volta obsoleto); a `uma` demanda é a dele mesmo
  await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
  await tx.planoMestre.updateMany({
    where: {
      ideiaId,
      etapaId: null,
      estado: { in: ['consolidando', 'em_critica', 'espera_o_dono', 'pronto'] },
    },
    data: { estado: 'cancelado' },
  })
  await cancelarRoteiroAberto(tx, ideiaId)
  const agoraNaTrava = await fotoDaConsolidacao(tx, ideiaId, projetoId, agora)
  if (!agoraNaTrava.pode.ok) throw new ErroDeDominio(agoraNaTrava.pode.motivo)
  // o escopo pode ter mudado em "Como vamos trabalhar" desde a primeira conferência
  if (!c.ideiaTinhaProjeto) await conferirClientesDoEscopo(tx, ideiaId, projetoId)
  const descricao = descricaoComCriterios(agoraNaTrava.descricao, c.criterios ?? [])
  if (descricao !== c.descricaoLida) {
    // uma decisão mudou entre a leitura e a trava: a demanda leva o painel de agora
    await tx.demanda.update({ where: { id: demandaId }, data: { descricao } })
  }
  // E10: as telas escolhidas, conferidas de novo com as linhas presas (uma aprovação ou versão nova no
  // meio muda a resposta); o canvas fica com o projeto da demanda e nunca é apagado por ela
  if (escolhidas.length > 0) {
    await tx.$queryRaw`SELECT id FROM "TelaDoCanvas" WHERE id IN (${Prisma.join([...escolhidas])}) ORDER BY id FOR UPDATE`
  }
  const telas = versoesEscolhidas(await telasParaConsolidar(tx, ideiaId), escolhidas)
  if (!telas.ok) throw new ErroDeDominio(telas.motivo)
  if (telas.versoes.length > 0) {
    await tx.demanda.update({
      where: { id: demandaId },
      data: { telasAprovadas: telas.versoes },
    })
  }
  await tx.canvas.updateMany({ where: { ideiaId }, data: { projetoId } })
  // como em `arquivarIdeia`: turno que ficou aberto (reserva vencida) termina aqui
  await tx.turnoDePlanejamento.updateMany({
    where: { ideiaId, encerradoEm: null },
    data: {
      encerradoEm: agora,
      reservaExpiraEm: null,
      resultado: { tipo: 'obsoleto', motivo: 'a ideia virou demanda' },
    },
  })
  await tx.ideia.update({
    where: { id: ideiaId },
    data: {
      estado: 'consolidada',
      ...(!c.ideiaTinhaProjeto ? { projetoId } : {}),
      atualizadaEm: agora,
    },
  })
}

/** Os campos de `podeConsolidar` que não dependem do projeto. */
async function semProjeto(ideiaId: string, agora: Date) {
  const [ideia, mensagensDoDono, turnosEmCurso, bloqueiam] = await Promise.all([
    db.ideia.findUniqueOrThrow({ where: { id: ideiaId }, select: { estado: true } }),
    db.mensagemDaIdeia.count({ where: { ideiaId, autor: 'dono' } }),
    db.turnoDePlanejamento.count({
      where: { ideiaId, encerradoEm: null, reservaExpiraEm: { gt: agora } },
    }),
    db.registroDaIdeia.count({
      where: { ideiaId, tipo: 'pendencia', estado: 'aberta', bloqueia: true },
    }),
  ])
  return {
    estado: ideia.estado as EstadoDaIdeia,
    turnoEmCurso: turnosEmCurso > 0,
    mensagensDoDono,
    pendenciasQueBloqueiam: bloqueiam,
  }
}

// ---------------------------------------------------------------- Planejar comigo

export const CONSENTIMENTO_DO_FORMULARIO = 'Enviado pelo dono no formulário'
export const CONSENTIMENTO_DA_DEMANDA = 'Anexado pelo dono na demanda'
export const IMAGEM_NO_FORMULARIO =
  'Imagens ainda não entram no Estúdio. Descreva a imagem ou anexe um PDF.'

/**
 * "Planejar comigo" do formulário de demanda, com o Estúdio ligado: em vez da demanda, nasce uma ideia de
 * evolução do projeto, em rascunho, com o escopo do projeto e dos clientes dele, e a primeira mensagem do
 * dono é o título e os detalhes. O dono segue para "Como vamos trabalhar".
 */
export async function criarIdeiaDaDemanda(
  s: Sujeito,
  e: {
    projetoId: string
    titulo: string
    descricao: string
    anexos: File[]
    /** "Tem tela?" do formulário: pré-preenche a folha de consolidar. */
    temTela: boolean
    /** "Planejamento pesado" do formulário: vai para a demanda consolidada. */
    planejamentoPesado: boolean
    /** "Quem faz o trabalho" (P3e): vai para a demanda consolidada; vazio, a Fábrica escolhe. */
    modeloEscolhido?: string | null
    /** Fila de contas e o teto de cada chave de API (só com `modeloEscolhido`); vão para a demanda consolidada. */
    filaDeContas?: string[]
    /** "Levar ao Estúdio": a demanda de onde a ideia nasce. */
    demandaId?: string
    /** Primeira mensagem do dono, pronta (substitui título + descrição). */
    texto?: string
    tetosApiUsd?: Record<string, number>
  },
  agora: Date = new Date(),
): Promise<{ ideiaId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const titulo = e.titulo.trim()
  if (titulo === '') throw new ErroDeDominio('Informe o que você quer.')
  const descricao = e.descricao.trim()
  const texto = e.texto ?? (descricao === '' ? titulo : `${titulo}\n\n${descricao}`)
  if (texto.length > MAX_TEXTO_DA_MENSAGEM) {
    throw new ErroDeDominio('O texto passou do limite; anexe como documento.')
  }
  if (e.anexos.some((a) => a.type.toLowerCase().startsWith('image/'))) {
    throw new ErroDeDominio(IMAGEM_NO_FORMULARIO)
  }
  const projeto = await db.projeto.findFirst({
    where: { id: e.projetoId, arquivadoEm: null },
    select: { clientes: { select: { clienteId: true } } },
  })
  if (!projeto) throw new ErroDeDominio('Projeto não encontrado.')
  const clientes = projeto.clientes.map((c) => c.clienteId)
  const escopo = lerEscopo({ clientes, projetos: [e.projetoId], padroes: false })
  await conferirEscopoDaIdeia(s, escopo)

  const ideia = await db.$transaction(async (tx) => {
    const tetosApiUsd = await conferirFilaParaSalvar(tx, {
      contas: e.filaDeContas ?? [],
      tetos: e.tetosApiUsd ?? {},
      modeloEscolhido: e.modeloEscolhido || null,
    })
    const criada = await tx.ideia.create({
      data: {
        titulo: titulo.length > MAX_TITULO ? `${titulo.slice(0, MAX_TITULO - 1)}…` : titulo,
        origem: 'evolucao',
        temTela: e.temTela,
        planejamentoPesado: e.planejamentoPesado,
        modeloEscolhido: e.modeloEscolhido || null,
        filaDeContas: e.filaDeContas ?? [],
        tetosApiUsd,
        clienteId: clientes.length === 1 ? clientes[0]! : null,
        projetoId: e.projetoId,
        demandaId: e.demandaId ?? null,
        escopo: { ...escopo },
        ferramentas: FERRAMENTAS_PADRAO,
        criadaPorId: s.usuarioId,
        criadaEm: agora,
        atualizadaEm: agora,
      },
      select: { id: true },
    })
    await tx.mensagemDaIdeia.create({
      data: { ideiaId: criada.id, autor: 'dono', texto, usuarioId: s.usuarioId, criadaEm: agora },
    })
    return criada
  })
  // áudio do formulário vira material da ideia (não fala do dono); se um falhar, a ideia inteira sai
  try {
    for (const anexo of e.anexos) {
      await anexarNaIdeia(
        s,
        ideia.id,
        {
          mime: anexo.type,
          stream: anexo.stream(),
          nome: anexo.name || 'anexo',
          duracaoSeg: null,
          gravadoNoEstudio: false,
          consentimento: CONSENTIMENTO_DO_FORMULARIO,
          comoMensagem: false,
        },
        agora,
      )
    }
  } catch (erro) {
    await removerIdeiaQueNaoNasceu(s, ideia.id)
    throw erro
  }
  return { ideiaId: ideia.id }
}

/**
 * "Levar ao Estúdio" (página da demanda): a ideia aberta que já nasceu desta demanda é reaberta; sem ela, nasce uma
 * de evolução do projeto com o texto da demanda (título, descrição, objetivo e entregas do plano) e os anexos dela
 * que não são imagem. Só demanda da Fábrica 2.0, aberta e não entregue.
 */
export async function levarDemandaAoEstudio(
  s: Sujeito,
  demandaId: string,
  agora: Date = new Date(),
): Promise<{ ideiaId: string; reaberta: boolean }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const demanda = await db.demanda.findUnique({
    where: { id: demandaId },
    select: {
      projetoId: true,
      titulo: true,
      descricao: true,
      motor: true,
      encerrada: true,
      entregueEm: true,
      temTela: true,
      planejamentoPesado: true,
      projeto: { select: { arquivadoEm: true, clientes: { select: { clienteId: true } } } },
      planoOperacional: {
        select: {
          revisoes: { orderBy: { numero: 'desc' }, take: 1, select: { conteudo: true } },
        },
      },
      arquivos: {
        where: { tipo: 'ANEXO', apagadoEm: null },
        orderBy: { criadoEm: 'asc' },
        select: { id: true, nome: true, conteudo: true },
      },
    },
  })
  if (!demanda) throw new ErroDeDominio('Demanda não encontrada.')
  if (!podeLevarAoEstudio(demanda)) {
    throw new ErroDeDominio('Só uma demanda da Fábrica 2.0, aberta e não entregue vai ao Estúdio.')
  }
  if (demanda.projeto.arquivadoEm !== null) throw new ErroDeDominio('Projeto não encontrado.')
  // o escopo da ideia é o do projeto da demanda: quem não pode ler o projeto não leva a demanda
  const escopo = lerEscopo({
    clientes: demanda.projeto.clientes.map((c) => c.clienteId),
    projetos: [demanda.projetoId],
    padroes: false,
  })
  await conferirEscopoDaIdeia(s, escopo)

  const aberta = await db.ideia.findFirst({
    where: { demandaId, estado: { in: ['rascunho', 'explorando'] } },
    orderBy: { criadaEm: 'desc' },
    select: { id: true },
  })
  if (aberta) return { ideiaId: aberta.id, reaberta: true }

  const revisao = demanda.planoOperacional?.revisoes[0]?.conteudo
  const texto = textoDaIdeiaDaDemanda({
    titulo: demanda.titulo,
    descricao: demanda.descricao,
    revisao: revisao !== null && typeof revisao === 'object' ? (revisao as object) : null,
  })
  const { ideiaId } = await criarIdeiaDaDemanda(
    s,
    {
      projetoId: demanda.projetoId,
      titulo: demanda.titulo,
      descricao: '',
      texto,
      anexos: [],
      temTela: demanda.temTela,
      planejamentoPesado: demanda.planejamentoPesado,
      demandaId,
    },
    agora,
  )
  try {
    for (const arquivo of demanda.arquivos) {
      if (arquivo.conteudo.toLowerCase().startsWith('image/')) continue
      const stream = await lerArquivo(demandaId, arquivo.id)
      if (stream === null) continue
      await anexarNaIdeia(
        s,
        ideiaId,
        {
          mime: arquivo.conteudo,
          stream,
          nome: arquivo.nome,
          duracaoSeg: null,
          gravadoNoEstudio: false,
          consentimento: CONSENTIMENTO_DA_DEMANDA,
          comoMensagem: false,
        },
        agora,
      )
    }
  } catch (erro) {
    await removerIdeiaQueNaoNasceu(s, ideiaId)
    throw erro
  }
  return { ideiaId, reaberta: false }
}

/** Desfaz a ideia recém-criada (e as fontes de áudio que já entraram) quando um anexo falha. */
async function removerIdeiaQueNaoNasceu(s: Sujeito, ideiaId: string): Promise<void> {
  const fontes = await db.fonteDeConhecimento.findMany({ where: { ideiaId }, select: { id: true } })
  for (const f of fontes) {
    await removerFonte(s, f.id, 'anexo do formulário falhou').catch(() => undefined)
  }
  await db.ideia.delete({ where: { id: ideiaId } })
}
