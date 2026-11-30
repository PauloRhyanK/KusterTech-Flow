'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { exigirModulo } from '@/lib/modulos-rota'
import { alternarConta } from '@/modules/fabrica-operacao/service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaConta {
  erro?: string
  sucesso?: string
}

const contaSchema = z.object({
  chave: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, { error: 'Conta inválida.' }),
  ligada: z.enum(['true', 'false'], { error: 'Dados inválidos.' }),
})

// A chave envia o que o dono quer ("Desligar" → ligada=false), não um "alternar" às cegas.
export async function alternarContaAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = contaSchema.safeParse({ chave: form.get('chave'), ligada: form.get('ligada') })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await alternarConta(sessao.sujeito, parse.data.chave, parse.data.ligada === 'true')
    revalidatePath('/fabrica/cotas')
    revalidatePath('/fabrica/operacao')
    return { sucesso: `${r.rotulo} ${r.ligada ? 'ligada' : 'desligada'}.` }
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao ligar ou desligar conta.')
    return { erro: 'Não foi possível completar a operação agora. Tente novamente em instantes.' }
  }
}
