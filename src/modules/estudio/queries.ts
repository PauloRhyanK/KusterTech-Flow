/** Leituras das telas do Estúdio. Exigem `desenvolvimento.ler`. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ESTADOS_DA_IDEIA, resumoDaIdeia, type EstadoDaIdeia } from './model'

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
  const ideias = await db.ideia.findMany({
    where: { estado: { not: 'arquivada' } },
    orderBy: [{ atualizadaEm: 'desc' }, { id: 'asc' }],
    take: MAX_NA_CENTRAL,
    select: {
      id: true,
      titulo: true,
      origem: true,
      estado: true,
      parceiro: true,
      atualizadaEm: true,
      projeto: { select: { nome: true } },
      mensagens: {
        orderBy: { seq: 'desc' },
        take: 1,
        select: { autor: true, pergunta: true },
      },
    },
  })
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
