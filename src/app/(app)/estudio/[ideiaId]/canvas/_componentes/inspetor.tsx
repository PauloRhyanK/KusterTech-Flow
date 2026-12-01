'use client'

import Link from 'next/link'
import { useActionState, useId, useState, type FormEvent } from 'react'
import { Check } from 'lucide-react'
import {
  pedirMudancaAction,
  type EstadoDoInspetor,
} from '@/app/(app)/estudio/[ideiaId]/canvas/actions'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { cn } from '@/lib/utils'
import { lerLinkDoElemento, rotuloDaVersao, versaoVigente } from '@/modules/estudio/canvas'
import type { TelaNoCanvas } from '@/modules/estudio/canvas-queries'

export interface ElementoSelecionado {
  telaId: string
  /** `data-doop-id` do elemento (ou do ancestral mais próximo), quando há. */
  doopId: string | null
  /** Seletor posicional; vale só para a versão em que foi tirado. */
  seletor: string
  nome: string
  texto: string
}

const ROTULO = 'text-[11px] font-semibold uppercase tracking-wide text-text-tertiary'
const BOTAO =
  'inline-flex items-center rounded-compacto border border-border-strong bg-surface px-2.5 py-1 text-xs font-semibold text-text-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'
const BOTAO_PRIMARIO =
  'inline-flex items-center rounded-compacto bg-action-primary px-2.5 py-1 text-xs font-semibold text-action-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-60'
const ERRO_DO_LINK = 'Esse link não é de um elemento deste Canvas.'

/** O canvas do Doop do link do editor (`…/c/<id>`). */
function canvasDoDoop(url: string): string | null {
  try {
    const m = /^\/c\/([^/]+)\/?$/.exec(new URL(url).pathname)
    return m ? decodeURIComponent(m[1]!) : null
  } catch {
    return null
  }
}

function LinkDoElemento({
  doopUrl,
  telas,
  aoSelecionar,
}: {
  doopUrl: string
  telas: TelaNoCanvas[]
  aoSelecionar: (s: ElementoSelecionado) => void
}) {
  const id = useId()
  const [link, setLink] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const usar = (e: FormEvent) => {
    e.preventDefault()
    const lido = lerLinkDoElemento(link, doopUrl)
    const tela = lido ? telas.find((t) => t.frameId !== null && t.frameId === lido.frame) : null
    if (!lido || !tela || lido.canvas !== canvasDoDoop(doopUrl)) {
      setErro(ERRO_DO_LINK)
      return
    }
    setErro(null)
    setLink('')
    aoSelecionar({
      telaId: tela.id,
      doopId: lido.elemento,
      seletor: `[data-doop-id="${lido.elemento}"]`,
      nome: 'Elemento do Doop',
      texto: '',
    })
  }
  return (
    <form onSubmit={usar} className="mt-3 grid gap-1.5">
      <label htmlFor={id} className="text-xs text-text-secondary">
        Ou cole o link do elemento do Doop
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={link}
          onChange={(e) => setLink(e.target.value)}
          inputMode="url"
          autoComplete="off"
          className="min-w-0 flex-1 rounded-compacto border border-border-strong bg-background px-2 py-1 text-xs text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
        <button type="submit" className={BOTAO}>
          Usar o link
        </button>
      </div>
      {erro ? (
        <p role="alert" className="text-xs text-erro">
          {erro}
        </p>
      ) : null}
    </form>
  )
}

/**
 * "Pedir ao parceiro" (tela 4): o texto do pedido sobre a versão vigente da tela do elemento escolhido. Depois do
 * envio, a confirmação com a próxima versão; o motivo de recusa aparece aqui mesmo.
 */
function PedirMudanca({
  ideiaId,
  selecao,
  tela,
}: {
  ideiaId: string
  selecao: ElementoSelecionado
  tela: TelaNoCanvas | undefined
}) {
  const idPedido = useId()
  const [texto, setTexto] = useState('')
  const [estado, acao, enviando] = useActionState<EstadoDoInspetor, FormData>(
    async (anterior, form) => {
      const r = await pedirMudancaAction(anterior, form)
      if (r.enviado) setTexto('')
      return r
    },
    {},
  )
  const base = tela ? versaoVigente(tela.versoes) : null
  const pendente = tela?.pedido ?? null
  const elemento = {
    doopId: selecao.doopId,
    seletor: selecao.seletor,
    nome: selecao.nome,
    texto: selecao.texto,
  }
  return (
    <form action={acao} className="mt-2">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <input type="hidden" name="telaId" value={selecao.telaId} />
      <input type="hidden" name="versaoBaseId" value={base?.id ?? ''} />
      <input type="hidden" name="elemento" value={JSON.stringify(elemento)} />
      <p className="text-xs text-text-secondary">Selecionado</p>
      <p className="text-sm text-text-primary">
        <strong className="font-semibold">{selecao.nome}</strong> ·{' '}
        <span className="text-text-secondary">Tela {tela?.n ?? '?'}</span>
      </p>
      <label htmlFor={idPedido} className="sr-only">
        O que mudar
      </label>
      <textarea
        id={idPedido}
        name="texto"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        maxLength={1000}
        placeholder="Ex.: deixar maior e escrever 'Quero este horário'"
        className="mt-2 min-h-[76px] w-full resize-y rounded-padrao border border-border-strong bg-background px-2.5 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={enviando || texto.trim() === '' || !base || pendente !== null}
          className={BOTAO_PRIMARIO}
        >
          Pedir ao parceiro
        </button>
        <span className="text-xs text-text-tertiary">Gera uma nova versão só desta tela.</span>
      </div>
      {estado.erro ? (
        <p role="alert" className="mt-2 text-xs text-erro">
          {estado.erro}
        </p>
      ) : null}
      {estado.enviado ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-sucesso">
          <Check aria-hidden="true" className="size-3.5" />
          {`Pedido enviado. A v${estado.enviado.versao} da tela ${estado.enviado.tela} aparece aqui.`}
        </p>
      ) : null}
    </form>
  )
}

/** Coluna direita do Canvas (folha de baixo no celular): pedir mudança e as versões da tela escolhida. */
export function Inspetor({
  ideiaId,
  tela,
  telas,
  selecao,
  doopUrl,
  aoSelecionar,
}: {
  ideiaId: string
  tela: TelaNoCanvas | null
  telas: TelaNoCanvas[]
  selecao: ElementoSelecionado | null
  doopUrl: string | null
  aoSelecionar: (s: ElementoSelecionado) => void
}) {
  const daSelecao = selecao ? telas.find((t) => t.id === selecao.telaId) : undefined
  const pendente = (daSelecao ?? tela)?.pedido ?? null
  return (
    <div className="flex flex-col gap-4">
      <section>
        <h2 className={ROTULO}>Pedir mudança</h2>
        {selecao ? (
          <PedirMudanca
            key={`${selecao.telaId}:${selecao.seletor}`}
            ideiaId={ideiaId}
            selecao={selecao}
            tela={daSelecao}
          />
        ) : (
          <p className="mt-2 rounded-padrao border border-dashed border-border-strong p-3.5 text-center text-[13px] text-text-secondary">
            Toque num elemento da tela para pedir uma mudança só nele.
          </p>
        )}
        {pendente ? (
          <p role="status" className="mt-2 text-xs text-text-secondary">
            {pendente.espera}
          </p>
        ) : null}
        {doopUrl ? (
          <LinkDoElemento doopUrl={doopUrl} telas={telas} aoSelecionar={aoSelecionar} />
        ) : null}
      </section>

      {tela ? (
        <section className="border-t border-border pt-4">
          <h2 id="esta-tela" className={ROTULO}>
            Esta tela
          </h2>
          <p className="mt-1 text-xs text-text-secondary">
            {tela.n} · {tela.nome}
          </p>
          {tela.versoes.length === 0 ? (
            <p className="mt-2 text-[13px] text-text-secondary">Ainda sem versão.</p>
          ) : (
            <ul aria-labelledby="esta-tela" className="mt-2 grid gap-1.5">
              {tela.versoes.map((v) => {
                const rotulo = rotuloDaVersao(v.estado)
                return (
                  <li
                    key={v.id}
                    className={cn(
                      'grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-2 rounded-compacto border px-2 py-1.5 text-xs',
                      v.id === tela.atualId ? 'border-action-primary' : 'border-border',
                    )}
                  >
                    <span className="font-mono font-medium text-text-primary">v{v.numero}</span>
                    <span className="truncate text-text-secondary">{v.resumo}</span>
                    {rotulo.tom === 'neutro' ? (
                      <span className="text-text-tertiary">{rotulo.texto}</span>
                    ) : (
                      <BadgeDeEstado tom={rotulo.tom}>{rotulo.texto}</BadgeDeEstado>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          <LinksDaComparacao ideiaId={ideiaId} tela={tela} />
        </section>
      ) : null}
    </div>
  )
}

/** "Revisar vN" (a proposta contra a aprovada) e "Comparar com vM" (tela 5). */
function LinksDaComparacao({ ideiaId, tela }: { ideiaId: string; tela: TelaNoCanvas }) {
  const vigente = versaoVigente(tela.versoes)
  if (!vigente) return null
  const aprovada = tela.versoes.find((v) => v.estado === 'aprovada')
  const outra =
    aprovada && aprovada.id !== vigente.id
      ? aprovada
      : tela.versoes.find((v) => v.numero < vigente.numero)
  const pagina = `/estudio/${ideiaId}/canvas/${encodeURIComponent(tela.id)}`
  if (vigente.estado !== 'proposta' && !outra) return null
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {vigente.estado === 'proposta' ? (
        <Link href={pagina} className={BOTAO_PRIMARIO}>
          Revisar v{vigente.numero}
        </Link>
      ) : null}
      {outra ? (
        <Link href={`${pagina}?a=${outra.numero}&b=${vigente.numero}`} className={BOTAO}>
          Comparar com v{outra.numero}
        </Link>
      ) : null}
    </div>
  )
}
