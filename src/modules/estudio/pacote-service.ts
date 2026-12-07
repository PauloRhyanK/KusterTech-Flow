/**
 * Pacote de especificação da ideia (Estúdio): um zip ou vários arquivos viram um `PacoteDaIdeia` e uma fonte do
 * conhecimento por arquivo (texto fragmentado na hora; PDF segue o caminho do PDF avulso, o K2). A conversa
 * recebe uma única mensagem do dono. O conteúdo do pacote é dado, nunca instrução.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { adicionarFonte, removerFonte } from '@/modules/conhecimento/fontes'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { resumirErroParaLog } from '@/modules/github/model'
import type { ArquivoDoPacote, LeituraDoPacote, NaoEntrou } from './pacote'
import { podeVerIdeia } from './model'
import { TRAVA_DA_IDEIA } from './service'

export interface EntradaDoPacote {
  titulo: string
  leitura: LeituraDoPacote & { ok: true }
  /**
   * Zip: o envio de mesmo nome é a versão nova e substitui o anterior. Arquivos soltos (título genérico
   * "N arquivos") nunca substituem; quem diz é a origem do envio, não o nome.
   */
  substitui?: boolean
}

function estadoQueAceita(estado: string): void {
  if (estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
  if (estado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
}

const textoDoAviso = (titulo: string, n: number, substitui: boolean) =>
  `Anexei o pacote ${titulo} (${n} ${n === 1 ? 'arquivo' : 'arquivos'})${substitui ? ', no lugar do anterior com o mesmo nome' : ''}.`

/** O fluxo de texto/PDF das fontes só conhece o que o `MIMES_DA_FONTE` lista; CSV é lido como texto simples. */
const mimeDaFonte = (a: ArquivoDoPacote) => (a.mime === 'text/csv' ? 'text/plain' : a.mime)

/**
 * A rota confere antes de ler o corpo (I3): quem não administra o Flow (403) ou não vê a ideia (404) não faz o
 * servidor descompactar nada. `anexarPacote` confere tudo de novo.
 */
export async function ideiaAceitaPacoteDe(s: Sujeito, ideiaId: string): Promise<boolean> {
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { clienteId: true, projetoId: true },
  })
  return ideia !== null && podeVerIdeia(ideia, leitor)
}

export async function anexarPacote(
  s: Sujeito,
  ideiaId: string,
  entrada: EntradaDoPacote,
  agora: Date = new Date(),
): Promise<{ pacoteId: string; fontes: number; naoEntraram: NaoEntrou[] }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const titulo = entrada.titulo.trim().slice(0, 200)
  if (titulo === '') throw new ErroDeDominio('O pacote precisa de um nome.')
  const { arquivos, naoEntraram } = entrada.leitura
  if (arquivos.length === 0) throw new ErroDeDominio('Nenhum arquivo do pacote pôde entrar.')

  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { estado: true, clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  estadoQueAceita(ideia.estado)

  // 1. o pacote existe antes das fontes (elas apontam para ele); sob a trava, com o estado conferido de novo
  const pacote = await db.$transaction(async (tx) => {
    await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
    const atual = await tx.ideia.findUniqueOrThrow({
      where: { id: ideiaId },
      select: { estado: true },
    })
    estadoQueAceita(atual.estado)
    return tx.pacoteDaIdeia.create({
      data: {
        ideiaId,
        titulo,
        criadoPorId: s.usuarioId,
        criadoEm: agora,
        naoEntraram: naoEntraram.map((n) => ({ caminho: n.caminho, motivo: n.motivo })),
        origem: entrada.substitui ? 'zip' : 'arquivos',
      },
      select: { id: true },
    })
  })

  // 2. uma fonte por arquivo, pelo mesmo caminho do anexo avulso (fragmentos do texto; PDF espera o K2)
  try {
    for (const a of arquivos) {
      const mime = mimeDaFonte(a)
      await adicionarFonte(
        s,
        {
          titulo: a.caminho.slice(0, 200),
          tipo: mime === 'application/pdf' ? 'pdf' : 'documento',
          clienteId: ideia.clienteId,
          projetoId: ideia.projetoId,
          ideiaId,
          pacoteId: pacote.id,
          caminho: a.caminho,
          classificacao: 'interna',
          arquivo: { nome: a.caminho, mime, stream: new Blob([a.bytes as BlobPart]).stream() },
        },
        agora,
      )
    }
    // 3. a mensagem única do dono; a ideia só aceita se ainda estiver aberta. Sob a mesma trava, o zip enviado de
    // novo com o mesmo nome substitui os anteriores já concluídos (os que têm a mensagem): entre dois envios
    // simultâneos, o último a concluir fica, e um pacote ainda gravando fontes nunca é tirado no meio.
    await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      const atual = await tx.ideia.findUniqueOrThrow({
        where: { id: ideiaId },
        select: { estado: true },
      })
      estadoQueAceita(atual.estado)
      const anteriores = !entrada.substitui
        ? []
        : await tx.pacoteDaIdeia.findMany({
            where: {
              ideiaId,
              titulo,
              origem: 'zip',
              estado: 'ativo',
              id: { not: pacote.id },
              mensagens: { some: {} },
            },
            select: { id: true },
          })
      if (anteriores.length > 0) {
        await tx.pacoteDaIdeia.updateMany({
          where: { id: { in: anteriores.map((a) => a.id) } },
          data: { estado: 'removido' },
        })
      }
      await tx.mensagemDaIdeia.create({
        data: {
          ideiaId,
          autor: 'dono',
          texto: textoDoAviso(titulo, arquivos.length, anteriores.length > 0),
          pacoteId: pacote.id,
          usuarioId: s.usuarioId,
          criadaEm: agora,
        },
      })
      await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
    })
  } catch (erro) {
    // o pacote que não fechou não fica pela metade
    await removerPacote(s, pacote.id, agora).catch((x) =>
      log.error({ erro: resumirErroParaLog(x) }, 'pacote da ideia não concluído não saiu'),
    )
    throw erro
  }
  // os pacotes substituídos já saíram (estado `removido`, ninguém os lê); as fontes deles saem agora. Uma falha
  // aqui não desfaz o envio que já valeu: o próximo envio desta ideia tenta de novo (os removidos com fonte ativa)
  if (entrada.substitui) {
    const pendentes = await db.pacoteDaIdeia.findMany({
      where: { ideiaId, estado: 'removido', fontes: { some: { estado: { not: 'removida' } } } },
      select: { id: true },
    })
    for (const a of pendentes) {
      await removerPacote(s, a.id, agora).catch((x) =>
        log.error({ erro: resumirErroParaLog(x) }, 'fontes do pacote substituído não saíram'),
      )
    }
  }
  return { pacoteId: pacote.id, fontes: arquivos.length, naoEntraram }
}

/** As fontes do pacote saem (estado `removida`) e o pacote vira `removido`. */
export async function removerPacote(
  s: Sujeito,
  pacoteId: string,
  agora: Date = new Date(),
): Promise<void> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const pacote = await db.pacoteDaIdeia.findUnique({
    where: { id: pacoteId },
    select: { ideia: { select: { clienteId: true, projetoId: true } } },
  })
  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  if (!pacote || !podeVerIdeia(pacote.ideia, leitor))
    throw new ErroDeDominio('Pacote não encontrado.')
  const fontes = await db.fonteDeConhecimento.findMany({
    where: { pacoteId, estado: { not: 'removida' } },
    select: { id: true },
  })
  for (const f of fontes) await removerFonte(s, f.id, 'pacote da ideia removido', agora)
  await db.pacoteDaIdeia.update({ where: { id: pacoteId }, data: { estado: 'removido' } })
}
