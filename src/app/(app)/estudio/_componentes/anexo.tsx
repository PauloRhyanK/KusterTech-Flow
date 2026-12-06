'use client'

import { X } from 'lucide-react'
import { minutos } from '@/lib/ui/gravador-de-audio'
import type { NaoEntrou } from '@/modules/estudio/pacote'

/** O que espera para ir à ideia: uma gravação do Estúdio ou um arquivo escolhido. */
export type Anexo =
  | { tipo: 'gravacao'; blob: Blob; mime: string; duracaoSeg: number }
  | { tipo: 'arquivo'; arquivo: File; mime: string; duracaoSeg: number | null }
  /** Um `.zip` ou vários arquivos num só envio: viram um pacote da ideia. */
  | { tipo: 'pacote'; arquivos: File[] }

/** O anexo que vai pela rota de arquivo único (áudio, vídeo, PDF ou texto). */
export type AnexoUnico = Exclude<Anexo, { tipo: 'pacote' }>

export const IMAGEM_RECUSADA =
  'Imagens ainda não entram no Estúdio. Descreva a imagem ou anexe um PDF.'
export const ACEITOS =
  'audio/*,video/mp4,video/webm,video/quicktime,application/pdf,text/plain,text/markdown,text/csv,application/zip,.md,.txt,.csv,.zip'

const POR_EXTENSAO: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
}

/** O tipo do arquivo; sem tipo no navegador (comum em .md), pela extensão. */
export function mimeDoArquivo(f: File): string {
  if (f.type) return f.type
  return POR_EXTENSAO[f.name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'
}

/** Um `.zip` ou 2+ arquivos formam um pacote; um só arquivo segue a rota de arquivo único. */
export const vaiParaPacote = (arquivos: readonly File[]): boolean =>
  arquivos.length > 1 || /\.(zip|csv)$/i.test(arquivos[0]?.name ?? '')

export const ehGravacao = (mime: string) => mime.startsWith('audio/') || mime.startsWith('video/')

const ESPERA_DA_DURACAO_MS = 1500

/** Duração de um arquivo de áudio lida pelo navegador (null quando ele não sabe). */
export function lerDuracao(f: File): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof URL.createObjectURL !== 'function') return resolve(null)
    const url = URL.createObjectURL(f)
    const a = document.createElement('audio')
    let feito = false
    const fim = (v: number | null) => {
      if (feito) return
      feito = true
      URL.revokeObjectURL(url)
      resolve(v)
    }
    // o navegador que não lê o formato não avisa: sem duração, o áudio segue a janela noturna
    setTimeout(() => fim(null), ESPERA_DA_DURACAO_MS)
    a.preload = 'metadata'
    a.onloadedmetadata = () => fim(Number.isFinite(a.duration) ? Math.ceil(a.duration) : null)
    a.onerror = () => fim(null)
    a.src = url
  })
}

const DIA_E_HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

export const nomeDaGravacao = (agora: Date) =>
  `Gravação de ${DIA_E_HORA.format(agora).replace(',', '')}`

/** Envia o anexo para a ideia (em streaming); devolve a mensagem de erro, ou null. */
export async function enviarAnexo(
  ideiaId: string,
  anexo: AnexoUnico,
  consentimento: string,
  agora: Date = new Date(),
): Promise<string | null> {
  const gravadoNoEstudio = anexo.tipo === 'gravacao'
  const meta = {
    nome: anexo.tipo === 'gravacao' ? nomeDaGravacao(agora) : anexo.arquivo.name.slice(0, 200),
    duracaoSeg: anexo.duracaoSeg,
    gravadoNoEstudio,
    consentimento: gravadoNoEstudio ? null : consentimento.trim() || null,
    comoMensagem: true,
  }
  try {
    const r = await fetch(`/api/estudio/ideias/${ideiaId}/audio`, {
      method: 'POST',
      headers: {
        'content-type': anexo.mime,
        'x-material': encodeURIComponent(JSON.stringify(meta)),
      },
      body: anexo.tipo === 'gravacao' ? anexo.blob : anexo.arquivo,
    })
    if (r.ok) return null
    const corpo = (await r.json().catch(() => null)) as { erro?: string } | null
    return corpo?.erro ?? 'Não foi possível enviar o arquivo. Tente de novo.'
  } catch {
    return 'Não foi possível enviar o arquivo. Tente de novo.'
  }
}

const MOTIVO_DO_QUE_NAO_ENTROU: Record<NaoEntrou['motivo'], string> = {
  tipo_nao_aceito: 'tipo não aceito',
  caminho_invalido: 'caminho inválido',
  grande_demais: 'grande demais',
}

const MENSAGEM_DA_RECUSA: Record<string, string> = {
  arquivos_demais: 'O pacote tem arquivos demais (o limite é 200).',
  grande_demais: 'O pacote é grande demais (o limite é 50 MB).',
  zip_invalido: 'Não consegui abrir esse zip.',
  vazio: 'Nenhum arquivo do pacote pôde entrar.',
}
const FALHA_DO_ENVIO = 'Não foi possível enviar o arquivo. Tente de novo.'

/** Envia um zip ou vários arquivos como pacote; devolve a mensagem de erro (ou null) e o que não entrou. */
export async function enviarPacote(
  ideiaId: string,
  arquivos: readonly File[],
): Promise<{ erro: string | null; naoEntraram: NaoEntrou[] }> {
  const form = new FormData()
  for (const a of arquivos) form.append('arquivos', a, a.name)
  try {
    const r = await fetch(`/api/estudio/ideias/${ideiaId}/pacote`, { method: 'POST', body: form })
    const corpo = (await r.json().catch(() => null)) as {
      erro?: string
      motivo?: string
      naoEntraram?: NaoEntrou[]
    } | null
    const naoEntraram = corpo?.naoEntraram ?? []
    if (r.ok) return { erro: null, naoEntraram }
    return {
      erro: corpo?.erro ?? MENSAGEM_DA_RECUSA[corpo?.motivo ?? ''] ?? FALHA_DO_ENVIO,
      naoEntraram,
    }
  } catch {
    return { erro: FALHA_DO_ENVIO, naoEntraram: [] }
  }
}

/** O que ficou de fora do pacote, com o motivo em português; nada quando tudo entrou. */
export function ListaDoQueNaoEntrou({ naoEntraram }: { naoEntraram: readonly NaoEntrou[] }) {
  if (naoEntraram.length === 0) return null
  return (
    <ul className="mt-1 grid gap-0.5 text-xs text-text-secondary">
      {naoEntraram.map((n) => (
        <li key={`${n.caminho}:${n.motivo}`} className="break-all">
          {n.caminho} · {MOTIVO_DO_QUE_NAO_ENTROU[n.motivo]}
        </li>
      ))}
    </ul>
  )
}

const rotuloDoPacote = (arquivos: readonly File[]) =>
  arquivos.length === 1 ? arquivos[0]!.name : `${arquivos.length} arquivos`

/** O anexo que espera o envio: nome ou duração, quem autorizou (arquivo de áudio/vídeo) e tirar. */
export function AnexoPendente({
  anexo,
  consentimento,
  aoMudarConsentimento,
  aoTirar,
  id,
}: {
  anexo: Anexo
  consentimento: string
  aoMudarConsentimento: (v: string) => void
  aoTirar: () => void
  id: string
}) {
  const pedeAutorizacao = anexo.tipo === 'arquivo' && ehGravacao(anexo.mime)
  return (
    <div className="flex flex-wrap items-center gap-2 px-1.5 py-1">
      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-xs text-text-secondary">
        <span className="truncate">
          {anexo.tipo === 'gravacao'
            ? `Áudio ${minutos(anexo.duracaoSeg)}`
            : anexo.tipo === 'pacote'
              ? rotuloDoPacote(anexo.arquivos)
              : anexo.arquivo.name}
        </span>
        <button
          type="button"
          onClick={aoTirar}
          aria-label="Tirar o anexo"
          className="rounded-full text-text-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </span>
      {pedeAutorizacao ? (
        <span className="inline-flex flex-1 items-center gap-2">
          <label htmlFor={id} className="whitespace-nowrap text-xs text-text-secondary">
            Quem autorizou a gravação?
          </label>
          <input
            id={id}
            value={consentimento}
            onChange={(e) => aoMudarConsentimento(e.target.value)}
            maxLength={200}
            placeholder="Ex.: o cliente, na reunião"
            className="min-w-0 flex-1 rounded-compacto border border-border bg-surface px-2 py-1 text-xs text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </span>
      ) : null}
    </div>
  )
}
