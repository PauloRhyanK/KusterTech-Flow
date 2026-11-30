/** Leitura para o painel de Desempenho (M5d): execuções e turnos dos últimos 30 dias. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import {
  montarDesempenho,
  type Desempenho,
  type TarefaMedida,
  type TipoNoPainel,
} from './desempenho'

const DIA_MS = 24 * 60 * 60_000
const FALHAS = ['falha_tecnica', 'saida_invalida', 'erro_de_configuracao']
/** Pausas que não dizem nada sobre o modelo: ficam fora da conta. */
const PAUSAS = ['limite_de_uso', 'cancelada', 'incerto']

type Resultado = {
  tipo?: string
  codigo?: number
  veredito?: { resultado?: string }
} | null

function deuCertoDaExecucao(finalidade: string, tipoDaEtapa: string, r: Resultado): boolean {
  if (finalidade === 'verificar') return r?.tipo === 'verificacao' && r.codigo === 0
  if (finalidade === 'revisar') return r?.tipo === 'revisao' && r.veredito?.resultado === 'aprovado'
  return (
    r?.tipo === 'pr_aberto' ||
    r?.tipo === 'desenho' ||
    (tipoDaEtapa === 'leitura' && r?.tipo === 'sem_pr')
  )
}

function tipoDaExecucao(finalidade: string, tipoDaEtapa: string): TipoNoPainel {
  if (finalidade === 'verificar') return 'verificacao'
  if (finalidade === 'revisar') return 'revisao'
  return tipoDaEtapa === 'desenho'
    ? 'desenho'
    : tipoDaEtapa === 'leitura'
      ? 'leitura'
      : 'implementacao'
}

const TIPO_DO_TURNO: Record<string, TipoNoPainel> = {
  planejar: 'planejamento',
  criticar: 'critica',
  testar: 'teste',
}

export async function obterDesempenho(
  sujeito: Sujeito,
  dias: 7 | 30,
  agora: Date,
): Promise<Desempenho> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const desde = new Date(agora.getTime() - 30 * DIA_MS)
  const [execucoes, turnos, noAr] = await Promise.all([
    db.execucaoOperacional.findMany({
      where: { encerradaEm: { gte: desde } },
      select: {
        finalidade: true,
        tentativa: true,
        modelo: true,
        executor: true,
        tokens: true,
        resultado: true,
        iniciadaEm: true,
        encerradaEm: true,
        etapa: {
          select: {
            tipo: true,
            chave: true,
            correcoes: true,
            dependeDe: true,
            revisao: { select: { id: true, aprovadaEm: true } },
          },
        },
      },
    }),
    // a conversa do Estúdio (sem demanda) não é planejamento da Fábrica
    db.turnoDePlanejamento.findMany({
      where: { encerradoEm: { gte: desde }, demandaId: { not: null } },
      select: {
        finalidade: true,
        modelo: true,
        tokens: true,
        falhou: true,
        iniciadoEm: true,
        encerradoEm: true,
      },
    }),
    db.demanda.findMany({
      where: { motor: 'v2', noArEm: { gte: desde } },
      select: { criadaEm: true, noArEm: true },
    }),
  ])

  // quando cada etapa terminou de fato (última execução encerrada), por revisão e chave
  const revisoes = [...new Set(execucoes.map((e) => e.etapa.revisao.id))]
  const [etapasDasRevisoes, pendentes] = await Promise.all([
    db.etapaOperacional.findMany({
      where: { revisaoId: { in: revisoes } },
      select: {
        revisaoId: true,
        chave: true,
        execucoes: {
          where: { encerradaEm: { not: null } },
          orderBy: { encerradaEm: 'desc' },
          take: 1,
          select: { encerradaEm: true },
        },
      },
    }),
    // etapas prontas que ainda não começaram (revisão aprovada vigente, nenhuma execução)
    db.etapaOperacional.findMany({
      where: { estado: 'pendente', execucoes: { none: {} }, revisao: { estado: 'aprovada' } },
      select: {
        dependeDe: true,
        revisao: {
          select: {
            aprovadaEm: true,
            etapas: {
              select: {
                chave: true,
                estado: true,
                execucoes: {
                  where: { encerradaEm: { not: null } },
                  orderBy: { encerradaEm: 'desc' },
                  take: 1,
                  select: { encerradaEm: true },
                },
              },
            },
          },
        },
      },
    }),
  ])
  const fimDa = new Map(
    etapasDasRevisoes.map((x) => [
      `${x.revisaoId}|${x.chave}`,
      x.execucoes[0]?.encerradaEm?.getTime() ?? 0,
    ]),
  )
  const FEITAS = ['mergeada', 'concluida']
  const esperandoDesde = pendentes.flatMap((p) => {
    if (!p.revisao.aprovadaEm) return []
    const deps = p.revisao.etapas.filter((x) => p.dependeDe.includes(x.chave))
    if (!deps.every((x) => FEITAS.includes(x.estado))) return [] // ainda não está pronta
    const pronta = Math.max(
      p.revisao.aprovadaEm.getTime(),
      ...deps.map((x) => x.execucoes[0]?.encerradaEm?.getTime() ?? 0),
    )
    return [new Date(pronta)]
  })

  const tarefas: TarefaMedida[] = [
    ...execucoes
      .filter((e) => !PAUSAS.includes((e.resultado as Resultado)?.tipo ?? ''))
      .map((e): TarefaMedida => {
        const r = e.resultado as Resultado
        const executar = e.finalidade === 'executar'
        // espera na fila: da etapa ficar pronta (plano aprovado e dependências terminadas) à 1ª execução
        let esperaMs: number | null = null
        if (executar && e.tentativa === 1 && e.etapa.revisao.aprovadaEm) {
          const pronta = Math.max(
            e.etapa.revisao.aprovadaEm.getTime(),
            ...e.etapa.dependeDe.map((c) => fimDa.get(`${e.etapa.revisao.id}|${c}`) ?? 0),
          )
          esperaMs = Math.max(0, e.iniciadaEm.getTime() - pronta)
        }
        return {
          tipo: tipoDaExecucao(e.finalidade, e.etapa.tipo),
          modelo: e.modelo ?? (e.finalidade === 'verificar' ? 'conteiner' : null),
          iniciadaEm: e.iniciadaEm,
          encerradaEm: e.encerradaEm!,
          deuCerto: deuCertoDaExecucao(e.finalidade, e.etapa.tipo, r),
          falhaTecnica: FALHAS.includes(r?.tipo ?? ''),
          correcoes: executar && e.etapa.tipo === 'implementacao' ? e.etapa.correcoes : null,
          tokens: e.tokens,
          esperaMs,
        }
      }),
    ...turnos.map((t): TarefaMedida => ({
      tipo: TIPO_DO_TURNO[t.finalidade] ?? 'planejamento',
      modelo: t.modelo,
      iniciadaEm: t.iniciadoEm,
      encerradaEm: t.encerradoEm!,
      deuCerto: !t.falhou,
      falhaTecnica: t.falhou,
      correcoes: null,
      tokens: t.tokens,
      esperaMs: null,
    })),
  ]
  return montarDesempenho(
    tarefas,
    noAr.map((d) => ({ criadaEm: d.criadaEm, noArEm: d.noArEm! })),
    dias,
    agora,
    esperandoDesde,
  )
}
