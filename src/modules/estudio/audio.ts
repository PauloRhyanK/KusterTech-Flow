/**
 * Áudio e documento da ideia (E4c): o arquivo vira uma fonte do conhecimento (K2) presa à ideia
 * (`FonteDeConhecimento.ideiaId`), um material do painel e, do compositor, uma mensagem do dono. A fonte de ideia
 * só aparece para a própria ideia: fica fora da busca, das listas e do pacote das demandas, e nunca é extraída.
 * Áudio de até 3 minutos e 3 MiB é transcrito na hora pelo worker (`transcrever_curto`); o resto segue a janela.
 */
import { exigirPermissao, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { ErroDeDominio } from '@/lib/erros'
import { log } from '@/lib/log'
import { TAMANHO_DO_CURTO } from '@/modules/conhecimento/extracao'
import { adicionarFonte, MIMES_DA_FONTE, removerFonte } from '@/modules/conhecimento/fontes'
import { escopoDoLeitor } from '@/modules/conhecimento/leitor'
import { resumirErroParaLog } from '@/modules/github/model'
import { confereAssinatura, espiar } from './assinatura'
import { DURACAO_DO_AUDIO_CURTO_S, podeVerIdeia } from './model'
import { TRAVA_DA_IDEIA } from './service'

export const LIMITE_DO_AUDIO_CURTO = TAMANHO_DO_CURTO
export const CONSENTIMENTO_DO_ESTUDIO = 'Gravado pelo dono no Estúdio'
export const SEM_CONSENTIMENTO = 'Diga quem autorizou a gravação.'
export const IMAGEM_RECUSADA =
  'Imagens ainda não entram no Estúdio. Descreva a imagem ou anexe um PDF.'
const MAX_DURACAO_S = 24 * 3600
export const CONTEUDO_DIFERENTE = 'O conteúdo do arquivo não bate com o tipo dele.'
/** O que o MediaRecorder dos navegadores grava (Chrome/Firefox: webm/ogg; Safari: mp4). */
const MIMES_DA_GRAVACAO = ['audio/webm', 'audio/ogg', 'audio/mp4']

export interface AnexoDaIdeia {
  mime: string
  stream: ReadableStream<Uint8Array>
  nome: string
  /** A gravação no navegador declara; arquivo pode não ter (então segue a janela noturna). */
  duracaoSeg: number | null
  /** true: consentimento automático "Gravado pelo dono no Estúdio". */
  gravadoNoEstudio: boolean
  /** Obrigatório para áudio e vídeo enviados como arquivo. */
  consentimento: string | null
  /** true: vira mensagem do dono (compositor); false: só material. */
  comoMensagem: boolean
}

function estadoQueAceita(estado: string): void {
  if (estado === 'consolidada') throw new ErroDeDominio('Esta ideia já virou demanda.')
  if (estado === 'arquivada') throw new ErroDeDominio('Esta ideia está arquivada.')
}

export async function anexarNaIdeia(
  s: Sujeito,
  ideiaId: string,
  e: AnexoDaIdeia,
  agora: Date = new Date(),
): Promise<{ materialId: string; mensagemId: string | null }> {
  exigirPermissao(s, 'configuracoes.gerenciar')
  const mime = e.mime.split(';')[0]!.trim().toLowerCase()
  if (mime.startsWith('image/')) throw new ErroDeDominio(IMAGEM_RECUSADA)
  const genero = MIMES_DA_FONTE[mime]
  if (genero === undefined) throw new ErroDeDominio('Esse tipo de arquivo não é aceito.')
  const nome = e.nome.trim().slice(0, 200)
  if (nome === '') throw new ErroDeDominio('O arquivo precisa de um nome.')
  const gravacao = genero === 'audio' || genero === 'video'
  // "gravado no Estúdio" só vale para o que o gravador produz: áudio do navegador de até 3 min
  const doGravador =
    e.gravadoNoEstudio &&
    MIMES_DA_GRAVACAO.includes(mime) &&
    e.duracaoSeg !== null &&
    e.duracaoSeg >= 0 &&
    e.duracaoSeg <= DURACAO_DO_AUDIO_CURTO_S
  const consentimento = gravacao
    ? doGravador
      ? CONSENTIMENTO_DO_ESTUDIO
      : e.consentimento?.trim().slice(0, 200) || null
    : null
  if (gravacao && consentimento === null) throw new ErroDeDominio(SEM_CONSENTIMENTO)
  const duracaoSeg =
    gravacao && e.duracaoSeg !== null && Number.isFinite(e.duracaoSeg) && e.duracaoSeg >= 0
      ? Math.min(Math.ceil(e.duracaoSeg), MAX_DURACAO_S)
      : null

  const leitor = await escopoDoLeitor(s, 'desenvolvimento.ler')
  const ideia = await db.ideia.findUnique({
    where: { id: ideiaId },
    select: { estado: true, clienteId: true, projetoId: true },
  })
  if (!ideia || !podeVerIdeia(ideia, leitor)) throw new ErroDeDominio('Ideia não encontrada.')
  estadoQueAceita(ideia.estado)

  // o tipo vem do navegador: os primeiros bytes têm de bater com ele
  const espiado = await espiar(e.stream)
  if (!confereAssinatura(mime, espiado.inicio)) {
    await espiado.stream.cancel().catch(() => undefined)
    throw new ErroDeDominio(CONTEUDO_DIFERENTE)
  }

  // a fonte leva o cliente e o projeto da ideia (permissão e remoção seguem o escopo dela)
  const fonte = await adicionarFonte(
    s,
    {
      titulo: nome,
      tipo: genero === 'texto' ? 'documento' : genero,
      clienteId: ideia.clienteId,
      projetoId: ideia.projetoId,
      ideiaId,
      duracaoSeg,
      classificacao: 'interna',
      consentimento,
      arquivo: { nome, mime, stream: espiado.stream },
    },
    agora,
  )

  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw(TRAVA_DA_IDEIA(ideiaId))
      const atual = await tx.ideia.findUniqueOrThrow({
        where: { id: ideiaId },
        select: { estado: true },
      })
      estadoQueAceita(atual.estado)
      const material =
        (fonte.nova
          ? null
          : await tx.materialDaIdeia.findFirst({
              where: { ideiaId, fonteId: fonte.fonteId },
              select: { id: true },
            })) ??
        (await tx.materialDaIdeia.create({
          data: {
            ideiaId,
            tipo: gravacao ? 'audio' : 'documento',
            titulo: nome,
            fonteId: fonte.fonteId,
            criadoEm: agora,
          },
          select: { id: true },
        }))
      let mensagemId: string | null = null
      if (e.comoMensagem) {
        // áudio: texto vazio até a transcrição chegar; documento: um aviso (o conteúdo fica no material)
        const m = await tx.mensagemDaIdeia.create({
          data: {
            ideiaId,
            autor: 'dono',
            texto: gravacao ? '' : `Anexei "${nome}".`,
            fonteId: gravacao ? fonte.fonteId : null,
            usuarioId: s.usuarioId,
            criadaEm: agora,
          },
          select: { id: true },
        })
        mensagemId = m.id
      }
      await tx.ideia.update({ where: { id: ideiaId }, data: { atualizadaEm: agora } })
      return { materialId: material.id, mensagemId }
    })
  } catch (erro) {
    // a fonte que acabou de entrar não fica solta
    if (fonte.nova) {
      await removerFonte(s, fonte.fonteId, 'anexo da ideia não concluído', agora).catch((x) =>
        log.error({ erro: resumirErroParaLog(x) }, 'fonte do anexo da ideia não saiu'),
      )
    }
    throw erro
  }
}
