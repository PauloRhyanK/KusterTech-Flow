'use client'

import { QuadroDaTela } from '@/lib/ui/quadro-da-tela'
import { cn } from '@/lib/utils'
import type { TelaNoCanvas } from '@/modules/estudio/canvas-queries'
import { srcDaVersao } from './quadro'

/** Modo Navegar: uma tela por vez; o clique num botão do desenho com `data-ir` (ou navigate:) troca a tela. */
export function Visualizador({
  ideiaId,
  telas,
  escolhida,
  aoIr,
}: {
  ideiaId: string
  telas: TelaNoCanvas[]
  escolhida: string | null
  aoIr: (telaId: string) => void
}) {
  const tela = telas.find((t) => t.id === escolhida) ?? telas[0]
  return (
    <div className="flex flex-col items-center gap-3.5">
      <p className="text-xs text-text-secondary">
        Modo navegar: toque nos botões como o paciente faria.
      </p>
      {tela && tela.atualId ? (
        <div className={cn('w-full', tela.largura <= 600 ? 'max-w-[400px]' : 'max-w-[1100px]')}>
          <QuadroDaTela
            key={tela.atualId}
            src={srcDaVersao(ideiaId, tela.atualId, 'navegar')}
            titulo={`${tela.n} · ${tela.nome}`}
            largura={tela.largura}
            altura={tela.altura}
            scripts
            aoMensagem={(m) => {
              if (m.tipo !== 'navegar') return
              const alvo = m.telaId
                ? telas.find((t) => t.id === m.telaId)
                : telas.find((t) => t.frameId !== null && t.frameId === m.frameId)
              if (alvo) aoIr(alvo.id)
            }}
          />
        </div>
      ) : (
        <p className="text-[13px] text-text-secondary">Esta tela ainda não tem versão.</p>
      )}
    </div>
  )
}
