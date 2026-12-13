import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { CabecalhoDePagina } from '@/lib/ui/cabecalho-de-pagina'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { diaEMes } from '@/modules/demandas/apresentacao'
import { obterPaginaDaDemanda } from '@/modules/demandas/queries'
import { obterMudancaDaDemanda } from '@/modules/fabrica-operacao/queries-do-planejamento'
import { obterFilaDaDemanda } from '@/modules/fabrica-operacao/queries-da-fila'
import { obterModeloDaDemanda } from '@/modules/fabrica-operacao/queries-do-modelo'
import { moduloAtivo } from '@/lib/modulos'
import { AcrescentarOuMudar } from '@/app/(app)/fabrica/_componentes/acrescentar-ou-mudar'
import { OndeEntraAMudanca } from '@/app/(app)/fabrica/_componentes/onde-entra-a-mudanca'
import { CanvasDoDesenho } from '../_componentes/canvas-do-desenho'
import { ComparacaoVisual } from '../_componentes/comparacao-visual'
import { ContasDaDemanda } from '../_componentes/contas-da-demanda'
import { DesfazerConferencia } from '../_componentes/desfazer-conferencia'
import { LevarAoEstudio } from '../_componentes/levar-ao-estudio'
import { EncerrarDemanda } from '../_componentes/encerrar-demanda'
import { EntregaLadoALado } from '../_componentes/entrega-lado-a-lado'
import { FaixaDaEspera } from '../_componentes/faixa-da-espera'
import { FaixaDaRessalva } from '../_componentes/faixa-da-ressalva'
import { EsperaDoModelo, EtiquetaDoModelo } from '../_componentes/modelo-escolhido'
import { FaixaDoQueFalta } from '../_componentes/faixa-do-que-falta'
import { HistoricoDaDemanda } from '../_componentes/historico-da-demanda'
import { PartesDaDemanda } from '../_componentes/partes-da-demanda'
import { QuadrosDeImpacto } from '../_componentes/quadros-de-impacto'
import { TelasDoEstudio } from '../_componentes/telas-do-estudio'
import { TrilhoAteOAr } from '../_componentes/trilho-ate-o-ar'
import { PaperclipDaDemanda } from '../_componentes/paperclip-da-demanda'
import { obterExecucaoPaperclip } from '@/modules/fabrica-operacao/paperclip-service'

export default async function PaginaDaDemanda({ params }: { params: Promise<{ id: string }> }) {
  const sessao = await obterSessao()
  if (!sessao) {
    redirect('/entrar')
  }

  if (!autorizar(sessao.sujeito, 'desenvolvimento.ler')) {
    return (
      <div className="space-y-6">
        <CabecalhoDePagina
          trilhas={[{ rotulo: 'Demandas', href: '/demandas' }, { rotulo: 'Demanda' }]}
          titulo="Demanda"
        />
        <SemPermissao />
      </div>
    )
  }

  const { id } = await params
  const p = await obterPaginaDaDemanda(sessao.sujeito, id, new Date())
  if (!p) notFound()
  const paperclip = moduloAtivo('fabrica-operacao')
    ? await obterExecucaoPaperclip(sessao.sujeito, p.id)
    : null
  if (paperclip) {
    return (
      <div className="space-y-5">
        <CabecalhoDePagina
          trilhas={[{ rotulo: 'Demandas', href: '/demandas' }, { rotulo: 'Demanda' }]}
          titulo={p.titulo}
        />
        <PaperclipDaDemanda
          demandaId={p.id}
          execucao={paperclip}
          podeAgir={autorizar(sessao.sujeito, 'configuracoes.gerenciar')}
        />
        <TrilhoAteOAr grande pontos={p.trilho} />
        <PartesDaDemanda ordem={p.ordem} partes={p.partes} />
        <HistoricoDaDemanda eventos={p.historico} />
      </div>
    )
  }
  // mudança no meio do caminho: só com a Fábrica 2.0 e plano em andamento
  const comFabrica = moduloAtivo('fabrica-operacao') && p.planejamento
  const mudanca = comFabrica ? await obterMudancaDaDemanda(sessao.sujeito, p.id) : null
  // quem faz o trabalho, se o dono escolheu (P3e)
  const modelo = moduloAtivo('fabrica-operacao')
    ? await obterModeloDaDemanda(p.id, new Date())
    : null
  // a fila de contas e o gasto na chave de API (só com a Fábrica 2.0)
  const fila = moduloAtivo('fabrica-operacao') ? await obterFilaDaDemanda(p.id, new Date()) : null
  const podeMudar =
    Boolean(comFabrica) &&
    p.aberta &&
    !p.entrega &&
    autorizar(sessao.sujeito, 'configuracoes.gerenciar')
  const podeLevarAoEstudio =
    moduloAtivo('estudio') &&
    p.planejamento &&
    p.aberta &&
    !p.entrega &&
    autorizar(sessao.sujeito, 'configuracoes.gerenciar')

  return (
    <div className="space-y-5">
      <header className="space-y-1.5">
        <Link href="/demandas" className="block text-[13px] text-text-link hover:underline">
          <span aria-hidden="true">← </span>Demandas
        </Link>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="min-w-0 text-[21px] font-[650] leading-[1.25] tracking-[-0.02em] text-text-primary md:text-2xl">
            {p.titulo}
          </h1>
          <span className="text-[13px] text-text-tertiary">{p.subtitulo}</span>
          {modelo && <EtiquetaDoModelo situacao={modelo.situacao} />}
          {/* Com ressalva aberta não há selo verde: quem fala é a faixa. */}
          {p.entrega && (!p.ressalva || p.ressalva.conferidaEm) && (
            <span className="ml-auto inline-flex items-center rounded-[6px] border border-sucesso/30 bg-tonal-sucesso px-2.5 py-0.5 text-[12.5px] font-[600] text-sucesso">
              {p.ressalva?.conferidaEm
                ? `✓ No ar · conferida por você em ${diaEMes(p.ressalva.conferidaEm)}`
                : p.entrega}
            </span>
          )}
        </div>
      </header>

      {p.ticketsDeOrigem !== null && p.ticketsDeOrigem > 0 && (
        <p className="text-[13px] text-text-secondary">
          <Link
            href={`/tickets?demanda=${p.id}&agrupar=demanda`}
            className="text-text-link hover:underline"
          >
            Tickets de origem: {p.ticketsDeOrigem}
          </Link>
        </p>
      )}

      {p.planejamento && (
        <p className="text-[13px] text-text-secondary">
          <Link href={`/fabrica/planejar/${p.id}`} className="text-text-link hover:underline">
            Planejamento com a Fábrica
          </Link>
        </p>
      )}

      <TrilhoAteOAr grande pontos={p.trilho} />

      {p.ressalva && (
        <FaixaDaRessalva demandaId={p.id} ressalva={p.ressalva} podeAgir={p.podeAgir} />
      )}

      <DesfazerConferencia demandaId={p.id} desfazer={p.desfazer} />

      {/* só enquanto há etapa do modelo escolhido esperando (o plano e a revisão são do Claude) */}
      {modelo?.temEtapaEsperando && p.aberta && !p.entrega && (
        <EsperaDoModelo situacao={modelo.situacao} agora={new Date()} />
      )}

      {fila && (
        <ContasDaDemanda
          demandaId={p.id}
          fila={fila}
          agora={new Date()}
          podeMudar={p.aberta && !p.entrega && autorizar(sessao.sujeito, 'projetos.gerenciar')}
        />
      )}

      {p.descartada && (
        <p
          role="status"
          className="rounded-padrao border border-border bg-surface-subtle px-4 py-3 text-sm text-text-secondary"
        >
          Você encerrou esta demanda. A Fábrica não trabalha mais nela.
        </p>
      )}

      {p.faixa && (
        <FaixaDaEspera
          demandaId={p.id}
          versao={p.desenho?.versao ?? 0}
          etapaAtual={p.etapaAtual}
          podeAgir={p.podeAgir}
          faixa={p.faixa}
        />
      )}

      {p.falta && <FaixaDoQueFalta demandaId={p.id} falta={p.falta} />}

      {/* A triagem só ajuda quando a decisão é do Paulo. */}
      {p.faixa && (
        <QuadrosDeImpacto
          quadros={p.impacto.quadros}
          podeQuebrar={p.impacto.podeQuebrar}
          pilulas={p.impacto.pilulas}
        />
      )}

      {mudanca && <OndeEntraAMudanca demandaId={p.id} mudanca={mudanca} podeAgir={podeMudar} />}
      {podeMudar && <AcrescentarOuMudar demandaId={p.id} />}

      <PartesDaDemanda ordem={p.ordem} partes={p.partes} />

      {/* E10: a demanda do Estúdio mostra as telas aprovadas no Canvas no lugar do desenho da Fábrica */}
      {p.telasDoEstudio.length > 0 && <TelasDoEstudio demandaId={p.id} telas={p.telasDoEstudio} />}

      {p.entrega ? (
        <EntregaLadoALado
          demandaId={p.id}
          desenho={p.desenho}
          temTela={p.temTela}
          capturas={p.capturas}
          capturasApagadasEm={p.capturasApagadasEm}
        />
      ) : p.desenho ? (
        <CanvasDoDesenho demandaId={p.id} desenho={p.desenho} artefatoUrl={p.artefatoUrl} />
      ) : (
        p.artefatoUrl && (
          <a
            href={p.artefatoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-sm font-medium text-text-link hover:underline"
          >
            Ver o artefato do Claude <span aria-hidden="true">↗</span>
          </a>
        )
      )}

      {/* E20: a tela aprovada no Estúdio ao lado da implementada, do teste no navegador */}
      <ComparacaoVisual demandaId={p.id} telas={p.comparacoes} />

      <HistoricoDaDemanda eventos={p.historico} />

      {podeLevarAoEstudio && <LevarAoEstudio demandaId={p.id} />}

      {p.podeEncerrar && !p.faixa?.encerrar && <EncerrarDemanda demandaId={p.id} />}
    </div>
  )
}
