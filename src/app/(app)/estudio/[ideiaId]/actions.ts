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
import { MAX_TEXTO_DA_MENSAGEM, MAX_TITULO } from '@/modules/estudio/service'
import {
  consolidarNaDemanda,
  ideiaNasceuDeDemanda,
  pedirConsolidacao,
} from '@/modules/estudio/plano-mestre-service'
import {
  decidirRegistro,
  definirSessaoAoVivo,
  liberarWeb,
  resolverPendencia,
  responderNaIdeia,
  retomarAoVivo,
} from '@/modules/estudio/service'
import {
  cancelarPedidoDeEspecialista,
  MAX_PERGUNTA_AO_ESPECIALISTA,
  pedirCritica,
  pedirEspecialista,
} from '@/modules/estudio/especialista-service'
import { PAPEIS_DO_CHIP } from '@/modules/estudio/especialistas'
import { retomarEtapa } from '@/modules/estudio/roteiro-service'
import { anexarReuniaoNaIdeia } from '@/modules/estudio/reunioes-da-ideia'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaConversa {
  erro?: string
  /** Muda a cada envio que deu certo (o compositor limpa a caixa). */
  enviadoEm?: number
}

function traduzirErro(erro: unknown, contexto: string): EstadoDaConversa {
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

const id = z.uuid({ error: 'Ideia inválida.' })
const FERRAMENTAS = [
  'conhecimento',
  'demandas_parecidas',
  'ler_projeto',
  'diagramas_e_telas',
] as const

const respostaSchema = z.object({
  ideiaId: id,
  texto: z.string().max(MAX_TEXTO_DA_MENSAGEM, { error: 'O texto passou do limite.' }),
  opcao: z.string().max(120).nullable(),
  ferramentasPedidas: z.array(z.enum(FERRAMENTAS)).max(4),
})

/** O dono escreve na conversa (texto, opção da pergunta e ferramentas pedidas por chip). */
export async function responderAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const opcao = form.get('opcao')
  const lido = respostaSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    texto: form.get('texto') ?? '',
    opcao: typeof opcao === 'string' && opcao !== '' ? opcao : null,
    ferramentasPedidas: form.getAll('ferramentasPedidas'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Mensagem inválida.' }
  const { ideiaId, ...e } = lido.data
  try {
    await responderNaIdeia(sessao.sujeito, ideiaId, e)
  } catch (erro) {
    return traduzirErro(erro, 'responder na ideia')
  }
  revalidatePath(`/estudio/${ideiaId}`)
  return { enviadoEm: Date.now() }
}

const registroSchema = z.object({
  ideiaId: id,
  registroId: z.uuid({ error: 'Registro inválido.' }),
  decisao: z.enum(['aprovar', 'recusar']).optional(),
})

/** Aprovar ou recusar uma decisão proposta. */
export async function decidirAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = registroSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    registroId: form.get('registroId'),
    decisao: form.get('decisao') ?? undefined,
  })
  if (!lido.success || !lido.data.decisao) return { erro: 'Decisão inválida.' }
  try {
    await decidirRegistro(sessao.sujeito, lido.data.registroId, lido.data.decisao)
  } catch (erro) {
    return traduzirErro(erro, 'decidir o registro')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  return {}
}

/** Dar uma pendência por resolvida. */
export async function resolverAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = registroSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    registroId: form.get('registroId'),
  })
  if (!lido.success) return { erro: 'Pendência inválida.' }
  try {
    await resolverPendencia(sessao.sujeito, lido.data.registroId)
  } catch (erro) {
    return traduzirErro(erro, 'resolver a pendência')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  return {}
}

const reuniaoSchema = z.object({
  ideiaId: id,
  fonteId: z.uuid({ error: 'Reunião inválida.' }),
})

/** Anexar uma reunião do projeto na conversa (E16): vira material e mensagem do dono. */
export async function anexarReuniaoAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = reuniaoSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    fonteId: form.get('fonteId'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Reunião inválida.' }
  try {
    await anexarReuniaoNaIdeia(sessao.sujeito, lido.data.ideiaId, lido.data.fonteId)
  } catch (erro) {
    return traduzirErro(erro, 'anexar a reunião')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  return { enviadoEm: Date.now() }
}

const especialistaSchema = z.object({
  ideiaId: id,
  papel: z.enum([...PAPEIS_DO_CHIP, 'auditoria'], { error: 'Escolha um especialista.' }),
  modelo: z
    .string({ error: 'Escolha quem responde.' })
    .regex(/^(claude|codex|agy):[A-Za-z0-9._-]{1,64}$/, { error: 'Escolha quem responde.' }),
  pergunta: z.string().max(MAX_PERGUNTA_AO_ESPECIALISTA, { error: 'A pergunta passou do limite.' }),
})

/** "Chamar" na folha do especialista (E12): o pedido vai para a fila da ideia. */
export async function pedirEspecialistaAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = especialistaSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    papel: form.get('papel'),
    modelo: form.get('modelo'),
    pergunta: form.get('pergunta') ?? '',
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' }
  const { ideiaId, ...e } = lido.data
  try {
    await pedirEspecialista(sessao.sujeito, ideiaId, e)
  } catch (erro) {
    return traduzirErro(erro, 'chamar o especialista')
  }
  revalidatePath(`/estudio/${ideiaId}`)
  return { enviadoEm: Date.now() }
}

const cancelarSchema = z.object({
  ideiaId: id,
  pedidoId: z.uuid({ error: 'Pedido inválido.' }),
})

/** "Cancelar" na linha "… está na fila…": só o pedido que ainda não começou. */
export async function cancelarEspecialistaAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = cancelarSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    pedidoId: form.get('pedidoId'),
  })
  if (!lido.success) return { erro: 'Pedido inválido.' }
  try {
    await cancelarPedidoDeEspecialista(sessao.sujeito, lido.data.pedidoId)
  } catch (erro) {
    return traduzirErro(erro, 'cancelar o especialista')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  return {}
}

/**
 * "Pedir crítica" (E15b): com plano mestre na mesa, o crítico é o do plano (a tela 7); sem ele, o crítico da
 * conversa entra na fila da ideia.
 */
export async function pedirCriticaAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa & { destino?: 'critica' | 'conversa' }> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = id.safeParse(form.get('ideiaId'))
  if (!lido.success) return { erro: 'Ideia inválida.' }
  let destino: 'critica' | 'conversa'
  try {
    ;({ destino } = await pedirCritica(sessao.sujeito, lido.data))
  } catch (erro) {
    return traduzirErro(erro, 'pedir a crítica')
  }
  revalidatePath(`/estudio/${lido.data}`)
  // a tela leva à tela 7 quando o crítico é o do plano mestre
  return { destino, enviadoEm: Date.now() }
}

/** "Liberar pesquisa e navegador" nesta ideia. */
export async function liberarWebAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = id.safeParse(form.get('ideiaId'))
  if (!lido.success) return { erro: 'Ideia inválida.' }
  try {
    await liberarWeb(sessao.sujeito, lido.data)
  } catch (erro) {
    return traduzirErro(erro, 'liberar a pesquisa')
  }
  revalidatePath(`/estudio/${lido.data}`)
  return {}
}

const sessaoAoVivoSchema = z.object({ ideiaId: id, ligada: z.enum(['sim', 'nao']) })

/** O interruptor "Sessão ao vivo (em teste)" da ideia. */
export async function sessaoAoVivoAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = sessaoAoVivoSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    ligada: form.get('ligada'),
  })
  if (!lido.success) return { erro: 'Pedido inválido.' }
  try {
    await definirSessaoAoVivo(sessao.sujeito, lido.data.ideiaId, lido.data.ligada === 'sim')
  } catch (erro) {
    return traduzirErro(erro, 'mudar a sessão ao vivo')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  return {}
}

/** "Retomar" depois de "Sem sinal do parceiro": fecha a resposta parada e entrega de novo a última mensagem. */
export async function retomarAoVivoAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = id.safeParse(form.get('ideiaId'))
  if (!lido.success) return { erro: 'Ideia inválida.' }
  try {
    await retomarAoVivo(sessao.sujeito, lido.data)
  } catch (erro) {
    return traduzirErro(erro, 'retomar a sessão ao vivo')
  }
  revalidatePath(`/estudio/${lido.data}`)
  return {}
}

const consolidarSchema = z.object({
  ideiaId: id,
  titulo: z
    .string()
    .trim()
    .min(1, { error: 'Dê um título à demanda.' })
    .max(MAX_TITULO, { error: 'O título pode ter até 120 caracteres.' }),
  projetoId: z.uuid({ error: 'Escolha o projeto.' }).nullable(),
  repositorioId: z.uuid({ error: 'Escolha o repositório.' }).nullable(),
  temTela: z.enum(['sim', 'nao'], { error: 'Diga se a demanda tem tela.' }),
  // E10: as telas do Canvas escolhidas na folha (o service confere cada uma de novo)
  telas: z.array(z.uuid({ error: 'Tela inválida.' })).max(200, { error: 'Telas demais.' }),
})

/** O id da ideia quando ela nasceu de uma demanda (a folha dela não pede projeto, repositório nem tela). */
async function ideiaDeDemanda(bruto: FormDataEntryValue | null): Promise<string | null> {
  const lido = id.safeParse(bruto)
  return lido.success && (await ideiaNasceuDeDemanda(lido.data)) ? lido.data : null
}

const opcional = (v: FormDataEntryValue | null) => (typeof v === 'string' && v !== '' ? v : null)

/**
 * "Consolidar" da folha (E13b): pede o plano ao parceiro (o turno `consolidar` decide entre uma demanda só e um
 * plano mestre) e leva o dono à tela do plano mestre.
 */
export async function consolidarAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const daDemanda = await ideiaDeDemanda(form.get('ideiaId'))
  if (daDemanda) {
    let demandaId: string
    try {
      ;({ demandaId } = await consolidarNaDemanda(sessao.sujeito, daDemanda))
    } catch (erro) {
      return traduzirErro(erro, 'consolidar a ideia na demanda')
    }
    revalidatePath(`/estudio/${daDemanda}`)
    revalidatePath('/estudio')
    redirect(`/demandas/${demandaId}`)
  }
  const lido = consolidarSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    titulo: form.get('titulo') ?? '',
    projetoId: opcional(form.get('projetoId')),
    repositorioId: opcional(form.get('repositorioId')),
    temTela: form.get('temTela'),
    telas: form.getAll('telas'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  const { ideiaId, temTela, ...e } = lido.data
  try {
    await pedirConsolidacao(sessao.sujeito, ideiaId, { ...e, temTela: temTela === 'sim' })
  } catch (erro) {
    return traduzirErro(erro, 'consolidar a ideia')
  }
  revalidatePath(`/estudio/${ideiaId}`)
  revalidatePath('/estudio')
  redirect(`/estudio/${ideiaId}/plano`)
}

const retomarSchema = z.object({
  ideiaId: z.uuid({ error: 'Ideia inválida.' }),
  etapaId: z.uuid({ error: 'Etapa inválida.' }),
})

/** "Retomar" da faixa do roteiro: a etapa parada volta a andar (o service confere permissão e estado). */
export async function retomarEtapaAction(
  _e: EstadoDaConversa,
  form: FormData,
): Promise<EstadoDaConversa> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  const sessao = await exigirSessao()
  const lido = retomarSchema.safeParse({
    ideiaId: form.get('ideiaId'),
    etapaId: form.get('etapaId'),
  })
  if (!lido.success) return { erro: lido.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    await retomarEtapa(sessao.sujeito.usuarioId, lido.data.etapaId)
  } catch (erro) {
    return traduzirErro(erro, 'retomar a etapa')
  }
  revalidatePath(`/estudio/${lido.data.ideiaId}`)
  revalidatePath('/estudio')
  revalidatePath('/decidir')
  return { enviadoEm: Date.now() }
}
