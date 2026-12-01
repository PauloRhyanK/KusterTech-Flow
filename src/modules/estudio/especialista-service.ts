/**
 * O dono chama e cancela especialistas na conversa (E12). Escrita: `configuracoes.gerenciar`, ideia que o dono vê
 * (`podeVerIdeia`) e em conversa, revalidada sob a trava da ideia; o modelo é conferido contra as contas ligadas
 * (sem conta, recusa: nunca troca de modelo).
 */
import type { Prisma } from '@prisma/client'
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { contasLigadas } from '@/modules/fabrica-operacao/contas-do-banco'
import {
  lerModeloDoEspecialista,
  MAX_PEDIDOS_ABERTOS_POR_IDEIA,
  PAPEIS_DO_CHIP,
  type Papel,
} from './especialistas'
import { modosDasFerramentas } from './ferramentas'
import { lerEscopo, podeVerIdeia } from './model'
import { TRAVA_DA_IDEIA } from './service'

export const MAX_PERGUNTA_AO_ESPECIALISTA = 500

const NAO_ENCONTRADA = 'Ideia não encontrada.'

function exigirConversa(estado: string): void {
  if (estado === 'rascunho') {
    throw new ErroDeDominio('Comece a conversa em "Como vamos trabalhar".')
  }
  if (estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
  if (estado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
}

/**
 * Pede um especialista do chip (o crítico entra pelo chip "Pedir crítica", na Task 15). A auditoria de segurança
 * (E17) só com a ferramenta ligada em "Como vamos trabalhar" e o projeto da ideia, com repositório, no escopo: ela
 * lê a cópia só leitura desse repositório. Vai para a fila da ideia: o turno sai depois do `desenhar` e antes do
 * `conversar`.
 */
export async function pedirEspecialista(
  s: Sujeito,
  ideiaId: string,
  e: { papel: Papel; modelo: string; pergunta: string },
  agora: Date = new Date(),
): Promise<{ pedidoId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const auditoria = e.papel === 'auditoria'
  if (!auditoria && !(PAPEIS_DO_CHIP as readonly string[]).includes(e.papel)) {
    throw new ErroDeDominio('Escolha um especialista.')
  }
  const pergunta = e.pergunta.trim()
  if (pergunta.length > MAX_PERGUNTA_AO_ESPECIALISTA) {
    throw new ErroDeDominio('A pergunta passou do limite.')
  }
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return db.$transaction(async (tx) => {
    // ideia → linha da ideia (a ordem de quem escreve na conversa)
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
    const ideia = await tx.ideia.findUnique({
      where: { id: ideiaId },
      select: { estado: true, clienteId: true, projetoId: true, ferramentas: true, escopo: true },
    })
    if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio(NAO_ENCONTRADA)
    exigirConversa(ideia.estado)
    if (auditoria) await exigirAuditoria(tx, ideia)
    if (lerModeloDoEspecialista(e.modelo, await contasLigadas(tx)) === null) {
      throw new ErroDeDominio('Esse modelo não está disponível.')
    }
    const abertos = await tx.pedidoDeEspecialista.count({
      where: { ideiaId, estado: { in: ['aberto', 'em_curso'] } },
    })
    if (abertos >= MAX_PEDIDOS_ABERTOS_POR_IDEIA) {
      throw new ErroDeDominio('Espere os especialistas que já estão pensando.')
    }
    const pedido = await tx.pedidoDeEspecialista.create({
      data: {
        ideiaId,
        papel: e.papel,
        pergunta,
        modelo: e.modelo,
        pedidoPor: 'dono',
        criadoPorId: s.usuarioId,
        criadoEm: agora,
      },
      select: { id: true },
    })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    return { pedidoId: pedido.id }
  })
}

/**
 * A auditoria pode rodar nesta ideia: a ferramenta não está em `nao` e o projeto da ideia, com repositório ativo,
 * está no escopo. Vale no pedido (aqui) e de novo na reserva do turno (`turno.ts`), sob a trava da ideia.
 */
export async function auditoriaPossivel(
  tx: Prisma.TransactionClient,
  ideia: { projetoId: string | null; ferramentas: unknown; escopo: unknown },
): Promise<'ok' | 'desligada' | 'sem_repositorio'> {
  if (modosDasFerramentas(ideia.ferramentas).auditoria_seguranca === 'nao') return 'desligada'
  const projetoId = ideia.projetoId
  const repositorio =
    projetoId !== null && lerEscopo(ideia.escopo).projetos.includes(projetoId)
      ? await tx.repositorioGitHub.findFirst({
          where: { projetoId, removidoDaInstalacaoEm: null, arquivadoNoGitHub: false },
          select: { id: true },
        })
      : null
  return repositorio === null ? 'sem_repositorio' : 'ok'
}

async function exigirAuditoria(
  tx: Prisma.TransactionClient,
  ideia: { projetoId: string | null; ferramentas: unknown; escopo: unknown },
): Promise<void> {
  const r = await auditoriaPossivel(tx, ideia)
  if (r === 'desligada') {
    throw new ErroDeDominio('Ligue a auditoria de segurança em "Como vamos trabalhar".')
  }
  if (r === 'sem_repositorio') {
    throw new ErroDeDominio('A auditoria precisa de um projeto com repositório no escopo.')
  }
}

/** Cancela um pedido que ainda está na fila; o que já começou a responder segue. */
export async function cancelarPedidoDeEspecialista(
  s: Sujeito,
  pedidoId: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const antes = await db.pedidoDeEspecialista.findUnique({
    where: { id: pedidoId },
    select: { ideiaId: true },
  })
  if (!antes) throw new ErroDeDominio('Pedido não encontrado.')
  await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(antes.ideiaId))
    await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${antes.ideiaId} FOR NO KEY UPDATE`
    const ideia = await tx.ideia.findUnique({
      where: { id: antes.ideiaId },
      select: { clienteId: true, projetoId: true },
    })
    if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Pedido não encontrado.')
    const { count } = await tx.pedidoDeEspecialista.updateMany({
      where: { id: pedidoId, estado: 'aberto' },
      data: { estado: 'cancelado' },
    })
    if (count === 0) throw new ErroDeDominio('O especialista já começou a responder.')
    await tx.ideia.update({ where: { id: antes.ideiaId }, data: { atualizadaEm: agora } })
  })
}
