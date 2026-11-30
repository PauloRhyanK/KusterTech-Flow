import { redirect } from 'next/navigation'
import { obterSessao } from '@/lib/auth/sessao'
import { EstadoVazio } from '@/lib/ui/estado-vazio'
import { listarProjetosDoLeitor, obterVisaoDoProjeto } from '@/modules/conhecimento/queries'
import { Coluna } from './_componentes/linha-do-item'

export default async function VisaoDoConhecimento({
  searchParams,
}: {
  searchParams: Promise<{ projeto?: string }>
}) {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const projetos = await listarProjetosDoLeitor(sessao.sujeito)
  if (projetos.length === 0) {
    return (
      <EstadoVazio
        tipo="nenhum-registro"
        titulo="Nenhum projeto para ver"
        descricao="Você ainda não tem projetos no Conhecimento."
      />
    )
  }
  const { projeto } = await searchParams
  const atual = projetos.find((p) => p.id === projeto) ?? projetos[0]!
  const v = await obterVisaoDoProjeto(sessao.sujeito, atual.id)
  const lacunas = [...v.contestados, ...v.lacunas]
  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold text-text-primary">{atual.nome}</h2>
        <label htmlFor="conhecimento-projeto" className="sr-only">
          Projeto
        </label>
        <select
          id="conhecimento-projeto"
          name="projeto"
          defaultValue={atual.id}
          className="ml-auto rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-text-primary"
        >
          {projetos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="rounded-md border border-border px-3 py-1.5 text-sm text-text-primary hover:bg-surface-elevated"
        >
          Ver
        </button>
      </form>
      <section
        aria-label="Resumo do projeto"
        className="rounded-padrao border border-border bg-surface p-4"
      >
        {v.resumo ? (
          <>
            <span className="text-xs text-text-tertiary">Resumo do projeto · confirmado</span>
            <p className="mt-1 max-w-3xl text-sm text-text-secondary">{v.resumo.resumo}</p>
          </>
        ) : (
          <p className="text-sm text-text-tertiary">
            Este projeto ainda não tem um resumo confirmado.
          </p>
        )}
      </section>
      <div className="grid gap-3 md:grid-cols-3">
        <Coluna titulo="Regras vigentes" itens={v.regras} vazio="Nenhuma regra confirmada ainda." />
        <Coluna titulo="Decisões" itens={v.decisoes} vazio="Nenhuma decisão registrada ainda." />
        <Coluna
          titulo="Lacunas e divergências"
          itens={lacunas}
          vazio="Nada em aberto. Tudo o que está aqui foi confirmado."
        />
      </div>
    </div>
  )
}
