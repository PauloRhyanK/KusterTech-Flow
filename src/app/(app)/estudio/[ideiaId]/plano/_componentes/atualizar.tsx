'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** O mesmo ritmo da conversa. */
const ATUALIZAR_A_CADA_MS = 4000

/** Enquanto o parceiro monta o plano, a tela se atualiza sozinha (aba escondida não consome o servidor). */
export function Atualizar({ cadaMs = ATUALIZAR_A_CADA_MS }: { cadaMs?: number }) {
  const router = useRouter()
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) router.refresh()
    }, cadaMs)
    return () => clearInterval(t)
  }, [router, cadaMs])
  return null
}
