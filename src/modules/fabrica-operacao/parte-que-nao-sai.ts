/**
 * As ações do dono na parte que não sai (F3 da esteira, segundo estouro do orçamento): dividir pede ao
 * planejador uma versão nova com a parte quebrada; descartar cancela a parte. A etapa é lida de novo aqui: o
 * cartão foi montado antes, e a parte pode já ter mudado.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { MOTIVO_PARTE_QUE_NAO_SAI } from './orcamento'
import { responderNoPlanejamento } from './planejamento'
import { descartarEtapa } from './service'

type Leitor = Pick<typeof db, 'etapaOperacional'>

const NAO_ESTA_TRAVADA = 'Esta parte não está mais travada.'

/** O pedido automático do "Dividir mais", mais o texto do dono quando houver. */
export function mensagemDeDividir(chave: string, texto: string | null | undefined): string {
  const pedido = `Divida a parte "${chave}" em partes menores, cada uma com o seu PR.`
  const t = (texto ?? '').trim()
  return t === '' ? pedido : `${pedido}\n\n${t}`
}

async function parteTravada(leitor: Leitor, demandaId: string) {
  const e = await leitor.etapaOperacional.findFirst({
    where: {
      revisao: { plano: { demandaId }, estado: 'aprovada' },
      estado: 'bloqueada',
      motivo: { startsWith: MOTIVO_PARTE_QUE_NAO_SAI },
    },
    select: { id: true, chave: true },
  })
  if (!e) throw new ErroDeDominio(NAO_ESTA_TRAVADA)
  return e
}

/** "Dividir mais": a mensagem vai à conversa de planejamento; a versão nova, aprovada, cancela a parte. */
export async function dividirParteQueNaoSai(
  sujeito: Sujeito,
  demandaId: string,
  texto: string | null | undefined,
  agora: Date,
): Promise<void> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  const e = await parteTravada(db, demandaId)
  await responderNoPlanejamento(
    sujeito,
    demandaId,
    { texto: mensagemDeDividir(e.chave, texto) },
    agora,
  )
}

/** "Descartar": a parte é cancelada (e a demanda encerrada, se era tudo o que faltava). */
export async function descartarParteQueNaoSai(
  sujeito: Sujeito,
  demandaId: string,
  agora: Date,
): Promise<void> {
  exigirPermissao(sujeito, 'projetos.gerenciar')
  await db.$transaction(async (tx) => {
    const e = await parteTravada(tx, demandaId)
    await descartarEtapa(tx, e.id, agora, sujeito.usuarioId)
  })
}
