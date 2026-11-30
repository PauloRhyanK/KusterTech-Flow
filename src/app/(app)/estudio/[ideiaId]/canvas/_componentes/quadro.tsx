'use client'

import { Fragment } from 'react'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { QuadroDaTela } from '@/lib/ui/quadro-da-tela'
import { cn } from '@/lib/utils'
import type { CanvasNaTela, TelaNoCanvas } from '@/modules/estudio/canvas-queries'
import type { ModoDoVisualizador } from '@/modules/estudio/visualizador-mensagem'
import type { ElementoSelecionado } from './inspetor'

const TOM = { ok: 'sucesso', warn: 'atencao', neutra: 'neutro' } as const

export const srcDaVersao = (ideiaId: string, versaoId: string, modo: ModoDoVisualizador) =>
  `/estudio/${ideiaId}/canvas/versoes/${versaoId}/html?modo=${modo}`

const ehCelular = (t: TelaNoCanvas) => t.largura <= 600

function Prancha({
  ideiaId,
  tela,
  selecionando,
  escolhida,
  aoSelecionar,
}: {
  ideiaId: string
  tela: TelaNoCanvas
  selecionando: boolean
  escolhida: boolean
  aoSelecionar: (s: ElementoSelecionado) => void
}) {
  const versao = tela.versoes.find((v) => v.id === tela.atualId)
  const titulo = `${tela.n} · ${tela.nome}`
  return (
    <div
      id={`prancha-${tela.id}`}
      className={cn(
        'flex w-[min(320px,78vw)] flex-none snap-center flex-col gap-1.5',
        ehCelular(tela) ? 'lg:w-[200px]' : 'lg:w-[360px]',
      )}
    >
      <div className="flex items-center justify-between gap-1.5 text-xs text-text-secondary">
        <b className={cn('font-semibold text-text-primary', escolhida && 'underline')}>{titulo}</b>
        {versao ? (
          <BadgeDeEstado tom={TOM[tela.situacao.bola]}>{`v${versao.numero}`}</BadgeDeEstado>
        ) : (
          <BadgeDeEstado tom="neutro">Rascunho</BadgeDeEstado>
        )}
      </div>
      {tela.atualId ? (
        <QuadroDaTela
          src={srcDaVersao(ideiaId, tela.atualId, selecionando ? 'selecionar' : 'ver')}
          titulo={titulo}
          largura={tela.largura}
          altura={tela.altura}
          scripts={selecionando}
          aoMensagem={(m) => {
            if (m.tipo !== 'selecionado') return
            aoSelecionar({
              telaId: tela.id,
              doopId: m.doopId,
              seletor: m.seletor,
              nome: m.nome,
              texto: m.texto,
            })
          }}
        />
      ) : (
        <p className="grid aspect-[9/16] place-items-center rounded-padrao border border-dashed border-border-strong text-xs text-text-secondary">
          Ainda sem versão.
        </p>
      )}
      {tela.removida ? (
        <p className="text-xs text-text-tertiary">Removida no Doop; as versões ficam no Flow.</p>
      ) : null}
    </div>
  )
}

/** Quadro próprio: as pranchas por trilha (no celular, uma tela por deslize). */
export function Quadro({
  ideiaId,
  mapa,
  telas,
  escolhida,
  selecionando,
  aoSelecionar,
}: {
  ideiaId: string
  mapa: CanvasNaTela['mapa']
  telas: TelaNoCanvas[]
  escolhida: string | null
  selecionando: boolean
  aoSelecionar: (s: ElementoSelecionado) => void
}) {
  const porId = new Map(telas.map((t) => [t.id, t]))
  return (
    <div className="flex flex-col gap-6">
      {mapa.map((g) => (
        <section key={g.trilha} aria-label={g.trilha} className="flex items-start gap-2.5">
          <span className="hidden self-center text-[11px] uppercase tracking-widest text-text-tertiary [writing-mode:vertical-rl] rotate-180 lg:block">
            {g.trilha}
          </span>
          <div className="flex snap-x snap-mandatory items-start gap-3 overflow-x-auto pb-1.5 lg:snap-none lg:overflow-visible">
            {g.telas.map((t, i) => {
              const tela = porId.get(t.id)
              if (!tela) return null
              return (
                <Fragment key={t.id}>
                  {i > 0 ? (
                    <span
                      aria-hidden="true"
                      className="hidden h-0.5 w-10 flex-none self-center bg-border-strong lg:block"
                    />
                  ) : null}
                  <Prancha
                    ideiaId={ideiaId}
                    tela={tela}
                    selecionando={selecionando}
                    escolhida={escolhida === t.id}
                    aoSelecionar={aoSelecionar}
                  />
                </Fragment>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
