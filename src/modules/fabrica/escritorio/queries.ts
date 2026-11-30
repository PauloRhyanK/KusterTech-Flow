// Dados da tela do escritório da Fábrica: retrato, demandas abertas, títulos das seeds, histórico e gestão.
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { moduloAtivo } from '@/lib/modulos'
import { type Destino, type EtapaDefinida, inicioDaEspera } from '@/modules/demandas/model'
import { obterTelaDePublicacao, type TelaDePublicacao } from '@/modules/fila-de-publicacao/queries'
import { obterRetratoMaisRecente, type RetratoRecebido } from '../queries'
import { type DadosDaGestao, montarGestao } from './gestao'
import { gastoPorPlano, lerHistorico, lerLinhasDosPlanos } from './intervalos'
import { type DemandaDaTela, type Escritorio, montarEscritorio } from './model'
import { combinarRetratos, lerMotorNovo, retratoDoMotorNovo } from './motor-novo'

export interface DadosDoEscritorio {
  escritorio: Escritorio
  gestao: Record<string, DadosDaGestao>
  recebido: RetratoRecebido | null
  /** fila de publicação para a gaveta; null sem o módulo ou sem leitura */
  publicacao: { linhas: TelaDePublicacao['linhas']; podeGerenciar: boolean } | null
}

const minutos = (de: Date, ate: Date) =>
  Math.max(0, Math.round((ate.getTime() - de.getTime()) / 60_000))

export async function obterEscritorio(sujeito: Sujeito, agora: Date): Promise<DadosDoEscritorio> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')

  // a fila de publicação não depende do resto: lê junto com o retrato e as demandas
  const [legadoBruto, motorNovo, linhas, tela] = await Promise.all([
    obterRetratoMaisRecente(sujeito),
    lerMotorNovo(agora),
    db.demanda.findMany({
      where: { encerrada: null },
      select: {
        id: true,
        titulo: true,
        etapas: true,
        etapaAtual: true,
        espera: true,
        esperaDesde: true,
        atualizadaEm: true,
        criadaEm: true,
        tipo: true,
        destino: true,
        repositorio: { select: { nomeCompleto: true } },
        projeto: { select: { nome: true } },
      },
    }),
    moduloAtivo('fila-de-publicacao') ? obterTelaDePublicacao(sujeito, agora) : null,
  ])
  // M6: o escritório lê o motor novo; o retrato do Warren entra junto enquanto existir
  const novo = retratoDoMotorNovo(motorNovo, agora)
  // o retrato do Warren só conta enquanto chega (desligado ou parado há 30 min, sai da conta)
  const legado =
    legadoBruto !== null && agora.getTime() - legadoBruto.recebidoEm.getTime() <= 30 * 60_000
      ? legadoBruto
      : null
  const recebido: RetratoRecebido | null =
    legado !== null
      ? { ...legado, retrato: combinarRetratos(legado.retrato, novo) }
      : novo.planos.length > 0 || novo.execucoes.length > 0 || motorNovo.workers > 0
        ? { retrato: novo, versaoOriginal: 2, geradoEm: agora, recebidoEm: agora }
        : null
  const demandas: DemandaDaTela[] = linhas.map((d) => ({
    id: d.id,
    titulo: d.titulo,
    repositorio: d.repositorio.nomeCompleto,
    projeto: d.projeto.nome,
    marco:
      (d.etapas as unknown as EtapaDefinida[]).find((e) => e.chave === d.etapaAtual)?.marco ?? null,
    espera: d.espera,
    esperaDesde: inicioDaEspera(d),
    tipo: d.tipo ? d.tipo.toLowerCase() : null,
    destino: d.destino ? (d.destino.toLowerCase() as Destino) : null,
    criadaEm: d.criadaEm,
  }))

  const retrato = recebido?.retrato
  const seedIds = (retrato?.planos ?? [])
    .flatMap((p) => p.fases.flatMap((f) => f.raias.map((r) => r.seedId)))
    .filter((s): s is string => s !== null)
  const seeds =
    seedIds.length === 0
      ? []
      : await db.seedDoRepositorio.findMany({
          where: { seedId: { in: seedIds } },
          select: { seedId: true, titulo: true },
        })
  const titulos = Object.fromEntries(seeds.map((s) => [s.seedId, s.titulo]))

  const linhasDoHistorico = await lerLinhasDosPlanos((retrato?.planos ?? []).map((p) => p.id))
  const escritorio = montarEscritorio(
    { recebido, demandas, titulos, historico: linhasDoHistorico },
    agora,
  )
  const gestao: Record<string, DadosDaGestao> = {}
  if (retrato && escritorio.andares.length > 0) {
    const historico = await lerHistorico()
    const gastos = await gastoPorPlano()
    const idsDasDemandas = escritorio.andares
      .map((a) => a.demandaId)
      .filter((d): d is string => d !== null)
    const eventos =
      idsDasDemandas.length === 0
        ? []
        : await db.eventoDaDemanda.findMany({
            where: { demandaId: { in: idsDasDemandas }, tipo: 'etapa_concluida' },
            orderBy: { em: 'asc' },
            select: { demandaId: true, dados: true, em: true },
          })
    const criadaEm = new Map(linhas.map((d) => [d.id, d.criadaEm]))
    for (const andar of escritorio.andares) {
      const plano = retrato.planos.find((p) => p.id === andar.planoId)
      if (!plano) continue
      let anterior = andar.demandaId ? criadaEm.get(andar.demandaId) : undefined
      const etapasDaDemanda = eventos
        .filter((ev) => ev.demandaId === andar.demandaId)
        .map((ev) => {
          const marco = (ev.dados as { marco?: unknown } | null)?.marco
          const realMin = anterior ? minutos(anterior, ev.em) : null
          anterior = ev.em
          return { etapa: typeof marco === 'string' ? marco : 'etapa', realMin }
        })
      gestao[andar.planoId] = montarGestao({
        andar,
        plano,
        retrato,
        historico,
        etapasDaDemanda,
        agora,
        gastoRegistrado: gastos[plano.id],
      })
    }
  }
  const publicacao = tela ? { linhas: tela.linhas, podeGerenciar: tela.podeGerenciar } : null
  return { escritorio, gestao, recebido, publicacao }
}
