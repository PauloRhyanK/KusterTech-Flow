/** Leitura do estado do motor novo para a tela Operação. Só leitura; exige `desenvolvimento.ler`. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import type { EstadoDaEtapa } from './etapas'
import { montarPainel, type DadosDoPainel, type Painel } from './painel'
import { FALHAS_PARA_O_PROBLEMA_DA_MAQUINA, problemaDaMaquina } from './falhas'
import { lerToolkitGuardado, resumoDoToolkit } from './toolkit'
import { voltaDaCotaClaude } from './roteamento'
import { contextoDeContas, semCotaAte } from './service'
import { etiquetaDaTroca, faixaDeAviso } from './cotas'
import { cartoesDasCotas } from './queries-das-cotas'

const NOME_DO_MODELO: Record<string, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' }

const DIA_MS = 24 * 60 * 60 * 1000

/** Início do dia em Brasília (UTC−3, sem horário de verão desde 2019). */
function inicioDoDia(agora: Date): Date {
  const brasilia = new Date(agora.getTime() - 3 * 60 * 60 * 1000)
  brasilia.setUTCHours(0, 0, 0, 0)
  return new Date(brasilia.getTime() + 3 * 60 * 60 * 1000)
}

export async function obterPainelDeOperacao(sujeito: Sujeito, agora: Date): Promise<Painel> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')

  const [demandas, workers, noAr] = await Promise.all([
    db.demanda.findMany({
      where: { motor: 'v2', encerrada: null },
      orderBy: { criadaEm: 'asc' },
      select: {
        id: true,
        titulo: true,
        projeto: { select: { nome: true } },
        planoOperacional: {
          select: {
            revisoes: {
              where: { aprovadaEm: { not: null } },
              orderBy: { numero: 'desc' },
              take: 1,
              select: {
                etapas: {
                  orderBy: [{ criadaEm: 'asc' }, { chave: 'asc' }],
                  select: {
                    id: true,
                    chave: true,
                    papel: true,
                    estado: true,
                    motivo: true,
                    proximaTentativaEm: true,
                    falhasDeAmbiente: true,
                    atualizadaEm: true,
                    // a aberta (se houver) e a última encerrada (a categoria da trava olha para ela)
                    execucoes: {
                      orderBy: { iniciadaEm: 'desc' },
                      take: 3,
                      select: { iniciadaEm: true, encerradaEm: true, resultado: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    }),
    db.workerDaFabrica.findMany({
      where: { revogadoEm: null },
      orderBy: { nome: 'asc' },
      select: {
        nome: true,
        ultimoSinalEm: true,
        toolkit: true,
        aparelho: { select: { nome: true, portatil: true } },
        execucoes: {
          where: { encerradaEm: null },
          take: 1,
          select: {
            modelo: true,
            conta: true,
            contaPrevista: true,
            etapa: {
              select: {
                chave: true,
                revisao: {
                  select: { plano: { select: { demanda: { select: { titulo: true } } } } },
                },
              },
            },
          },
        },
      },
    }),
    db.demanda.findMany({
      where: {
        motor: 'v2',
        noArEm: { gte: inicioDoDia(agora), lt: new Date(inicioDoDia(agora).getTime() + DIA_MS) },
      },
      orderBy: { noArEm: 'asc' },
      select: { titulo: true },
    }),
  ])

  const [cartoes, contexto, semCota] = await Promise.all([
    cartoesDasCotas(agora),
    contextoDeContas(db, '', agora),
    semCotaAte(db, agora),
  ])
  const executores = new Map(cartoes.map((c) => [c.chave, c.executor]))
  // as últimas execuções encerradas de cada máquina: falhas de ambiente seguidas a marcam com problema (D2)
  const problemas = new Map(
    await Promise.all(
      workers.map(async (w) => {
        const ultimas = await db.execucaoOperacional.findMany({
          where: { worker: { nome: w.nome }, encerradaEm: { not: null } },
          orderBy: { encerradaEm: 'desc' },
          take: FALHAS_PARA_O_PROBLEMA_DA_MAQUINA,
          select: { resultado: true },
        })
        return [w.nome, problemaDaMaquina(ultimas.map((u) => u.resultado))] as const
      }),
    ),
  )

  // a última entrega de cada etapa: os gates que vêm depois empurram essa execução para fora das 3 mais novas
  const entregas = await db.execucaoOperacional.findMany({
    where: {
      etapaId: {
        in: demandas.flatMap((d) =>
          (d.planoOperacional?.revisoes[0]?.etapas ?? []).map((e) => e.id),
        ),
      },
      finalidade: 'executar',
      encerradaEm: { not: null },
    },
    orderBy: { encerradaEm: 'desc' },
    distinct: ['etapaId'],
    select: { etapaId: true, resultado: true },
  })
  const semChecagem = new Set(
    entregas
      .filter((x) => (x.resultado as { semChecagem?: boolean } | null)?.semChecagem === true)
      .map((x) => x.etapaId),
  )

  const dados: DadosDoPainel = {
    demandas: demandas.map((d) => ({
      id: d.id,
      titulo: d.titulo,
      projeto: d.projeto.nome,
      etapas: (d.planoOperacional?.revisoes[0]?.etapas ?? []).map((e) => ({
        chave: e.chave,
        papel: e.papel,
        estado: e.estado as EstadoDaEtapa,
        motivo: e.motivo,
        proximaTentativaEm: e.proximaTentativaEm,
        execucaoDesde: e.execucoes.find((x) => x.encerradaEm === null)?.iniciadaEm ?? null,
        ultimoResultado:
          e.execucoes
            .filter((x) => x.encerradaEm !== null)
            .sort((a, b) => b.encerradaEm!.getTime() - a.encerradaEm!.getTime())[0]?.resultado ??
          null,
        falhasDeAmbiente: e.falhasDeAmbiente,
        // não há o instante da primeira falha de ambiente: vale a última mudança da etapa
        atualizadaEm: e.atualizadaEm,
        semChecagem: semChecagem.has(e.id),
      })),
    })),
    maquinas: workers.map((w) => {
      const ex = w.execucoes[0]
      return {
        nome: w.nome,
        ultimoSinalEm: w.ultimoSinalEm,
        tarefa: ex
          ? [ex.etapa.chave, ex.etapa.revisao.plano.demanda.titulo, NOME_DO_MODELO[ex.modelo ?? '']]
              .filter(Boolean)
              .join(' · ')
          : null,
        toolkit: resumoDoToolkit(lerToolkitGuardado(w.toolkit)),
        troca: ex ? etiquetaDaTroca(ex.conta, ex.contaPrevista, executores) : null,
        problema: problemas.get(w.nome) ?? null,
        aparelho: w.aparelho,
      }
    }),
    noArHoje: noAr,
    aviso: faixaDeAviso(cartoes, agora),
    // a fila de agentes Claude parada: a hora da conta que volta primeiro (Review Focus 1 do P3)
    cotaVoltaEm: voltaDaCotaClaude(contexto.todas, semCota, agora),
  }
  return montarPainel(dados, agora)
}
