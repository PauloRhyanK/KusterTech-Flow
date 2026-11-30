'use client'

import { useActionState, useState } from 'react'
import { consolidarAction, type EstadoDaConversa } from '@/app/(app)/estudio/[ideiaId]/actions'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { MOTIVO_SEM_PROJETO } from '@/modules/estudio/model'
import type { DadosDaConsolidacao } from '@/modules/estudio/queries'

const CAMPO =
  'w-full rounded-compacto border border-border bg-surface px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface'
const ROTULO = 'block text-sm font-medium text-text-primary'
// as pílulas do formulário de demanda
const PILULA =
  'cursor-pointer rounded-full border border-border-strong px-3.5 py-1.5 text-sm font-[550] text-text-primary has-[:checked]:border-text-primary has-[:checked]:bg-text-primary has-[:checked]:text-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus-ring'

export const SEM_PROJETO_DO_MOTOR_NOVO =
  'Nenhum projeto usa o motor novo; mude o motor de um projeto para consolidar.'

export interface PropsDoConsolidar {
  ideiaId: string
  /** Motivo de `podeConsolidar`; `null` quando pode. */
  motivo: string | null
  dados: DadosDaConsolidacao | null
}

/**
 * "Consolidar plano" (tela 3 do protótipo) e a folha que cria a demanda: título, projeto (quando a ideia
 * não tem), repositório (quando há mais de um) e "Tem tela?". A ideia sem projeto não bloqueia: a folha pede.
 */
export function Consolidar({ ideiaId, motivo, dados }: PropsDoConsolidar) {
  const [aberta, setAberta] = useState(false)
  const pedeProjeto = dados !== null && dados.projetoDaIdeia === null
  const bloqueio =
    motivo === MOTIVO_SEM_PROJETO && pedeProjeto
      ? dados.projetos.length === 0
        ? SEM_PROJETO_DO_MOTOR_NOVO
        : null
      : motivo

  return (
    <>
      <button
        type="button"
        disabled={bloqueio !== null || dados === null}
        title={bloqueio ?? undefined}
        onClick={() => setAberta(true)}
        className="inline-flex items-center rounded-compacto bg-action-primary px-3.5 py-2 text-[13px] font-semibold text-action-foreground disabled:cursor-not-allowed disabled:opacity-60"
      >
        Consolidar plano
      </button>
      {dados !== null ? (
        <Sheet open={aberta} onOpenChange={setAberta}>
          <SheetContent side="right" className="w-full overflow-y-auto px-4 pb-6 sm:max-w-md">
            <SheetHeader className="px-0">
              <SheetTitle>Consolidar em uma demanda</SheetTitle>
              <SheetDescription>
                As decisões aprovadas e o que ficou em aberto vão na descrição.
              </SheetDescription>
            </SheetHeader>
            <Folha ideiaId={ideiaId} dados={dados} pedeProjeto={pedeProjeto} />
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  )
}

function Folha({
  ideiaId,
  dados,
  pedeProjeto,
}: {
  ideiaId: string
  dados: DadosDaConsolidacao
  pedeProjeto: boolean
}) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(consolidarAction, {})
  const [titulo, setTitulo] = useState(dados.tituloPadrao)
  const [projetoId, setProjetoId] = useState(pedeProjeto ? '' : (dados.projetos[0]?.id ?? ''))
  const [temTela, setTemTela] = useState(dados.temTela === false ? 'nao' : 'sim')
  const projeto = dados.projetos.find((p) => p.id === projetoId)

  return (
    <form action={acao} className="space-y-5">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      {estado.erro ? (
        <p role="alert" className="text-sm text-erro">
          {estado.erro}
        </p>
      ) : null}

      <div className="space-y-1">
        <label htmlFor="consolidar-titulo" className={ROTULO}>
          Título da demanda
        </label>
        <input
          id="consolidar-titulo"
          name="titulo"
          type="text"
          required
          maxLength={120}
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          className={CAMPO}
        />
      </div>

      {pedeProjeto ? (
        <div className="space-y-1">
          <label htmlFor="consolidar-projeto" className={ROTULO}>
            Projeto
          </label>
          <select
            id="consolidar-projeto"
            name="projetoId"
            required
            value={projetoId}
            onChange={(e) => setProjetoId(e.target.value)}
            className={CAMPO}
          >
            <option value="" disabled>
              Escolha o projeto
            </option>
            {dados.projetos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {projeto && projeto.repositorios.length > 1 ? (
        <div className="space-y-1">
          <label htmlFor="consolidar-repositorio" className={ROTULO}>
            Repositório
          </label>
          {/* `key` recomeça no primeiro repositório ao trocar de projeto. */}
          <select
            key={projeto.id}
            id="consolidar-repositorio"
            name="repositorioId"
            required
            defaultValue={projeto.repositorios[0]!.id}
            className={CAMPO}
          >
            {projeto.repositorios.map((r) => (
              <option key={r.id} value={r.id}>
                {r.nome}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <fieldset className="space-y-2">
        <legend className={ROTULO}>Tem tela?</legend>
        <div className="flex flex-wrap gap-2">
          {[
            { valor: 'sim', rotulo: 'Sim' },
            { valor: 'nao', rotulo: 'Não' },
          ].map((o) => (
            <label key={o.valor} className={PILULA}>
              <input
                type="radio"
                name="temTela"
                value={o.valor}
                checked={temTela === o.valor}
                onChange={() => setTemTela(o.valor)}
                className="sr-only"
              />
              {o.rotulo}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-2">
        <Button type="submit" aria-busy={enviando} disabled={enviando}>
          Criar a demanda
        </Button>
        <p className="text-xs text-text-secondary">
          A Fábrica segue o fluxo de hoje: plano, crítica e a sua aprovação.
        </p>
      </div>
    </form>
  )
}
