// Painel de Desempenho da Fábrica 2.0 (desenho aprovado em
// docs/superpowers/specs/2026-11-29-fabrica-desempenho-desenho.html). Só leitura. Classes de-* em
// globals.css; cores só pelos tokens.
import Link from 'next/link'
import type { Desempenho } from '@/modules/fabrica-operacao/desempenho'

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`)

function tempo(ms: number | null): string {
  if (ms === null) return '—'
  const min = Math.round(ms / 60_000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`
}

function milhoes(t: number | null): string {
  if (t === null) return '—'
  if (t < 1_000_000) return `${Math.round(t / 1000)} mil`
  return `${(t / 1_000_000).toFixed(1).replace('.', ',')} mi`
}

const Rotulo = ({ children }: { children: string }) => (
  <h2 className="mb-3 text-xs font-medium uppercase tracking-wider text-text-tertiary">
    {children}
  </h2>
)

export function PainelDeDesempenho({ d }: { d: Desempenho }) {
  const maiorEspera = Math.max(1, ...d.esperaPorDia.map((x) => x.esperaMs ?? 0))
  const numeros = [
    { cor: 'sucesso', valor: pct(d.deuCerto), texto: 'tarefas que deram certo' },
    { cor: 'informacao', valor: tempo(d.pedidoAoArMs), texto: 'do pedido ao ar (mediana)' },
    { cor: 'atencao', valor: tempo(d.esperaMs), texto: 'de espera na fila (mediana)' },
    { cor: 'execucao', valor: pct(d.ocupacao), texto: 'do tempo com o worker ocupado' },
  ]
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold">Como a Fábrica está trabalhando</h2>
        <nav className="ml-auto flex gap-1.5" aria-label="Período">
          {([7, 30] as const).map((n) => (
            <Link
              key={n}
              href={`/fabrica/desempenho?dias=${n}`}
              className="de-periodo"
              aria-current={d.dias === n ? 'page' : undefined}
            >
              {n} dias
            </Link>
          ))}
        </nav>
      </div>

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {numeros.map((n) => (
          <li key={n.texto} className="de-numero" data-cor={n.cor}>
            <b>{n.valor}</b>
            <span>{n.texto}</span>
          </li>
        ))}
      </ul>

      <section className="de-cartao">
        <Rotulo>Por modelo e tipo de tarefa</Rotulo>
        {d.linhas.length === 0 ? (
          <p className="text-sm text-text-secondary">Nenhuma tarefa no período.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="de-tabela">
              <thead>
                <tr>
                  <th scope="col">Modelo</th>
                  <th scope="col">Tarefa</th>
                  <th scope="col">Quantas</th>
                  <th scope="col">Deu certo</th>
                  <th scope="col" className="max-md:hidden">
                    Correções por etapa
                  </th>
                  <th scope="col" className="max-md:hidden">
                    Falhas técnicas
                  </th>
                  <th scope="col">Tempo (mediana)</th>
                  <th scope="col" className="max-md:hidden">
                    Tokens
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.linhas.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <span className="de-modelo" data-modelo={l.modelo}>
                        <i aria-hidden />
                        {l.modelo}
                      </span>
                    </td>
                    <td>{l.tipo}</td>
                    <td>{l.quantas}</td>
                    <td className="whitespace-nowrap">
                      <span className="de-barra" data-bom={l.deuCerto >= 0.75 || undefined}>
                        <i style={{ width: `${Math.round(l.deuCerto * 100)}%` }} />
                      </span>
                      {pct(l.deuCerto)}
                    </td>
                    <td className="max-md:hidden">
                      {l.correcoesPorEtapa === null
                        ? '—'
                        : l.correcoesPorEtapa.toFixed(1).replace('.', ',')}
                    </td>
                    <td className="max-md:hidden">{l.falhasTecnicas}</td>
                    <td>{tempo(l.tempoMs)}</td>
                    <td className="max-md:hidden">{milhoes(l.tokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2.5 text-[13px] text-text-secondary">
          &quot;Deu certo&quot;: a execução terminou bem (PR aberto, revisão aprovada, verificação
          verde, plano ou teste aceitos). Cada tentativa conta; pausa por limite de uso ou
          cancelamento não entra.
        </p>
      </section>

      <section className="de-cartao">
        <Rotulo>Espera na fila por dia</Rotulo>
        <ol className="de-fila" aria-label="Espera mediana por dia">
          {d.esperaPorDia.map((x, i) => (
            <li key={i}>
              <i
                aria-hidden
                style={{ height: `${Math.max(4, ((x.esperaMs ?? 0) / maiorEspera) * 100)}px` }}
                data-vazio={x.esperaMs === null || undefined}
              />
              <span className="sr-only">{tempo(x.esperaMs)}</span>
              {x.dia}
            </li>
          ))}
        </ol>
      </section>

      <p className="de-dica" role="status" data-alerta={d.sugerirSegundoWorker || undefined}>
        {d.sugerirSegundoWorker
          ? 'A espera mediana passou de 15 min nos últimos 3 dias: vale um segundo worker.'
          : '✓ Um worker dá conta: a espera mediana ficou abaixo de 15 min. Se passar disso por 3 dias, aparece aqui a sugestão de um segundo worker.'}
      </p>
    </div>
  )
}
