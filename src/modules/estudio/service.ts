/**
 * Escritas do Estúdio. Toda escrita exige `configuracoes.gerenciar` e revalida o estado dentro da transação.
 */
import { ErroDeAutorizacao, exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import {
  ehFerramentaDaConfiguracao,
  ehModoDaFerramenta,
  FERRAMENTAS_DO_PARCEIRO,
  modosDasFerramentas,
} from './ferramentas'
import {
  APROVACOES_VISUAIS,
  AUTONOMIAS,
  ehOrigem,
  escopoPadrao,
  lerEscopo,
  lerParceiro,
  NIVEIS_DE_EXECUCAO,
  nivelDoBanco,
  podeLerOEscopoMarcado,
  podeVerIdeia,
  type AprovacaoVisual,
  type Autonomia,
  type EscopoDaIdeia,
  type ModoDaFerramenta,
  type NivelDeExecucao,
  type NomeDaFerramenta,
  type Origem,
} from './model'

export const MAX_TITULO = 120
export const MAX_TEXTO_DA_MENSAGEM = 20_000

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
async function conferirEscopo(e: {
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
  e: { origem: Origem; texto: string; clienteId?: string | null; projetoId?: string | null },
  agora: Date = new Date(),
): Promise<{ ideiaId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  if (!ehOrigem(e.origem)) throw new ErroDeDominio('Escolha como a ideia começa.')
  const texto = e.texto.trim()
  // o áudio entra com a Task 15; até lá, a ideia começa por texto
  if (texto === '') throw new ErroDeDominio('Conte a ideia ou grave um áudio.')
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
        criadaPorId: s.usuarioId,
        criadaEm: agora,
        atualizadaEm: agora,
      },
      select: { id: true },
    })
    await tx.mensagemDaIdeia.create({
      data: {
        ideiaId: criada.id,
        autor: 'dono',
        texto,
        usuarioId: s.usuarioId,
        criadaEm: agora,
      },
    })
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
    await tx.ideia.update({ where: { id: ideiaId }, data: { estado: 'arquivada' } })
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
  if (lerParceiro(e.parceiro) === null) throw new ErroDeDominio('Escolha um parceiro ligado.')
  if (!umDe(AUTONOMIAS, e.autonomiaDoPlanejamento)) throw new ErroDeDominio('Escolha a autonomia.')
  if (!umDe(APROVACOES_VISUAIS, e.aprovacaoVisual)) {
    throw new ErroDeDominio('Escolha como aprovar os desenhos.')
  }
  if (!umDe(NIVEIS_DE_EXECUCAO, e.nivelDeExecucao)) {
    throw new ErroDeDominio('Escolha o que acontece depois do plano.')
  }
  for (const [nome, modo] of Object.entries(e.ferramentas)) {
    if (!ehFerramentaDaConfiguracao(nome) || !ehModoDaFerramenta(modo)) {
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
    const ideia = await tx.ideia.findUnique({
      where: { id: ideiaId },
      select: { estado: true, origem: true, clienteId: true, projetoId: true, ferramentas: true },
    })
    if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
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
        ...(ideia.estado === 'rascunho' ? { estado: 'explorando' } : {}),
        atualizadaEm: agora,
      },
    })
    if (count === 0)
      throw new ErroDeDominio('A ideia mudou enquanto você configurava; abra de novo.')
  })
}
