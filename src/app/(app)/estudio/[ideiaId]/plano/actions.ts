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
import { pedirConsolidacao } from '@/modules/estudio/plano-mestre-service'
import { MAX_TITULO } from '@/modules/estudio/service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDoPlano {
  erro?: string
}

function traduzirErro(erro: unknown, contexto: string): EstadoDoPlano {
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

const opcional = (v: FormDataEntryValue | null) => (typeof v === 'string' && v !== '' ? v : null)

const consolidarDeNovoSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  projetoId: z.uuid({ error: 'Projeto inválido.' }).nullable(),
  repositorioId: z.uuid({ error: 'Repositório inválido.' }).nullable(),
  titulo: z.string().trim().max(MAX_TITULO).optional(),
  temTela: z.enum(['sim', 'nao']),
  telas: z.array(z.uuid({ error: 'Tela inválida.' })).max(200, { error: 'Telas demais.' }),
})

/**
 * "Consolidar de novo" (tela 6, painel mudou): pede outra consolidação com o que a folha escolheu. O service
 * confere tudo de novo (projeto, escopo, telas aprovadas agora).
 */
export async function consolidarDeNovoAction(
  _e: EstadoDoPlano,
  form: FormData,
): Promise<EstadoDoPlano> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = consolidarDeNovoSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    projetoId: opcional(form.get('projetoId')),
    repositorioId: opcional(form.get('repositorioId')),
    titulo: opcional(form.get('titulo')) ?? undefined,
    temTela: form.get('temTela'),
    telas: form.getAll('telas'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  const { ideiaId, temTela, ...e } = lido.data
  try {
    await pedirConsolidacao(sessao.sujeito, ideiaId, { ...e, temTela: temTela === 'sim' })
  } catch (erro) {
    return traduzirErro(erro, 'consolidar de novo')
  }
  revalidatePath(`/estudio/${ideiaId}`)
  revalidatePath(`/estudio/${ideiaId}/plano`)
  return {}
}
