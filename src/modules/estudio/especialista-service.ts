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
  modeloDoCritico,
  PAPEIS_DO_CHIP,
  type Papel,
} from './especialistas'
import { modosDasFerramentas } from './ferramentas'
import { lerEscopo, podeVerIdeia } from './model'
import { pedirRevisaoDoCritico } from './plano-mestre-service'
import { TRAVA_DA_IDEIA } from './service'
import { planoMestreDaIdeia } from './plano-mestre-leitura'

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
  if (e.papel !== 'auditoria' && !(PAPEIS_DO_CHIP as readonly string[]).includes(e.papel)) {
    throw new ErroDeDominio('Escolha um especialista.')
  }
  const pergunta = e.pergunta.trim()
  if (pergunta.length > MAX_PERGUNTA_AO_ESPECIALISTA) {
    throw new ErroDeDominio('A pergunta passou do limite.')
  }
  const r = await criarPedido(
    s,
    ideiaId,
    { papel: e.papel, modelo: () => e.modelo, pergunta },
    agora,
  )
  // só o crítico olha o plano mestre; os papéis do chip sempre entram na fila
  if (r.destino !== 'conversa') throw new ErroDeDominio('Escolha um especialista.')
  return { pedidoId: r.pedidoId }
}

/** Estados em que o plano mestre ainda está na mesa (não aprovado, cancelado ou virado uma demanda só). */
const PLANO_NA_MESA = ['consolidando', 'em_critica', 'espera_o_dono', 'pronto']

/**
 * O pedido na fila da ideia, revalidado sob a trava da ideia (ideia vista, em conversa, modelo com conta ligada,
 * fila com vaga). `modelo` recebe o parceiro da ideia lido sob a trava (o crítico usa o outro modelo dele).
 * Crítico: a linha do plano mestre é presa e relida depois da linha da ideia (ordem das travas); com plano na
 * mesa, o crítico é o do plano (`destino: 'critica'`) e nada entra na fila.
 */
async function criarPedido(
  s: Sujeito,
  ideiaId: string,
  e: { papel: Papel; modelo: (parceiro: string) => string; pergunta: string },
  agora: Date,
): Promise<
  { destino: 'conversa'; pedidoId: string } | { destino: 'critica'; pedirRevisao: boolean }
> {
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  return db.$transaction(async (tx) => {
    // ideia → linha da ideia (a ordem de quem escreve na conversa)
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    await tx.$executeRaw`SELECT 1 FROM "Ideia" WHERE "id" = ${ideiaId} FOR NO KEY UPDATE`
    const ideia = await tx.ideia.findUnique({
      where: { id: ideiaId },
      select: {
        estado: true,
        clienteId: true,
        projetoId: true,
        ferramentas: true,
        escopo: true,
        parceiro: true,
      },
    })
    if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio(NAO_ENCONTRADA)
    exigirConversa(ideia.estado)
    if (e.papel === 'auditoria') await exigirAuditoria(tx, ideia)
    if (e.papel === 'critico') {
      // ideia → linha da ideia → linha do plano mestre: o plano que nasceu enquanto o pedido esperava a trava vale
      await tx.$executeRaw`SELECT 1 FROM "PlanoMestre" WHERE "ideiaId" = ${ideiaId} FOR UPDATE`
      const plano = await planoMestreDaIdeia(tx, ideiaId, {
        select: {
          estado: true,
          revisoes: {
            orderBy: { numero: 'desc' },
            take: 1,
            select: { estado: true, critica: true },
          },
        },
      })
      if (plano && PLANO_NA_MESA.includes(plano.estado)) {
        const ultima = plano.revisoes[0]
        return {
          destino: 'critica' as const,
          pedirRevisao:
            plano.estado === 'espera_o_dono' &&
            ultima?.estado === 'validada' &&
            ultima.critica === null,
        }
      }
      // clique duplo no "Pedir crítica": o pedido do crítico que já está na fila vale
      const aberto = await tx.pedidoDeEspecialista.findFirst({
        where: { ideiaId, papel: 'critico', estado: { in: ['aberto', 'em_curso'] } },
        select: { id: true },
      })
      if (aberto) return { destino: 'conversa' as const, pedidoId: aberto.id }
    }
    const modelo = e.modelo(ideia.parceiro)
    // o modelo do especialista precisa de uma conta de assinatura (a chave só entra pela fila)
    const assinaturas = (await contasLigadas(tx)).filter((c) => c.tipo !== 'api')
    if (lerModeloDoEspecialista(modelo, assinaturas) === null) {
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
        pergunta: e.pergunta,
        modelo,
        pedidoPor: 'dono',
        criadoPorId: s.usuarioId,
        criadoEm: agora,
      },
      select: { id: true },
    })
    await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    return { destino: 'conversa' as const, pedidoId: pedido.id }
  })
}

/**
 * "Pedir crítica" na conversa (decisão 8). Com o plano mestre na mesa, o crítico é o do plano: a tela 7
 * (e, se a última versão válida ainda não foi criticada e o plano esperava o dono, ela volta à vez do crítico).
 * Sem plano mestre, o crítico da conversa revisa o painel e as telas com o outro modelo do parceiro; cada
 * bloqueador dele vira pendência que bloqueia (`aplicarDoEspecialista`).
 */
export async function pedirCritica(
  s: Sujeito,
  ideiaId: string,
  agora: Date = new Date(),
): Promise<{ destino: 'critica' } | { destino: 'conversa'; pedidoId: string }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const r = await criarPedido(
    s,
    ideiaId,
    { papel: 'critico', modelo: modeloDoCritico, pergunta: '' },
    agora,
  )
  if (r.destino === 'conversa') return r
  if (r.pedirRevisao) {
    try {
      // revalida tudo sob as travas; idempotente
      await pedirRevisaoDoCritico(s, ideiaId, agora)
    } catch (erro) {
      // o estado mudou no meio: a tela 7 mostra o que vale agora
      if (!(erro instanceof ErroDeDominio)) throw erro
    }
  }
  return { destino: 'critica' }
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
