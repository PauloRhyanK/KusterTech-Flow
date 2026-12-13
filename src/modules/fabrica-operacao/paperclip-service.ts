import { createHmac, timingSafeEqual } from 'node:crypto'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { moduloAtivo } from '@/lib/modulos'
import { clientePaperclip, configurarPaperclip, entradaPaperclip } from './paperclip'

type Situacao = Awaited<ReturnType<ReturnType<typeof clientePaperclip>['ler']>>
export type ExecucaoPaperclip = {
  podeEnviar: boolean
  erro?: string
  situacao?: Situacao
}

const NAO_CONFIGURADO = 'A conexão com Paperclip está desativada.'
const CONTEXTO_INVALIDO = 'O contexto original da demanda Paperclip está indisponível.'

export async function conferirVinculoDoExecutor(
  demandaId: string,
  tarefaId: string,
  autorizacao: string | null,
): Promise<200 | 401 | 404 | 409> {
  const config = configurarPaperclip()
  if (!config || !autorizacao || !/^Bearer [a-f0-9]{64}$/.test(autorizacao)) return 401
  const assinatura = createHmac('sha256', config.chavePacote)
    .update(`vinculo:${demandaId}:${tarefaId}`)
    .digest()
  if (!timingSafeEqual(assinatura, Buffer.from(autorizacao.slice(7), 'hex'))) return 401
  const demanda = await db.demanda.findUnique({
    where: { id: demandaId, motor: 'paperclip' },
    select: {
      paperclipTarefaId: true,
      encerrada: true,
      projeto: { select: { arquivadoEm: true } },
    },
  })
  if (!demanda || demanda.encerrada || demanda.projeto.arquivadoEm) return 404
  if (demanda.paperclipTarefaId === null) return 409
  return demanda.paperclipTarefaId === tarefaId ? 200 : 404
}

export async function encaminharAoPaperclip(sujeito: Sujeito, demandaId: string): Promise<void> {
  exigirPermissao(sujeito, 'configuracoes.gerenciar')
  const config = configurarPaperclip()
  if (!moduloAtivo('fabrica-operacao') || !config) throw new ErroDeDominio(NAO_CONFIGURADO)
  const pc = clientePaperclip(config)
  const demanda = await db.demanda.findUnique({
    where: { id: demandaId, motor: 'paperclip' },
    select: {
      paperclipEntrada: true,
      paperclipTarefaId: true,
      encerrada: true,
      projeto: { select: { arquivadoEm: true } },
    },
  })
  if (!demanda || demanda.encerrada || demanda.projeto.arquivadoEm) {
    throw new ErroDeDominio('A demanda não está disponível para encaminhar ao Paperclip.')
  }
  const entrada = entradaPaperclip.safeParse(demanda.paperclipEntrada)
  if (!entrada.success) throw new ErroDeDominio(CONTEXTO_INVALIDO)
  const tarefaId = demanda.paperclipTarefaId ?? (await pc.enviar(demandaId, entrada.data))
  const salvo = await db.demanda.updateMany({
    where: {
      id: demandaId,
      motor: 'paperclip',
      encerrada: null,
      projeto: { arquivadoEm: null },
      OR: [{ paperclipTarefaId: null }, { paperclipTarefaId: tarefaId }],
    },
    data: { paperclipTarefaId: tarefaId },
  })
  if (!salvo.count) throw new ErroDeDominio('A demanda mudou durante o encaminhamento.')
  // O consumidor só reserva a tarefa depois que o vínculo existe no Flow.
  await pc.habilitar(entrada.data, tarefaId)
}

export async function obterExecucaoPaperclip(
  sujeito: Sujeito,
  demandaId: string,
): Promise<ExecucaoPaperclip | null> {
  exigirPermissao(sujeito, 'desenvolvimento.ler')
  const demanda = await db.demanda.findUnique({
    where: { id: demandaId, motor: 'paperclip' },
    select: {
      paperclipEntrada: true,
      paperclipTarefaId: true,
      encerrada: true,
      projeto: { select: { arquivadoEm: true } },
    },
  })
  if (!demanda) return null
  const config = configurarPaperclip()
  if (!config) return { podeEnviar: false, erro: NAO_CONFIGURADO }
  const entrada = entradaPaperclip.safeParse(demanda.paperclipEntrada)
  if (!entrada.success) return { podeEnviar: false, erro: CONTEXTO_INVALIDO }
  if (!demanda.paperclipTarefaId)
    return { podeEnviar: !demanda.encerrada && !demanda.projeto.arquivadoEm }
  try {
    const situacao = await clientePaperclip(config).ler(
      demandaId,
      entrada.data,
      demanda.paperclipTarefaId,
    )
    return {
      podeEnviar:
        !situacao.habilitada &&
        situacao.status === 'todo' &&
        !demanda.encerrada &&
        !demanda.projeto.arquivadoEm,
      situacao,
    }
  } catch (erro) {
    if (!(erro instanceof ErroDeDominio)) throw erro
    return { podeEnviar: false, erro: erro.message }
  }
}
