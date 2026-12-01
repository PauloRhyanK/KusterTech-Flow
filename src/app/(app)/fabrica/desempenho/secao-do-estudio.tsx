// Seção "Estúdio" do Desempenho (E21, desenho aprovado em 02/12: protótipo do Estúdio, tela 10, elemento M).
// Só leitura, na mesma janela de 7 ou 30 dias do painel. Classes de-* em globals.css; cores só pelos tokens.
import type { ReactNode } from 'react'
import { textoDoTempo, textoDosTokens } from '@/modules/estudio/gasto'
import type { MetricasDoEstudio } from '@/modules/estudio/metricas'

function Tabela({
  nome,
  colunas,
  children,
}: {
  nome: string
  colunas: readonly string[]
  children: ReactNode
}) {
  return (
    <div className="min-w-0">
      <h3 id={`estudio-${nome}`} className="mb-2 text-[13px] font-semibold text-text-primary">
        {nome}
      </h3>
      {/* no celular a tabela rola dentro da caixa, não a página */}
      <div className="overflow-x-auto rounded-padrao border border-border">
        <table aria-labelledby={`estudio-${nome}`} className="de-tabela min-w-[420px]">
          <thead>
            <tr>
              {colunas.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  )
}

const NUMERO = 'whitespace-nowrap tabular-nums'

/** Ideias, modelos e ferramentas do Estúdio; `null` (módulo desligado) não mostra nada. */
export function SecaoDoEstudio({ m }: { m: MetricasDoEstudio | null }) {
  if (m === null) return null
  const vazio = m.porIdeia.length === 0 && m.porModelo.length === 0 && m.porFerramenta.length === 0
  return (
    <section aria-labelledby="desempenho-estudio" className="de-cartao space-y-4">
      <div>
        <h2
          id="desempenho-estudio"
          className="text-xs font-medium uppercase tracking-wider text-text-tertiary"
        >
          Estúdio
        </h2>
        <p className="mt-1 text-[13px] text-text-secondary">
          Últimos {m.dias} dias. Tokens são por turno; ferramenta mostra chamadas e tempo.
        </p>
      </div>
      {vazio ? (
        <p className="text-sm text-text-secondary">Nenhum uso do Estúdio no período.</p>
      ) : (
        <>
          <Tabela nome="Ideias" colunas={['Ideia', 'Turnos e execuções', 'Tokens', 'Tempo']}>
            {m.porIdeia.map((i) => (
              <tr key={i.ideiaId}>
                <td>{i.titulo}</td>
                <td className={NUMERO}>{i.turnos}</td>
                <td className={NUMERO}>{textoDosTokens(i.tokens, i.semMedida)}</td>
                <td className={NUMERO}>{textoDoTempo(i.tempoMs)}</td>
              </tr>
            ))}
          </Tabela>
          <div className="grid gap-4 lg:grid-cols-2">
            <Tabela nome="Modelos" colunas={['Modelo', 'Turnos e execuções', 'Tokens', 'Tempo']}>
              {m.porModelo.map((x) => (
                <tr key={x.modelo}>
                  <td className="whitespace-nowrap">{x.modelo}</td>
                  <td className={NUMERO}>{x.turnos}</td>
                  <td className={NUMERO}>{textoDosTokens(x.tokens, x.semMedida)}</td>
                  <td className={NUMERO}>{textoDoTempo(x.tempoMs)}</td>
                </tr>
              ))}
            </Tabela>
            <Tabela nome="Ferramentas" colunas={['Ferramenta', 'Chamadas', 'Turnos', 'Tempo']}>
              {m.porFerramenta.map((f) => (
                <tr key={`${f.origem}|${f.nome}`}>
                  <td>
                    <span className="whitespace-nowrap">{f.nome}</span>{' '}
                    <span className="text-xs text-text-tertiary">
                      {f.origem === 'cli' ? 'do CLI' : 'do Flow'}
                    </span>
                  </td>
                  <td className={NUMERO}>{f.chamadas}</td>
                  <td className={NUMERO}>{f.turnos}</td>
                  <td className={NUMERO}>{textoDoTempo(f.tempoMs)}</td>
                </tr>
              ))}
            </Tabela>
          </div>
        </>
      )}
    </section>
  )
}
