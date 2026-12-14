import { redirect } from 'next/navigation'
import { autorizar } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { CabecalhoDePagina } from '@/lib/ui/cabecalho-de-pagina'
import { EstadoVazio } from '@/lib/ui/estado-vazio'
import { SemPermissao } from '@/lib/ui/sem-permissao'
import { moduloAtivo } from '@/lib/modulos'
import { obterFormularioDeDemanda, obterResolucao } from '@/modules/demandas/queries'
import { opcoesDeModelo } from '@/modules/fabrica-operacao/contas'
import { contasLigadas } from '@/modules/fabrica-operacao/contas-do-banco'
import { contasParaAFila } from '@/modules/fabrica-operacao/queries-da-fila'
import { configurarPaperclip } from '@/modules/fabrica-operacao/paperclip'
import { FormularioNovaDemanda } from '../_componentes/formulario-nova-demanda'

const TRILHAS = [{ rotulo: 'Demandas', href: '/demandas' }, { rotulo: 'Nova demanda' }]

export default async function PaginaNovaDemanda({
  searchParams,
}: {
  searchParams: Promise<{ resolver?: string | string[] }>
}) {
  const sessao = await obterSessao()
  if (!sessao) {
    redirect('/entrar')
  }

  if (!autorizar(sessao.sujeito, 'projetos.gerenciar')) {
    return (
      <div className="space-y-6">
        <CabecalhoDePagina trilhas={TRILHAS} titulo="Nova demanda" />
        <SemPermissao />
      </div>
    )
  }

  const { projetos } = await obterFormularioDeDemanda(sessao.sujeito)
  const { resolver } = await searchParams
  const inicial =
    typeof resolver === 'string' ? await obterResolucao(sessao.sujeito, resolver) : null
  // "Quem faz o trabalho" só com a Fábrica 2.0 ligada (P3e); os modelos das contas de assinatura (a chave de
  // API só entra pela fila)
  const modelos = moduloAtivo('fabrica-operacao')
    ? opcoesDeModelo((await contasLigadas()).filter((c) => c.tipo !== 'api'))
    : []
  // a fila de contas lista as do executor do modelo escolhido, com o rótulo do dono
  const contasDaFila = moduloAtivo('fabrica-operacao') ? await contasParaAFila() : []
  const paperclip =
    moduloAtivo('fabrica-operacao') && autorizar(sessao.sujeito, 'configuracoes.gerenciar')
      ? (configurarPaperclip()?.repositorios ?? [])
      : []

  return (
    <div className="space-y-6">
      <CabecalhoDePagina trilhas={TRILHAS} titulo="Nova demanda" />
      {projetos.length === 0 ? (
        <EstadoVazio
          tipo="nao-configurado"
          titulo="Nenhum projeto com repositório."
          descricao="Vincule um repositório a um projeto para abrir demandas."
        />
      ) : (
        <FormularioNovaDemanda
          projetos={projetos}
          inicial={inicial ?? undefined}
          estudioAtivo={moduloAtivo('estudio')}
          modelos={modelos}
          contasDaFila={contasDaFila}
          repositoriosPaperclip={paperclip}
        />
      )}
    </div>
  )
}
