'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { AoVivoNaTela } from '@/modules/estudio/queries'

/** Depois de um erro que fechou a conexão (sessão vencida, servidor reiniciando), tenta de novo neste prazo. */
export const RECONECTAR_EM_MS = 5_000

const terminados = (r: AoVivoNaTela['resposta']) =>
  r?.passos.filter((p) => p.estado !== 'em_curso').length ?? 0

/**
 * A sessão ao vivo da ideia pelo SSE (`event: ao-vivo`), a partir do estado que a página trouxe. Reconecta
 * sozinho. Quando a resposta some (virou mensagem) ou um passo termina (uma proposta pode ter chegado ao painel),
 * a página recarrega.
 */
export function useAoVivo(ideiaId: string, inicial: AoVivoNaTela): AoVivoNaTela {
  const router = useRouter()
  const [estado, setEstado] = useState(inicial)
  const [base, setBase] = useState(inicial)
  // a página recarregou: o estado dela vale de novo
  if (inicial !== base) {
    setBase(inicial)
    setEstado(inicial)
  }

  // o que a tela mostra agora, para comparar com o evento que chega
  const atual = useRef(estado)
  useEffect(() => {
    atual.current = estado
  }, [estado])

  const ligada = inicial.ligada
  useEffect(() => {
    if (!ligada || typeof EventSource === 'undefined') return
    let fonte: EventSource | null = null
    let espera: ReturnType<typeof setTimeout> | undefined
    let ativo = true
    const abrir = () => {
      fonte = new EventSource(`/api/estudio/ideias/${ideiaId}/ao-vivo`)
      fonte.addEventListener('ao-vivo', (e) => {
        let novo: AoVivoNaTela
        try {
          novo = JSON.parse((e as MessageEvent<string>).data) as AoVivoNaTela
        } catch {
          return // evento truncado: o próximo traz o estado inteiro
        }
        const antes = atual.current.resposta
        atual.current = novo
        setEstado(novo)
        if (
          // a resposta virou mensagem (e talvez outra já começou)
          (antes !== null && novo.resposta?.iniciadaEm !== antes.iniciadaEm) ||
          (novo.resposta !== null && terminados(novo.resposta) > terminados(antes))
        ) {
          router.refresh()
        }
      })
      fonte.onerror = () => {
        // o navegador reconecta sozinho, menos quando a conexão foi recusada
        if (ativo && fonte?.readyState === EventSource.CLOSED) {
          espera = setTimeout(abrir, RECONECTAR_EM_MS)
        }
      }
    }
    abrir()
    return () => {
      ativo = false
      clearTimeout(espera)
      fonte?.close()
    }
  }, [ideiaId, ligada, router])

  return estado
}
