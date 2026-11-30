'use client'

import { X } from 'lucide-react'
import { minutos } from '@/lib/ui/gravador-de-audio'

/** O que espera para ir à ideia: uma gravação do Estúdio ou um arquivo escolhido. */
export type Anexo =
  | { tipo: 'gravacao'; blob: Blob; mime: string; duracaoSeg: number }
  | { tipo: 'arquivo'; arquivo: File; mime: string; duracaoSeg: number | null }

export const IMAGEM_RECUSADA =
  'Imagens ainda não entram no Estúdio. Descreva a imagem ou anexe um PDF.'
export const ACEITOS =
  'audio/*,video/mp4,video/webm,video/quicktime,application/pdf,text/plain,text/markdown,.md,.txt'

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
  anexo: Anexo,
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
          {anexo.tipo === 'gravacao' ? `Áudio ${minutos(anexo.duracaoSeg)}` : anexo.arquivo.name}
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
