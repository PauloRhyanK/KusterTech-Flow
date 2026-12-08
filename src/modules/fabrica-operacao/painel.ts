/**
 * O que a tela Operação mostra, montado a partir do estado do motor novo. Função pura: datas entram por
 * parâmetro e os textos saem prontos (desenho aprovado em 2026-11-27-fabrica-operacao-desenho.html).
 */
import type { FaixaDeAviso } from './cotas'
import type { EstadoDaEtapa } from './etapas'
import { DURACAO_DA_RESERVA_MS, ESPERA_DO_PORTATIL_MS } from './reserva'
import { MOTIVO_AUSENTE, categoriaDaTrava, type CategoriaDaTrava } from './trava'

export interface EtapaNoPainel {
  chave: string
  papel: string
  estado: EstadoDaEtapa
  motivo: string | null
  proximaTentativaEm: Date | null
  /** Início da execução aberta, se houver. */
  execucaoDesde: Date | null
  /** O resultado da última execução encerrada (a categoria da trava olha para ele). */
  ultimoResultado?: unknown
  /** Falhas de ambiente seguidas (F3: a Saúde mostra quem espera a máquina). */
  falhasDeAmbiente?: number
  /** Última mudança da etapa: o "desde quando" de quem espera a máquina (não há campo melhor). */
  atualizadaEm?: Date | null
  /** A última entrega saiu sem a checagem rápida (estourou o tempo). */
  semChecagem?: boolean
}

/**
 * As etapas cuja última entrega (execução `executar` encerrada) saiu sem a checagem rápida. Recebe as
 * entregas em qualquer ordem: os gates que vêm depois não contam, quem consulta já os deixa de fora.
 */
export function etapasSemChecagem(
  entregas: { etapaId: string; encerradaEm: Date | null; resultado: unknown }[],
): Set<string> {
  const ultimas = new Map<string, { em: number; semChecagem: boolean }>()
  for (const { etapaId, encerradaEm, resultado } of entregas) {
    if (!encerradaEm) continue
    const em = encerradaEm.getTime()
    if (em <= (ultimas.get(etapaId)?.em ?? -Infinity)) continue
    const semChecagem = (resultado as { semChecagem?: unknown } | null)?.semChecagem === true
    ultimas.set(etapaId, { em, semChecagem })
  }
  return new Set([...ultimas].filter(([, u]) => u.semChecagem).map(([id]) => id))
}

export interface DadosDoPainel {
  demandas: { id: string; titulo: string; projeto: string; etapas: EtapaNoPainel[] }[]
  maquinas: {
    nome: string
    ultimoSinalEm: Date | null
    tarefa: string | null
    /** O que falta do toolkit (`engenheiro: claude`), ou null. */
    toolkit?: string | null
    /** A tarefa atual foi para outra conta (`na reserva`, `no Codex`), ou null (P3f). */
    troca?: string | null
    /** Falhas de ambiente seguidas nesta máquina (D2): o motivo da mais nova, ou null. */
    problema?: string | null
    /** O aparelho onde o worker roda; sem ele (worker antigo), o worker é o próprio aparelho. */
    aparelho?: { nome: string; portatil: boolean } | null
  }[]
  /** Faixa de cota (P3f): uma conta ligada sem cota. */
  aviso?: FaixaDeAviso | null
  /** Até quando a conta da assinatura está sem cota (M5a): as tarefas esperam. */
  cotaVoltaEm?: Date | null
  noArHoje: { titulo: string }[]
}

export type Icone = 'lupa' | 'tela' | 'codigo'

/** Uma linha da Saúde da Fábrica (F3): o que é, onde, e quem cuida. Nada ali pede decisão do dono. */
export interface LinhaDaSaude {
  nivel: 'ok' | 'atencao' | 'erro'
  titulo: string
  detalhe: string
  quem: 'tudo certo' | 'a manutenção cuida' | 'só aviso'
}

export interface Painel {
  situacao: { tipo: 'vazia' | 'andando' | 'travada'; titulo: string; frase: string }
  contadores: { trabalhando: number; conferindo: number; noArHoje: number }
  travadas: {
    demandaId: string
    titulo: string
    etapa: string
    motivo: string | null
    /** Hora em Brasília (`16:40`); null quando a Fábrica não vai tentar de novo sozinha. */
    proximaTentativa: string | null
  }[]
  emAndamento: {
    demandaId: string
    titulo: string
    projeto: string
    progresso: number
    cor: 'trabalhando' | 'conferindo'
    agora: { texto: string; desde: string | null; icone: Icone }
    passos: { nome: string; estado: 'feito' | 'atual' | 'futuro' }[]
  }[]
  maquinas: {
    nome: string
    /** `dormindo` e `fora_do_ar` são só do portátil: tampa fechada é o normal dele, não um problema. */
    estado: 'ocupada' | 'livre' | 'sem_sinal' | 'dormindo' | 'fora_do_ar'
    texto: string
    /** Ferramentas faltando: esses perfis não recebem tarefa nesta máquina. */
    toolkit: string | null
    /** Etiqueta da troca de conta da tarefa atual (P3f). */
    troca?: string
    /** A máquina falhou por ambiente várias vezes seguidas: a Fábrica segue tentando sozinha. */
    problema?: string
  }[]
  /** Os mesmos workers, agrupados pelo aparelho onde rodam. */
  aparelhos: {
    nome: string
    portatil: boolean
    estado: 'normal' | 'dormindo' | 'fora_do_ar'
    resumo: string
    workers: Painel['maquinas']
  }[]
  noArHoje: string[]
  aviso: FaixaDeAviso | null
  saude: LinhaDaSaude[]
}

const FEITAS: readonly EstadoDaEtapa[] = ['mergeada', 'concluida']
const VERIFICADORES = ['revisor', 'qa']

const hora = (d: Date) =>
  d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  })

function duracao(desde: Date, agora: Date): string {
  const min = Math.floor((agora.getTime() - desde.getTime()) / 60_000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  return min % 60 === 0 ? `há ${h} h` : `há ${h} h ${min % 60} min`
}

const emRecuo = (e: EtapaNoPainel, agora: Date) =>
  e.estado === 'pendente' && e.proximaTentativaEm !== null && e.proximaTentativaEm > agora

function oQueAcontece(e: EtapaNoPainel): { texto: string; icone: Icone } {
  if (e.estado === 'aguardando_gates') {
    return { texto: 'Esperando revisão e testes do PR', icone: 'lupa' }
  }
  if (e.papel === 'revisor') return { texto: 'Revisor conferindo o código', icone: 'lupa' }
  if (e.papel === 'qa') return { texto: 'Testando no navegador', icone: 'tela' }
  const papel = e.papel.charAt(0).toUpperCase() + e.papel.slice(1)
  return { texto: `${papel} fazendo ${e.chave}`, icone: 'codigo' }
}

/** As travas que pedem o dono (F3); as outras são da manutenção (Saúde) ou a Fábrica refaz sozinha. */
const DE_NEGOCIO: readonly CategoriaDaTrava[] = ['decisao', 'codigo', 'parte_que_nao_sai']

const categoria = (e: EtapaNoPainel) => categoriaDaTrava(e.motivo, e.ultimoResultado ?? null)

const esperandoAMaquina = (e: EtapaNoPainel) =>
  e.estado === 'pendente' && (e.falhasDeAmbiente ?? 0) > 0

const UMA_HORA_MS = 60 * 60_000

const primeiraLinha = (t: string | null) => (t ?? '').split('\n')[0]!.trim()

const conferindo = (e: EtapaNoPainel) =>
  e.estado === 'aguardando_gates' || (e.estado === 'executando' && VERIFICADORES.includes(e.papel))

export function montarPainel(d: DadosDoPainel, agora: Date): Painel {
  const todas = d.demandas.flatMap((dm) => dm.etapas)

  const travadas: Painel['travadas'] = d.demandas
    .flatMap((dm) =>
      dm.etapas
        .filter((e) =>
          e.estado === 'bloqueada'
            ? DE_NEGOCIO.includes(categoria(e))
            : emRecuo(e, agora) && !esperandoAMaquina(e),
        )
        .map((e) => ({
          demandaId: dm.id,
          titulo: dm.titulo,
          etapa: e.chave,
          motivo: e.motivo,
          proximaTentativa: e.estado === 'bloqueada' ? null : hora(e.proximaTentativaEm!),
          ordem: e.estado === 'bloqueada' ? 0 : e.proximaTentativaEm!.getTime(),
        })),
    )
    .sort((a, b) => a.ordem - b.ordem)
    .map((t) => ({
      demandaId: t.demandaId,
      titulo: t.titulo,
      etapa: t.etapa,
      motivo: t.motivo,
      proximaTentativa: t.proximaTentativa,
    }))

  const emAndamento: Painel['emAndamento'] = d.demandas.flatMap((dm) => {
    const atual =
      dm.etapas.find((e) => e.estado === 'executando') ??
      dm.etapas.find((e) => e.estado === 'aguardando_gates')
    if (!atual) return []
    const feitas = dm.etapas.filter((e) => FEITAS.includes(e.estado)).length
    return [
      {
        demandaId: dm.id,
        titulo: dm.titulo,
        projeto: dm.projeto,
        progresso: Math.round((feitas / dm.etapas.length) * 100),
        cor: conferindo(atual) ? 'conferindo' : 'trabalhando',
        agora: {
          ...oQueAcontece(atual),
          desde: atual.execucaoDesde ? duracao(atual.execucaoDesde, agora) : null,
        },
        passos: dm.etapas.map((e) => ({
          nome: e.chave,
          estado: FEITAS.includes(e.estado) ? 'feito' : e === atual ? 'atual' : 'futuro',
        })),
      },
    ]
  })

  const maquinas: Painel['maquinas'] = d.maquinas.map((m) => ({
    ...estadoDaMaquina(m),
    ...(m.problema ? { problema: m.problema } : {}),
  }))

  function estadoDaMaquina(m: DadosDoPainel['maquinas'][number]): Painel['maquinas'][number] {
    const toolkit = m.toolkit ?? null
    if (m.aparelho?.portatil) {
      const semSinal =
        m.ultimoSinalEm === null ? Infinity : agora.getTime() - m.ultimoSinalEm.getTime()
      // tampa fechada com tarefa no meio: a Fábrica espera 15 min desde o último sinal
      if (m.tarefa && semSinal > DURACAO_DA_RESERVA_MS && semSinal <= ESPERA_DO_PORTATIL_MS) {
        return { nome: m.nome, estado: 'dormindo', texto: `Parou em · ${m.tarefa}`, toolkit }
      }
      if (semSinal > DURACAO_DA_RESERVA_MS) {
        return { nome: m.nome, estado: 'fora_do_ar', texto: 'Fora do ar', toolkit }
      }
    }
    if (m.ultimoSinalEm === null) {
      return { nome: m.nome, estado: 'sem_sinal', texto: 'Nunca se conectou', toolkit }
    }
    if (agora.getTime() - m.ultimoSinalEm.getTime() > DURACAO_DA_RESERVA_MS) {
      const ha = duracao(m.ultimoSinalEm, agora)
      return { nome: m.nome, estado: 'sem_sinal', texto: `Sem sinal ${ha}`, toolkit }
    }
    if (m.tarefa) {
      return {
        nome: m.nome,
        estado: 'ocupada',
        texto: m.tarefa,
        toolkit,
        ...(m.troca ? { troca: m.troca } : {}),
      }
    }
    const cota = d.cotaVoltaEm && d.cotaVoltaEm > agora ? d.cotaVoltaEm : null
    return {
      nome: m.nome,
      estado: 'livre',
      texto: cota ? `Livre · agentes esperando a cota (volta às ${hora(cota)})` : 'Livre',
      toolkit,
    }
  }

  const saude = linhasDaSaude(d, maquinas, agora)

  const n = new Set(travadas.map((t) => t.demandaId)).size
  const situacao: Painel['situacao'] =
    d.demandas.length === 0
      ? {
          tipo: 'vazia',
          titulo: 'Nenhuma demanda no motor novo',
          frase: 'As demandas continuam no motor atual até o piloto começar.',
        }
      : travadas.length > 0
        ? {
            tipo: 'travada',
            titulo: n === 1 ? 'Uma coisa travou' : `${n} coisas travaram`,
            frase: travadas.some((t) => t.proximaTentativa === null)
              ? 'O resto está andando. Uma delas precisa de você.'
              : 'O resto está andando. A Fábrica tenta de novo sozinha.',
          }
        : { tipo: 'andando', titulo: 'Tudo andando', frase: 'Nada precisa de você agora.' }

  return {
    situacao,
    contadores: {
      trabalhando: todas.filter((e) => e.estado === 'executando' && !conferindo(e)).length,
      conferindo: todas.filter(conferindo).length,
      noArHoje: d.noArHoje.length,
    },
    travadas,
    emAndamento,
    maquinas,
    aparelhos: agruparPorAparelho(d.maquinas, maquinas, agora),
    noArHoje: d.noArHoje.map((x) => x.titulo),
    aviso: d.aviso ?? null,
    saude,
  }
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** Um cartão por aparelho, na ordem em que o primeiro worker dele aparece. */
function agruparPorAparelho(
  dados: DadosDoPainel['maquinas'],
  maquinas: Painel['maquinas'],
  agora: Date,
): Painel['aparelhos'] {
  const grupos = new Map<string, { portatil: boolean; indices: number[] }>()
  dados.forEach((m, i) => {
    const nome = m.aparelho?.nome ?? m.nome
    const grupo = grupos.get(nome) ?? { portatil: m.aparelho?.portatil === true, indices: [] }
    grupo.indices.push(i)
    grupos.set(nome, grupo)
  })
  return [...grupos].map(([nome, g]) => {
    const workers = g.indices.map((i) => maquinas[i]!)
    const conta = (estado: Painel['maquinas'][number]['estado']) =>
      workers.filter((w) => w.estado === estado).length
    const sinais = g.indices
      .map((i) => dados[i]!.ultimoSinalEm)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime())
    const total = plural(workers.length, 'worker', 'workers')
    // dormindo é o aparelho inteiro sem sinal; um worker caído com o outro vivo não é tampa fechada
    if (conta('dormindo') > 0 && conta('ocupada') + conta('livre') === 0) {
      const ate = new Date(sinais[0]!.getTime() + ESPERA_DO_PORTATIL_MS)
      return {
        nome,
        portatil: g.portatil,
        estado: 'dormindo',
        resumo: `Dormindo · espera até ${hora(ate)}`,
        workers,
      }
    }
    if (conta('fora_do_ar') === workers.length) {
      const resumo = sinais[0] ? `Fora do ar ${duracao(sinais[0], agora)}` : 'Fora do ar'
      return { nome, portatil: g.portatil, estado: 'fora_do_ar', resumo, workers }
    }
    const semSinal = conta('sem_sinal')
    const resumo =
      semSinal > 0
        ? `${total} · ${semSinal} sem sinal`
        : `${total} · ${conta('ocupada')} trabalhando`
    return { nome, portatil: g.portatil, estado: 'normal', resumo, workers }
  })
}

const MANUTENCAO = 'a manutenção cuida' as const

/**
 * A Saúde da Fábrica (F3): máquina com problema, etapa esperando a máquina há mais de 1 h, etapa parada pela
 * máquina e configuração inválida. Sem nenhum problema, fica só a linha verde das máquinas.
 */
function linhasDaSaude(
  d: DadosDoPainel,
  maquinas: Painel['maquinas'],
  agora: Date,
): LinhaDaSaude[] {
  const problemas: LinhaDaSaude[] = d.maquinas
    .filter((m) => m.problema)
    .map((m) => ({
      nivel: 'erro',
      titulo: 'Máquinas',
      detalhe: `${m.nome}: ${m.problema}`,
      quem: MANUTENCAO,
    }))
  for (const dm of d.demandas) {
    for (const e of dm.etapas) {
      const onde = `etapa “${e.chave}” (${dm.projeto})`
      if (
        esperandoAMaquina(e) &&
        e.atualizadaEm &&
        agora.getTime() - e.atualizadaEm.getTime() > UMA_HORA_MS
      ) {
        problemas.push({
          nivel: 'atencao',
          titulo: `Esperando a máquina ${duracao(e.atualizadaEm, agora)}`,
          detalhe: `${onde}: a máquina falhou ${e.falhasDeAmbiente} vezes seguidas`,
          quem: MANUTENCAO,
        })
      }
      if (e.semChecagem && e.estado !== 'concluida') {
        problemas.push({
          nivel: 'atencao',
          titulo: 'Entregue sem checagem rápida',
          detalhe: `${onde}: a checagem estourou o tempo`,
          quem: 'só aviso',
        })
      }
      if (e.estado !== 'bloqueada') continue
      const c = categoria(e)
      if (c === 'configuracao') {
        problemas.push({
          nivel: 'erro',
          titulo: 'Configuração inválida',
          detalhe: `${dm.projeto}: ${primeiraLinha(e.motivo) || MOTIVO_AUSENTE}`,
          quem: MANUTENCAO,
        })
      } else if (c === 'ambiente') {
        problemas.push({
          nivel: 'erro',
          titulo: 'Parada pela máquina',
          detalhe: `${onde}: ${primeiraLinha(e.motivo)}`,
          quem: MANUTENCAO,
        })
      }
    }
  }
  if (problemas.length > 0) return problemas
  const ativos = maquinas.filter((m) => m.estado === 'ocupada' || m.estado === 'livre').length
  return [
    {
      nivel: 'ok',
      titulo: 'Máquinas',
      detalhe: ativos === 1 ? '1 worker ativo' : `${ativos} workers ativos`,
      quem: 'tudo certo',
    },
  ]
}
