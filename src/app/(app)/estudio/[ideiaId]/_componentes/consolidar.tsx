'use client'

import Link from 'next/link'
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
import { BOTAO } from './estilos-do-plano'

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
  /** A ideia já tem plano mestre (E13b): o botão leva a ele em vez de abrir a folha. */
  planoMestre?: boolean
  /** O roteiro aprovado (ou concluído) vale no lugar do plano: só o link dele, nada de consolidar (C1). */
  roteiro?: 'aprovado' | 'concluido' | null
}

/**
 * "Consolidar plano" (tela 3 do protótipo) e a folha que pede o plano (E13b): título, projeto (quando a ideia
 * não tem), repositório (quando há mais de um), telas e "Tem tela?". O turno `consolidar` decide entre uma
 * demanda só e um plano mestre; a tela 6 acompanha. A ideia sem projeto não bloqueia: a folha pede.
 */
export function Consolidar({
  ideiaId,
  motivo,
  dados,
  planoMestre = false,
  roteiro = null,
}: PropsDoConsolidar) {
  const [aberta, setAberta] = useState(false)
  if (roteiro !== null) {
    return (
      <Link href={`/estudio/${ideiaId}/aprovar`} className={BOTAO}>
        {roteiro === 'aprovado' ? 'Roteiro em andamento' : 'Roteiro concluído'}
      </Link>
    )
  }
  if (planoMestre) {
    return (
      <Link
        href={`/estudio/${ideiaId}/plano`}
        className="inline-flex items-center rounded-compacto bg-action-primary px-3.5 py-2 text-[13px] font-semibold text-action-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        Plano mestre
      </Link>
    )
  }
  const daDemanda = dados !== null && dados.demandaId !== null
  const pedeProjeto = dados !== null && !daDemanda && dados.projetoDaIdeia === null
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
              <SheetTitle>Consolidar plano</SheetTitle>
              <SheetDescription>
                As decisões aprovadas, os desenhos e o que ficou em aberto vão para o plano.
              </SheetDescription>
            </SheetHeader>
            {daDemanda ? (
              <FolhaDaDemanda ideiaId={ideiaId} />
            ) : (
              <Folha ideiaId={ideiaId} dados={dados} pedeProjeto={pedeProjeto} />
            )}
          </SheetContent>
        </Sheet>
      ) : null}
    </>
  )
}

/** A ideia que nasceu de uma demanda volta para ela: só o botão, sem projeto, repositório nem tela. */
function FolhaDaDemanda({ ideiaId }: { ideiaId: string }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(consolidarAction, {})
  return (
    <form action={acao} className="space-y-5">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      {estado.erro ? (
        <p role="alert" className="text-sm text-erro">
          {estado.erro}
        </p>
      ) : null}
      <div className="space-y-2">
        <Button type="submit" aria-busy={enviando} disabled={enviando}>
          Consolidar
        </Button>
        <p className="text-xs text-text-secondary">
          O que foi decidido volta para a demanda de origem; nenhuma demanda nova é criada.
        </p>
      </div>
    </form>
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
  const [telas, setTelas] = useState<string[]>(() =>
    (dados.telas ?? []).filter((t) => t.motivo === null).map((t) => t.id),
  )
  const projeto = dados.projetos.find((p) => p.id === projetoId)
  const marcar = (id: string, sim: boolean) =>
    setTelas((atual) => (sim ? [...atual, id] : atual.filter((x) => x !== id)))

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

      {dados.telas !== null ? (
        <TelasDaDemanda telas={dados.telas} marcadas={telas} marcar={marcar} />
      ) : null}

      {telas.length > 0 ? (
        // com telas aprovadas a demanda tem tela: a pergunta já está respondida
        <input type="hidden" name="temTela" value="sim" />
      ) : (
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
      )}

      <div className="space-y-2">
        <Button type="submit" aria-busy={enviando} disabled={enviando}>
          Consolidar
        </Button>
        <p className="text-xs text-text-secondary">
          O parceiro decide: pedido pequeno sai como uma demanda só; grande vira um plano mestre.
        </p>
      </div>
    </form>
  )
}

/**
 * "Telas desta demanda" (E10; tela 8 do protótipo): as aprovadas vêm marcadas; as outras ficam desabilitadas
 * com o motivo (versão esperando o dono ou nunca aprovada).
 */
function TelasDaDemanda({
  telas,
  marcadas,
  marcar,
}: {
  telas: NonNullable<DadosDaConsolidacao['telas']>
  marcadas: string[]
  marcar: (id: string, sim: boolean) => void
}) {
  const aprovadas = telas.filter((t) => t.motivo === null).length
  return (
    <fieldset className="space-y-2">
      <legend className={ROTULO}>Telas desta demanda</legend>
      <p className="text-xs text-text-secondary">
        {aprovadas} de {telas.length} {telas.length === 1 ? 'aprovada' : 'aprovadas'}
      </p>
      {telas.length === 0 ? (
        <p className="text-sm text-text-secondary">O Canvas ainda não tem telas.</p>
      ) : (
        <ul className="space-y-1.5">
          {telas.map((t) => (
            <li key={t.id}>
              <label
                className={`flex items-start gap-2.5 rounded-compacto border border-border px-3 py-2 text-sm ${
                  t.motivo === null ? 'cursor-pointer text-text-primary' : 'text-text-tertiary'
                }`}
              >
                <input
                  type="checkbox"
                  name="telas"
                  value={t.id}
                  disabled={t.motivo !== null}
                  checked={marcadas.includes(t.id)}
                  onChange={(e) => marcar(t.id, e.target.checked)}
                  aria-describedby={t.motivo ? `tela-motivo-${t.id}` : undefined}
                  className="mt-0.5 size-4 accent-action-primary"
                />
                <span className="min-w-0">
                  <span className="block">
                    Tela {t.n} · {t.nome}
                    {t.versao !== null ? ` · v${t.versao}` : ''}
                  </span>
                  {t.motivo ? (
                    <span id={`tela-motivo-${t.id}`} className="block text-xs text-text-secondary">
                      {t.motivo}
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-text-secondary">É protótipo, não código pronto.</p>
    </fieldset>
  )
}
