'use client'

import { useRouter } from 'next/navigation'
import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import type { ExecucaoPaperclip } from '@/modules/fabrica-operacao/paperclip-service'
import { encaminharAoPaperclipAction } from '../[id]/actions'

const ESTADOS: Record<string, string> = {
  backlog: 'Aguardando liberação',
  todo: 'Na fila do Paperclip',
  in_progress: 'Em execução',
  in_review: 'Aguardando revisão',
  blocked: 'Bloqueada',
  done: 'Execução concluída · diff para revisão',
  cancelled: 'Execução cancelada',
}

export function PaperclipDaDemanda({
  demandaId,
  execucao,
  podeAgir,
}: {
  demandaId: string
  execucao: ExecucaoPaperclip
  podeAgir: boolean
}) {
  const [estado, encaminhar, enviando] = useActionState(encaminharAoPaperclipAction, {})
  const router = useRouter()
  const s = execucao.situacao
  const m = s?.resultado?.metricas
  const metricas = [
    ['Executor', m?.harness],
    ['Modelo', m?.modelo],
    ['Execução (s)', m?.segundos],
    ['Espera (s)', m?.espera],
    ['Tokens de entrada', m?.entrada],
    ['Tokens de saída', m?.saida],
    ['Tokens de raciocínio', m?.raciocinio],
    ['Entrada em cache', m?.cache],
  ] as const

  return (
    <section
      aria-label="Execução no Paperclip"
      className="space-y-3 rounded-padrao border border-border bg-surface p-4"
    >
      <h2 className="text-sm font-semibold text-text-primary">Execução no Paperclip</h2>
      {execucao.erro && (
        <p role="status" className="text-sm text-text-secondary">
          {execucao.erro}
        </p>
      )}
      {s && (
        <div className="space-y-2 text-sm text-text-secondary">
          <p>
            {s.identificador} · {ESTADOS[s.status] ?? s.status} · {s.tentativas} tentativa(s)
          </p>
          {s.reservaAte && (
            <p>
              Reserva até <time dateTime={s.reservaAte}>{s.reservaAte}</time>
            </p>
          )}
          {s.motivo && <p>{s.motivo}</p>}
          {s.intervencoes.length > 0 && <p>Precisa de intervenção. {s.intervencoes.join(' · ')}</p>}
          {s.resultado && (
            <>
              <p>{s.resultado.resumo}</p>
              <ul className="list-inside list-disc">
                {s.resultado.evidencias.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
              {s.resultado.aprendizado && (
                <p>Aprendizado para revisão. {s.resultado.aprendizado}</p>
              )}
              <dl className="flex flex-wrap gap-3">
                {metricas
                  .filter(([, valor]) => valor !== undefined)
                  .map(([rotulo, valor]) => (
                    <div key={rotulo}>
                      <dt>{rotulo}</dt>
                      <dd className="font-medium">{valor}</dd>
                    </div>
                  ))}
              </dl>
            </>
          )}
        </div>
      )}
      {execucao.podeEnviar && (
        <p className="text-sm text-text-secondary">
          Reservada ao Paperclip. Aguardando encaminhamento.
        </p>
      )}
      {execucao.podeEnviar && podeAgir && (
        <form action={encaminhar} className="space-y-2">
          <input type="hidden" name="demandaId" value={demandaId} />
          <Button type="submit" size="sm" disabled={enviando}>
            Encaminhar ao Paperclip
          </Button>
          {estado.erro && (
            <p role="alert" className="text-sm text-erro">
              {estado.erro}
            </p>
          )}
        </form>
      )}
      {!execucao.podeEnviar && (
        <Button type="button" onClick={() => router.refresh()} variant="outline" size="sm">
          Atualizar execução
        </Button>
      )}
    </section>
  )
}
