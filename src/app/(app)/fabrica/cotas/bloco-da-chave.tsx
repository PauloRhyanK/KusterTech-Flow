'use client'

import { useActionState, useState } from 'react'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import type { CartaoDeCota } from '@/modules/fabrica-operacao/cotas'
import { apagarChaveAction, salvarChaveAction, type EstadoDaConta } from './actions'

const dataCurta = (d: Date) =>
  d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })

/**
 * O bloco da chave na folha da conta de API (desenho 3). A tela só conhece os 4 últimos caracteres; o campo é
 * de senha, não guarda valor no estado e volta vazio depois de cada envio.
 */
export function BlocoDaChave({
  conta,
  chaveApi,
}: {
  conta: string
  chaveApi: CartaoDeCota['chaveApi']
}) {
  const [trocando, setTrocando] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  // uma só área de mensagens: vale a do último envio
  const [ultimo, setUltimo] = useState<'salvar' | 'apagar'>('salvar')
  const [salvo, salvar, salvando] = useActionState<EstadoDaConta, FormData>(
    async (anterior, form) => {
      setUltimo('salvar')
      const r = await salvarChaveAction(anterior, form)
      // chave salva: o bloco volta a mostrar "Chave configurada"
      if (r.sucesso) setTrocando(false)
      return r
    },
    {},
  )
  const [apagado, apagar, apagando] = useActionState<EstadoDaConta, FormData>(
    async (anterior, form) => {
      setUltimo('apagar')
      const r = await apagarChaveAction(anterior, form)
      if (r.sucesso) setConfirmando(false)
      return r
    },
    {},
  )
  const estado = ultimo === 'apagar' ? apagado : salvo

  return (
    <div className="rounded-xl border border-atencao/45 bg-tonal-atencao px-3.5 py-3">
      {chaveApi !== null && !trocando ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <b className="text-sm font-semibold text-text-primary">Chave configurada</b>
              <p className="text-xs text-text-tertiary">
                {`termina em …${chaveApi.final} · trocada em ${dataCurta(chaveApi.trocadaEm)}${
                  chaveApi.trocadaPor ? ` por ${chaveApi.trocadaPor}` : ''
                }`}
              </p>
            </div>
            <div className="flex gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setConfirmando(false)
                  setTrocando(true)
                }}
              >
                Trocar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-erro/50 text-erro"
                aria-expanded={confirmando}
                onClick={() => setConfirmando(true)}
              >
                Apagar
              </Button>
            </div>
          </div>
          {confirmando ? (
            <form
              action={apagar}
              role="group"
              aria-label="Confirmar apagar a chave"
              className="space-y-2 border-t border-border pt-3"
            >
              <input type="hidden" name="conta" value={conta} />
              <p className="text-sm text-text-secondary">
                As demandas com a chave na fila vão esperar outra conta.
              </p>
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmando(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  size="sm"
                  aria-busy={apagando}
                  disabled={apagando}
                >
                  Apagar chave
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : (
        <form action={salvar} className="space-y-2">
          <input type="hidden" name="conta" value={conta} />
          <label
            htmlFor={`chave-api-${conta}`}
            className="block text-sm font-semibold text-text-primary"
          >
            Chave da Anthropic
          </label>
          <input
            id={`chave-api-${conta}`}
            name="chaveApi"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            placeholder="sk-ant-••••••••••••••••"
            className="w-full rounded-compacto border border-border-strong bg-surface-subtle px-3 py-2 font-mono text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
          <p className="text-xs text-text-secondary">
            Fica cifrada no Flow. Depois de salva, ninguém vê a chave inteira de novo.
          </p>
          <div className="flex justify-end gap-1.5">
            {chaveApi !== null ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setTrocando(false)}>
                Cancelar
              </Button>
            ) : null}
            <Button type="submit" size="sm" aria-busy={salvando} disabled={salvando}>
              Salvar chave
            </Button>
          </div>
        </form>
      )}
      <div className={estado.erro || estado.sucesso ? 'mt-2' : undefined}>
        <MensagensDeEstado estado={estado} />
      </div>
    </div>
  )
}
