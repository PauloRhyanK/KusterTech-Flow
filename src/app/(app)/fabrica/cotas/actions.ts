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
import {
  adicionarChaveDaApi,
  alternarConta,
  apagarChaveDaApi,
  editarConta,
  moverConta,
  removerContaDaApi,
  salvarChaveDaApi,
} from '@/modules/fabrica-operacao/service'
import { resumirErroParaLog } from '@/modules/github/model'

export interface EstadoDaConta {
  erro?: string
  sucesso?: string
}

const CONTA = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, { error: 'Conta inválida.' })

const contaSchema = z.object({
  chave: CONTA,
  ligada: z.enum(['true', 'false'], { error: 'Dados inválidos.' }),
})

// A chave envia o que o dono quer ("Desligar" → ligada=false), não um "alternar" às cegas.
export async function alternarContaAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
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

const FALHA = 'Não foi possível completar a operação agora. Tente novamente em instantes.'

/** Erros da folha "Editar conta": nunca repetem o que veio no formulário. */
function erroDaConta(erro: unknown, contexto: string): EstadoDaConta {
  if (erro instanceof ErroDeAutorizacao) return { erro: 'Sem permissão para esta ação.' }
  if (erro instanceof ErroDeDominio) return { erro: erro.message }
  log.error({ erro: resumirErroParaLog(erro) }, contexto)
  return { erro: FALHA }
}

const salvarChaveSchema = z.object({
  conta: CONTA,
  // o formato é conferido no serviço; aqui só o tamanho, sem ecoar o valor
  chaveApi: z.string({ error: 'Informe a chave.' }).min(1, { error: 'Informe a chave.' }).max(500, {
    error: 'Chave da Anthropic inválida.',
  }),
})

/** Guarda a chave de API. O estado devolvido nunca traz a chave recebida; em erro o campo volta vazio. */
export async function salvarChaveAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = salvarChaveSchema.safeParse({
    conta: form.get('conta'),
    chaveApi: form.get('chaveApi'),
  })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await salvarChaveDaApi(sessao.sujeito, parse.data.conta, parse.data.chaveApi)
    revalidatePath('/fabrica/cotas')
    return { sucesso: `Chave salva em ${r.rotulo}.` }
  } catch (erro) {
    return erroDaConta(erro, 'Erro inesperado ao salvar a chave de API.')
  }
}

export async function apagarChaveAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = z.object({ conta: CONTA }).safeParse({ conta: form.get('conta') })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await apagarChaveDaApi(sessao.sujeito, parse.data.conta)
    revalidatePath('/fabrica/cotas')
    revalidatePath('/fabrica/operacao')
    return { sucesso: `Chave apagada de ${r.rotulo}.` }
  } catch (erro) {
    return erroDaConta(erro, 'Erro inesperado ao apagar a chave de API.')
  }
}

const editarSchema = z.object({
  conta: CONTA,
  rotulo: z.string({ error: 'Informe o nome.' }).max(40, { error: 'Nome muito longo.' }),
  modelos: z.array(z.string().max(64)).max(20),
  modeloPadrao: z.string({ error: 'Escolha o modelo padrão.' }).max(64),
})

export async function editarContaAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = editarSchema.safeParse({
    conta: form.get('conta'),
    rotulo: form.get('rotulo'),
    modelos: form.getAll('modelos'),
    modeloPadrao: form.get('modeloPadrao') ?? '',
  })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  const { conta, ...entrada } = parse.data
  try {
    const r = await editarConta(sessao.sujeito, conta, entrada)
    revalidatePath('/fabrica/cotas')
    revalidatePath('/fabrica/operacao')
    return { sucesso: `${r.rotulo} salva.` }
  } catch (erro) {
    return erroDaConta(erro, 'Erro inesperado ao editar conta.')
  }
}

export async function moverContaAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = z
    .object({ conta: CONTA, direcao: z.enum(['acima', 'abaixo'], { error: 'Dados inválidos.' }) })
    .safeParse({ conta: form.get('conta'), direcao: form.get('direcao') })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    await moverConta(sessao.sujeito, parse.data.conta, parse.data.direcao)
    revalidatePath('/fabrica/cotas')
    revalidatePath('/fabrica/operacao')
    return {}
  } catch (erro) {
    return erroDaConta(erro, 'Erro inesperado ao mover conta.')
  }
}

const adicionarSchema = z.object({
  rotulo: z
    .string({ error: 'Informe o nome da chave.' })
    .trim()
    .min(1, { error: 'Informe o nome da chave.' })
    .max(40, { error: 'O nome da chave precisa ter de 1 a 40 caracteres.' }),
  chaveApi: z.string({ error: 'Informe a chave.' }).min(1, { error: 'Informe a chave.' }).max(500, {
    error: 'Chave da Anthropic inválida.',
  }),
})

/** Cadastra uma chave de API numa vaga livre. O estado devolvido nunca traz a chave recebida. */
export async function adicionarChaveAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = adicionarSchema.safeParse({
    rotulo: form.get('rotulo'),
    chaveApi: form.get('chaveApi'),
  })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await adicionarChaveDaApi(sessao.sujeito, {
      rotulo: parse.data.rotulo,
      chave: parse.data.chaveApi,
    })
    revalidatePath('/fabrica/cotas')
    revalidatePath('/fabrica/operacao')
    return { sucesso: `${r.rotulo} adicionada.` }
  } catch (erro) {
    return erroDaConta(erro, 'Erro inesperado ao adicionar a chave de API.')
  }
}

export async function removerContaAction(
  _estado: EstadoDaConta,
  form: FormData,
): Promise<EstadoDaConta> {
  const recusa = recusaEmConsulta()
  if (recusa) return recusa
  exigirModulo('fabrica-operacao')
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const parse = z.object({ conta: CONTA }).safeParse({ conta: form.get('conta') })
  if (!parse.success) return { erro: parse.error.issues[0]?.message ?? 'Dados inválidos.' }
  try {
    const r = await removerContaDaApi(sessao.sujeito, parse.data.conta)
    revalidatePath('/fabrica/cotas')
    revalidatePath('/fabrica/operacao')
    return { sucesso: `${r.rotulo} removida.` }
  } catch (erro) {
    return erroDaConta(erro, 'Erro inesperado ao remover a conta.')
  }
}
