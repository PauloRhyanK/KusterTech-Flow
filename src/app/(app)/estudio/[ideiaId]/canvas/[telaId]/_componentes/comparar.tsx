'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import {
  aprovarVersaoAction,
  manterVersaoAction,
  type EstadoDaComparacao,
} from '@/app/(app)/estudio/[ideiaId]/canvas/[telaId]/actions'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { QuadroDaTela } from '@/lib/ui/quadro-da-tela'
import { cn } from '@/lib/utils'
import { rotuloDaVersao } from '@/modules/estudio/canvas'
import type { ComparacaoNaTela } from '@/modules/estudio/canvas-queries'

const BOTAO =
  'inline-flex items-center gap-1.5 rounded-compacto border border-border-strong bg-surface px-3 py-1.5 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const BOTAO_PRIMARIO =
  'inline-flex items-center gap-1.5 rounded-compacto bg-action-primary px-3 py-1.5 text-sm font-semibold text-action-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const BOTAO_FANTASMA =
  'inline-flex items-center rounded-compacto px-3 py-1.5 text-sm font-semibold text-text-secondary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const COR_DO_SINAL = { '+': 'text-sucesso', '~': 'text-atencao', '-': 'text-erro' } as const

const srcDoLado = (ideiaId: string, versaoId: string, marcar: string[]) =>
  `/estudio/${ideiaId}/canvas/versoes/${versaoId}/html?modo=ver` +
  (marcar.length > 0 ? `&marcar=${encodeURIComponent(marcar.join(','))}` : '')

function Lado({
  ideiaId,
  tela,
  versao,
}: {
  ideiaId: string
  tela: ComparacaoNaTela['tela']
  versao: {
    id: string
    numero: number
    estado: ComparacaoNaTela['b']['estado']
    rotulo: string
    marcar: string[]
  }
}) {
  const tom = rotuloDaVersao(versao.estado).tom
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="font-mono text-sm font-medium text-text-primary">v{versao.numero}</span>
        {tom === 'neutro' ? (
          <span className="text-xs text-text-tertiary">{versao.rotulo}</span>
        ) : (
          <BadgeDeEstado tom={tom}>{versao.rotulo}</BadgeDeEstado>
        )}
      </div>
      <QuadroDaTela
        src={srcDoLado(ideiaId, versao.id, versao.marcar)}
        titulo={`v${versao.numero} · ${versao.rotulo}`}
        largura={tela.largura}
        altura={tela.altura}
        scripts={false}
        className="max-h-[70dvh] overflow-hidden rounded-padrao border border-border bg-background"
      />
    </div>
  )
}

/** Tela 5 do protótipo: comparar duas versões de uma tela e decidir (aprovar, pedir outra mudança, manter). */
export function Comparar({ dados }: { dados: ComparacaoNaTela }) {
  const { ideiaId, tela, a, b } = dados
  const [aprovado, aprovar, aprovando] = useActionState<EstadoDaComparacao, FormData>(
    aprovarVersaoAction,
    {},
  )
  const [mantido, manter, mantendo] = useActionState<EstadoDaComparacao, FormData>(
    manterVersaoAction,
    {},
  )
  const voltar = `/estudio/${ideiaId}/canvas?tela=${encodeURIComponent(tela.id)}`
  const erro = aprovado.erro ?? mantido.erro
  const feito = aprovado.feito ?? mantido.feito
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">
            Canvas · {dados.canvasTitulo}
          </p>
          <h1 className="text-xl font-semibold text-text-primary">
            Tela {tela.n} · {tela.nome}
          </h1>
        </div>
        <Link href={voltar} className={BOTAO}>
          Voltar ao Canvas
        </Link>
      </header>

      {dados.avisoDeAprovada ? (
        <div
          role="note"
          className="flex items-start gap-2 rounded-padrao border border-atencao/40 bg-atencao/10 px-3 py-2.5 text-sm text-text-primary"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-atencao" />
          <span>{dados.avisoDeAprovada}</span>
        </div>
      ) : null}

      <div className={cn('grid gap-4', a ? 'md:grid-cols-2' : '')}>
        {a ? <Lado ideiaId={ideiaId} tela={tela} versao={a} /> : null}
        <Lado ideiaId={ideiaId} tela={tela} versao={b} />
      </div>

      {b.autor === 'dono_no_doop' ? (
        <p className="text-sm text-text-secondary">Editada por você no Doop</p>
      ) : b.mudancas.length > 0 ? (
        <ul aria-label="Mudanças" className="grid gap-1.5">
          {b.mudancas.map((m, i) => (
            <li
              key={i}
              className="flex items-baseline gap-2 rounded-compacto border border-border px-3 py-2 text-sm text-text-primary"
            >
              <span
                aria-hidden="false"
                className={cn('w-3 font-mono font-semibold', COR_DO_SINAL[m.sinal as '+'] ?? '')}
              >
                {m.sinal}
              </span>
              <span>{m.texto}</span>
              {m.doPedido ? (
                <span className="ml-auto text-xs text-text-tertiary">seu pedido</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {b.observacao ? <p className="text-xs text-text-secondary">{b.observacao}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        {dados.podeAprovar.ok ? (
          <form action={aprovar}>
            <input type="hidden" name="ideiaId" value={ideiaId} />
            <input type="hidden" name="versaoId" value={b.id} />
            <button type="submit" disabled={aprovando} className={BOTAO_PRIMARIO}>
              Aprovar a v{b.numero}
            </button>
          </form>
        ) : b.estado === 'proposta' ? (
          <span className="text-sm text-text-secondary">{dados.podeAprovar.motivo}</span>
        ) : null}
        <Link href={voltar} className={BOTAO}>
          Pedir outra mudança
        </Link>
        {dados.podeManter && dados.aprovada !== null ? (
          <form action={manter}>
            <input type="hidden" name="ideiaId" value={ideiaId} />
            <input type="hidden" name="versaoId" value={b.id} />
            <button type="submit" disabled={mantendo} className={BOTAO_FANTASMA}>
              Manter a v{dados.aprovada}
            </button>
          </form>
        ) : null}
        {feito ? (
          <span role="status" className="flex items-center gap-1.5 text-sm text-sucesso">
            <Check aria-hidden="true" className="size-4" />
            {feito}
          </span>
        ) : null}
        {erro ? (
          <span role="alert" className="text-sm text-erro">
            {erro}
          </span>
        ) : null}
      </div>
    </div>
  )
}
