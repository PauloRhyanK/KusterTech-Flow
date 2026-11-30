'use client'

// "Planejar comigo" › anexar uma reunião (K2; desenho aprovado, quadros 4 e 5). No celular, a lista abre como
// uma folha de baixo para cima. Só as reuniões já transcritas podem ser anexadas.
import { useEffect } from 'react'
import { TocadorDoTrecho } from '../../../conhecimento/_componentes/trecho-da-reuniao'
import { minuto } from '@/modules/conhecimento/model'

export interface ReuniaoNaLista {
  id: string
  titulo: string
  data: Date
  duracaoSeg: number | null
  pronta: boolean
  itens: number
}

export interface FonteUsadaNoPlano {
  fonteId: string
  titulo: string
  ponto: string
  inicioSeg: number | null
  trecho: {
    revisaoId: string
    inicioSeg: number | null
    fimSeg: number | null
    texto: string
    audio: boolean
  } | null
}

const DIA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

export const diaDa = (d: Date) => DIA.format(new Date(d))

function duracao(seg: number | null): string | null {
  if (!seg) return null
  const min = Math.max(1, Math.round(seg / 60))
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`
}

export function detalheDaReuniao(r: ReuniaoNaLista): string {
  const partes = [diaDa(r.data), duracao(r.duracaoSeg)]
  if (r.pronta) partes.push(r.itens === 1 ? '1 item' : `${r.itens} itens`)
  return partes.filter(Boolean).join(' · ')
}

export function SeletorDeReuniao({
  reunioes,
  onEscolher,
  onFechar,
}: {
  reunioes: readonly ReuniaoNaLista[]
  onEscolher: (r: ReuniaoNaLista) => void
  onFechar: () => void
}) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onFechar()
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [onFechar])
  return (
    <>
      <button
        type="button"
        aria-label="Fechar a lista de reuniões"
        className="fixed inset-0 z-40 bg-background/60 md:hidden"
        onClick={onFechar}
      />
      <div
        role="dialog"
        aria-label="Reuniões do projeto"
        className="z-50 border border-border bg-surface p-3 shadow-lg max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-[16px] max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] md:absolute md:bottom-full md:left-0 md:mb-2 md:w-[360px] md:rounded-[12px]"
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border md:hidden" aria-hidden />
        <small className="pc-rotulo">Reuniões do projeto</small>
        {reunioes.length === 0 ? (
          <p className="py-2 text-sm text-text-tertiary">Nenhuma reunião neste projeto ainda.</p>
        ) : (
          <ul className="grid gap-1.5">
            {reunioes.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={!r.pronta}
                  onClick={() => onEscolher(r)}
                  className="flex w-full items-center gap-3 rounded-[10px] border border-border bg-surface-subtle px-3 py-2.5 text-left hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span aria-hidden className="text-text-tertiary">
                    {r.pronta ? '▶' : '…'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <b className="block break-words text-sm text-text-primary">{r.titulo}</b>
                    <span className="text-xs text-text-secondary">{detalheDaReuniao(r)}</span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
                      r.pronta ? 'bg-tonal-sucesso text-sucesso' : 'bg-tonal-neutro text-neutro'
                    }`}
                  >
                    {r.pronta ? 'pronta' : 'transcreve à noite'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/** "Fontes usadas" do plano: de onde veio cada ponto, com o minuto; tocar abre o trecho. */
export function FontesUsadas({ fontes }: { fontes: readonly FonteUsadaNoPlano[] }) {
  if (fontes.length === 0) return null
  return (
    <div className="mb-3.5">
      <small className="pc-rotulo">Fontes usadas</small>
      <ul className="grid gap-2">
        {fontes.map((f, i) => (
          <li key={`${f.fonteId}-${i}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {f.trecho && <TocadorDoTrecho trecho={f.trecho} rotulo={`Ouvir ${f.titulo}`} />}
            <span className="min-w-0 flex-1 text-sm">
              <b className="text-text-primary">
                {f.titulo}
                {f.inicioSeg !== null && !f.trecho ? ` · ${minuto(f.inicioSeg)}` : ''}
              </b>
              <span className="block text-xs text-text-secondary">{f.ponto}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
