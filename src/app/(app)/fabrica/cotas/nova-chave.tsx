'use client'

import { type FormEvent, startTransition, useActionState, useCallback, useState } from 'react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { adicionarChaveAction, type EstadoDaConta } from './actions'

const CAMPO = 'mb-1.5 block text-[13px] font-semibold text-text-primary'
const ENTRADA =
  'w-full rounded-compacto border border-border-strong bg-surface-subtle px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'

/**
 * O bloco "+ Adicionar chave de API" no fim da lista de cartões (desenho 1) e a folha "Nova chave de API"
 * (desenho 2). Sem vaga livre o bloco só avisa e não abre nada.
 */
export function NovaChave({ vagasLivres }: { vagasLivres: number }) {
  const [aberta, setAberta] = useState(false)
  const fechar = useCallback(() => setAberta(false), [])

  if (vagasLivres <= 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border px-4 py-3 text-sm text-text-tertiary">
        Sem vaga na oficina
        <small className="block text-xs">
          Peça mais vagas para a oficina e elas aparecem aqui.
        </small>
      </p>
    )
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setAberta(true)}
        className="flex w-full flex-col items-start rounded-2xl border border-dashed border-border-strong px-4 py-3 text-left text-sm font-semibold text-action-primary transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        + Adicionar chave de API
        <small className="text-xs font-normal text-text-tertiary">
          {vagasLivres === 1 ? '1 vaga livre' : `${vagasLivres} vagas livres`}
        </small>
      </button>
      <Sheet open={aberta} onOpenChange={setAberta}>
        <SheetContent
          side="right"
          className="overflow-y-auto bg-surface-elevated px-5 pb-6 data-[side=right]:w-full data-[side=right]:sm:max-w-[420px]"
        >
          <FolhaNovaChave aoTerminar={fechar} />
        </SheetContent>
      </Sheet>
    </>
  )
}

export function FolhaNovaChave({ aoTerminar }: { aoTerminar: () => void }) {
  const [rotulo, setRotulo] = useState('')
  const [chave, setChave] = useState('')
  const [estado, adicionar, enviando] = useActionState<EstadoDaConta, FormData>(
    async (anterior, form) => {
      const r = await adicionarChaveAction(anterior, form)
      // a chave nunca fica na tela: some do campo ao terminar, com sucesso ou erro de formato
      setChave('')
      if (r.sucesso) {
        setRotulo('')
        aoTerminar()
      }
      return r
    },
    {},
  )
  // Sem `action` no <form>: campos controlados e o reset automático do React 19 não combinam.
  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    startTransition(() => adicionar(form))
  }

  return (
    <div className="space-y-4">
      <SheetHeader className="px-0 pb-0">
        <SheetTitle className="text-base font-semibold text-text-primary">
          Nova chave de API
        </SheetTitle>
        <SheetDescription className="text-xs text-text-tertiary">
          Um nome e a chave. Só isso.
        </SheetDescription>
      </SheetHeader>
      <form onSubmit={enviar} className="space-y-4">
        <div>
          <label htmlFor="nova-chave-rotulo" className={CAMPO}>
            Nome
          </label>
          <input
            id="nova-chave-rotulo"
            name="rotulo"
            value={rotulo}
            onChange={(e) => setRotulo(e.target.value)}
            maxLength={40}
            required
            placeholder="Chave do cliente X"
            className={ENTRADA}
          />
        </div>
        <div>
          <label htmlFor="nova-chave-chave" className={CAMPO}>
            Chave da Anthropic
          </label>
          <input
            id="nova-chave-chave"
            name="chaveApi"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            value={chave}
            onChange={(e) => setChave(e.target.value)}
            placeholder="sk-ant-••••••••••••••••"
            className={`${ENTRADA} font-mono placeholder:text-text-tertiary`}
          />
          <p className="mt-1.5 text-xs text-text-secondary">
            Fica cifrada no Flow. Depois de salva, ninguém vê a chave inteira.
          </p>
        </div>
        <MensagensDeEstado estado={{ erro: estado.erro }} />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={aoTerminar}>
            Cancelar
          </Button>
          <Button type="submit" aria-busy={enviando} disabled={enviando}>
            Adicionar
          </Button>
        </div>
      </form>
    </div>
  )
}
