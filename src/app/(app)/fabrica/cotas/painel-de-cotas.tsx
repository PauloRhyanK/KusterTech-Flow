// Aba "Cotas" da Fábrica (P3f; desenho aprovado em
// docs/superpowers/specs/2026-12-01-fabrica-p3-contas-e-cotas-desenho.html). Cores só pelos tokens.
import { formatarTokens, quandoVolta, type CartaoDeCota } from '@/modules/fabrica-operacao/cotas'
import type { Cotas } from '@/modules/fabrica-operacao/queries-das-cotas'
import { FaixaDeCota } from '../_componentes/faixa-de-cota'
import { ChaveDaConta } from './chave-da-conta'
import { EditarConta } from './folha-da-conta'
import { NovaChave } from './nova-chave'

const NOME_DO_EXECUTOR: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
}

function textoDoEstado(c: CartaoDeCota, agora: Date): string {
  switch (c.estado) {
    case 'livre':
      return 'Livre'
    case 'sem_cota':
      return `Sem cota até ${quandoVolta(c.voltaEm!, agora)}`
    case 'sem_login':
      return 'Fora do ar na oficina'
    case 'desligada':
      return 'Desligada'
    case 'sem_chave':
      return 'Sem chave configurada'
  }
}

/** `US$ 0`, `US$ 12,40`: o gasto da conta de API nos últimos 7 dias. */
function formatarDolares(n: number): string {
  if (n === 0) return 'US$ 0'
  return `US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** `Claude · Sonnet padrão`; na conta de API, `Claude · paga por uso · chave …4f2a`. */
function linhaDaConta(c: CartaoDeCota, cotas: Cotas): string {
  const executor = NOME_DO_EXECUTOR[c.executor] ?? c.executor
  if (c.tipo === 'api') {
    return [executor, 'paga por uso', ...(c.chaveApi ? [`chave …${c.chaveApi.final}`] : [])].join(
      ' · ',
    )
  }
  const padrao =
    cotas.catalogo[c.executor]?.find((m) => m.valor === c.modeloPadrao)?.rotulo ?? c.modeloPadrao
  return `${executor} · ${padrao} padrão`
}

function numerosDoCartao(c: CartaoDeCota): (readonly [string, string])[] {
  if (c.tipo === 'api') {
    return [
      [formatarDolares(c.gasto7dUsd ?? 0), '7 dias'],
      [String(c.trocas7d), 'trocas'],
    ]
  }
  return [
    [formatarTokens(c.tokens5h), 'últimas 5 h'],
    [formatarTokens(c.tokens7d), '7 dias'],
    [String(c.trocas7d), 'trocas'],
  ]
}

export function PainelDeCotas({ cotas, agora }: { cotas: Cotas; agora: Date }) {
  return (
    <div className="space-y-5">
      <FaixaDeCota faixa={cotas.faixa} />
      <ul className="grid gap-3.5 md:grid-cols-2">
        {cotas.cartoes.map((c, i) => (
          <li
            key={c.chave}
            aria-label={c.rotulo}
            className="cota-cartao rounded-2xl border border-border bg-surface px-4 py-4 sm:px-5"
            data-estado={c.estado}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-text-primary">{c.rotulo}</p>
                <p className="text-xs text-text-tertiary">{linhaDaConta(c, cotas)}</p>
                <p className="cota-estado mt-1.5 inline-flex items-center gap-1.5 text-sm">
                  <i aria-hidden className="size-2 rounded-full" />
                  {textoDoEstado(c, agora)}
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                {cotas.podeAlterar ? (
                  <EditarConta
                    cartao={c}
                    opcoes={cotas.catalogo[c.executor] ?? []}
                    posicao={i + 1}
                    total={cotas.totalDeContas}
                  />
                ) : null}
                <ChaveDaConta
                  chave={c.chave}
                  rotulo={c.rotulo}
                  ligada={c.ligada}
                  podeAlterar={cotas.podeAlterar}
                  semChave={c.estado === 'sem_chave'}
                />
              </div>
            </div>
            <dl className="mt-3.5 flex gap-6 border-t border-border pt-3">
              {numerosDoCartao(c).map(([valor, rotulo]) => (
                <div key={rotulo}>
                  <dd className="text-lg font-semibold text-text-primary">{valor}</dd>
                  <dt className="text-xs text-text-tertiary">{rotulo}</dt>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {cotas.podeAlterar ? <NovaChave vagasLivres={cotas.vagasLivres} /> : null}
      <div className="space-y-1.5 text-xs text-text-tertiary">
        <p>
          Os números contam só o trabalho da Fábrica, em tokens. Busca com IA e reuniões usam a
          conta principal e não entram aqui.
        </p>
        <p>
          <b className="text-text-secondary">Trocas</b>: tarefas dos últimos 7 dias que foram para
          esta conta porque a primeira escolha estava sem cota ou desligada. Ao desligar uma conta,
          a tarefa que já roda nela termina; as próximas vão para outra.
        </p>
        <p>
          <b className="text-text-secondary">Fora do ar na oficina</b>: a conta está ligada aqui,
          mas nenhuma máquina da oficina está usando ela agora (máquina pausada ou desligada, ou o
          login caiu).
        </p>
        <p>
          A ordem dos cartões é a ordem das contas (a mesma que a Fábrica usa sem fila). A conta de
          API mostra o gasto em US$ e só liga depois que a chave é salva.
        </p>
        {!cotas.podeAlterar && <p>Só quem gerencia as configurações liga e desliga contas.</p>}
      </div>
    </div>
  )
}
