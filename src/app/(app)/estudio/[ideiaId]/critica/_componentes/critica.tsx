'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState, useCallback, useEffect, useState } from 'react'
import { Check, Clock, List } from 'lucide-react'
import {
  decidirAchadoAction,
  pedirCorrecaoAction,
  type EstadoDaCritica,
} from '@/app/(app)/estudio/[ideiaId]/critica/actions'
import { BadgeDeEstado } from '@/lib/ui/badge-de-estado'
import { FolhaCurta } from '@/lib/ui/folha-curta'
import { cn } from '@/lib/utils'
import type { CriticaNaTela } from '@/modules/estudio/critica-queries'
import type { AcaoNoAchado, AchadoNaTela } from '@/modules/estudio/plano-mestre'

/** Enquanto o crítico ou o planejador trabalham, a tela se atualiza sozinha. */
export const ATUALIZAR_A_CADA_MS = 4000

const BOTAO =
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-compacto border px-3.5 py-2 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-60'
const PRIMARIO = `${BOTAO} border-action-primary bg-action-primary text-action-foreground hover:bg-action-hover`
const SECUNDARIO = `${BOTAO} border-border-strong bg-surface text-text-primary hover:border-text-tertiary`
const FANTASMA = `${BOTAO} border-transparent bg-transparent text-text-secondary hover:bg-surface-subtle`
const PEQUENO = 'px-2.5 py-1.5 text-xs'
const ROTULO = 'text-[11px] font-semibold uppercase tracking-wide text-text-tertiary'
const CARTAO = 'rounded-padrao border border-border bg-surface p-4'

/** O que fica escrito depois da decisão (protótipo: "Registrado. Vai junto na aprovação."). */
function resultado(acao: AcaoNoAchado): string {
  return acao === 'corrigir'
    ? 'Pedido ao planejador. Ele refaz esta parte.'
    : 'Registrado. Vai junto na aprovação.'
}

const semPonto = (t: string) => t.replace(/[.!?]+$/, '')

/** A folha curta da nota (desenho 9 C): "Aceitar como risco" de um importante ou "Discordar" de um bloqueador. */
function FolhaDaNota({
  ideiaId,
  revisaoId,
  achado,
  acao,
  aberta,
  aoMudar,
}: {
  ideiaId: string
  revisaoId: string
  achado: AchadoNaTela
  acao: 'aceitar_risco' | 'discordar'
  aberta: boolean
  aoMudar: (aberta: boolean) => void
}) {
  const [estado, enviar, enviando] = useActionState<EstadoDaCritica, FormData>(
    decidirAchadoAction,
    {},
  )
  // decisão gravada: a folha fecha
  useEffect(() => {
    if (estado.feitoEm !== undefined) aoMudar(false)
  }, [estado.feitoEm, aoMudar])
  const risco = acao === 'aceitar_risco'
  const idDaNota = `nota-${achado.indice}`
  return (
    <FolhaCurta
      aberta={aberta}
      aoMudar={aoMudar}
      rotulo={risco ? 'Importante' : 'Bloqueador'}
      titulo={
        risco
          ? `Aceitar "${semPonto(achado.titulo)}" como risco?`
          : `Discordar de "${semPonto(achado.titulo)}"?`
      }
    >
      <form action={enviar} className="grid gap-3">
        <input type="hidden" name="ideiaId" value={ideiaId} />
        <input type="hidden" name="revisaoId" value={revisaoId} />
        <input type="hidden" name="indice" value={achado.indice} />
        <input type="hidden" name="acao" value={acao} />
        <div>
          <label htmlFor={idDaNota} className={cn(ROTULO, 'mb-1.5 block')}>
            {risco ? 'Por quê (opcional)' : 'Por que não é um problema? (opcional)'}
          </label>
          <textarea
            id={idDaNota}
            name="nota"
            maxLength={1000}
            placeholder={
              risco
                ? 'Ex.: a clínica atende poucos pacientes; resolvemos depois se acontecer.'
                : 'Ex.: o painel já fica atrás do login da recepção.'
            }
            className="min-h-16 w-full resize-y rounded-compacto border border-border-strong bg-background px-2.5 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>
        {estado.erro ? (
          <p role="alert" className="text-sm text-erro">
            {estado.erro}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={enviando} className={PRIMARIO}>
            {risco ? 'Aceitar como risco' : 'Discordar'}
          </button>
          <button type="button" onClick={() => aoMudar(false)} className={FANTASMA}>
            Voltar
          </button>
        </div>
      </form>
    </FolhaCurta>
  )
}

function Achado({
  ideiaId,
  revisaoId,
  a,
  decidir,
}: {
  ideiaId: string
  revisaoId: string | null
  a: AchadoNaTela
  decidir: boolean
}) {
  const [estado, enviar, enviando] = useActionState<EstadoDaCritica, FormData>(
    decidirAchadoAction,
    {},
  )
  const [nota, setNota] = useState<'aceitar_risco' | 'discordar' | null>(null)
  const fecharNota = useCallback((aberta: boolean) => {
    if (!aberta) setNota(null)
  }, [])
  const bloqueador = a.classe === 'bloqueador'
  const feito = a.decisao !== null
  return (
    <article
      className={cn(
        'grid gap-1.5 rounded-padrao border border-l-[3px] border-border bg-surface px-3.5 py-3',
        bloqueador ? 'border-l-erro' : 'border-l-atencao',
        feito && 'opacity-65',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <strong className="text-sm font-semibold text-text-primary">{a.titulo}</strong>
        <BadgeDeEstado tom={bloqueador ? 'erro' : 'atencao'} className="shrink-0">
          {bloqueador ? 'Bloqueador' : 'Importante'}
        </BadgeDeEstado>
      </div>
      {a.detalhe ? <p className="text-xs text-text-secondary">{a.detalhe}</p> : null}
      {a.decisao ? (
        <p className="flex items-start gap-1.5 text-xs text-sucesso">
          <Check aria-hidden="true" className="mt-px size-3.5 shrink-0" />
          <span>
            {resultado(a.decisao.acao)}
            {a.decisao.nota ? (
              <span className="block text-text-secondary">{a.decisao.nota}</span>
            ) : null}
          </span>
        </p>
      ) : decidir && revisaoId !== null ? (
        <form action={enviar} className="flex flex-wrap gap-1.5">
          <input type="hidden" name="ideiaId" value={ideiaId} />
          <input type="hidden" name="revisaoId" value={revisaoId} />
          <input type="hidden" name="indice" value={a.indice} />
          <input type="hidden" name="nota" value="" />
          <button
            type="submit"
            name="acao"
            value="corrigir"
            disabled={enviando}
            className={cn(bloqueador ? PRIMARIO : SECUNDARIO, PEQUENO)}
          >
            {bloqueador ? 'Pedir correção ao planejador' : 'Corrigir'}
          </button>
          <button
            type="button"
            onClick={() => setNota(bloqueador ? 'discordar' : 'aceitar_risco')}
            className={cn(bloqueador ? FANTASMA : SECUNDARIO, PEQUENO)}
          >
            {bloqueador ? 'Discordar' : 'Aceitar como risco'}
          </button>
          {estado.erro ? (
            <p role="alert" className="w-full text-xs text-erro">
              {estado.erro}
            </p>
          ) : null}
        </form>
      ) : null}
      {revisaoId !== null && nota !== null ? (
        <FolhaDaNota
          ideiaId={ideiaId}
          revisaoId={revisaoId}
          achado={a}
          acao={nota}
          aberta
          aoMudar={fecharNota}
        />
      ) : null}
    </article>
  )
}

function PedirCorrecao({ ideiaId }: { ideiaId: string }) {
  const [estado, enviar, enviando] = useActionState<EstadoDaCritica, FormData>(
    pedirCorrecaoAction,
    {},
  )
  return (
    <form action={enviar} className={cn(CARTAO, 'grid gap-2')}>
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <h3 className="text-sm font-semibold text-text-primary">Três rodadas: você decide</h3>
      <label htmlFor="pedir-correcao" className="text-xs text-text-secondary">
        O que o planejador deve corrigir
      </label>
      <textarea
        id="pedir-correcao"
        name="texto"
        required
        maxLength={4000}
        className="min-h-16 w-full resize-y rounded-compacto border border-border-strong bg-background px-2.5 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      />
      {estado.erro ? (
        <p role="alert" className="text-xs text-erro">
          {estado.erro}
        </p>
      ) : null}
      <button type="submit" disabled={enviando} className={cn(PRIMARIO, 'justify-self-start')}>
        Pedir correção ao planejador
      </button>
    </form>
  )
}

/** Tela 7 do protótipo: placar, achados com as decisões do dono, rodadas e o caminho para a aprovação. */
export function Critica({ dados }: { dados: CriticaNaTela }) {
  const router = useRouter()
  const { ideia } = dados
  useEffect(() => {
    if (dados.esperando === null) return
    const t = setInterval(() => {
      if (!document.hidden) router.refresh()
    }, ATUALIZAR_A_CADA_MS)
    return () => clearInterval(t)
  }, [dados.esperando, router])

  const placar = [
    {
      n: dados.placar.bloqueadores,
      nome: dados.placar.bloqueadores === 1 ? 'bloqueador' : 'bloqueadores',
      ajuda: 'impede aprovar',
      cor: 'text-erro',
    },
    {
      n: dados.placar.importantes,
      nome: dados.placar.importantes === 1 ? 'importante' : 'importantes',
      ajuda: 'você decide',
      cor: 'text-atencao',
    },
    {
      n: dados.placar.sugestoes,
      nome: dados.placar.sugestoes === 1 ? 'sugestão' : 'sugestões',
      ajuda: 'não travam',
      cor: 'text-neutro',
    },
  ]
  return (
    <div className="mx-auto max-w-[1100px]">
      <header className="mb-4 flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <div className="min-w-0 flex-1">
          <p className={ROTULO}>{dados.quem}</p>
          <h1 className="text-xl font-semibold text-text-primary">O crítico revisou o plano</h1>
        </div>
        <Link href={`/estudio/${ideia.id}/plano`} className={SECUNDARIO}>
          Ver o plano
        </Link>
      </header>

      {dados.esperando ? (
        <p
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center gap-2.5 rounded-padrao border border-border bg-surface px-3 py-2.5 text-[13px] text-text-primary"
        >
          <Clock aria-hidden="true" className="size-3.5 text-text-secondary" />
          {dados.esperando}
        </p>
      ) : null}

      <ul aria-label="Placar" className="mb-4 flex flex-wrap gap-2">
        {placar.map((p) => (
          <li
            key={p.ajuda}
            className="flex min-w-[150px] flex-[1_1_150px] items-center gap-2.5 rounded-padrao border border-border bg-surface px-3.5 py-2.5"
          >
            <b className={cn('text-[22px] font-[650] tabular-nums', p.cor)}>{p.n}</b>
            <span className="text-sm text-text-primary">
              {p.nome}
              <span className="block text-xs text-text-secondary">{p.ajuda}</span>
            </span>
          </li>
        ))}
      </ul>

      <div className="grid items-start gap-[18px] lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid gap-2.5">
          {dados.achados.map((a) => (
            <Achado
              key={a.indice}
              ideiaId={ideia.id}
              revisaoId={dados.revisaoId}
              a={a}
              decidir={dados.decidir}
            />
          ))}
          {dados.corrigidos.map((c) => (
            <article
              key={c.titulo}
              className={cn(
                'grid gap-1.5 rounded-padrao border border-l-[3px] border-border bg-surface px-3.5 py-3 opacity-65',
                c.classe === 'bloqueador' ? 'border-l-erro' : 'border-l-atencao',
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <strong className="text-sm font-semibold text-text-primary">{c.titulo}</strong>
                <BadgeDeEstado tom={c.classe === 'bloqueador' ? 'erro' : 'atencao'}>
                  {c.classe === 'bloqueador' ? 'Bloqueador' : 'Importante'}
                </BadgeDeEstado>
              </div>
              <p className="flex items-center gap-1.5 text-xs text-sucesso">
                <Check aria-hidden="true" className="size-3.5" />
                Planejador corrigiu na versão {c.versao}.
              </p>
            </article>
          ))}
          {dados.sugestoes.length > 0 ? (
            <details className="rounded-padrao border border-border bg-surface-subtle px-3 py-2 text-xs">
              <summary className="cursor-pointer text-text-secondary">
                <List aria-hidden="true" className="mr-1 inline size-3.5" />
                {dados.sugestoes.length} {dados.sugestoes.length === 1 ? 'sugestão' : 'sugestões'}
              </summary>
              <ul className="mt-2 grid list-disc gap-1 pl-4 text-text-primary">
                {dados.sugestoes.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>

        <div className="grid gap-2.5">
          <section className={CARTAO}>
            <h3 className="text-sm font-semibold text-text-primary">
              Como não ficamos em volta sem fim
            </h3>
            <ul className="mt-2 list-disc space-y-1 pl-[18px] text-xs text-text-secondary">
              <li>O crítico vê as rodadas anteriores e não reabre o que você já decidiu.</li>
              <li>Só bloqueador manda refazer. Importante vai para você decidir.</li>
              <li>Depois de 3 rodadas, você escolhe o caminho.</li>
            </ul>
          </section>
          {dados.esperaODono ? <PedirCorrecao ideiaId={ideia.id} /> : null}
          <ol aria-label="Rodadas" className="grid gap-2 sm:grid-cols-3">
            {dados.rodadas.map((r) => (
              <li
                key={r.rodada}
                aria-current={r.atual ? 'step' : undefined}
                className={cn(
                  'rounded-padrao border bg-surface px-3 py-2.5 text-xs',
                  r.atual ? 'border-action-primary' : 'border-border',
                )}
              >
                <strong className="block text-[13px] font-semibold text-text-primary">
                  Rodada {r.rodada}
                </strong>
                <span className={r.atual ? 'text-text-secondary' : 'text-text-tertiary'}>
                  {r.texto}
                </span>
              </li>
            ))}
          </ol>
          {dados.podeAprovar.ok ? (
            <Link href={`/estudio/${ideia.id}/aprovar`} className={PRIMARIO}>
              Ir para a aprovação
            </Link>
          ) : (
            <>
              <button
                type="button"
                disabled
                aria-describedby="motivo-da-aprovacao"
                className={PRIMARIO}
              >
                Ir para a aprovação
              </button>
              <p id="motivo-da-aprovacao" className="text-xs text-text-secondary">
                {dados.podeAprovar.motivo}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
