'use client'

import { useActionState, useState } from 'react'
import { Shield, Users } from 'lucide-react'
import {
  cancelarEspecialistaAction,
  pedirEspecialistaAction,
  type EstadoDaConversa,
} from '@/app/(app)/estudio/[ideiaId]/actions'
import { Button } from '@/components/ui/button'
import { CartaoDeOpcao } from '@/lib/ui/cartao-de-opcao'
import { FolhaCurta } from '@/lib/ui/folha-curta'
import { cn } from '@/lib/utils'
import type { PedidoNaFila, TelaDaConversa } from '@/modules/estudio/queries'

const ROTULO = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-text-tertiary'
const CHIP =
  'inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-text-secondary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

/** O chip "Especialista" do compositor e a folha "Chamar especialista" (desenho 9 A). */
export function ChamarEspecialista({
  ideiaId,
  especialistas,
}: {
  ideiaId: string
  especialistas: TelaDaConversa['especialistas']
}) {
  const [aberta, setAberta] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAberta(true)} className={CHIP}>
        <Users aria-hidden="true" className="size-3.5" />
        Especialista
      </button>
      <FolhaCurta aberta={aberta} aoMudar={setAberta} titulo="Chamar especialista">
        <FolhaDoEspecialista
          ideiaId={ideiaId}
          especialistas={especialistas}
          aoTerminar={() => setAberta(false)}
        />
      </FolhaCurta>
    </>
  )
}

export function FolhaDoEspecialista({
  ideiaId,
  especialistas,
  aoTerminar,
}: {
  ideiaId: string
  especialistas: TelaDaConversa['especialistas']
  aoTerminar: () => void
}) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(
    pedirEspecialistaAction,
    {},
  )
  const [visto, setVisto] = useState(estado.enviadoEm)
  // pedido aceito: a folha fecha e a conversa mostra "… está na fila…"
  if (estado.enviadoEm !== visto) {
    setVisto(estado.enviadoEm)
    if (estado.enviadoEm !== undefined) aoTerminar()
  }
  const semModelo = especialistas.padrao === null
  return (
    <form action={acao} className="grid gap-4">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <fieldset>
        <legend className={ROTULO}>Quem</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {especialistas.papeis.map((p, i) => (
            <CartaoDeOpcao
              key={p.valor}
              tipo="radio"
              nome="papel"
              valor={p.valor}
              titulo={p.rotulo}
              ajuda={p.ajuda}
              marcado={i === 0}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className={ROTULO}>Quem responde</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {especialistas.modelos.map((m) => (
            <CartaoDeOpcao
              key={m.valor}
              tipo="radio"
              nome="modelo"
              valor={m.valor}
              titulo={m.rotulo}
              ajuda={m.nota ?? ''}
              desabilitado={!m.ligado}
              marcado={m.valor === especialistas.padrao}
            />
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`pergunta-${ideiaId}`} className={ROTULO}>
          O que perguntar (opcional)
        </label>
        <textarea
          id={`pergunta-${ideiaId}`}
          name="pergunta"
          maxLength={500}
          placeholder="Ex.: o que pode dar errado com os dados dos pacientes?"
          className="min-h-16 w-full resize-y rounded-compacto border border-border-strong bg-background px-2.5 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
      </div>
      {estado.erro ? (
        <p role="alert" className="text-sm text-erro">
          {estado.erro}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          aria-busy={enviando}
          disabled={enviando || semModelo || especialistas.papeis.length === 0}
        >
          Chamar
        </Button>
        <Button type="button" variant="ghost" onClick={aoTerminar}>
          Cancelar
        </Button>
        {semModelo ? (
          <span className="text-xs text-text-secondary">Nenhuma conta ligada responde agora.</span>
        ) : null}
      </div>
    </form>
  )
}

/** "Especialista em segurança está na fila…" com "Cancelar" (só enquanto não começou a responder). */
export function PedidoNaFilaLinha({ ideiaId, p }: { ideiaId: string; p: PedidoNaFila }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(
    cancelarEspecialistaAction,
    {},
  )
  return (
    <form
      action={acao}
      role="status"
      className="flex flex-wrap items-center gap-2.5 rounded-padrao border border-border bg-surface px-3 py-2.5 text-[13px] text-text-primary"
    >
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <input type="hidden" name="pedidoId" value={p.id} />
      <Shield aria-hidden="true" className="size-3.5 text-execucao" />
      <span>
        <b className="font-semibold">{p.rotulo}</b>{' '}
        {p.estado === 'aberto' ? 'está na fila…' : 'está respondendo…'}
      </span>
      {p.estado === 'aberto' ? (
        <button
          type="submit"
          disabled={enviando}
          className={cn(
            'ml-auto rounded-compacto px-2.5 py-1 text-xs font-semibold text-text-secondary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60',
          )}
        >
          Cancelar
        </button>
      ) : null}
      {estado.erro ? (
        <span role="alert" className="w-full text-xs text-erro">
          {estado.erro}
        </span>
      ) : null}
    </form>
  )
}
