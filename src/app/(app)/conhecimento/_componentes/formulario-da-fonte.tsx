'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { Button } from '@/components/ui/button'
import { adicionarTextoAction } from '../actions'

/** O navegador às vezes não diz o tipo (.md, .m4a): a extensão completa. */
const POR_EXTENSAO: Record<string, string> = {
  md: 'text/markdown',
  txt: 'text/plain',
  pdf: 'application/pdf',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  webm: 'audio/webm',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
}
const tipoDoArquivo = (a: File) =>
  a.type || POR_EXTENSAO[a.name.split('.').pop()?.toLowerCase() ?? ''] || 'application/octet-stream'

const CAMPO =
  'rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm text-text-primary'

/** Texto colado vai pela Server Action; arquivo vai pela rota com streaming (até 200 MB). */
export function FormularioDaFonte({ projetos }: { projetos: { id: string; nome: string }[] }) {
  const [estado, enviarTexto, enviandoTexto] = useActionState(adicionarTextoAction, {})
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [envio, setEnvio] = useState<{ erro?: string; sucesso?: string; enviando?: boolean }>({})

  async function enviarArquivo(form: HTMLFormElement) {
    if (!arquivo) return
    const dados = new FormData(form)
    setEnvio({ enviando: true })
    const r = await fetch('/api/conhecimento/fontes', {
      method: 'POST',
      headers: {
        'content-type': tipoDoArquivo(arquivo),
        'x-fonte': encodeURIComponent(
          JSON.stringify({
            titulo: dados.get('titulo'),
            projetoId: dados.get('projetoId'),
            dataDoDocumento: dados.get('dataDoDocumento') || null,
            classificacao: dados.get('classificacao'),
            consentimento: dados.get('consentimento') ? 'Uso autorizado por quem enviou' : null,
          }),
        ),
      },
      body: arquivo,
    }).catch(() => null)
    const corpo = r ? ((await r.json().catch(() => ({}))) as { erro?: string; nova?: boolean }) : {}
    setEnvio(
      r?.ok
        ? {
            sucesso:
              corpo.nova === false ? 'Essa fonte já estava aqui, igual.' : 'Fonte adicionada.',
          }
        : { erro: corpo.erro ?? 'Não foi possível enviar agora.' },
    )
  }

  const sucesso = estado.sucesso ?? envio.sucesso
  if (sucesso) {
    return (
      <p role="status" className="text-sm text-text-secondary">
        {sucesso}{' '}
        <Link href="/conhecimento/fontes" className="text-text-link hover:underline">
          Ver as fontes
        </Link>
      </p>
    )
  }
  return (
    <form
      action={arquivo ? undefined : enviarTexto}
      onSubmit={(e) => {
        if (!arquivo) return
        e.preventDefault()
        void enviarArquivo(e.currentTarget)
      }}
      aria-label="Adicionar fonte"
      className="grid gap-3 rounded-padrao border border-border bg-surface p-4 md:grid-cols-2"
    >
      <label className="flex flex-col gap-1.5 text-xs text-text-secondary md:col-span-2">
        Título
        <input name="titulo" required maxLength={200} className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        Projeto
        <select name="projetoId" required className={CAMPO} defaultValue="">
          <option value="" disabled>
            Selecione
          </option>
          {projetos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        Data do documento ou da reunião
        <input type="date" name="dataDoDocumento" className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        Classificação
        <select name="classificacao" defaultValue="interna" className={CAMPO}>
          <option value="interna">Interna</option>
          <option value="confidencial">Confidencial</option>
          <option value="restrita">Restrita (não vai para os agentes)</option>
        </select>
      </label>
      <label className="flex items-center gap-2 self-end text-xs text-text-secondary">
        <input type="checkbox" name="consentimento" value="1" />
        Tenho autorização para gravar e usar este material
      </label>
      <label className="flex flex-col gap-1.5 text-xs text-text-secondary md:col-span-2">
        Arquivo (áudio, vídeo, PDF ou texto)
        <input
          type="file"
          accept="audio/*,video/*,application/pdf,text/plain,text/markdown,.md"
          onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
          className={CAMPO}
        />
      </label>
      {!arquivo && (
        <label className="flex flex-col gap-1.5 text-xs text-text-secondary md:col-span-2">
          Ou cole o texto
          <textarea name="texto" rows={6} required maxLength={1_000_000} className={CAMPO} />
        </label>
      )}
      <div className="flex items-center justify-end gap-2 md:col-span-2">
        {(estado.erro ?? envio.erro) && (
          <p role="alert" className="mr-auto text-sm text-erro">
            {estado.erro ?? envio.erro}
          </p>
        )}
        <Button type="submit" disabled={enviandoTexto || envio.enviando}>
          Adicionar
        </Button>
      </div>
    </form>
  )
}
