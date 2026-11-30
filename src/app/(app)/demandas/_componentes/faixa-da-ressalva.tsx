'use client'

import Link from 'next/link'
import { useId, useState, useTransition } from 'react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button, buttonVariants } from '@/components/ui/button'
import { diaEMes, type PaginaDaDemanda } from '@/modules/demandas/apresentacao'
import { cn } from '@/lib/utils'
import { recomendacao } from '@/modules/demandas/ressalva'
import { conferirRessalvaAction, type EstadoDaDecisao } from '../[id]/actions'
import { ConfirmarTeste } from './confirmar-teste'

type RessalvaNaPagina = NonNullable<PaginaDaDemanda['ressalva']>

function passos(r: RessalvaNaPagina) {
  return [
    { rotulo: 'Feita', quando: r.feitaEm, aviso: false },
    { rotulo: 'Fábrica segurou', quando: r.seguradaEm, aviso: true },
    { rotulo: 'Você publicou mesmo assim', quando: r.publicadaEm, aviso: true },
    { rotulo: 'Código no ar', quando: r.noArEm, aviso: false },
  ].filter((p) => p.quando !== null)
}

/** Publicada apesar do aviso da Fábrica: o motivo e "Conferi, funciona"; conferida, recolhida. */
export function FaixaDaRessalva({
  demandaId,
  ressalva,
  podeAgir,
}: {
  demandaId: string
  ressalva: RessalvaNaPagina
  podeAgir: boolean
}) {
  const id = useId()
  const [estado, setEstado] = useState<EstadoDaDecisao>({})
  const [enviando, iniciar] = useTransition()
  const [confirmando, setConfirmando] = useState(false)

  if (ressalva.conferidaEm) {
    return (
      <details className="rounded-padrao border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
        <summary className="cursor-pointer text-text-link">Teve ressalva</summary>
        <p className="mt-2 break-words">{ressalva.motivo}</p>
        <p className="mt-1">Publicada com o aviso em {diaEMes(ressalva.publicadaEm)}.</p>
      </details>
    )
  }

  return (
    <div className="space-y-2.5">
      <section
        aria-labelledby={id}
        className="flex flex-wrap items-center gap-x-3.5 gap-y-3 rounded-padrao border border-l-[6px] border-atencao/30 border-l-atencao bg-tonal-atencao px-4 py-4"
      >
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-atencao text-lg font-[700] text-action-foreground"
        >
          !
        </span>
        <div className="min-w-0 flex-1 basis-[240px]">
          <h2 id={id} className="text-lg font-[650] leading-snug text-text-primary">
            No ar com ressalva
          </h2>
          <p className="break-words text-[13px] text-text-secondary">{ressalva.motivo}</p>
        </div>
        <p className="basis-full rounded-compacto bg-surface px-3 py-2.5 text-[13px] text-text-primary">
          <span className="block text-[11px] font-[700] uppercase tracking-[0.06em] text-atencao">
            Recomendação
          </span>
          {recomendacao(ressalva.motivo)}
        </p>
        {podeAgir && !confirmando && (
          <div className="flex basis-full flex-wrap gap-2.5">
            <Link
              href={`/demandas/nova?resolver=${demandaId}`}
              className={buttonVariants({ size: 'lg' })}
            >
              Resolver
            </Link>
            <Button type="button" size="lg" variant="outline" onClick={() => setConfirmando(true)}>
              Já testei, funciona
            </Button>
          </div>
        )}
        {podeAgir && confirmando && (
          <ConfirmarTeste
            enviando={enviando}
            aoDesistir={() => setConfirmando(false)}
            aoConfirmar={() =>
              iniciar(async () => {
                // Só o erro fica: um sucesso guardado reapareceria depois de desfazer.
                const { erro } = await conferirRessalvaAction(demandaId)
                setEstado({ erro })
                setConfirmando(false)
              })
            }
          />
        )}
        <div className={estado.erro ? 'basis-full' : 'sr-only'}>
          <MensagensDeEstado estado={estado} />
        </div>
      </section>
      <ol className="flex flex-wrap gap-2.5 rounded-padrao border border-border bg-surface p-4">
        {passos(ressalva).map((p) => (
          <li
            key={p.rotulo}
            className={cn(
              'min-w-[140px] flex-1 border-t-[3px] pt-2',
              p.aviso ? 'border-t-atencao' : 'border-t-sucesso',
            )}
          >
            <span className="block text-[13px] font-[600] text-text-primary">{p.rotulo}</span>
            <span className="block text-xs text-text-secondary">{diaEMes(p.quando!)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
