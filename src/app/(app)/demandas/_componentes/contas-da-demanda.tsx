'use client'

import { useActionState, useEffect, useState } from 'react'
import { alterarFilaDaDemandaAction } from '@/app/(app)/demandas/[id]/actions'
import { MensagensDeEstado } from '@/app/(app)/projetos/_componentes/mensagens-de-estado'
import { Button } from '@/components/ui/button'
import type { AvisoDaChave, TipoDeAviso } from '@/modules/fabrica-operacao/avisos-da-chave'
import type { FilaDaDemanda, SituacaoDaFila } from '@/modules/fabrica-operacao/queries-da-fila'
import { CampoDaFila, CLASSE_DO_SELO } from './campo-da-fila'
import { quandoVolta } from './modelo-escolhido'

const HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const DIA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
})
const CENTAVOS = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** `12.4` → `12,40`; o teto inteiro sai sem casas (`50`). */
const dinheiro = (usd: number) => CENTAVOS.format(usd)
const tetoEmTexto = (usd: number) => (Number.isInteger(usd) ? String(usd) : dinheiro(usd))

/** "13:02" (hoje), "ontem 18:40" ou "28/11 09:10", no horário de São Paulo. */
function quando(instante: Date, agora: Date): string {
  const dia = DIA.format(instante)
  if (dia === DIA.format(agora)) return HORA.format(instante)
  if (dia === DIA.format(new Date(agora.getTime() - 86_400_000))) {
    return `ontem ${HORA.format(instante)}`
  }
  return `${dia} ${HORA.format(instante)}`
}

const TEXTO_DO_AVISO: Record<TipoDeAviso, string> = {
  passou_para_chave: 'Passou para a chave de API',
  chave_80: 'A chave passou de 80% do teto',
  teto: 'A chave chegou ao teto',
  voltou_para_assinatura: 'Voltou para a assinatura',
  custo_nao_informado: 'Uma execução não informou o custo',
}

const { neutro: SELO_NEUTRO, chave: SELO_CHAVE, agora: SELO_AGORA } = CLASSE_DO_SELO

function LinhaDaSituacao({ situacao, agora }: { situacao: SituacaoDaFila; agora: Date }) {
  let texto: string
  let selo: { rotulo: string; classe: string }
  if (situacao.tipo === 'rodando') {
    texto = `Rodando agora: ${situacao.conta.rotulo}`
    selo = { rotulo: 'ativa', classe: SELO_AGORA }
  } else if (situacao.semChave) {
    texto = 'Chave de API sem chave configurada'
    selo = { rotulo: 'sem chave', classe: SELO_CHAVE }
  } else if (situacao.motivo === 'teto') {
    texto = 'Esperando: chave chegou ao teto'
    selo = { rotulo: 'teto', classe: SELO_CHAVE }
  } else if (situacao.motivo === 'ocupada') {
    texto = 'Esperando a chave ficar livre'
    selo = { rotulo: 'ocupada', classe: SELO_NEUTRO }
  } else if (situacao.motivo === 'sem_cota' && situacao.voltaEm) {
    const hoje = DIA.format(situacao.voltaEm) === DIA.format(agora)
    texto = hoje
      ? `Esperando a cota voltar às ${HORA.format(situacao.voltaEm)}`
      : `Esperando a cota voltar (${quandoVolta(situacao.voltaEm, agora)})`
    selo = { rotulo: 'sem cota', classe: SELO_NEUTRO }
  } else {
    texto = 'Esperando: nenhuma conta da fila no ar'
    selo = { rotulo: 'fora do ar', classe: SELO_NEUTRO }
  }
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <span className="min-w-0 text-sm text-text-primary">{texto}</span>
      <span className={selo.classe}>{selo.rotulo}</span>
    </div>
  )
}

function Avisos({ avisos, agora }: { avisos: readonly AvisoDaChave[]; agora: Date }) {
  const recentes = [...avisos].sort((a, b) => b.em.localeCompare(a.em)).slice(0, 5)
  return (
    <ul className="space-y-1 py-2.5">
      {recentes.map((a) => (
        <li key={`${a.tipo}-${a.em}`} className="flex gap-2.5 text-[13px]">
          <span className="font-medium text-text-primary">{TEXTO_DO_AVISO[a.tipo]}</span>
          <time dateTime={a.em} className="ml-auto whitespace-nowrap text-text-tertiary">
            {quando(new Date(a.em), agora)}
          </time>
        </li>
      ))}
    </ul>
  )
}

function MudarAFila({
  demandaId,
  fila,
  aoFechar,
}: {
  demandaId: string
  fila: FilaDaDemanda
  aoFechar: () => void
}) {
  const [estado, salvar, salvando] = useActionState(alterarFilaDaDemandaAction, {})
  const [contas, setContas] = useState(() => fila.contas.map((c) => c.chave))
  const [tetos, setTetos] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(fila.tetos).map(([conta, usd]) => [conta, String(usd)])),
  )
  useEffect(() => {
    if (estado.sucesso) aoFechar()
  }, [estado, aoFechar])
  return (
    <form action={salvar} className="space-y-3 py-2.5">
      <MensagensDeEstado estado={{ erro: estado.erro }} />
      <input type="hidden" name="demandaId" value={demandaId} />
      <CampoDaFila
        id={`fila-${demandaId}`}
        opcoes={fila.opcoes}
        conhecidas={fila.contas}
        contas={contas}
        aoMudarContas={setContas}
        tetos={tetos}
        aoMudarTeto={(conta, teto) => setTetos((t) => ({ ...t, [conta]: teto }))}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={salvando} aria-busy={salvando}>
          Salvar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={aoFechar}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}

/** Cartão "Contas" da demanda: quem roda agora, o gasto na chave de API, a fila e os avisos da chave. */
export function ContasDaDemanda({
  demandaId,
  fila,
  agora,
  podeMudar,
}: {
  demandaId: string
  fila: FilaDaDemanda
  agora: Date
  podeMudar: boolean
}) {
  const [mudando, setMudando] = useState(false)
  const podeAbrir = podeMudar && fila.opcoes.length > 0
  // provisório (até uma linha por chave): o teto e o gasto da chave `fabrica-api`
  const teto = fila.tetos['fabrica-api'] ?? null
  const fracao = teto ? Math.min(100, Math.round((fila.gastoUsd / teto) * 100)) : 0

  return (
    <section
      aria-label="Contas"
      className="divide-y divide-border rounded-padrao border border-border bg-surface px-4 py-3 md:max-w-md"
    >
      <div className="flex items-center justify-between gap-3 pb-2">
        <h2 className="text-[15px] font-[650] text-text-primary">Contas</h2>
        {podeAbrir && !mudando && teto === null && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setMudando(true)}>
            Mudar
          </Button>
        )}
      </div>

      {fila.situacao && <LinhaDaSituacao situacao={fila.situacao} agora={agora} />}

      {teto !== null && (
        <div className="py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span data-testid="gasto-na-chave" className="text-sm text-text-primary">
              <span className="hidden sm:inline">Chave de API · </span>US$ {dinheiro(fila.gastoUsd)}{' '}
              de {tetoEmTexto(teto)}
            </span>
            {podeAbrir && !mudando && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setMudando(true)}>
                Mudar
              </Button>
            )}
          </div>
          <div
            role="progressbar"
            aria-valuenow={fracao}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Gasto na chave de API"
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-elevated"
          >
            <div className="h-full bg-atencao" style={{ width: `${fracao}%` }} />
          </div>
        </div>
      )}

      {mudando ? (
        <MudarAFila demandaId={demandaId} fila={fila} aoFechar={() => setMudando(false)} />
      ) : (
        <p className="py-2.5 text-xs text-text-tertiary">
          {fila.contas.length > 0
            ? `Fila: ${fila.contas.map((c) => c.rotulo).join(' → ')}`
            : 'Sem fila: a Fábrica usa as contas de sempre.'}
        </p>
      )}

      {fila.avisos.length > 0 && <Avisos avisos={fila.avisos} agora={agora} />}
    </section>
  )
}
