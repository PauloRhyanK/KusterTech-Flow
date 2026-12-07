/** Leitura do painel do Estúdio: demandas em andamento. Exige `desenvolvimento.ler`. */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { obterTelaDoPlanejamento } from '@/modules/fabrica-operacao/queries-do-planejamento'
import { situacaoNoPainel } from './painel'

const MAX_NO_PAINEL = 30

export interface DemandaNoPainel {
  id: string
  titulo: string
  projeto: string
  situacao: ReturnType<typeof situacaoNoPainel>
}

export async function listarDemandasEmAndamento(s: Sujeito): Promise<DemandaNoPainel[]> {
  exigirPermissao(s, 'desenvolvimento.ler')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const demandas = await db.demanda.findMany({
    where: {
      motor: 'v2',
      encerrada: null,
      entregueEm: null,
      ...(leitor.global ? {} : { projetoId: { in: leitor.projetos } }),
    },
    orderBy: [{ criadaEm: 'desc' }, { id: 'asc' }],
    take: MAX_NO_PAINEL,
    select: { id: true },
  })
  const linhas = await Promise.all(demandas.map(({ id }) => lerDemanda(s, id)))
  return linhas.filter((l) => l !== null)
}

async function lerDemanda(s: Sujeito, id: string): Promise<DemandaNoPainel | null> {
  const [planejamento, aprovada] = await Promise.all([
    obterTelaDoPlanejamento(s, id),
    db.revisaoDoPlano.findFirst({
      where: { plano: { demandaId: id }, aprovadaEm: { not: null } },
      orderBy: { numero: 'desc' },
      select: { etapas: { select: { chave: true, tipo: true, estado: true, prUrl: true } } },
    }),
  ])
  if (planejamento === null) return null
  const { demanda, tela } = planejamento
  return {
    id,
    titulo: demanda.titulo,
    projeto: demanda.projeto,
    situacao: situacaoNoPainel({
      trabalhando: tela.trabalhando,
      esperandoDono: tela.pergunta !== null || tela.aprovar !== null,
      etapas: aprovada?.etapas ?? [],
    }),
  }
}
