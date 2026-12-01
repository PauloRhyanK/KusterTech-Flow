// Semente do ambiente de QA: um worker falso, parado há um tempo, para a tela ter o que mostrar. Só dado fictício.
import { randomBytes } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { hashDoTokenDaFabrica } from './model'

const NOME_DO_WORKER = 'qa-worker-falso'
const MINUTOS_SEM_SINAL = 47

/** A semente só pode gravar em banco cujo nome termina em `_qa`. */
export function bancoEhDeQa(url: string | undefined): boolean {
  if (!url || !URL.canParse(url)) return false
  const { protocol, pathname } = new URL(url)
  return ['postgres:', 'postgresql:'].includes(protocol) && pathname.endsWith('_qa')
}

export async function semearQa(db: PrismaClient, agora: Date): Promise<void> {
  const email = process.env.FABRICA_QA_EMAIL?.trim().toLowerCase()
  if (!email) throw new Error('FABRICA_QA_EMAIL não definida.')

  const usuario = await db.usuario.findUniqueOrThrow({ where: { email }, select: { id: true } })
  const dados = {
    criadoPorId: usuario.id,
    ultimoSinalEm: new Date(agora.getTime() - MINUTOS_SEM_SINAL * 60_000),
  }

  await db.workerDaFabrica.upsert({
    where: { nome: NOME_DO_WORKER },
    // O token é descartado: nenhum worker de verdade se apresenta com ele.
    create: {
      ...dados,
      nome: NOME_DO_WORKER,
      tokenHash: hashDoTokenDaFabrica(randomBytes(32).toString('base64url')),
    },
    update: dados,
  })
}
