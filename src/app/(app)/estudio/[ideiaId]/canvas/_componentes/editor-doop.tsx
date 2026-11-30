'use client'

import { useEffect, useRef } from 'react'

/** Sem `load` neste prazo, o Canvas cai no quadro próprio e oferece abrir o editor em outra aba. */
export const ESPERA_DO_EDITOR_MS = 8000

/**
 * O editor do Doop embutido (D85): outra origem do mesmo site, então sem `sandbox` (é o editor, não um desenho).
 * A chave do Doop nunca passa por aqui: o iframe usa só a sessão do dono no próprio Doop.
 */
export function EditorDoop({ src, aoFalhar }: { src: string; aoFalhar: () => void }) {
  const carregou = useRef(false)
  const falhar = useRef(aoFalhar)
  useEffect(() => {
    falhar.current = aoFalhar
  }, [aoFalhar])

  useEffect(() => {
    carregou.current = false
    const t = setTimeout(() => {
      if (!carregou.current) falhar.current()
    }, ESPERA_DO_EDITOR_MS)
    return () => clearTimeout(t)
  }, [src])

  return (
    <iframe
      key={src}
      src={src}
      title="Editor do Canvas (Doop)"
      allow="clipboard-read; clipboard-write"
      onLoad={() => {
        carregou.current = true
      }}
      className="h-full min-h-[640px] w-full border-0 bg-surface"
    />
  )
}
