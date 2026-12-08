/** Início opção A (D93, F0): lê as fontes e entrega o que `inicio-a-model.ts` monta. Só leitura. */
import { autorizar, type Sujeito } from '@/lib/auth/autorizar'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import { moduloAtivo } from '@/lib/modulos'
import { obterPilha, resolvidosSozinhosHoje } from '@/modules/decidir/queries'
import { listarIdeias } from '@/modules/estudio/queries'
import { obterVisaoDasFeatures } from '@/modules/estudio/visao-queries'
import { inicioDoDiaEmSaoPaulo } from '@/modules/fabrica-operacao/falhas'
import {
  cartoesDasCotas,
  contasComLoginVencido,
} from '@/modules/fabrica-operacao/queries-das-cotas'
import { montarInicioA, type EntradaDoInicioA, type InicioA } from './inicio-a-model'

export type { InicioA } from './inicio-a-model'

// Uma fonte que falha deixa o bloco dela vazio; o resto do Início segue.
interface Leitura<T> {
  valor: T
  falhou: boolean
}

async function ou<T>(
  ativa: boolean,
  vazio: T,
  ler: () => Promise<T>,
  fonte: string,
): Promise<Leitura<T>> {
  if (!ativa) return { valor: vazio, falhou: false }
  try {
    return { valor: await ler(), falhou: false }
  } catch (erro) {
    log.error({ fonte, erro: erro instanceof Error ? erro.message : String(erro) }, 'inicio-a')
    return { valor: vazio, falhou: true }
  }
}

export async function obterInicioA(sujeito: Sujeito, agora: Date): Promise<InicioA> {
  const desde = inicioDoDiaEmSaoPaulo(agora)
  const leDesenvolvimento = autorizar(sujeito, 'desenvolvimento.ler')
  const verDecidir = moduloAtivo('decidir') && leDesenvolvimento
  const verEstudio = moduloAtivo('estudio') && leDesenvolvimento
  const verOperacao = moduloAtivo('fabrica-operacao') && leDesenvolvimento

  // uma fonte da pilha (publicações, planejamentos, etapas) que não leu deixa a pilha incompleta
  let incompleta = false
  const [pilha, visao, ideias, noArHoje, resolvidos, retentadas, cotas, loginVencido] =
    await Promise.all([
      ou(
        verDecidir,
        [] as EntradaDoInicioA['pilha'],
        async () => {
          const p = await obterPilha(sujeito, agora)
          incompleta = p.leituraIncompleta
          return [...p.doDono, ...p.doPlantao]
        },
        'pilha',
      ),
      ou(
        verEstudio,
        [] as EntradaDoInicioA['features'],
        async () => (await obterVisaoDasFeatures(sujeito, agora)).features.map((x) => x.feature),
        'features',
      ),
      ou(
        verEstudio,
        [] as EntradaDoInicioA['ideias'],
        () => listarIdeias(sujeito, agora),
        'ideias',
      ),
      ou(
        moduloAtivo('demandas') && leDesenvolvimento,
        0,
        () => db.demanda.count({ where: { noArEm: { gte: desde } } }),
        'no-ar-hoje',
      ),
      ou(verOperacao, 0, () => resolvidosSozinhosHoje(agora), 'resolvidos-sozinhos'),
      ou(
        moduloAtivo('fila-de-publicacao') && leDesenvolvimento,
        0,
        () =>
          db.pedidoDePublicacao.count({
            where: { estado: 'PUBLICADO', tentativa: { gt: 0 }, concluidoEm: { gte: desde } },
          }),
        'publicacoes-retentadas',
      ),
      ou(verOperacao, [] as EntradaDoInicioA['cotas'], () => cartoesDasCotas(agora), 'cotas'),
      ou(
        verOperacao,
        [] as NonNullable<EntradaDoInicioA['loginVencido']>,
        () => contasComLoginVencido(),
        'login-vencido',
      ),
    ])

  return montarInicioA({
    pilha: pilha.valor,
    features: visao.valor,
    ideias: ideias.valor,
    noArHoje: noArHoje.valor,
    plantaoResolveuHoje: resolvidos.valor + retentadas.valor,
    cotas: cotas.valor,
    cotasFalhou: cotas.falhou,
    esperaVoceFalhou: pilha.falhou || incompleta,
    planosFalhou: visao.falhou || ideias.falhou,
    noArHojeFalhou: noArHoje.falhou,
    resolveuFalhou: resolvidos.falhou || retentadas.falhou,
    loginVencido: loginVencido.valor,
    loginVencidoFalhou: loginVencido.falhou,
  })
}
