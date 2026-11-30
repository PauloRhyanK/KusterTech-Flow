/** Leituras das telas do Estúdio. Exigem `desenvolvimento.ler`. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { podeLer } from '@/modules/conhecimento/escopo'
import { modosDasFerramentas } from './ferramentas'
import {
  APROVACOES_VISUAIS,
  AUTONOMIAS,
  ESTADOS_DA_IDEIA,
  lerEscopo,
  nivelDaTela,
  parceirosDaTela,
  podeVerIdeia,
  resumoDaIdeia,
  type AprovacaoVisual,
  type Autonomia,
  type EscopoDaIdeia,
  type EstadoDaIdeia,
  type ModoDaFerramenta,
  type NivelDeExecucao,
  type NomeDaFerramenta,
} from './model'

export interface IdeiaNaCentral {
  id: string
  titulo: string
  origem: string
  estado: EstadoDaIdeia
  projeto: string | null
  parceiro: string
  resumo: ReturnType<typeof resumoDaIdeia>
  atualizadaEm: Date
}

const MAX_NA_CENTRAL = 30

const estadoDe = (v: string): EstadoDaIdeia =>
  (ESTADOS_DA_IDEIA as readonly string[]).includes(v) ? (v as EstadoDaIdeia) : 'explorando'

/** Ideias não arquivadas, a mais recente primeiro (até 30), com o selo e a linha da Central. */
export async function listarIdeias(
  s: Sujeito,
  agora: Date = new Date(),
): Promise<IdeiaNaCentral[]> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  if (!leitor.global && leitor.clientes.length === 0) return []
  // a mesma regra de `podeVerIdeia` no SQL (para o limite de 30 contar só o que o leitor vê)
  const doLeitor = leitor.global
    ? {}
    : {
        OR: [
          {
            clienteId: { in: leitor.clientes },
            OR: [{ projetoId: null }, { projetoId: { in: leitor.projetos } }],
          },
          { clienteId: null, projetoId: { in: leitor.projetos } },
        ],
      }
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
    parceiros: parceirosDaTela(),
  }
}
