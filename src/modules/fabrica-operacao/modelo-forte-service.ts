/**
 * "Tentar com o modelo mais forte" (D7 da spec das travas claras): grava `modeloForcado` nas etapas travadas da
 * demanda com o degrau acima do modelo da última execução. Quem retoma é o Decidir (`retomarDemanda`): ele confere
 * antes (`planejarModeloMaisForte`), retoma e só então grava (`gravarModeloForcado`).
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { contasLigadas } from './contas-do-banco'
import { modeloMaisForte } from './contas'
import { PODE_TROCAR_DE_EXECUTOR, type ContaLigada, type TipoDeTarefa } from './roteamento'

export interface ModeloParaForcar {
  /** `atualizadaEm` de quando travou: a retomada só destrava o que travou antes dela. */
  etapas: { id: string; modelo: string; atualizadaEm: Date }[]
  rotulo: string
}

/**
 * Alguma conta roda o modelo pelo mesmo caminho que a rota da execução: sem fila, só as de assinatura com o
 * modelo; com a fila da demanda, as contas dela (a chave de API, com chave salva, roda qualquer modelo do executor).
 */
function contaQueRoda(valor: string, ligadas: readonly ContaLigada[], fila: readonly string[]) {
  const [executor, modelo] = valor.split(':') as [string, string]
  return ligadas.some((c) => {
    if (c.executor !== executor) return false
    if (fila.length > 0) {
      if (!fila.includes(c.chave)) return false
      return c.tipo === 'api' ? c.temChave === true : c.modelos.includes(modelo)
    }
    return c.tipo !== 'api' && c.modelos.includes(modelo)
  })
}

/** Confere sem gravar: as etapas que sobem um degrau e o rótulo do modelo; erro claro quando nenhuma pode. */
export async function planejarModeloMaisForte(
  sujeito: Sujeito,
  demandaId: string,
): Promise<ModeloParaForcar> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  const etapas = await db.etapaOperacional.findMany({
    where: { estado: 'bloqueada', revisao: { estado: 'aprovada', plano: { demandaId } } },
    select: {
      id: true,
      tipo: true,
      atualizadaEm: true,
      modeloForcado: true,
      execucoes: {
        where: { finalidade: 'executar', encerradaEm: { not: null }, modelo: { not: null } },
        orderBy: { encerradaEm: 'desc' },
        take: 1,
        select: { executor: true, modelo: true },
      },
      revisao: {
        select: {
          plano: { select: { demanda: { select: { modeloEscolhido: true, filaDeContas: true } } } },
        },
      },
    },
  })
  const doAgente = etapas.filter((e) => PODE_TROCAR_DE_EXECUTOR.includes(e.tipo as TipoDeTarefa))
  if (doAgente.length === 0) throw new ErroDeDominio('Nenhuma etapa travada para tentar de novo.')
  const ligadas = await contasLigadas()
  const sobem: { id: string; modelo: string; atualizadaEm: Date; rotulo: string }[] = []
  let semConta: string | null = null
  for (const e of doAgente) {
    const ultima = e.execucoes[0]
    const demanda = e.revisao.plano.demanda
    const atual = ultima
      ? `${ultima.executor}:${ultima.modelo}`
      : (e.modeloForcado ?? demanda.modeloEscolhido)
    const forte = modeloMaisForte(atual)
    // a etapa que já roda no mais forte fica como está; as outras sobem
    if (!forte) continue
    if (!contaQueRoda(forte.valor, ligadas, demanda.filaDeContas)) {
      semConta = forte.rotulo
      continue
    }
    sobem.push({
      id: e.id,
      modelo: forte.valor,
      atualizadaEm: e.atualizadaEm,
      rotulo: forte.rotulo,
    })
  }
  if (sobem.length === 0) {
    throw new ErroDeDominio(
      semConta
        ? `Nenhuma conta que roda esta demanda tem o ${semConta}. Ligue uma em Fábrica › Cotas.`
        : 'As etapas travadas já rodam no modelo mais forte.',
    )
  }
  return {
    etapas: sobem.map(({ id, modelo, atualizadaEm }) => ({ id, modelo, atualizadaEm })),
    rotulo: sobem[0]!.rotulo,
  }
}

/**
 * Grava o modelo forçado sem mexer em `atualizadaEm`: gravado depois da retomada, um `atualizadaEm` novo faria a
 * sincronização achar que a etapa travou depois dela e nunca a destravaria.
 */
export async function gravarModeloForcado(p: ModeloParaForcar): Promise<void> {
  for (const e of p.etapas) {
    await db.etapaOperacional.update({
      where: { id: e.id },
      data: { modeloForcado: e.modelo, atualizadaEm: e.atualizadaEm },
    })
  }
}

/** Confere e grava de uma vez (sem retomar). */
export async function forcarModeloMaisForte(
  sujeito: Sujeito,
  demandaId: string,
): Promise<{ modelo: string; rotulo: string }> {
  const p = await planejarModeloMaisForte(sujeito, demandaId)
  await gravarModeloForcado(p)
  return { modelo: p.etapas[0]!.modelo, rotulo: p.rotulo }
}
