'use client'

import Link from 'next/link'
import { LayoutGrid } from 'lucide-react'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import type { DesenhosDaConversa } from '@/modules/estudio/canvas-queries'

const TOM = { ok: 'sucesso', warn: 'atencao', neutra: 'neutro' } as const

const BOTAO =
  'inline-flex items-center gap-1.5 rounded-compacto border border-border-strong bg-surface px-2.5 py-1 text-xs font-semibold text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

/** Botão Canvas do cabeçalho da conversa (só quando a ideia tem canvas). */
export function BotaoCanvas({ ideiaId }: { ideiaId: string }) {
  return (
    <Link href={`/estudio/${ideiaId}/canvas`} className={BOTAO}>
      <LayoutGrid aria-hidden="true" className="size-3.5" />
      Canvas
    </Link>
  )
}

/** Aba Desenhos do painel: as telas do Canvas com o selo da situação. */
export function Desenhos({ ideiaId, desenhos }: { ideiaId: string; desenhos: DesenhosDaConversa }) {
  return (
    <div>
      {desenhos.lista.length === 0 ? (
        <p className="py-4 text-[13px] text-text-secondary">Ainda não há telas.</p>
      ) : (
        <ul>
          {desenhos.lista.map((t) => (
            <li key={t.id} className="border-b border-border py-3 last:border-b-0">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-[13px] text-text-primary">{`${t.n} · ${t.nome}`}</p>
                <BadgeDeEstado tom={TOM[t.bola]} className="shrink-0">
                  {t.rotulo}
                </BadgeDeEstado>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Link href={`/estudio/${ideiaId}/canvas`} className={`${BOTAO} mt-3`}>
        Abrir o Canvas
      </Link>
    </div>
  )
}
