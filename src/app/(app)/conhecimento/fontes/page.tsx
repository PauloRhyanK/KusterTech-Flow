import Link from 'next/link'
import { redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { diaEMes } from '@/modules/demandas/apresentacao'
import { listarFontes } from '@/modules/conhecimento/queries'
import { RemoverFonte } from '../_componentes/remover-fonte'
import { Selo } from '../_componentes/selo'

const TIPO: Record<string, string> = {
  texto: 'texto',
  documento: 'documento',
  pdf: 'PDF',
  audio: 'áudio',
  video: 'vídeo',
}

export default async function FontesDoConhecimento() {
  const sessao = await obterSessao()
  if (!sessao) redirect('/entrar')
  const fontes = await listarFontes(sessao.sujeito)
  const podeImportar = autorizar(sessao.sujeito, 'conhecimento.importar')
  const podeCurar = autorizar(sessao.sujeito, 'conhecimento.curar')
  return (
    <div className="space-y-3">
      <div className="flex items-center">
        <h2 className="text-lg font-semibold text-text-primary">Fontes</h2>
        {podeImportar && (
          <Link
            href="/conhecimento/fontes/nova"
            className="ml-auto rounded-md bg-surface-elevated px-3.5 py-2 text-sm font-semibold text-text-primary"
          >
            Adicionar fonte
          </Link>
        )}
      </div>
      <section aria-label="Fontes" className="rounded-padrao border border-border bg-surface px-4">
        {fontes.length === 0 ? (
          <p className="py-4 text-sm text-text-tertiary">Nenhuma fonte ainda.</p>
        ) : (
          <ul>
            {fontes.map((f) => (
              <li
                key={f.id}
                className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 border-t border-border py-3 first:border-t-0 md:grid-cols-[1fr_auto_auto]"
              >
                <div className="min-w-0">
                  <strong className="block truncate text-sm text-text-primary">{f.titulo}</strong>
                  <span className="text-xs text-text-tertiary">
                    {f.estado === 'removida' && f.removidaEm
                      ? `removida em ${diaEMes(f.removidaEm)} · "${f.motivoRemocao ?? ''}"`
                      : `${TIPO[f.tipo] ?? f.tipo} · ${diaEMes(f.dataDoDocumento ?? f.criadaEm)} · ${f.trechos} trecho(s)`}
                  </span>
                </div>
                <Selo situacao={f.estado} />
                <span className="flex items-center gap-3 text-xs text-text-tertiary">
                  {f.classificacao}
                  {podeCurar && f.estado !== 'removida' && <RemoverFonte fonteId={f.id} />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
