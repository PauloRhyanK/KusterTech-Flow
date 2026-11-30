import Link from 'next/link'
import { ChevronRight, Workflow } from 'lucide-react'
import type { FerramentaNaMensagem } from '@/modules/estudio/contrato'
import type { DesenhosDaConversa } from '@/modules/estudio/canvas-queries'

const CARTAO =
  'flex items-center gap-3 rounded-padrao border border-border bg-surface px-3 py-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/**
 * Cartões do que a resposta do parceiro desenhou (E9, tela 3 do protótipo): o Canvas, com as contagens de
 * agora, e cada diagrama do Archify, que abre isolado numa aba nova.
 */
export function CartoesDeDesenho({
  ideiaId,
  desenhos,
  canvas,
}: {
  ideiaId: string
  desenhos: NonNullable<FerramentaNaMensagem['desenhos']>
  canvas: Pick<DesenhosDaConversa, 'telas' | 'aprovadas' | 'emRevisao' | 'versao'> | null
}) {
  const mostrarCanvas = desenhos.telas > 0 && canvas !== null && canvas.telas > 0
  if (!mostrarCanvas && desenhos.diagramas.length === 0) return null
  return (
    <div className="mt-2 grid gap-2 sm:max-w-[420px]">
      {mostrarCanvas ? (
        <Link href={`/estudio/${ideiaId}/canvas`} className={CARTAO}>
          <span aria-hidden="true" className="grid shrink-0 grid-cols-3 gap-0.5">
            <i className="block h-5 w-3.5 rounded-sm border border-border bg-surface-subtle" />
            <i className="block h-5 w-3.5 rounded-sm border border-border bg-surface-subtle" />
            <i className="block h-5 w-3.5 rounded-sm border border-border bg-surface-subtle" />
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block text-[13px] font-semibold text-text-primary">
              Canvas · {plural(canvas.telas, 'tela', 'telas')}
              {canvas.versao !== null ? ` · v${canvas.versao}` : ''}
            </strong>
            <span className="block text-xs text-text-secondary">
              {plural(canvas.aprovadas, 'aprovada', 'aprovadas')}, {canvas.emRevisao} em revisão
            </span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
        </Link>
      ) : null}
      {desenhos.diagramas.map((d) => (
        <a
          key={d.materialId}
          href={`/estudio/${ideiaId}/materiais/${d.materialId}`}
          target="_blank"
          rel="noopener noreferrer"
          className={CARTAO}
        >
          <Workflow aria-hidden="true" className="size-5 shrink-0 text-text-secondary" />
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-[13px] font-semibold text-text-primary">
              {d.titulo}
            </strong>
            <span className="block text-xs text-text-secondary">Archify · abre em nova aba</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
        </a>
      ))}
    </div>
  )
}
