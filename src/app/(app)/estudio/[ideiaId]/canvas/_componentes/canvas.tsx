'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState, useCallback, useEffect, useState } from 'react'
import {
  CheckCheck,
  Columns2,
  ExternalLink,
  Layers,
  MessageSquare,
  MousePointerClick,
  PanelRight,
} from 'lucide-react'
import {
  abrirCanvasAction,
  type EstadoDoCanvas,
} from '@/app/(app)/estudio/[ideiaId]/canvas/actions'
import {
  aprovarTodasAction,
  type EstadoDaComparacao,
} from '@/app/(app)/estudio/[ideiaId]/canvas/[telaId]/actions'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { SeletorSegmentado } from '@/lib/ui/seletor-segmentado'
import { cn } from '@/lib/utils'
import type { CanvasNaTela } from '@/modules/estudio/canvas-queries'
import { EditorDoop } from './editor-doop'
import { Inspetor, type ElementoSelecionado } from './inspetor'
import { MapaDeTelas } from './mapa-de-telas'
import { Quadro } from './quadro'
import { Visualizador } from './visualizador'

/** Enquanto alguma versão ainda vai ao Doop (ou volta de lá), a tela se atualiza sozinha. */
export const ATUALIZAR_O_CANVAS_A_CADA_MS = 5000

type Modo = 'editar' | 'navegar'

const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-text-secondary'
const BOTAO =
  'inline-flex items-center gap-1.5 rounded-compacto border border-border-strong bg-surface px-2.5 py-1 text-xs font-semibold text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const FUNDO_DO_QUADRO =
  'bg-background [background-image:radial-gradient(var(--color-border-strong)_1px,transparent_1.2px)] [background-size:18px_18px]'

/** null até o primeiro efeito: o editor do Doop nunca monta no celular, nem por um instante. */
function useComputador(): boolean | null {
  const [computador, setComputador] = useState<boolean | null>(null)
  useEffect(() => {
    const mq =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1024px)') : null
    const ler = () => setComputador(mq ? mq.matches : true)
    ler()
    mq?.addEventListener('change', ler)
    return () => mq?.removeEventListener('change', ler)
  }, [])
  return computador
}

function SemCanvas({ ideiaId }: { ideiaId: string }) {
  const [estado, acao, abrindo] = useActionState<EstadoDoCanvas, FormData>(abrirCanvasAction, {})
  return (
    <form
      action={acao}
      className="mx-auto mt-16 flex max-w-sm flex-col items-center gap-3 text-center"
    >
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <p className="text-sm text-text-secondary">Ainda não há telas.</p>
      <button type="submit" disabled={abrindo} className={BOTAO}>
        Abrir o Canvas
      </button>
      {estado.erro ? (
        <p role="alert" className="text-xs text-erro">
          {estado.erro}
        </p>
      ) : null}
    </form>
  )
}

/** Tela 4 do protótipo: o Canvas da ideia, com o Doop embutido no computador e o visualizador próprio. */
/** "Aprovar todas" (Pergunta 9): só com "Desenhos: aprovar o conjunto". */
function AprovarTodas({ ideiaId, canvasId }: { ideiaId: string; canvasId: string }) {
  const [estado, acao, aprovando] = useActionState<EstadoDaComparacao, FormData>(
    aprovarTodasAction,
    {},
  )
  return (
    <form action={acao} className="flex items-center gap-2">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <input type="hidden" name="canvasId" value={canvasId} />
      <button type="submit" disabled={aprovando} className={BOTAO}>
        <CheckCheck aria-hidden="true" className="size-3.5" />
        Aprovar todas
      </button>
      {estado.feito ? (
        <span role="status" className="text-xs text-sucesso">
          {estado.feito}
        </span>
      ) : null}
      {estado.erro ? (
        <span role="alert" className="text-xs text-erro">
          {estado.erro}
        </span>
      ) : null}
    </form>
  )
}

export function Canvas({
  dados,
  telaInicial = null,
}: {
  dados: CanvasNaTela
  /** `?tela=<id>` ("Pedir outra mudança" e "Voltar ao Canvas" da comparação). */
  telaInicial?: string | null
}) {
  const router = useRouter()
  const computador = useComputador()
  const { ideia, canvas, doop, mapa, telas } = dados
  const [modo, setModo] = useState<Modo>('editar')
  const [escolhida, setEscolhida] = useState<string | null>(
    (telaInicial && telas.some((t) => t.id === telaInicial) ? telaInicial : null) ??
      telas[0]?.id ??
      null,
  )
  const [selecao, setSelecao] = useState<ElementoSelecionado | null>(null)
  const [selecionarNoFlow, setSelecionarNoFlow] = useState(false)
  const [editorFalhou, setEditorFalhou] = useState(false)
  const [folhaAberta, setFolhaAberta] = useState(false)

  const sincronizando = canvas?.sincronizando ?? false
  useEffect(() => {
    if (!sincronizando) return
    const t = setInterval(() => {
      if (!document.hidden) router.refresh()
    }, ATUALIZAR_O_CANVAS_A_CADA_MS)
    return () => clearInterval(t)
  }, [sincronizando, router])

  const tela = telas.find((t) => t.id === escolhida) ?? telas[0] ?? null
  const srcDoEditor =
    doop && tela?.frameId
      ? `${doop.url}?frame=${encodeURIComponent(tela.frameId)}`
      : (doop?.url ?? null)
  const usarDoop =
    modo === 'editar' &&
    computador === true &&
    srcDoEditor !== null &&
    !editorFalhou &&
    !selecionarNoFlow
  const selecionando = computador === false || selecionarNoFlow

  const aoFalhar = useCallback(() => setEditorFalhou(true), [])
  const escolher = (id: string) => {
    setEscolhida(id)
    if (!usarDoop && modo === 'editar') {
      document
        .getElementById(`prancha-${id}`)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'center' })
    }
  }
  const selecionar = (s: ElementoSelecionado) => {
    setSelecao(s)
    setEscolhida(s.telaId)
    if (computador === false) setFolhaAberta(true)
  }

  if (!canvas) {
    return (
      <div className="-m-6 min-h-[calc(100dvh-3.5rem)] md:min-h-dvh">
        <header className="border-b border-border bg-surface px-4 py-3 sm:px-[18px]">
          <h1 className="text-[17px] font-semibold text-text-primary">Canvas · {ideia.titulo}</h1>
        </header>
        <SemCanvas ideiaId={ideia.id} />
      </div>
    )
  }

  const inspetor = (
    <Inspetor
      ideiaId={ideia.id}
      tela={tela}
      telas={telas}
      selecao={selecao}
      doopUrl={doop?.url ?? null}
      aoSelecionar={selecionar}
    />
  )

  return (
    <div className="-m-6 flex min-h-[calc(100dvh-3.5rem)] flex-col [contain:inline-size] md:min-h-dvh">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-3.5 py-2.5 sm:px-[18px] sm:py-3">
        <h1 className="text-[17px] font-semibold text-text-primary">Canvas · {canvas.titulo}</h1>
        <SeletorSegmentado
          nome="modo"
          rotulo="Modo"
          opcoes={[
            { valor: 'editar', rotulo: 'Editar' },
            { valor: 'navegar', rotulo: 'Navegar' },
          ]}
          valor={modo}
          aoMudar={(v) => setModo(v as Modo)}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canvas.identidade ? (
            <span className={cn(CHIP, 'hidden lg:inline-flex')}>
              <Layers aria-hidden="true" className="size-3.5" />
              {`Identidade: ${canvas.identidade}`}
            </span>
          ) : null}
          {modo === 'editar' && computador === true ? (
            <button
              type="button"
              aria-pressed={selecionarNoFlow}
              onClick={() => setSelecionarNoFlow((v) => !v)}
              className={cn(BOTAO, selecionarNoFlow && 'bg-surface-subtle')}
            >
              <MousePointerClick aria-hidden="true" className="size-3.5" />
              Selecionar
            </button>
          ) : null}
          {tela && tela.versoes.length > 0 ? (
            <Link
              href={`/estudio/${ideia.id}/canvas/${encodeURIComponent(tela.id)}`}
              className={BOTAO}
            >
              <Columns2 aria-hidden="true" className="size-3.5" />
              Comparar versões
            </Link>
          ) : null}
          {ideia.aprovacaoVisual === 'conjunto' ? (
            <AprovarTodas ideiaId={ideia.id} canvasId={canvas.id} />
          ) : null}
          <button
            type="button"
            onClick={() => setFolhaAberta(true)}
            className={cn(BOTAO, 'lg:hidden')}
          >
            <PanelRight aria-hidden="true" className="size-3.5" />
            Pedir mudança
          </button>
          <Link href={`/estudio/${ideia.id}`} className={BOTAO}>
            <MessageSquare aria-hidden="true" className="size-3.5" />
            Conversa
          </Link>
        </div>
        {canvas.aviso ? (
          <p role="status" className="w-full text-xs text-text-secondary">
            {canvas.aviso}
          </p>
        ) : null}
      </header>

      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)_290px]">
        <MapaDeTelas mapa={mapa} telas={telas} escolhida={tela?.id ?? null} aoEscolher={escolher} />

        <div
          className={cn(
            'relative min-w-0',
            usarDoop ? 'bg-surface' : cn(FUNDO_DO_QUADRO, 'overflow-auto p-4 lg:p-[26px]'),
          )}
        >
          {telas.length === 0 ? (
            <p className="mt-16 text-center text-sm text-text-secondary">Ainda não há telas.</p>
          ) : modo === 'navegar' ? (
            <Visualizador
              ideiaId={ideia.id}
              telas={telas}
              escolhida={tela?.id ?? null}
              aoIr={setEscolhida}
            />
          ) : usarDoop ? (
            <EditorDoop src={srcDoEditor!} aoFalhar={aoFalhar} />
          ) : doop && computador === null ? null : (
            <>
              {editorFalhou && srcDoEditor ? (
                <p className="mb-4 flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                  Não consegui abrir o editor aqui.
                  <a
                    href={srcDoEditor}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-text-link"
                  >
                    Abrir o editor em outra aba
                    <ExternalLink aria-hidden="true" className="size-3.5" />
                  </a>
                </p>
              ) : null}
              <Quadro
                ideiaId={ideia.id}
                mapa={mapa}
                telas={telas}
                escolhida={tela?.id ?? null}
                selecionando={selecionando}
                aoSelecionar={selecionar}
              />
            </>
          )}
        </div>

        <aside
          aria-label="Pedir mudança"
          className="hidden min-w-0 border-l border-border bg-surface p-3.5 lg:block"
        >
          {inspetor}
        </aside>
      </div>

      <Sheet open={folhaAberta && computador === false} onOpenChange={setFolhaAberta}>
        <SheetContent side="bottom" className="max-h-[72dvh] overflow-y-auto px-4 pb-6 lg:hidden">
          <SheetHeader className="px-0">
            <SheetTitle>Pedir mudança</SheetTitle>
          </SheetHeader>
          {inspetor}
        </SheetContent>
      </Sheet>
    </div>
  )
}
