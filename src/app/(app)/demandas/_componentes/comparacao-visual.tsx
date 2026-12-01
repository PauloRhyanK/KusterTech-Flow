'use client'

import { useState } from 'react'
import { SeletorSegmentado } from '@/lib/ui/seletor-segmentado'
import { cn } from '@/lib/utils'
import { diaEMes } from '@/modules/demandas/apresentacao'
import {
  alturaCortada,
  resumoDaComparacao,
  type ComparacaoMostrada,
  type ComparacoesDaTela,
} from '@/modules/estudio/comparacao-visual'
import { urlDoArquivo } from './canvas-do-desenho'

type Vista = 'aprovada' | 'implementada' | 'diferencas'

const VISTAS: readonly { valor: Vista; rotulo: string }[] = [
  { valor: 'aprovada', rotulo: 'Aprovada' },
  { valor: 'implementada', rotulo: 'Implementada' },
  { valor: 'diferencas', rotulo: 'Diferenças' },
]

/** A largura em que o teste compara (a do computador, E20): as regiões vêm nessa escala. */
const LARGURA_COMPARADA = 1280

const CLASSE_DO_TITULO = 'text-xs font-[600] uppercase tracking-[0.07em] text-text-secondary'

/** "3,2% diferente · 2 regiões · comparado até 6000 px" (o corte só quando houve). */
function linhaDoResumo(c: ComparacaoMostrada): string {
  const resumo = resumoDaComparacao(c)
  const corte = c.estado === 'pronta' ? alturaCortada(c) : null
  return corte === null ? resumo : `${resumo} · comparado até ${corte} px`
}

function rotuloDaTela(t: ComparacoesDaTela, c: ComparacaoMostrada): string {
  const tela = t.n === null ? t.nome : `Tela ${t.n}`
  return c.versao === null ? `${tela} · sem versão aprovada` : `${tela} · v${c.versao} aprovada`
}

function Imagem({
  demandaId,
  arquivoId,
  alt,
  children,
}: {
  demandaId: string
  arquivoId: string | null
  alt: string
  children?: React.ReactNode
}) {
  if (arquivoId === null) {
    return (
      <p className="rounded-compacto border border-dashed border-border px-3 py-6 text-center text-xs text-text-secondary">
        Imagem apagada (guardada por 90 dias)
      </p>
    )
  }
  const src = urlDoArquivo(demandaId, arquivoId)
  return (
    <a
      href={src}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Abrir ${alt.toLowerCase()} em tamanho real`}
      className="block max-h-[480px] overflow-y-auto rounded-compacto border border-border bg-surface-subtle"
    >
      <span className="relative block">
        {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado servido pela rota com sessão */}
        <img src={src} alt={alt} className="block w-full" />
        {children}
      </span>
    </a>
  )
}

function Regioes({ c }: { c: ComparacaoMostrada }) {
  if (c.regioes.length === 0 || c.alturaImplementada === null) return null
  return (
    <svg
      data-testid="regioes"
      aria-hidden="true"
      viewBox={`0 0 ${LARGURA_COMPARADA} ${c.alturaImplementada}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      {c.regioes.map((r, i) => (
        <rect
          key={i}
          x={r.x}
          y={r.y}
          width={r.largura}
          height={r.altura}
          vectorEffect="non-scaling-stroke"
          className="fill-none stroke-atencao"
          strokeWidth={2}
        />
      ))}
    </svg>
  )
}

function TelaComparada({ demandaId, t }: { demandaId: string; t: ComparacoesDaTela }) {
  const [vista, setVista] = useState<Vista>('aprovada')
  const c = t.atual
  const rotulo = rotuloDaTela(t, c)
  const classeDaVista = (v: Vista) =>
    cn('min-w-0 flex-col gap-1.5 md:flex', vista === v ? 'flex' : 'hidden')

  return (
    <article className="space-y-3 rounded-padrao border border-border bg-surface p-3 md:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm font-[650] text-text-primary">{rotulo}</strong>
        <span className="inline-flex items-center rounded-compacto border border-border bg-surface px-2.5 py-0.5 text-xs text-text-secondary">
          {linhaDoResumo(c)}
        </span>
        <span className="text-xs text-text-tertiary">
          {t.nome} · {c.rota} · {diaEMes(c.criadaEm)}
        </span>
      </div>

      {c.estado === 'pronta' && (
        <>
          <SeletorSegmentado
            nome={`vista-${t.telaId}`}
            rotulo={`Vista da ${t.n === null ? t.nome : `Tela ${t.n}`}`}
            opcoes={VISTAS}
            valor={vista}
            aoMudar={(v) => setVista(v as Vista)}
            className="md:hidden"
          />
          <div className="grid gap-3 md:grid-cols-3">
            <div data-testid="vista-aprovada" className={classeDaVista('aprovada')}>
              <span className="text-xs text-text-secondary">Aprovada</span>
              <Imagem demandaId={demandaId} arquivoId={c.aprovadaId} alt="Tela aprovada" />
            </div>
            <div data-testid="vista-implementada" className={classeDaVista('implementada')}>
              <span className="text-xs text-text-secondary">Implementada</span>
              <Imagem demandaId={demandaId} arquivoId={c.implementadaId} alt="Tela implementada">
                <Regioes c={c} />
              </Imagem>
            </div>
            <div data-testid="vista-diferencas" className={classeDaVista('diferencas')}>
              <span className="text-xs text-text-secondary">Diferenças</span>
              <Imagem
                demandaId={demandaId}
                arquivoId={c.diferencaId}
                alt="Diferenças em vermelho"
              />
            </div>
          </div>
        </>
      )}

      {t.anteriores.length > 0 && (
        <details aria-label="Comparações anteriores" className="text-xs text-text-secondary">
          <summary className="cursor-pointer select-none text-text-link">
            {t.anteriores.length === 1 ? '1 anterior' : `${t.anteriores.length} anteriores`}
          </summary>
          <ul className="mt-2 space-y-1">
            {t.anteriores.map((a) => (
              <li key={a.id}>
                {diaEMes(a.criadaEm)} · {a.versao === null ? 'sem versão' : `v${a.versao}`} ·{' '}
                {linhaDoResumo(a)}
                {a.diferencaId && (
                  <>
                    {' · '}
                    <a
                      href={urlDoArquivo(demandaId, a.diferencaId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-text-link hover:underline"
                    >
                      diferenças
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  )
}

/** Aprovada × implementada (E20), por tela. Informação para o dono: não trava nada nem dá veredito. */
export function ComparacaoVisual({
  demandaId,
  telas,
}: {
  demandaId: string
  telas: readonly ComparacoesDaTela[]
}) {
  if (telas.length === 0) return null
  return (
    <section aria-labelledby="comparacao-visual" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="comparacao-visual" className={CLASSE_DO_TITULO}>
          Aprovada × implementada
        </h2>
        <span className="text-xs text-text-secondary">
          Do teste no navegador, no computador. É informação, não trava nada.
        </span>
      </div>
      {telas.map((t) => (
        <TelaComparada key={t.telaId} demandaId={demandaId} t={t} />
      ))}
    </section>
  )
}
