'use client'

import { useActionState, useEffect, useState } from 'react'
import { retomarAoVivoAction, type EstadoDaConversa } from '@/app/(app)/estudio/[ideiaId]/actions'
import { MensagemFormatada } from '@/app/(app)/decidir/_componentes/mensagem-formatada'
import type { AoVivoNaTela } from '@/modules/estudio/queries'
import { Passos } from './passos'

const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
})

/** "40 s", "1 min 40 s", "3 min". */
export function decorrido(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const min = Math.floor(total / 60)
  const s = total % 60
  if (min === 0) return `${s} s`
  return s === 0 ? `${min} min` : `${min} min ${s} s`
}

/** O relógio da tela, de segundo em segundo (para o tempo decorrido e o "há N min"). */
function useAgora(): number {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return agora
}

function Retomar({ ideiaId }: { ideiaId: string }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(
    retomarAoVivoAction,
    {},
  )
  return (
    <form action={acao} className="ml-auto shrink-0">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <button
        type="submit"
        disabled={enviando}
        className="rounded-compacto border border-current px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-atencao/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60"
      >
        Retomar
      </button>
      {estado.erro ? <span className="mt-1 block text-xs text-erro">{estado.erro}</span> : null}
    </form>
  )
}

/**
 * A resposta em curso da sessão ao vivo (desenho 2026-12-07): o estado com o pulso e o tempo, os passos e o texto
 * que vai chegando. Sem sinal há 2 min, o aviso e o Retomar; sem o atendente, "Parceiro fora do ar".
 */
export function BalaoAoVivo({
  resposta,
  atendenteNoAr,
  ideiaId,
  quem,
}: {
  resposta: NonNullable<AoVivoNaTela['resposta']>
  atendenteNoAr: boolean
  ideiaId: string
  /** O modelo do parceiro ("Claude Opus"). */
  quem: string
}) {
  const agora = useAgora()
  const trabalhando = atendenteNoAr && !resposta.semSinal
  const semSinalHa = Math.max(
    1,
    Math.floor((agora - new Date(resposta.ultimoEventoEm).getTime()) / 60_000),
  )
  return (
    <article className="flex gap-3" data-testid="balao-ao-vivo">
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-action-primary text-xs font-semibold text-action-foreground"
      >
        C
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-text-secondary">
          <b className="font-semibold text-text-primary">Parceiro</b>
          {' · '}
          {quem} · {trabalhando ? 'agora' : HORA.format(new Date(resposta.iniciadaEm))}
        </p>
        {!atendenteNoAr ? (
          <p role="status" className="mt-1.5 text-[13px] font-semibold text-atencao">
            Parceiro fora do ar
          </p>
        ) : !resposta.semSinal ? (
          <p
            role="status"
            aria-live="polite"
            className="mt-1.5 flex items-start gap-2 text-[13px] text-text-secondary"
          >
            <span
              aria-hidden="true"
              className="mt-[6px] size-2 shrink-0 animate-pulse rounded-full bg-context-active motion-reduce:animate-none"
            />
            <span>
              {resposta.estado} ·{' '}
              <span suppressHydrationWarning>
                {decorrido(agora - new Date(resposta.iniciadaEm).getTime())}
              </span>
            </span>
          </p>
        ) : null}
        {resposta.passos.length > 0 ? (
          <Passos
            passos={resposta.passos}
            aberto={trabalhando}
            detalhe={trabalhando ? null : 'ultimo'}
          />
        ) : null}
        {resposta.texto ? (
          <div className="mt-2.5 text-[14px] leading-relaxed text-text-primary">
            <MensagemFormatada texto={resposta.texto} />
            {trabalhando ? (
              <span
                aria-hidden="true"
                className="inline-block h-[15px] w-[7px] animate-pulse bg-text-secondary align-[-2px] motion-reduce:animate-none"
              />
            ) : null}
          </div>
        ) : null}
        {resposta.semSinal ? (
          <div
            role="alert"
            className="mt-2 flex flex-wrap items-center gap-2.5 rounded-padrao border border-atencao/45 bg-atencao/10 px-3 py-2 text-[13px] text-atencao"
          >
            <span suppressHydrationWarning>
              Sem sinal do parceiro há {semSinalHa} min. O que ele já escreveu está guardado.
            </span>
            <Retomar ideiaId={ideiaId} />
          </div>
        ) : null}
      </div>
    </article>
  )
}
