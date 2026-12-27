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
import { ORIGENS } from '@/modules/estudio/model'
import { criarIdeia, MAX_TEXTO_DA_MENSAGEM } from '@/modules/estudio/service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaCentral {
  erro?: string
  /** Com anexo: a ideia criada, para o navegador enviar o arquivo antes de seguir. */
  ideiaId?: string
}

const novaIdeiaSchema = z.object({
  origem: z.enum(ORIGENS, { error: 'Escolha como a ideia começa.' }),
  texto: z
    .string()
    .max(MAX_TEXTO_DA_MENSAGEM, { error: 'O texto passou do limite; anexe como documento.' }),
})

/**
 * "Começar": cria a ideia em rascunho e segue para "Como vamos trabalhar". Com anexo (`comAnexo`), o texto
 * pode faltar e a ação devolve a ideia: o navegador envia o áudio ou documento e depois segue.
 */
export async function criarIdeiaAction(
  _e: EstadoDaCentral,
  form: FormData,
): Promise<EstadoDaCentral> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('estudio')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const lido = novaIdeiaSchema.safeParse({
    origem: form.get('origem'),
    texto: form.get('texto') ?? '',
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  const comAnexo = form.get('comAnexo') === '1'
  let ideiaId: string
  try {
    ideiaId = (await criarIdeia(sessao.sujeito, { ...lido.data, comAnexo })).ideiaId
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
    if (erro instanceof ErroDeDominio) return { erro: erro.message }
    log.error({ erro: resumirErroParaLog(erro) }, 'Erro inesperado ao criar a ideia.')
    return { erro: 'Não foi possível completar agora. Tente de novo em instantes.' }
  }
  revalidatePath('/estudio')
  if (comAnexo) return { ideiaId }
  redirect(`/estudio/nova?ideia=${ideiaId}`)
}
