'use client'

import type { ReactNode } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'

/**
 * Folha curta (desenhos 9 A e 9 C da P2): sobe de baixo no celular, como as outras folhas, e no computador fica
 * como um cartão flutuante embaixo, no centro. Puxador no topo, rótulo opcional acima do título.
 */
export function FolhaCurta({
  aberta,
  aoMudar,
  titulo,
  rotulo,
  children,
}: {
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  titulo: string
  rotulo?: string
  children: ReactNode
}) {
  return (
    <Sheet open={aberta} onOpenChange={aoMudar}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="max-h-[88dvh] gap-3 overflow-y-auto rounded-t-[18px] border-border-strong bg-surface-elevated px-4 pb-6 pt-3 sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:w-[460px] sm:-translate-x-1/2 sm:rounded-[18px] sm:border"
      >
        <div
          aria-hidden="true"
          className="mx-auto h-1 w-10 shrink-0 rounded-full bg-border-strong"
        />
        <SheetHeader className="gap-1 p-0">
          {rotulo ? (
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">
              {rotulo}
            </p>
          ) : null}
          <SheetTitle className="text-[17px] font-semibold text-text-primary">{titulo}</SheetTitle>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  )
}
