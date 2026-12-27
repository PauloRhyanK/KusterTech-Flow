'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { recusaEmConsulta } from '@/lib/modo-consulta'
import { exigirModulo } from '@/lib/modulos-rota'
import { aprovarPlanoMestre } from '@/modules/estudio/plano-mestre-service'
import { aprovarRoteiro } from '@/modules/estudio/roteiro-service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaAprovacao {
  erro?: string
}

function traduzirErro(erro: unknown, contexto: string): EstadoDaAprovacao {
  if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
  if (erro instanceof ErroDeDominio) return { erro: erro.message }
  log.error({ erro: resumirErroParaLog(erro) }, `Erro inesperado ao ${contexto}.`)
  return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
}

async function exigirSessao() {
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  return sessao
}

const aprovarSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  revisaoId: z.uuid({ error: 'Versão inválida.' }),
  hash: z.string().regex(/^[0-9a-f]{64}$/, { error: 'Versão inválida.' }),
})

/**
 * "Aprovar e liberar" (tela 8): manda a versão e o hash que a tela mostrou (invariante 8); o service confere tudo
 * de novo sob as travas e recusa o que mudou.
 */
export async function aprovarPlanoMestreAction(
  _e: EstadoDaAprovacao,
  form: FormData,
): Promise<EstadoDaAprovacao> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = aprovarSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    revisaoId: form.get('revisaoId'),
    hash: form.get('hash'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  const { ideiaId, ...e } = lido.data
  try {
    await aprovarPlanoMestre(sessao.sujeito, ideiaId, e)
  } catch (erro) {
    return traduzirErro(erro, 'aprovar o plano mestre')
  }
  revalidatePath(`/estudio/${ideiaId}`)
  revalidatePath(`/estudio/${ideiaId}/plano`)
  revalidatePath(`/estudio/${ideiaId}/aprovar`)
  revalidatePath('/estudio')
  revalidatePath('/demandas')
  return {}
}

const aprovarRoteiroSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  roteiroId: z.uuid({ error: 'Roteiro inválido.' }),
  revisaoId: z.uuid({ error: 'Versão inválida.' }),
})

/**
 * "Aprovar roteiro" (tela 12): manda a versão que a tela mostrou; o service recusa a que deixou de ser a última,
 * a que tem problemas e o roteiro que não espera o dono.
 */
export async function aprovarRoteiroAction(
  _e: EstadoDaAprovacao,
  form: FormData,
): Promise<EstadoDaAprovacao> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = aprovarRoteiroSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    roteiroId: form.get('roteiroId'),
    revisaoId: form.get('revisaoId'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    await aprovarRoteiro(sessao.sujeito.usuarioId, lido.data.roteiroId, lido.data.revisaoId)
  } catch (erro) {
    return traduzirErro(erro, 'aprovar o roteiro')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  revalidatePath(`/estudio/${lido.data.ideiaId}/plano`)
  revalidatePath(`/estudio/${lido.data.ideiaId}/aprovar`)
  revalidatePath('/estudio')
  revalidatePath('/demandas')
  return {}
}
