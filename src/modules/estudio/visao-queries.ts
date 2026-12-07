/**
 * Leitura da visão das features: os planos mestres aprovados com o andamento de cada filha. Só leitura.
 * Leitor sem `desenvolvimento.ler` não lê; feature de ideia que ele não vê nem entra nos contadores.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { podeVerIdeia } from './model'
import { andamentoDaFilha, type FilhaNaFoto } from './plano-mestre'
import {
  contadores,
  DIAS_NO_AR_NA_TELA,
  montarFilha,
  organizarFeatures,
  resumirFeature,
  type ContadoresDaVisao,
  type DemandaDaVisao,
  type FeatureDaVisao,
  type GrupoDaVisao,
} from './visao'

export interface VisaoDasFeatures {
  features: { grupo: GrupoDaVisao; feature: FeatureDaVisao }[]
  contadores: ContadoresDaVisao
}

function rotuloDaEtapa(etapas: unknown, chave: string): string {
  if (!Array.isArray(etapas)) return chave
  const e = etapas.find((x): x is { chave: string; rotulo?: string } => x?.chave === chave)
  return e?.rotulo ?? chave
}

export async function obterVisaoDasFeatures(s: Sujeito, agora: Date): Promise<VisaoDasFeatures> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const planos = await db.planoMestre.findMany({
    where: {
      estado: 'aprovado',
      aprovadoEm: { not: null },
      demandas: { some: {} },
      // plano todo no ar há mais de 7 dias não aparece: não precisa nem ser lido.
      // `not: null` é necessário: no SQL do `every`, `noArEm < x` com noArEm nulo não conta como exceção,
      // e um plano sem nenhuma filha no ar sumiria da visão.
      NOT: {
        demandas: {
          every: {
            noArEm: {
              not: null,
              lt: new Date(agora.getTime() - DIAS_NO_AR_NA_TELA * 86_400_000),
            },
          },
        },
      },
    },
    select: {
      id: true,
      ideiaId: true,
      titulo: true,
      aprovadoEm: true,
      etapa: { select: { titulo: true } },
      projeto: { select: { nome: true } },
      ideia: { select: { clienteId: true, projetoId: true } },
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
          espera: true,
          esperaMotivo: true,
          esperaDesde: true,
          atualizadaEm: true,
          falhasDoTeste: true,
          etapas: true,
          etapaAtual: true,
        },
      },
    },
  })
  const visiveis = planos.filter((p) => podeVerIdeia(p.ideia, leitor))
  // uma só leitura das pendências abertas de todas as ideias (sem N+1)
  const abertas =
    visiveis.length === 0
      ? []
      : await db.registroDaIdeia.findMany({
          where: {
            ideiaId: { in: visiveis.map((p) => p.ideiaId) },
            tipo: 'pendencia',
            estado: 'aberta',
          },
          select: { id: true, texto: true },
        })
  const textos = new Map(abertas.map((p) => [p.id, p.texto]))
  const ids = new Set(textos.keys())

  const features: FeatureDaVisao[] = visiveis.map((p) => {
    const fotos: FilhaNaFoto[] = p.demandas.map((d) => ({
      id: d.id,
      ordem: d.ordemNoPlano ?? 0,
      liberadaEm: d.liberadaEm,
      encerrada: d.encerrada,
      noArEm: d.noArEm,
      dependeDe: d.dependeDe,
      aguardaDecisao: d.aguardaDecisao,
    }))
    const filhas = p.demandas.map((d, i) => {
      const dados: DemandaDaVisao = {
        id: d.id,
        titulo: d.titulo,
        ordem: d.ordemNoPlano ?? 0,
        liberadaEm: d.liberadaEm,
        encerrada: d.encerrada,
        noArEm: d.noArEm,
        espera: d.espera,
        esperaMotivo: d.esperaMotivo,
        esperaDesde: d.esperaDesde,
        atualizadaEm: d.atualizadaEm,
        falhasDoTeste: d.falhasDoTeste,
        etapaRotulo: rotuloDaEtapa(d.etapas, d.etapaAtual),
      }
      return montarFilha(dados, andamentoDaFilha(fotos[i]!, fotos, ids, textos))
    })
    return {
      planoId: p.id,
      ideiaId: p.ideiaId,
      etapa: p.etapa?.titulo ?? null,
      titulo: p.titulo,
      projeto: p.projeto.nome,
      aprovadaEm: p.aprovadoEm!,
      filhas,
      ...resumirFeature(filhas),
    }
  })

  const mostradas = organizarFeatures(features, agora)
  // os contadores somam só o que a lista mostra, para o filtro bater com o número
  return {
    features: mostradas,
    contadores: contadores(
      mostradas.map((x) => x.feature),
      agora,
    ),
  }
}
