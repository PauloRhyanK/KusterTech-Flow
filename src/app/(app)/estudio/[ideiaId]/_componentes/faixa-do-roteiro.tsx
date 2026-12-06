'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { retomarEtapaAction, type EstadoDaConversa } from '@/app/(app)/estudio/[ideiaId]/actions'
import { BadgeDeEstado, type TomDeEstado } from '@/lib/ui/badge-de-estado'
import { cn } from '@/lib/utils'
import type {
  EtapaNaFaixa,
  FaixaDoRoteiro as DadosDaFaixa,
  GrupoDaDemandaNaFaixa,
} from '@/modules/estudio/roteiro-queries'
import { BOTAO, BOTAO_PRIMARIO } from './estilos-do-plano'

const ESTADO: Record<EtapaNaFaixa['estado'], { texto: string; tom: TomDeEstado }> = {
  aguardando: { texto: 'Aguardando', tom: 'neutro' },
  detalhando: { texto: 'Detalhando', tom: 'informacao' },
  em_execucao: { texto: 'Em execução', tom: 'execucao' },
  no_ar: { texto: 'No ar', tom: 'sucesso' },
  parada: { texto: 'Parada', tom: 'atencao' },
}

const GRUPO: Record<GrupoDaDemandaNaFaixa, { texto: string; tom: TomDeEstado }> = {
  no_ar: { texto: 'No ar', tom: 'sucesso' },
  a_caminho: { texto: 'A caminho', tom: 'execucao' },
  espera_voce: { texto: 'Espera você', tom: 'atencao' },
  nao_chegou: { texto: 'Não chegou', tom: 'erro' },
  encerrada: { texto: 'Encerrada', tom: 'neutro' },
}

const lista = (itens: readonly string[]) =>
  itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`
/** As chaves das etapas como a faixa as mostra: "E1", "E2 e E3". */
const chaves = (itens: readonly string[]) => lista(itens.map((c) => c.toUpperCase()))

const noAr = (e: EtapaNaFaixa) => e.demandas.filter((d) => d.grupo === 'no_ar').length

/** A etapa que abre sozinha: a primeira parada, senão a primeira em execução, senão a primeira. */
function etapaInicial(etapas: readonly EtapaNaFaixa[]): string | null {
  return (
    (
      etapas.find((e) => e.estado === 'parada') ??
      etapas.find((e) => e.estado === 'em_execucao') ??
      etapas[0]
    )?.id ?? null
  )
}

function textoDeApoio(e: EtapaNaFaixa): string {
  if (e.estado === 'detalhando') return 'Montando o plano'
  if (e.estado === 'parada') return 'Espera você'
  if (e.estado === 'aguardando')
    return e.dependeDe.length === 0 ? 'Começa livre' : `Depois de ${chaves(e.dependeDe)}`
  return e.demandas.length === 0 ? 'Sem demandas ainda' : `${noAr(e)} de ${e.demandas.length} no ar`
}

function Cartao({
  e,
  selecionada,
  aoEscolher,
}: {
  e: EtapaNaFaixa
  selecionada: boolean
  aoEscolher: () => void
}) {
  const estado = ESTADO[e.estado]
  const comBarra = (e.estado === 'em_execucao' || e.estado === 'no_ar') && e.demandas.length > 0
  const texto = textoDeApoio(e)
  return (
    <li className="min-w-0 snap-start">
      <button
        type="button"
        onClick={aoEscolher}
        aria-pressed={selecionada}
        className={cn(
          'grid h-full w-full content-start gap-1.5 rounded-padrao border bg-surface px-3 py-2.5 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          selecionada
            ? 'border-action-primary ring-1 ring-action-primary'
            : e.estado === 'parada'
              ? 'border-atencao/55'
              : 'border-border',
        )}
      >
        <span className="font-mono text-[11px] text-text-tertiary">{e.chave.toUpperCase()}</span>{' '}
        <strong className="text-[13px] font-semibold leading-snug text-text-primary">
          {e.titulo}
        </strong>{' '}
        <BadgeDeEstado tom={estado.tom} className="justify-self-start">
          {estado.texto}
        </BadgeDeEstado>{' '}
        {comBarra ? (
          <span
            role="progressbar"
            aria-valuenow={Math.round((noAr(e) / e.demandas.length) * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={texto}
            className="block h-1 overflow-hidden rounded-full bg-surface-subtle"
          >
            <span
              className="block h-full bg-sucesso"
              style={{ width: `${(noAr(e) / e.demandas.length) * 100}%` }}
            />
          </span>
        ) : null}
        <span className="text-[11px] tabular-nums text-text-secondary">{texto}</span>
      </button>
    </li>
  )
}

function Retomar({ ideiaId, etapaId }: { ideiaId: string; etapaId: string }) {
  const [estado, acao, enviando] = useActionState<EstadoDaConversa, FormData>(
    retomarEtapaAction,
    {},
  )
  return (
    <form action={acao} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="ideiaId" value={ideiaId} />
      <input type="hidden" name="etapaId" value={etapaId} />
      <button
        type="submit"
        disabled={enviando}
        className={cn(BOTAO, BOTAO_PRIMARIO, 'px-3 py-1.5 text-xs')}
      >
        Retomar
      </button>
      {estado.erro ? (
        <p role="alert" className="basis-full text-xs text-erro">
          {estado.erro}
        </p>
      ) : null}
    </form>
  )
}

function Detalhe({
  ideiaId,
  e,
  podeRetomar,
}: {
  ideiaId: string
  e: EtapaNaFaixa
  podeRetomar: boolean
}) {
  const estado = ESTADO[e.estado]
  const nota =
    e.estado === 'detalhando'
      ? 'O Estúdio está montando o plano desta etapa.'
      : e.estado === 'aguardando'
        ? e.dependeDe.length === 0
          ? 'Começa assim que o roteiro for liberado.'
          : `Começa quando ${chaves(e.dependeDe)} ${e.dependeDe.length === 1 ? 'estiver' : 'estiverem'} no ar.`
        : e.demandas.length === 0
          ? 'Sem demandas ainda.'
          : null
  return (
    <div
      role="region"
      aria-label={`Etapa ${e.chave.toUpperCase()}`}
      aria-live="polite"
      className="mt-2.5 grid gap-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] text-text-tertiary">{e.chave.toUpperCase()}</span>
        <h3 className="text-sm font-semibold text-text-primary">{e.titulo}</h3>
        <BadgeDeEstado tom={estado.tom}>{estado.texto}</BadgeDeEstado>
      </div>
      {e.estado === 'parada' && e.motivoDaParada ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-padrao border border-atencao/45 bg-tonal-atencao px-3.5 py-3">
          <CircleAlert
            aria-hidden="true"
            strokeWidth={1.75}
            className="size-[18px] shrink-0 text-atencao"
          />
          <p className="min-w-[200px] flex-1 text-[13px] text-text-primary">{e.motivoDaParada}</p>
          {e.motivo === 'tela_nova' ? (
            <Link href={`/estudio/${ideiaId}/canvas`} className={cn(BOTAO, 'px-3 py-1.5 text-xs')}>
              Ver no Canvas
            </Link>
          ) : null}
          {podeRetomar ? <Retomar ideiaId={ideiaId} etapaId={e.id} /> : null}
        </div>
      ) : null}
      {e.demandas.length > 0 ? (
        <ul className="grid gap-1.5">
          {e.demandas.map((d) => (
            <li
              key={d.id}
              className="flex items-center gap-2.5 rounded-padrao border border-border bg-surface px-3 py-2 text-[13px]"
            >
              <Link
                href={`/demandas/${d.id}`}
                className="min-w-0 flex-1 truncate text-text-primary hover:underline"
              >
                {d.titulo}
              </Link>
              <BadgeDeEstado tom={GRUPO[d.grupo].tom}>{GRUPO[d.grupo].texto}</BadgeDeEstado>
            </li>
          ))}
        </ul>
      ) : null}
      {nota ? <p className="text-xs text-text-secondary">{nota}</p> : null}
    </div>
  )
}

/** Tela 11 do protótipo: o roteiro em etapas, no alto da conversa; escolher uma etapa mostra as demandas dela. */
export function FaixaDoRoteiro({
  ideiaId,
  faixa,
}: {
  ideiaId: string
  faixa: DadosDaFaixa | null
}) {
  const [escolhida, setEscolhida] = useState<string | null>(null)
  if (!faixa || faixa.etapas.length === 0) return null
  const atual =
    faixa.etapas.find((e) => e.id === escolhida) ??
    faixa.etapas.find((e) => e.id === etapaInicial(faixa.etapas))!
  const prontas = faixa.etapas.filter((e) => e.estado === 'no_ar').length
  return (
    <section aria-label="Roteiro de etapas" className="shrink-0">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-text-primary">Roteiro</h2>
        <span className="text-xs text-text-secondary">
          {prontas} de {faixa.etapas.length} no ar
        </span>
      </div>
      <ul
        aria-label="Etapas do roteiro"
        className="grid auto-cols-[158px] grid-flow-col snap-x snap-proximity gap-2 overflow-x-auto pb-2 sm:auto-cols-[minmax(124px,1fr)]"
      >
        {faixa.etapas.map((e) => (
          <Cartao
            key={e.id}
            e={e}
            selecionada={e.id === atual.id}
            aoEscolher={() => setEscolhida(e.id)}
          />
        ))}
      </ul>
      <Detalhe ideiaId={ideiaId} e={atual} podeRetomar={faixa.podeRetomar} />
    </section>
  )
}
