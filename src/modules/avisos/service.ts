import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { mensagensDosAvisos, type AvisoDoPlantao } from './model'
import { enviarTelegram } from './telegram'

function ehUnicoRepetido(erro: unknown): boolean {
  return erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002'
}

/** Grava o evento do aviso; `false` quando a chave já foi avisada (a unicidade de `idExterno` decide). */
async function registrarAviso(a: AvisoDoPlantao, agora: Date): Promise<boolean> {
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
    return true
  } catch (erro) {
    if (ehUnicoRepetido(erro)) return false
    throw erro
  }
}

/**
 * Avisa os avisos de um ciclo, cada chave uma vez só. Os eventos são criados antes do envio: a unicidade de
 * `idExterno` decide quem avisa, então duas chamadas simultâneas nunca mandam a mesma mensagem duas vezes. Até 3
 * novos, uma mensagem por aviso; mais que isso, um resumo só (`mensagensDosAvisos`). Se o Telegram falhar, os
 * eventos ficam e nada é reenviado (o plantão também aparece no Início). Devolve os que eram novos.
 */
export async function avisarVarios(
  avisos: readonly AvisoDoPlantao[],
  agora: Date,
): Promise<AvisoDoPlantao[]> {
  const novos: AvisoDoPlantao[] = []
  for (const a of avisos) if (await registrarAviso(a, agora)) novos.push(a)
  for (const texto of mensagensDosAvisos(novos, process.env.FLOW_URL_PUBLICA ?? '')) {
    await enviarTelegram(texto)
  }
  return novos
}

/** Um aviso só: `avisarVarios` com uma chave. */
export async function avisarUmaVez(a: AvisoDoPlantao, agora: Date): Promise<'novo' | 'repetido'> {
  return (await avisarVarios([a], agora)).length > 0 ? 'novo' : 'repetido'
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
