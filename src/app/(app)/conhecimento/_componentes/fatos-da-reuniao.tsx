'use client'

// Curadoria › fatos simples de uma reunião (K2; desenho aprovado, quadro 3): confirmáveis em lote.
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { minuto } from '@/modules/conhecimento/model'
import { confirmarFatosAction, decidirFatoAction } from '../actions'
import { TocadorDoTrecho, type TrechoNaTela } from '@/lib/ui/tocador-do-trecho'

export interface FatoNaTela {
  itemId: string
  titulo: string
  trecho: TrechoNaTela | null
}

export interface ReuniaoComFatos {
  fonte: { id: string; titulo: string; data: Date; duracaoSeg: number | null }
  propostas: FatoNaTela[]
  foramAoDecidir: number
}

const DIA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

function meta(r: ReuniaoComFatos): string {
  const n = r.propostas.length
  const partes = [DIA.format(new Date(r.fonte.data))]
  if (r.fonte.duracaoSeg) partes.push(`${Math.max(1, Math.round(r.fonte.duracaoSeg / 60))} min`)
  partes.push(n === 1 ? '1 fato aqui' : `${n} fatos aqui`)
  if (r.foramAoDecidir > 0) {
    partes.push(
      r.foramAoDecidir === 1
        ? '1 pergunta foi ao Decidir'
        : `${r.foramAoDecidir} perguntas foram ao Decidir`,
    )
  }
  return partes.join(' · ')
}

function citacao(t: TrechoNaTela): string {
  const curto = t.texto.length > 110 ? `${t.texto.slice(0, 109).trimEnd()}…` : t.texto
  // com o tocador, o minuto já aparece ao lado do ▶
  return t.inicioSeg !== null && !t.audio ? `${minuto(t.inicioSeg)} · “${curto}”` : `“${curto}”`
}

export function FatosDaReuniao({
  reuniao,
  podeCurar,
}: {
  reuniao: ReuniaoComFatos
  podeCurar: boolean
}) {
  const router = useRouter()
  const [aviso, setAviso] = useState<{ erro?: string; sucesso?: string }>({})
  const [pendente, iniciar] = useTransition()
  const n = reuniao.propostas.length

  const executar = (f: () => Promise<{ erro?: string; sucesso?: string }>) =>
    iniciar(async () => {
      const r = await f()
      setAviso(r)
      if (!r.erro) router.refresh()
    })

  return (
    <article
      aria-label={reuniao.fonte.titulo}
      className="overflow-hidden rounded-padrao border border-border bg-surface"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <strong className="block break-words text-sm text-text-primary">
            {reuniao.fonte.titulo}
          </strong>
          <span className="text-xs text-text-secondary">{meta(reuniao)}</span>
        </div>
        {podeCurar && (
          <Button
            disabled={pendente}
            onClick={() =>
              executar(() =>
                confirmarFatosAction(
                  reuniao.fonte.id,
                  reuniao.propostas.map((p) => p.itemId),
                ),
              )
            }
          >
            {n === 1 ? 'Confirmar' : `Confirmar os ${n}`}
          </Button>
        )}
      </header>
      <ul>
        {reuniao.propostas.map((p) => (
          <li
            key={p.itemId}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 last:border-b-0"
          >
            {p.trecho?.audio && <TocadorDoTrecho trecho={p.trecho} rotulo={`Ouvir ${p.titulo}`} />}
            <div className="min-w-0 flex-1 basis-56">
              <b className="block break-words text-sm text-text-primary">{p.titulo}</b>
              {p.trecho && (
                <span className="line-clamp-2 break-words text-xs text-text-secondary">
                  {citacao(p.trecho)}
                </span>
              )}
            </div>
            {podeCurar && (
              <div className="flex gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pendente}
                  onClick={() => executar(() => decidirFatoAction(p.itemId, 'confirmar'))}
                >
                  Confirmar
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pendente}
                  onClick={() => executar(() => decidirFatoAction(p.itemId, 'rejeitar'))}
                >
                  Rejeitar
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {(aviso.erro || aviso.sucesso) && (
        <p
          role={aviso.erro ? 'alert' : 'status'}
          className={`px-4 py-2 text-xs ${aviso.erro ? 'text-erro' : 'text-text-secondary'}`}
        >
          {aviso.erro ?? aviso.sucesso}
        </p>
      )}
    </article>
  )
}
