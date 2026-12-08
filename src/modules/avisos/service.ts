import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { textoDoAviso, type AvisoDoPlantao } from './model'
import { enviarTelegram } from './telegram'

function ehUnicoRepetido(erro: unknown): boolean {
  return erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002'
}

/**
 * Avisa uma vez por chave. O evento é criado antes do envio: a unicidade de `idExterno` decide quem avisa,
 * então duas chamadas simultâneas nunca mandam duas mensagens. Se o Telegram falhar, o evento fica e o
 * aviso não é reenviado (o plantão também aparece no painel).
 */
export async function avisarUmaVez(a: AvisoDoPlantao, agora: Date): Promise<'novo' | 'repetido'> {
  try {
    await db.eventoOperacional.create({
      data: {
        idExterno: `aviso:${a.chave}`,
        entidade: 'aviso',
        entidadeId: a.chave,
        tipo: 'aviso_do_plantao',
        origem: 'flow',
        dados: { ...a },
        em: agora,
      },
    })
  } catch (erro) {
    if (ehUnicoRepetido(erro)) return 'repetido'
    throw erro
  }
  await enviarTelegram(textoDoAviso(a, process.env.FLOW_URL_PUBLICA ?? ''))
  return 'novo'
}

/** Registra que o aviso `chave` deixou de valer. Idempotente: chamar de novo não grava outro evento. */
export async function resolverAviso(chave: string, agora: Date): Promise<void> {
  try {
    await db.eventoOperacional.create({
      data: {
        idExterno: `aviso-resolvido:${chave}`,
        entidade: 'aviso',
        entidadeId: chave,
        tipo: 'aviso_resolvido',
        origem: 'flow',
        dados: {},
        em: agora,
      },
    })
  } catch (erro) {
    if (!ehUnicoRepetido(erro)) throw erro
  }
}
