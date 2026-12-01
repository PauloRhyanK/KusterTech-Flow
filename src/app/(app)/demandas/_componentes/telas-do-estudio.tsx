import { QuadroDaTela } from '@/lib/ui/quadro-da-tela'
import type { PaginaDaDemanda } from '@/modules/demandas/apresentacao'

/**
 * A seção Desenho da demanda que nasceu no Estúdio (E10): as telas aprovadas no Canvas, cada uma num quadro
 * isolado (sandbox sem scripts, pela rota da demanda). Sem Estúdio a página mostra o desenho de hoje.
 */
export function TelasDoEstudio({
  demandaId,
  telas,
}: {
  demandaId: string
  telas: PaginaDaDemanda['telasDoEstudio']
}) {
  return (
    <section aria-labelledby="telas-do-estudio" className="space-y-3">
      <div className="space-y-0.5">
        <h2 id="telas-do-estudio" className="text-[15px] font-[650] text-text-primary">
          Desenho
        </h2>
        <p className="text-[13px] text-text-secondary">
          Telas aprovadas no Estúdio. É protótipo, não código pronto.
        </p>
      </div>
      <ul className="grid gap-4 md:grid-cols-2">
        {telas.map((t) => {
          const rotulo = `Tela ${t.posicao} · ${t.nome} · v${t.numero}`
          return (
            <li
              key={t.versaoId}
              className="space-y-2 rounded-padrao border border-border bg-surface p-3"
            >
              <p className="text-[13px] font-[550] text-text-primary">{rotulo}</p>
              <QuadroDaTela
                src={`/demandas/${demandaId}/telas/${t.versaoId}`}
                titulo={rotulo}
                largura={t.largura}
                altura={t.altura}
                scripts={false}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
