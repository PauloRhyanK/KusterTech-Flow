/** Histórico dos itens (K1): antes de cada mudança, a versão atual é guardada com o motivo da mudança. */
import type { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient

export async function guardarVersao(
  tx: Tx,
  itemId: string,
  e: { autorId: string | null; motivo: string },
): Promise<void> {
  const item = await tx.itemDeConhecimento.findUniqueOrThrow({
    where: { id: itemId },
    select: { titulo: true, resumo: true, situacao: true, versao: true, tipo: true },
  })
  const ultima = await tx.versaoDoItem.findFirst({
    where: { itemId },
    orderBy: { numero: 'desc' },
    select: { numero: true },
  })
  await tx.versaoDoItem.create({
    data: {
      itemId,
      numero: (ultima?.numero ?? 0) + 1,
      ...item,
      autorId: e.autorId,
      motivo: e.motivo,
    },
  })
}
