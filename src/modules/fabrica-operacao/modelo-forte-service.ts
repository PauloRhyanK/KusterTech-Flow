/**
 * "Tentar com o modelo mais forte" (D7 da spec das travas claras): grava `modeloForcado` nas etapas travadas da
 * demanda com o degrau acima do modelo da última execução. Quem retoma depois é o Decidir (`retomarDemanda`).
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { contasLigadas } from './contas-do-banco'
import { lerModeloEscolhido, modeloMaisForte } from './contas'
import { PODE_TROCAR_DE_EXECUTOR, type TipoDeTarefa } from './roteamento'

export async function forcarModeloMaisForte(
  sujeito: Sujeito,
  demandaId: string,
): Promise<{ modelo: string; rotulo: string }> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  const etapas = await db.etapaOperacional.findMany({
    where: { estado: 'bloqueada', revisao: { estado: 'aprovada', plano: { demandaId } } },
    select: {
      id: true,
      chave: true,
      tipo: true,
      modeloForcado: true,
      execucoes: {
        where: { finalidade: 'executar', encerradaEm: { not: null }, modelo: { not: null } },
        orderBy: { encerradaEm: 'desc' },
        take: 1,
        select: { executor: true, modelo: true },
      },
      revisao: {
        select: { plano: { select: { demanda: { select: { modeloEscolhido: true } } } } },
      },
    },
  })
  const doAgente = etapas.filter((e) => PODE_TROCAR_DE_EXECUTOR.includes(e.tipo as TipoDeTarefa))
  if (doAgente.length === 0) throw new ErroDeDominio('Nenhuma etapa travada para tentar de novo.')
  const ligadas = await contasLigadas()
  const fortes = doAgente.map((e) => {
    const ultima = e.execucoes[0]
    const atual = ultima
      ? `${ultima.executor}:${ultima.modelo}`
      : (e.modeloForcado ?? e.revisao.plano.demanda.modeloEscolhido)
    const forte = modeloMaisForte(atual)
    if (!forte) throw new ErroDeDominio(`A etapa "${e.chave}" já roda no modelo mais forte.`)
    if (!lerModeloEscolhido(forte.valor, ligadas)) {
      throw new ErroDeDominio(
        `Nenhuma conta ligada tem o ${forte.rotulo}. Ligue uma em Fábrica › Cotas.`,
      )
    }
    return { id: e.id, forte }
  })
  for (const { id, forte } of fortes) {
    await db.etapaOperacional.updateMany({
      where: { id, estado: 'bloqueada' },
      data: { modeloForcado: forte.valor },
    })
  }
  return { modelo: fortes[0]!.forte.valor, rotulo: fortes[0]!.forte.rotulo }
}
