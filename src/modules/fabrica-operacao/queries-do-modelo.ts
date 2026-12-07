/** O modelo escolhido pelo dono numa demanda e se ela está esperando por ele (P3e). */
import { db } from '@/lib/db'
import { situacaoDoModeloEscolhido, type SituacaoDoModelo } from './contas'
import { contasLigadas } from './contas-do-banco'
import { PODE_TROCAR_DE_EXECUTOR } from './roteamento'
import { contextoDeContas, semCotaAte } from './service'

export interface ModeloDaDemanda {
  situacao: SituacaoDoModelo
  /** Há etapa do modelo escolhido pendente agora: só então a faixa de espera faz sentido. */
  temEtapaEsperando: boolean
}

export async function obterModeloDaDemanda(
  demandaId: string,
  agora: Date,
): Promise<ModeloDaDemanda | null> {
  const d = await db.demanda.findUnique({
    where: { id: demandaId },
    select: { modeloEscolhido: true, filaDeContas: true },
  })
  if (!d?.modeloEscolhido) return null
  // o mesmo recorte do roteamento: ligadas no Flow e, delas, as declaradas por algum worker ativo
  const [ligadas, { todas }, semCota, pendentes] = await Promise.all([
    contasLigadas(),
    contextoDeContas(db, '', agora),
    semCotaAte(db, agora),
    db.etapaOperacional.count({
      where: {
        estado: 'pendente',
        tipo: { in: [...PODE_TROCAR_DE_EXECUTOR] },
        revisao: { aprovadaEm: { not: null }, plano: { demandaId } },
      },
    }),
  ])
  const declaradas = new Set(todas.map((c) => c.chave))
  const situacao = situacaoDoModeloEscolhido(
    d.modeloEscolhido,
    ligadas,
    declaradas,
    semCota,
    agora,
    d.filaDeContas,
  )
  return situacao && { situacao, temEtapaEsperando: pendentes > 0 }
}
