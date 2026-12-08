import Link from 'next/link'
import { TituloDeSecao } from '@/lib/ui/titulo-de-secao'
import type { InicioA } from '@/modules/inicio/inicio-a-model'
import { cn } from '@/lib/utils'

function NumeroGrande({
  valor,
  rotulo,
  className,
}: {
  valor: number | null
  rotulo: string
  className: string
}) {
  return (
    <div className="flex flex-col items-start gap-0.5 rounded-padrao border border-border bg-surface px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3.5 sm:px-3.5 sm:py-3">
      <span
        className={cn(
          'min-w-11 text-2xl font-[800] tabular-nums leading-tight sm:text-[30px]',
          className,
        )}
      >
        {valor ?? '—'}
      </span>
      <span className="text-sm text-text-secondary">{rotulo}</span>
    </div>
  )
}

function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} mi tokens`
  if (n >= 1_000) return `${Math.round(n / 1_000)} mil tokens`
  return `${n} tokens`
}

const ESTADO_DA_COTA: Record<string, string> = {
  livre: 'livre',
  sem_cota: 'sem cota',
  sem_login: 'sem login',
  desligada: 'desligada',
  sem_chave: 'sem chave',
}

export function PlacarDoDia({ placar }: { placar: InicioA['placar'] }) {
  const falhas = placar.plantaoNaoConseguiu
  // só conta ligada: desligada e sem chave são ruído no placar
  const cotasLigadas = placar.cotas.filter(
    (c) => c.estado !== 'desligada' && c.estado !== 'sem_chave',
  )
  return (
    <section aria-labelledby="titulo-placar-do-dia" className="space-y-2.5">
      <TituloDeSecao id="titulo-placar-do-dia">Placar de hoje</TituloDeSecao>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
        <NumeroGrande
          valor={placar.noArHojeFalhou ? null : placar.noArHoje}
          rotulo="chegaram ao ar"
          className="text-sucesso"
        />
        <NumeroGrande
          valor={placar.resolveuFalhou ? null : placar.plantaoResolveuHoje}
          rotulo="o plantão resolveu sozinho"
          className="text-marca-flow"
        />
      </div>
      {placar.plantaoFalhou ? (
        <p
          role="alert"
          className="rounded-padrao border border-erro/45 bg-tonal-erro px-3.5 py-2.5 text-[13px] text-erro"
        >
          Não consegui ler o plantão agora.
        </p>
      ) : (
        falhas.length > 0 && (
          <div className="rounded-padrao border border-erro/45 bg-tonal-erro px-3.5 py-2.5">
            <p className="mb-1.5 text-[13px] font-[600] text-erro">
              O plantão não conseguiu · {falhas.length}
            </p>
            <ul className="space-y-1">
              {falhas.map((f) => (
                <li key={f.id} className="text-[13px] text-text-primary">
                  <span className="break-words">{f.titulo}</span>{' '}
                  <Link href={f.href} className="whitespace-nowrap text-text-link hover:underline">
                    abrir →
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )
      )}
      {placar.cotasFalhou && (
        <p role="alert" className="px-0.5 text-xs text-erro">
          Não consegui ler as cotas agora.
        </p>
      )}
      {!placar.cotasFalhou && cotasLigadas.length > 0 && (
        <ul aria-label="Cota da semana" className="space-y-1 px-0.5 text-xs text-text-tertiary">
          {cotasLigadas.map((c) => (
            <li
              key={c.conta}
              className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-x-2"
            >
              <span className="truncate text-text-secondary">{c.conta}</span>
              <span className="text-right tabular-nums">
                {tokens(c.tokens7d)} · {ESTADO_DA_COTA[c.estado] ?? c.estado}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
