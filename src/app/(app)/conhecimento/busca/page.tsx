import { redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { buscarConhecimento } from '@/modules/conhecimento/busca'
import { listarProjetosDoLeitor } from '@/modules/conhecimento/queries'
import { Selo } from '../_componentes/selo'

/** `ts_headline` marca o termo com «»: vira <mark> sem HTML vindo do banco. */
function Trecho({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(/(«[^»]*»)/).map((p, i) =>
        p.startsWith('«') ? (
          <mark key={i} className="rounded-sm bg-tonal-atencao px-0.5 text-text-primary">
            {p.slice(1, -1)}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  )
}

export default async function BuscaDoConhecimento({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; propostas?: string; capacidades?: string; projeto?: string }>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const p = await searchParams
  const q = typeof p.q === 'string' ? p.q : ''
  const somenteCapacidades = p.capacidades === '1'
  const projetos = somenteCapacidades ? await listarProjetosDoLeitor(sessao.sujeito) : []
  const projetoId = projetos.find((projeto) => projeto.id === p.projeto)?.id
  const r =
    q.trim() !== ''
      ? await buscarConhecimento(sessao.sujeito, q, {
          incluirPropostas: p.propostas === '1',
          somenteCapacidades,
          ...(projetoId ? { projetoId } : {}),
        })
      : null
  return (
    <div className="space-y-4">
      <form method="get" role="search" className="flex flex-wrap gap-2">
        <label htmlFor="conhecimento-q" className="sr-only">
          O que você quer saber
        </label>
        <input
          id="conhecimento-q"
          name="q"
          defaultValue={q}
          maxLength={300}
          placeholder={somenteCapacidades ? 'Ex.: WhatsApp Door' : 'Ex.: quem aprova a publicação'}
          className="min-w-0 flex-1 rounded-md border border-border bg-surface px-3.5 py-2.5 text-[15px] text-text-primary"
        />
        <label className="flex items-center gap-1.5 text-xs text-text-secondary">
          <input type="checkbox" name="propostas" value="1" defaultChecked={p.propostas === '1'} />
          incluir propostas
        </label>
        <label className="flex items-center gap-1.5 text-xs text-text-secondary">
          <input type="checkbox" name="capacidades" value="1" defaultChecked={somenteCapacidades} />
          só capacidades
        </label>
        {somenteCapacidades && projetos.length > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-text-secondary">
            Projeto
            <select
              name="projeto"
              defaultValue={projetoId ?? ''}
              className="rounded-md border border-border bg-surface p-2 text-sm"
            >
              <option value="">Projetos visíveis</option>
              {projetos.map((projeto) => (
                <option key={projeto.id} value={projeto.id}>
                  {projeto.nome}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="submit"
          className="rounded-md bg-surface-elevated px-4 py-2 text-sm font-semibold text-text-primary"
        >
          Buscar
        </button>
      </form>
      {r && (
        <div className={somenteCapacidades ? 'space-y-3' : 'grid gap-3 md:grid-cols-2'}>
          <section
            aria-label="Itens"
            className="rounded-padrao border border-border bg-surface p-3.5"
          >
            <h2 className="mb-2 text-xs uppercase tracking-wider text-text-tertiary">
              {somenteCapacidades ? 'Capacidades' : 'Itens'}
            </h2>
            {r.itens.length === 0 ? (
              <p className="text-sm text-text-tertiary">Nenhum item com essas palavras.</p>
            ) : (
              <ul>
                {r.itens.map((i) => (
                  <li
                    key={i.id}
                    className="space-y-1 border-t border-border py-2.5 first:border-t-0"
                  >
                    <strong className="block text-sm text-text-primary">{i.titulo}</strong>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-text-tertiary">
                      <Selo situacao={i.situacao} />
                      {i.tipo !== 'capacidade' && (
                        <>{i.vigente ? 'regra vigente' : 'ainda não vale como regra'} · </>
                      )}
                      versão {i.versao}
                    </span>
                    <p className="text-sm text-text-secondary">
                      <Trecho texto={i.trecho} />
                    </p>
                    {i.origemUrl && (
                      <a
                        href={i.origemUrl}
                        rel="noopener noreferrer"
                        target="_blank"
                        className="text-sm text-text-link hover:underline"
                      >
                        Abrir fonte da capacidade
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {!somenteCapacidades && (
            <section
              aria-label="Trechos das fontes"
              className="rounded-padrao border border-border bg-surface p-3.5"
            >
              <h2 className="mb-2 text-xs uppercase tracking-wider text-text-tertiary">
                Trechos das fontes
              </h2>
              {r.trechos.length === 0 ? (
                <p className="text-sm text-text-tertiary">Nenhuma fonte fala disso.</p>
              ) : (
                <ul>
                  {r.trechos.map((t, n) => (
                    <li
                      key={n}
                      className="space-y-1 border-t border-border py-2.5 first:border-t-0"
                    >
                      <span className="text-xs text-text-tertiary">
                        {t.fonteTitulo} · revisão {t.revisao}
                        {t.pagina !== null && ` · p. ${t.pagina}`}
                        {t.inicioSeg !== null &&
                          ` · ${Math.floor(t.inicioSeg / 60)}:${String(t.inicioSeg % 60).padStart(2, '0')}`}
                      </span>
                      <p className="text-sm text-text-secondary">
                        <Trecho texto={t.trecho} />
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}
