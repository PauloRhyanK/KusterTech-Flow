'use client'

import { useActionState, useState } from 'react'
import { BookOpen, Globe, Mic, Paperclip, SendHorizontal } from 'lucide-react'
import {
  liberarWebAction,
  responderAction,
  type EstadoDaConversa,
} from '@/app/(app)/estudio/[ideiaId]/actions'
import { cn } from '@/lib/utils'
import type { NomeDaFerramenta } from '@/modules/estudio/model'

const ICONE =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-compacto border border-border text-text-secondary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50'
const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60'

export interface PropsDoCompositor {
  ideiaId: string
  ferramentasManuais: { nome: NomeDaFerramenta; rotulo: string }[]
  webLiberada: boolean
  /** Ideia consolidada ou arquivada: só leitura. */
  fechada: boolean
}

function LiberarWeb({ ideiaId }: { ideiaId: string }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(liberarWebAction, {})
  return (
    <form action={acao} className="contents">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <button
        type="submit"
        disabled={enviando}
        title="O parceiro passa a poder pesquisar na web e abrir sites nesta ideia."
        className={cn(CHIP, 'border-border text-text-secondary hover:bg-surface-subtle')}
      >
        <Globe aria-hidden="true" className="size-3.5" />
        Liberar pesquisa e navegador
      </button>
      {estado.erro ? (
        <span role="alert" className="text-xs text-erro">
          {estado.erro}
        </span>
      ) : null}
    </form>
  )
}

export function Compositor({
  ideiaId,
  ferramentasManuais,
  webLiberada,
  fechada,
}: PropsDoCompositor) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(responderAction, {})
  const [pedidas, setPedidas] = useState<NomeDaFerramenta[]>([])
  const [enviadoVisto, setEnviadoVisto] = useState(estado.enviadoEm)
  // depois de um envio que deu certo, os chips voltam a desmarcados
  if (estado.enviadoEm !== enviadoVisto) {
    setEnviadoVisto(estado.enviadoEm)
    setPedidas([])
  }
  if (fechada) return null
  const alternar = (nome: NomeDaFerramenta) =>
    setPedidas((p) => (p.includes(nome) ? p.filter((n) => n !== nome) : [...p, nome]))

  return (
    <div className="border-t border-border bg-surface px-4 pb-3 pt-2.5 sm:px-6">
      <form action={acao} key={estado.enviadoEm ?? 0}>
        <input type="hidden" name="ideiaId" value={ideiaId} />
        {pedidas.map((p) => (
          <input key={p} type="hidden" name="ferramentasPedidas" value={p} />
        ))}
        <div className="flex items-end gap-1.5 rounded-amplo border border-border-strong bg-surface p-1.5">
          <button
            type="button"
            disabled
            aria-label="Anexar"
            title="Chega em breve"
            className={ICONE}
          >
            <Paperclip aria-hidden="true" className="size-4" />
          </button>
          <label htmlFor="estudio-mensagem" className="sr-only">
            Mensagem
          </label>
          <textarea
            id="estudio-mensagem"
            name="texto"
            rows={1}
            required
            maxLength={20_000}
            placeholder="Converse, peça opções, uma comparação…"
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] text-text-primary placeholder:text-text-tertiary focus-visible:outline-none"
          />
          <button
            type="button"
            disabled
            aria-label="Gravar áudio"
            title="Chega em breve"
            className={ICONE}
          >
            <Mic aria-hidden="true" className="size-4" />
          </button>
          <button
            type="submit"
            aria-label="Enviar"
            disabled={enviando}
            className={cn(
              ICONE,
              'border-action-primary bg-action-primary text-action-foreground hover:bg-action-hover',
            )}
          >
            <SendHorizontal aria-hidden="true" className="size-4" />
          </button>
        </div>
        {estado.erro ? (
          <p role="alert" className="mt-1.5 text-sm text-erro">
            {estado.erro}
          </p>
        ) : null}
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {ferramentasManuais.map((f) => {
          const marcada = pedidas.includes(f.nome)
          return (
            <button
              key={f.nome}
              type="button"
              aria-pressed={marcada}
              onClick={() => alternar(f.nome)}
              className={cn(
                CHIP,
                marcada
                  ? 'border-action-primary bg-surface-subtle font-semibold text-text-primary'
                  : 'border-border text-text-secondary hover:bg-surface-subtle',
              )}
            >
              <BookOpen aria-hidden="true" className="size-3.5" />
              {f.rotulo}
            </button>
          )
        })}
        {webLiberada ? (
          <span className={cn(CHIP, 'border-border text-text-secondary')}>
            <Globe aria-hidden="true" className="size-3.5" />
            Pesquisa liberada
          </span>
        ) : (
          <LiberarWeb ideiaId={ideiaId} />
        )}
      </div>
    </div>
  )
}
