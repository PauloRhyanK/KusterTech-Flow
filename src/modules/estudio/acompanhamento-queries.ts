/** Leitura da página de acompanhamento da demanda no Estúdio. Exige `desenvolvimento.ler`. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { andamentoDaDemanda } from '@/modules/fabrica-operacao/service'
import type { Andamento } from '@/modules/fabrica-operacao/mudanca'
import {
  obterTelaDoPlanejamento,
  type TelaDoPlanejamento,
} from '@/modules/fabrica-operacao/queries-do-planejamento'
import {
  etapaAtual,
  etapasEntregues,
  resumirEspera,
  type EtapaNoAcompanhamento,
  type ItemDeEspera,
} from './acompanhamento'

const MAX_SAIDA = 2000

export interface VerificacaoNoAcompanhamento {
  etapa: string
  /** `ok`: código 0; `falhou`: outro código; `sem_resultado`: execução ainda aberta ou sem veredito. */
  situacao: 'ok' | 'falhou' | 'sem_resultado'
  codigo: number | null
  sha: string | null
  /** Final da saída do comando, no máximo 2000 caracteres. */
  saida: string | null
  em: Date
}

export interface EvidenciaNoAcompanhamento {
  etapa: string
  tipo: string
  sha: string
  situacao: 'ok' | 'falhou' | 'sem_resultado'
  em: Date
}

export interface Acompanhamento {
  planejamento: TelaDoPlanejamento
  andamento: Andamento[] | null
  etapas: EtapaNoAcompanhamento[]
  etapaAtual: EtapaNoAcompanhamento | null
  verificacao: VerificacaoNoAcompanhamento | null
  evidencias: EvidenciaNoAcompanhamento[]
  espera: { itens: ItemDeEspera[]; frase: string }
  /** Todas as etapas prontas: a página mostra o ponto de entrega com o link para a demanda. */
  entregue: boolean
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {}

/** O resultado de um gate de verificação (`{ codigo, sha, saida }`), na forma da execução ou da evidência. */
function lerVerificacao(v: unknown): {
  codigo: number | null
  sha: string | null
  saida: string | null
} {
  const bruto = obj(v)
  // a evidência guarda o envio inteiro; o resultado fica em `resultado`
  const r = 'resultado' in bruto ? obj(bruto.resultado) : bruto
  const saida = typeof r.saida === 'string' && r.saida !== '' ? r.saida.slice(-MAX_SAIDA) : null
  return {
    codigo: typeof r.codigo === 'number' ? r.codigo : null,
    sha: typeof r.sha === 'string' ? r.sha : null,
    saida,
  }
}

const situacaoDe = (codigo: number | null): 'ok' | 'falhou' | 'sem_resultado' =>
  codigo === null ? 'sem_resultado' : codigo === 0 ? 'ok' : 'falhou'

/** Verificação: pelo código de saída. Revisão: pelo veredito (`aprovado` passa; `correcoes` falha). */
function situacaoDaEvidencia(tipo: string, dados: unknown): 'ok' | 'falhou' | 'sem_resultado' {
  if (tipo === 'verificacao') return situacaoDe(lerVerificacao(dados).codigo)
  if (tipo === 'revisao') {
    const resultado = obj(dados).resultado
    if (resultado === 'aprovado') return 'ok'
    if (resultado === 'correcoes') return 'falhou'
  }
  return 'sem_resultado'
}

/** `null` quando a demanda não existe ou não é da Fábrica 2.0 (a página responde 404). */
export async function obterAcompanhamento(
  sujeito: Sujeito,
  demandaId: string,
): Promise<Acompanhamento | null> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const planejamento = await obterTelaDoPlanejamento(sujeito, demandaId)
  if (planejamento === null) return null
  const aprovada = await db.revisaoDoPlano.findFirst({
    where: { plano: { demandaId }, aprovadaEm: { not: null } },
    orderBy: { numero: 'desc' },
    select: {
      id: true,
      etapas: {
        orderBy: { criadaEm: 'asc' },
        select: {
          id: true,
          chave: true,
          tipo: true,
          estado: true,
          prUrl: true,
          evidencias: {
            orderBy: { criadaEm: 'desc' },
            select: { tipo: true, sha: true, dados: true, criadaEm: true },
          },
        },
      },
    },
  })
  const linhas = aprovada?.etapas ?? []
  const etapas: EtapaNoAcompanhamento[] = linhas.map((x) => ({
    chave: x.chave,
    tipo: x.tipo,
    estado: x.estado,
    prUrl: x.prUrl,
  }))
  const execucao = await db.execucaoOperacional.findFirst({
    where: {
      finalidade: 'verificar',
      // só etapas da versão aprovada mais recente do plano
      etapa: aprovada ? { revisaoId: aprovada.id } : { id: '' },
    },
    orderBy: { iniciadaEm: 'desc' },
    select: {
      resultado: true,
      iniciadaEm: true,
      encerradaEm: true,
      etapa: { select: { chave: true } },
    },
  })
  let verificacao: VerificacaoNoAcompanhamento | null = null
  if (execucao) {
    const v = lerVerificacao(execucao.resultado)
    verificacao = {
      etapa: execucao.etapa.chave,
      situacao: situacaoDe(v.codigo),
      ...v,
      em: execucao.encerradaEm ?? execucao.iniciadaEm,
    }
  }
  const evidencias = linhas
    .flatMap((x) =>
      x.evidencias.map((ev) => ({
        etapa: x.chave,
        tipo: ev.tipo,
        sha: ev.sha,
        situacao: situacaoDaEvidencia(ev.tipo, ev.dados),
        em: ev.criadaEm,
      })),
    )
    .sort((a, b) => b.em.getTime() - a.em.getTime())
  const { tela } = planejamento
  return {
    planejamento,
    andamento: await andamentoDaDemanda(db, demandaId),
    etapas,
    etapaAtual: etapaAtual(etapas),
    verificacao,
    evidencias,
    entregue: etapasEntregues(etapas),
    espera: resumirEspera({
      demandaId,
      encerrada: tela.encerrada,
      trabalhando: tela.pensando,
      pergunta: tela.pergunta?.texto ?? null,
      aprovar: tela.aprovar ? { numero: tela.aprovar.numero } : null,
      etapas,
    }),
  }
}
