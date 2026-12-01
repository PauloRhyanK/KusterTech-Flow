/**
 * O escritório lê o motor novo (M6): as demandas, etapas, execuções e turnos da Fábrica 2.0 viram o mesmo
 * retrato que o Warren mandava. O visual não muda; muda a fonte. O do Warren entra junto enquanto houver
 * demanda legada.
 */
import type { PrismaClient } from '@prisma/client'
import type { Sujeito } from '@/lib/auth/autorizar'
import { moduloAtivo } from '@/lib/modulos'
import type { RetratoV2 } from '../contrato'
import type { SinaisDaFabrica } from '../model'
import type { RetratoRecebido } from '../queries'

type Raia = RetratoV2['planos'][number]['fases'][number]['raias'][number]

export interface EtapaDoMotorNovo {
  chave: string
  tipo: string
  papel: string
  estado: string
  dependeDe: string[]
  prUrl: string | null
  inicio: Date | null
  fim: Date | null
}

export interface EntradaDoMotorNovo {
  workers: number
  demandas: {
    id: string
    titulo: string
    repo: string
    criadaEm: Date
    espera: string | null
    etapas: EtapaDoMotorNovo[]
  }[]
  execucoes: {
    id: string
    demandaId: string
    etapa: string
    finalidade: string
    papel: string
    modelo: string | null
    inicio: Date
    /** Último sinal de vida do worker (renovação da reserva). */
    ultimoSinal: Date | null
  }[]
  turnos: {
    id: string
    demandaId: string
    finalidade: string
    modelo: string | null
    inicio: Date
    ultimoSinal: Date | null
  }[]
}

const iso = (d: Date | null) => (d ? d.toISOString().replace(/\.\d{3}Z$/, 'Z') : null)
const curto = (t: string, max = 200) => (t.length > max ? `${t.slice(0, max - 1)}…` : t) || '—'

const ESTADO_DA_RAIA: Record<string, Raia['estado']> = {
  pendente: 'planejada',
  executando: 'executando',
  aguardando_gates: 'executando',
  aguardando_dono: 'executando',
  mergeada: 'concluida',
  concluida: 'concluida',
  bloqueada: 'falhou',
  cancelada: 'falhou',
}

/** O papel como o escritório entende (área e nome do personagem). */
const papelDaEtapa = (e: Pick<EtapaDoMotorNovo, 'tipo' | 'papel'>) =>
  e.tipo === 'desenho' ? 'ux-ui' : e.papel

const ACAO_DA_FINALIDADE: Record<string, string> = {
  executar: 'trabalhando na etapa',
  revisar: 'revisando o PR',
  verificar: 'conferindo o código',
  planejar: 'planejando',
  criticar: 'conferindo o plano',
  testar: 'testando no navegador',
}
const ultimaAcao = (finalidade: string, sinal: Date | null, inicio: Date) => ({
  texto: ACAO_DA_FINALIDADE[finalidade] ?? 'trabalhando',
  em: iso(sinal ?? inicio),
})

const PAPEL_DA_FINALIDADE: Record<string, string> = {
  revisar: 'revisor',
  verificar: 'qa',
  planejar: 'orquestrador',
  criticar: 'orquestrador',
  testar: 'qa',
}

export function retratoDoMotorNovo(e: EntradaDoMotorNovo, agora: Date): RetratoV2 {
  const papelDe = new Map(
    e.demandas.flatMap((d) =>
      d.etapas.map((x) => [`${d.id}|${x.chave}`, papelDaEtapa(x)] as const),
    ),
  )
  const execucoes: RetratoV2['execucoes'] = [
    ...e.execucoes.map((x) => ({
      runId: x.id,
      papel:
        x.finalidade === 'executar'
          ? (papelDe.get(`${x.demandaId}|${x.etapa}`) ?? x.papel)
          : (PAPEL_DA_FINALIDADE[x.finalidade] ?? x.papel),
      planoId: `v2:${x.demandaId}`,
      raia: x.etapa,
      demanda: x.demandaId,
      estado: 'executando',
      inicio: iso(x.inicio),
      custoUsd: null,
      modelo: x.modelo,
      ultimaAcao: ultimaAcao(x.finalidade, x.ultimoSinal, x.inicio),
      linhas: [],
    })),
    ...e.turnos.map((t) => ({
      runId: t.id,
      papel: PAPEL_DA_FINALIDADE[t.finalidade] ?? 'orquestrador',
      planoId: `v2:${t.demandaId}`,
      raia: null,
      demanda: t.demandaId,
      estado: 'executando',
      inicio: iso(t.inicio),
      custoUsd: null,
      modelo: t.modelo,
      ultimaAcao: ultimaAcao(t.finalidade, t.ultimoSinal, t.inicio),
      linhas: [],
    })),
  ].slice(0, 40)
  const planos: RetratoV2['planos'] = e.demandas.slice(0, 50).map((d) => {
    const raias: Raia[] = d.etapas.slice(0, 50).map((x) => ({
      id: curto(x.chave),
      estado: ESTADO_DA_RAIA[x.estado] ?? 'planejada',
      papel: papelDaEtapa(x),
      dependeDe: x.dependeDe.slice(0, 20),
      criterios: [],
      seedId: null,
      inicio: iso(x.inicio),
      fim: iso(x.fim),
      prUrl: x.prUrl,
      situacao: x.estado,
      criteriosVeredito: null,
    }))
    const tudoPronto = raias.length > 0 && raias.every((r) => r.estado === 'concluida')
    return {
      id: `v2:${d.id}`,
      repo: curto(d.repo),
      feature: curto(d.titulo),
      estado: tudoPronto ? 'concluido' : raias.length > 0 ? 'ativo' : 'aguardando',
      entrouEm: iso(d.criadaEm)!,
      faseAtual: raias.length > 0 ? 'etapas' : null,
      fases: raias.length > 0 ? [{ id: 'etapas', raias }] : [],
      pausado: d.espera ? curto(d.espera, 300) : null,
      decisoes: [],
      orquestradorAtivo: false,
      demanda: d.id,
    }
  })
  return {
    versao: 2,
    geradoEm: iso(agora)!,
    vagas: {
      efetivas: e.workers,
      configuradas: e.workers,
      ocupadas: execucoes.length,
      ramMinimaMb: 0,
      memDisponivelMb: null,
      oomEm: null,
    },
    drenagem: null,
    warren: { preparo: null, em: null },
    planos,
    avisos: [],
    execucoes,
  }
}

/**
 * O retrato do Warren (legado) e o do motor novo juntos: o motor novo primeiro (não é cortado pelo limite);
 * plano do Warren de demanda que já está no motor novo sai; as vagas ficam as do Warren (cada motor tem a
 * sua capacidade, e a previsão da gestão é por plano).
 */
export function combinarRetratos(legado: RetratoV2 | null, novo: RetratoV2): RetratoV2 {
  if (legado === null) return novo
  const noNovo = new Set(novo.planos.map((p) => p.demanda).filter((d): d is string => d !== null))
  const planosDoWarren = legado.planos.filter((p) => p.demanda === null || !noNovo.has(p.demanda))
  return {
    ...legado,
    planos: [...novo.planos, ...planosDoWarren].slice(0, 50),
    execucoes: [...novo.execucoes, ...legado.execucoes].slice(0, 40),
  }
}

/** O retrato do Warren só conta enquanto chega: desligado ou parado há 30 min, sai da conta. */
const VALIDADE_DO_RETRATO_LEGADO_MS = 30 * 60_000

/**
 * O retrato que as telas mostram (escritório e Início): o do motor novo, recebido agora, com o do Warren junto
 * enquanto ele ainda manda. Sem nada em nenhum dos dois, null.
 */
export function retratoAtual(
  legadoBruto: RetratoRecebido | null,
  motorNovo: EntradaDoMotorNovo,
  agora: Date,
): RetratoRecebido | null {
  const novo = retratoDoMotorNovo(motorNovo, agora)
  const legado =
    legadoBruto !== null &&
    agora.getTime() - legadoBruto.recebidoEm.getTime() <= VALIDADE_DO_RETRATO_LEGADO_MS
      ? legadoBruto
      : null
  if (legado !== null) return { ...legado, retrato: combinarRetratos(legado.retrato, novo) }
  return novo.planos.length > 0 || novo.execucoes.length > 0 || motorNovo.workers > 0
    ? { retrato: novo, versaoOriginal: 2, geradoEm: agora, recebidoEm: agora }
    : null
}

/** `retratoAtual` lido do banco, com os sinais de vida da Fábrica; confere a permissão de leitura. */
export async function lerRetratoAtual(
  sujeito: Sujeito,
  agora: Date,
): Promise<{
  recebido: RetratoRecebido | null
  motorNovo: EntradaDoMotorNovo
  sinais: SinaisDaFabrica
}> {
  const { obterRetratoMaisRecente } = await import('../queries')
  const { db } = await import('@/lib/db')
  const [legado, motorNovo, sinaisDoBanco] = await Promise.all([
    obterRetratoMaisRecente(sujeito),
    lerMotorNovo(agora),
    lerSinaisDoBanco(db),
  ])
  return {
    recebido: retratoAtual(legado, motorNovo, agora),
    motorNovo,
    // o recebidoEm do Warren vai cru: o corte de 30 min é só do que as telas mostram
    sinais: { ...sinaisDoBanco, recebidoEmDoLegado: legado?.recebidoEm ?? null },
  }
}

async function lerSinaisDoBanco(
  db: PrismaClient,
): Promise<Omit<SinaisDaFabrica, 'recebidoEmDoLegado'>> {
  const [workers, consertos] = await Promise.all([
    db.workerDaFabrica.aggregate({
      where: { revogadoEm: null, pausado: false },
      _max: { ultimoSinalEm: true },
    }),
    moduloAtivo('fila-de-publicacao')
      ? db.pedidoDeConserto.aggregate({ where: { estado: 'EM_CURSO' }, _max: { pegoEm: true } })
      : null,
  ])
  return {
    sinalDosWorkers: workers._max.ultimoSinalEm,
    consertoEmCursoDesde: consertos?._max.pegoEm ?? null,
  }
}

/** Lê do banco o que o escritório mostra do motor novo (demandas abertas, etapas e o que roda agora). */
export async function lerMotorNovo(agora: Date): Promise<EntradaDoMotorNovo> {
  const { db } = await import('@/lib/db')
  const dezMinutos = new Date(agora.getTime() - 10 * 60_000)
  const { DURACAO_DA_RESERVA_MS } = await import('@/modules/fabrica-operacao/reserva')
  // a reserva é renovada a cada sinal do worker: o último sinal foi uma duração antes do vencimento
  const sinal = (vence: Date | null) =>
    vence ? new Date(Math.min(agora.getTime(), vence.getTime() - DURACAO_DA_RESERVA_MS)) : null
  const [workers, demandas, execucoes, turnos] = await Promise.all([
    db.workerDaFabrica.count({ where: { revogadoEm: null, ultimoSinalEm: { gt: dezMinutos } } }),
    db.demanda.findMany({
      where: { motor: 'v2', encerrada: null },
      orderBy: { criadaEm: 'asc' },
      take: 50,
      select: {
        id: true,
        titulo: true,
        criadaEm: true,
        esperaMotivo: true,
        repositorio: { select: { nomeCompleto: true } },
        planoOperacional: {
          select: {
            revisoes: {
              where: { aprovadaEm: { not: null } },
              orderBy: { numero: 'desc' },
              take: 1,
              select: {
                etapas: {
                  orderBy: { criadaEm: 'asc' },
                  select: {
                    chave: true,
                    tipo: true,
                    papel: true,
                    estado: true,
                    dependeDe: true,
                    prUrl: true,
                    execucoes: { select: { iniciadaEm: true, encerradaEm: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    db.execucaoOperacional.findMany({
      where: { encerradaEm: null, reservaExpiraEm: { gt: agora } },
      select: {
        id: true,
        finalidade: true,
        papel: true,
        modelo: true,
        iniciadaEm: true,
        reservaExpiraEm: true,
        etapa: {
          select: { chave: true, revisao: { select: { plano: { select: { demandaId: true } } } } },
        },
      },
    }),
    db.turnoDePlanejamento.findMany({
      where: { encerradoEm: null, reservaExpiraEm: { gt: agora } },
      select: {
        id: true,
        demandaId: true,
        finalidade: true,
        modelo: true,
        iniciadoEm: true,
        reservaExpiraEm: true,
      },
    }),
  ])
  return {
    workers,
    demandas: demandas.map((d) => ({
      id: d.id,
      titulo: d.titulo,
      repo: d.repositorio.nomeCompleto,
      criadaEm: d.criadaEm,
      espera: d.esperaMotivo,
      etapas: (d.planoOperacional?.revisoes[0]?.etapas ?? []).map((x) => {
        const inicios = x.execucoes.map((e) => e.iniciadaEm.getTime())
        const fins = x.execucoes.flatMap((e) => (e.encerradaEm ? [e.encerradaEm.getTime()] : []))
        const pronta = x.estado === 'mergeada' || x.estado === 'concluida'
        return {
          chave: x.chave,
          tipo: x.tipo,
          papel: x.papel,
          estado: x.estado,
          dependeDe: x.dependeDe,
          prUrl: x.prUrl,
          inicio: inicios.length > 0 ? new Date(Math.min(...inicios)) : null,
          fim: pronta && fins.length > 0 ? new Date(Math.max(...fins)) : null,
        }
      }),
    })),
    execucoes: execucoes.map((x) => ({
      id: x.id,
      demandaId: x.etapa.revisao.plano.demandaId,
      etapa: x.etapa.chave,
      finalidade: x.finalidade,
      papel: x.papel,
      modelo: x.modelo,
      inicio: x.iniciadaEm,
      ultimoSinal: sinal(x.reservaExpiraEm),
    })),
    // turno do Estúdio (de ideia, sem demanda) não aparece no escritório no P0
    turnos: turnos.flatMap((t) =>
      t.demandaId === null
        ? []
        : [
            {
              id: t.id,
              demandaId: t.demandaId,
              finalidade: t.finalidade,
              modelo: t.modelo,
              inicio: t.iniciadoEm,
              ultimoSinal: sinal(t.reservaExpiraEm),
            },
          ],
    ),
  }
}
