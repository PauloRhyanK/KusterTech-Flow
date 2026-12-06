/**
 * O próximo passo de uma demanda do motor novo (Fábrica 2.0) no ciclo que já existe no Flow: os mesmos
 * eventos que o kit legado emitia (triagem, plano, parte feita, etapa concluída), agora decididos a partir
 * do estado do plano operacional. Função pura: um passo por vez; quem chama aplica e lê de novo.
 */
import { MARCA_DA_MAQUINA_AO_DONO } from './falhas'
import { TIPOS, triagemSchema } from '@/modules/demandas/contrato'
import { MOTIVO_CONFERIR_TELAS } from '@/modules/demandas/model'
import type { DetalheDaTrava } from '@/modules/demandas/contrato'
import type { EstadoDaEtapa } from './etapas'
import {
  cortarTexto,
  detalheDaEtapa,
  detalheDoTeste,
  recortarMotivo,
  type EtapaTravada,
} from './trava'

export interface ParteNaFoto {
  chave: string
  repositorio: string
  estado: 'PLANEJANDO' | 'EM_CURSO' | 'FEITA' | 'PUBLICANDO' | 'NO_AR' | 'NAO_CHEGOU' | 'DESCARTADA'
  chegaAoAr: 'PUBLICACAO' | 'VERSAO'
  pedidoId: string | null
  commitAlvo: string | null
  objetivo?: string
  ordem?: number
  dependeDe?: string[]
  /** Repositório sem publicação configurada: no ar ao mergear (M6), sem fila nem responsável. */
  semPublicacao?: boolean
}

export interface FotoDaDemandaV2 {
  /** Marco da etapa atual da demanda (recebida, planejada, desenvolvida, entregue, no_ar…). */
  marco: string | null
  espera: string | null
  /** O motivo da espera atual (com a trava, diz qual etapa travou). */
  esperaMotivo?: string | null
  encerrada: boolean
  tipo: string | null
  /** A última revisão aprovada do plano operacional; `triagem` vem do conteúdo aprovado. */
  revisao: {
    id: string
    numero: number
    triagem: unknown
    /** Quem aprovou (null na aprovação pela política) e se foi a política. */
    aprovadaPorId?: string | null
    aprovadaPelaPolitica?: boolean
  } | null
  etapas: {
    chave: string
    estado: EstadoDaEtapa
    prUrl: string | null
    motivo: string | null
    tentativas: number
    /** Repositório da etapa (sem ele, o da parte de entrada). */
    repositorio?: string
    /** `implementacao`, `leitura` ou `desenho` (sem ele, implementação). */
    tipo?: string
  }[]
  /** Merge de cada PR (por URL), como o Flow sincronizou do GitHub. */
  merges: Record<string, { numero: number; sha: string | null; em: string | null }>
  parte: {
    chave: string
    repositorio: string
    estado:
      'PLANEJANDO' | 'EM_CURSO' | 'FEITA' | 'PUBLICANDO' | 'NO_AR' | 'NAO_CHEGOU' | 'DESCARTADA'
    chegaAoAr: 'PUBLICACAO' | 'VERSAO'
    pedidoId: string | null
    commitAlvo: string | null
  }
  /** Todas as partes da demanda (M5c: uma por repositório do plano); sem a lista, só a de entrada. */
  partes?: ParteNaFoto[]
  /** Como cada repositório do plano chega ao ar (repositório que se publica sozinho chega por versão). */
  /** Repositórios com etapa mergeada em qualquer versão do plano: a parte deles nunca sai. */
  reposComMerge?: readonly string[]
  chegadaPorRepositorio?: Record<string, 'versao' | 'publicacao'>
  /** Chave (sem prefixo) da última trava emitida por este motor, para destravar. */
  ultimaTrava: string | null
  /** Quantas travas este motor já emitiu nesta demanda (cada nova trava tem chave nova). */
  travasEmitidas: number
  /** Há uma revisão nova do plano esperando validação, crítica ou o dono: a demanda espera. */
  replanejando?: boolean
  /** Ninguém para assinar o pedido de publicação (aprovado pela política e demanda sem autor). */
  semResponsavel?: boolean
  /** A etapa de desenho do plano (a primeira), quando há. */
  desenho?: {
    estado: EstadoDaEtapa
    /** O arquivo DESENHO da última entrega. */
    arquivoId: string | null
    /** O `desenho_pronto` deste arquivo já foi para a demanda. */
    enviado: boolean
  } | null
  /** Contadores do desenho na demanda (a máquina de estados do Flow). */
  versaoDoDesenho?: number
  desenhoAprovado?: number | null
  /** Quantas telas aprovadas no Estúdio a demanda leva (E10): elas cumprem o desenho sem etapa no plano. */
  telasAprovadas?: number
  /** O último ajuste pedido pelo dono: a versão a que se refere e o texto. */
  ultimoAjuste?: { versao: number; texto: string } | null
  /** Teste no navegador (M5b): dá para fazer aqui (repositório que se publica sozinho e plano com telas)
   *  e se já falhou tecnicamente o limite de vezes neste commit. */
  teste?: {
    possivel: boolean
    esgotado: boolean
    /** Os turnos do teste que falharam neste commit: vão no detalhe da trava (D3). */
    falhas?: { em: Date; resultado: unknown }[]
  }
  /** A primeira etapa bloqueada com as execuções: os fatos da trava para o Decidir (D3). */
  travaDaEtapa?: EtapaTravada | null
}

export type DecisaoDoDesenho = { tipo: 'aprovado' } | { tipo: 'ajuste'; texto: string }

export type PassoDaDemanda =
  /** O dono decidiu sobre o desenho na página da demanda: leva a decisão à etapa de desenho. */
  | { tipo: 'desenho'; decisao: DecisaoDoDesenho }
  | {
      tipo: 'evento'
      chave: string
      evento: { tipo: string; dados: Record<string, unknown> }
      /** Quem conclui: o dono, quando a etapa da demanda espera por ele (padrão: a Fábrica). */
      peloDono?: string
    }
  | { tipo: 'publicar'; commit: string; parte?: string }

const FINAIS_OK: readonly EstadoDaEtapa[] = ['mergeada', 'concluida']

function triagem(f: FotoDaDemandaV2, revisao: NonNullable<FotoDaDemandaV2['revisao']>) {
  const tipo = (TIPOS as readonly string[]).includes(f.tipo ?? '') ? f.tipo : 'ajuste'
  const conservadora = {
    tipo,
    destino: 'fila_de_agentes',
    tamanho: 'pequeno',
    mexeEm: 'conforme o plano aprovado',
    risco: 'baixo',
    dados: 'nenhum',
    impacto: { toca: [], podeQuebrar: [], autorizacao: false, caminhoProtegido: false },
    resposta: null,
    motivo: 'Plano aprovado pelo dono; executado pela Fábrica 2.0.',
  }
  const doPlano =
    revisao.triagem && typeof revisao.triagem === 'object' && !Array.isArray(revisao.triagem)
      ? (revisao.triagem as Record<string, unknown>)
      : {}
  // campo a campo: o que vier inválido no plano cai no valor conservador; o destino é sempre a fila
  const dados: Record<string, unknown> = { ...conservadora }
  for (const [campo, valor] of Object.entries(doPlano)) {
    if (campo === 'destino' || !(campo in conservadora)) continue
    const tentativa = { ...dados, [campo]: valor }
    if (triagemSchema.safeParse(tentativa).success) dados[campo] = valor
  }
  return dados
}

/** Algo que o motor novo não resolve sozinho: a demanda fica travada para o dono, com o motivo. */
const partesDa = (f: FotoDaDemandaV2): ParteNaFoto[] => f.partes ?? [f.parte]
const repositorioDa = (f: FotoDaDemandaV2, e: FotoDaDemandaV2['etapas'][number]) =>
  (e.repositorio ?? f.parte.repositorio).toLowerCase()

/** Chave de parte a partir do nome do repositório (`dono/Meu-Repo` → `meu-repo`). */
export function chaveDaParte(repositorio: string): string {
  const nome = repositorio.split('/').pop() ?? repositorio
  return (
    nome
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 60)
      .replace(/^-+|-+$/g, '') || 'parte'
  )
}

/**
 * Partes que faltam para os repositórios do plano (M5c): declara todas (as que existem, iguais, e as
 * novas) num `partes_planejadas`, o contrato 2 que o Flow já entende.
 */
function passoDasPartes(f: FotoDaDemandaV2, revisaoId: string): PassoDaDemanda | null {
  const vivas = partesDa(f).filter((p) => p.estado !== 'DESCARTADA')
  // repositórios com código no plano atual (leitura e desenho não viram parte)
  const comCodigo = new Map(
    f.etapas
      .filter((e) => (e.tipo ?? 'implementacao') === 'implementacao')
      .map((e) => [repositorioDa(f, e), e.repositorio ?? f.parte.repositorio]),
  )
  // ficam: a de entrada, as do plano com código e as que já entregaram código (essas não saem)
  const ficam = vivas.filter(
    (p) =>
      p.chave === f.parte.chave ||
      comCodigo.has(p.repositorio.toLowerCase()) ||
      (f.reposComMerge ?? []).some((r) => r.toLowerCase() === p.repositorio.toLowerCase()) ||
      (p.estado !== 'PLANEJANDO' && p.estado !== 'EM_CURSO'),
  )
  const comParte = new Set(ficam.map((p) => p.repositorio.toLowerCase()))
  const faltam = [...comCodigo].filter(([chave]) => !comParte.has(chave))
  if (faltam.length === 0 && ficam.length === vivas.length) return null
  const usadas = new Set(vivas.map((p) => p.chave))
  let ordem = Math.max(0, ...vivas.map((p) => p.ordem ?? 0))
  const novas = faltam.map(([, nome]) => {
    const base = chaveDaParte(nome).slice(0, 56).replace(/-+$/g, '') || 'parte'
    let chave = base
    for (let i = 2; usadas.has(chave); i++) chave = `${base}-${i}`
    usadas.add(chave)
    return {
      chave,
      repositorio: nome,
      objetivo: `Parte do plano em ${nome}`.slice(0, 300),
      ordem: ++ordem,
      dependeDe: [] as string[],
      chegaAoAr: f.chegadaPorRepositorio?.[nome] ?? 'publicacao',
    }
  })
  const declaradas = [
    ...ficam.map((p) => ({
      chave: p.chave,
      repositorio: p.repositorio,
      objetivo: (p.objetivo ?? `Parte em ${p.repositorio}`).slice(0, 300),
      ordem: p.ordem ?? 0,
      dependeDe: (p.dependeDe ?? []).filter((d) => ficam.some((x) => x.chave === d)),
      chegaAoAr: p.chegaAoAr === 'VERSAO' ? 'versao' : 'publicacao',
    })),
    ...novas,
  ]
  return {
    tipo: 'evento',
    // uma chave por conjunto de partes: um replanejamento que muda os repositórios declara de novo
    chave: `partes:${revisaoId}:${declaradas
      .map((d) => d.chave)
      .sort()
      .join(',')}`.slice(0, 180),
    evento: { tipo: 'partes_planejadas', dados: { partes: declaradas } },
  }
}

/**
 * O plano era só de desenho (nenhuma etapa de implementação), terminou e o dono aprovou o desenho: não
 * há código a publicar e nada a esperar; a demanda fecha como entregue em vez de travar.
 */
function soDesenhoAprovado(f: FotoDaDemandaV2): boolean {
  return (
    f.marco === 'desenvolvida' &&
    f.desenhoAprovado != null &&
    f.etapas.length > 0 &&
    f.etapas.every(
      (e) => FINAIS_OK.includes(e.estado) && (e.tipo ?? 'implementacao') !== 'implementacao',
    ) &&
    f.etapas.some((e) => e.tipo === 'desenho') &&
    // nenhuma versão do plano deixou código: replanejar para só desenho não fecha o que falta publicar
    (f.reposComMerge ?? []).length === 0 &&
    partesDa(f).every(
      (p) => p.pedidoId === null && (p.estado === 'PLANEJANDO' || p.estado === 'EM_CURSO'),
    )
  )
}

interface Problema {
  motivo: string
  detalhe?: DetalheDaTrava
}

/**
 * Corta o motivo da trava em `max` guardando o começo (o prefixo `A etapa "x" travou:` e o marcador como
 * `escalar:`, que o Decidir e a troca de trava reconhecem) e o fim (onde a saída de comando traz o erro).
 */
export function recortarTrava(motivo: string, max: number): string {
  if (motivo.length <= max) return motivo
  const prefixo = /^A etapa "[^"]+" travou: /.exec(motivo)?.[0] ?? ''
  const corpo = motivo.slice(prefixo.length)
  const inicio = cortarTexto(corpo, 60)
  const sobra = max - prefixo.length - inicio.length - 3
  return `${prefixo}${inicio} …${recortarMotivo(corpo, sobra).slice(1)}`
}

function problemaDaDemanda(f: FotoDaDemandaV2): Problema | string | null {
  // a etapa que a foto escolheu (a trava de negócio vem antes da de manutenção); senão, a primeira
  const bloqueada =
    f.etapas.find((e) => e.estado === 'bloqueada' && e.chave === f.travaDaEtapa?.chave) ??
    f.etapas.find((e) => e.estado === 'bloqueada')
  if (bloqueada) {
    const motivo = `A etapa "${bloqueada.chave}" travou: ${bloqueada.motivo?.trim() || `etapa "${bloqueada.chave}" ${bloqueada.estado}, sem motivo gravado`}`
    const trava = f.travaDaEtapa?.chave === bloqueada.chave ? f.travaDaEtapa : null
    return trava ? { motivo, detalhe: detalheDaEtapa(trava) } : motivo
  }
  if (f.marco === 'desenho' && !f.desenho && !temTelasDoEstudio(f)) {
    return 'O plano não tem etapa de desenho; esta demanda precisa do dono.'
  }
  if (f.marco === 'testada' && !f.teste?.possivel) {
    return MOTIVO_CONFERIR_TELAS
  }
  if (f.marco === 'testada' && f.teste?.esgotado) {
    const motivo =
      'O teste no navegador falhou 3 vezes por problema técnico; esta demanda precisa do dono.'
    const falhas = f.teste.falhas ?? []
    return falhas.length > 0 ? { motivo, detalhe: detalheDoTeste(falhas) } : motivo
  }
  if (
    f.semResponsavel === true &&
    f.marco === 'entregue' &&
    partesDa(f).some(
      (p) =>
        p.chegaAoAr === 'PUBLICACAO' &&
        p.pedidoId === null &&
        p.estado === 'FEITA' &&
        p.semPublicacao !== true,
    )
  ) {
    return 'Ninguém responde pela publicação (plano aprovado pela política, demanda sem autor); publique pela fila.'
  }
  const perdida = partesDa(f).find((p) => p.estado === 'DESCARTADA' || p.estado === 'NAO_CHEGOU')
  if (perdida) {
    return `A parte "${perdida.chave}" está "${perdida.estado.toLowerCase()}"; o motor novo não a retoma sozinho.`
  }
  if (
    f.marco === 'desenvolvida' &&
    !soDesenhoAprovado(f) &&
    f.etapas.length > 0 &&
    f.etapas.every((e) => FINAIS_OK.includes(e.estado)) &&
    !f.etapas.some((e) => e.estado === 'mergeada' && e.prUrl !== null)
  ) {
    return 'O plano terminou sem nenhuma mudança de código para publicar.'
  }
  return null
}

function passoDoPlano(
  r: NonNullable<FotoDaDemandaV2['revisao']>,
): Extract<PassoDaDemanda, { tipo: 'evento' }> {
  return {
    tipo: 'evento',
    chave: `plano:${r.id}`,
    // o plano vive no Flow; o contrato pede um caminho, que aqui identifica a revisão aprovada
    evento: {
      tipo: 'plano_criado',
      dados: { plano: `.fabrica/planos/fabrica-2-${r.id}-r${r.numero}.json`, prUrl: null },
    },
  }
}

/**
 * O desenho entre a etapa e a demanda: o arquivo entregue vira `desenho_pronto`; a aprovação (o Flow
 * avança a demanda para depois do desenho) ou o ajuste pedido pelo dono voltam para a etapa.
 */
function passoDoDesenho(f: FotoDaDemandaV2): PassoDaDemanda | null {
  const d = f.desenho
  if (!d) return null
  // a demanda já passou do desenho por outro caminho (artefato aprovado, replanejamento depois da
  // aprovação): a etapa não tem mais o que esperar
  const passou = f.marco !== 'desenho' && f.desenhoAprovado != null
  if (passou && (d.estado === 'pendente' || d.estado === 'aguardando_dono')) {
    return { tipo: 'desenho', decisao: { tipo: 'aprovado' } }
  }
  if (d.estado !== 'aguardando_dono' || d.arquivoId === null) return null
  if (!d.enviado) {
    if (f.marco !== 'desenho' || f.espera !== null) return null // a demanda ainda não chegou no desenho
    return {
      tipo: 'evento',
      chave: `desenho:${d.arquivoId}`,
      evento: { tipo: 'desenho_pronto', dados: { arquivoId: d.arquivoId } },
    }
  }
  const versao = f.versaoDoDesenho ?? 0
  if (versao > 0 && f.desenhoAprovado === versao) {
    return { tipo: 'desenho', decisao: { tipo: 'aprovado' } }
  }
  // ajuste desta versão com a demanda de volta à Fábrica; no planejamento (3 recusas), quem decide é o dono
  if (f.ultimoAjuste && f.ultimoAjuste.versao === versao && f.espera === null) {
    return { tipo: 'desenho', decisao: { tipo: 'ajuste', texto: f.ultimoAjuste.texto } }
  }
  return null
}

const temTelasDoEstudio = (f: FotoDaDemandaV2) => (f.telasAprovadas ?? 0) > 0

/**
 * E10: o plano não desenha (as telas já foram aprovadas no Canvas do Estúdio) e a demanda chegou ao desenho:
 * a Fábrica registra o desenho aprovado na versão 0, pelo Estúdio. Com etapa de desenho no plano (uma tela que
 * faltou), vale o desenho de hoje.
 */
function passoDasTelasDoEstudio(
  f: FotoDaDemandaV2,
  r: NonNullable<FotoDaDemandaV2['revisao']>,
): PassoDaDemanda | null {
  if (f.marco !== 'desenho' || f.desenho || !temTelasDoEstudio(f) || f.espera !== null) return null
  return {
    tipo: 'evento',
    chave: `desenho_estudio:${r.id}`,
    evento: { tipo: 'desenho_aprovado', dados: { versao: 0, peloEstudio: true } },
  }
}

export function proximoPasso(f: FotoDaDemandaV2): PassoDaDemanda | null {
  if (f.encerrada || f.revisao === null || f.replanejando === true) return null
  const r = f.revisao
  const travar = (p: Problema | string): PassoDaDemanda => {
    const { motivo, detalhe } = typeof p === 'string' ? { motivo: p, detalhe: undefined } : p
    return {
      tipo: 'evento',
      chave: `travada:${r.id}:${f.travasEmitidas + 1}`,
      evento: {
        tipo: 'travada',
        dados: {
          // a saída de comando traz o erro no fim: guarda o final, não o começo (o texto inteiro vai no detalhe)
          motivo: recortarTrava(motivo, 300),
          // F2b: a trava do PR de sessão cita o PR (o Decidir oferece aprovar e mergear)
          url: detalhe?.externa ? detalhe.prUrl : null,
          ...(detalhe ? { detalhe } : {}),
        },
      },
    }
  }
  const problema = problemaDaDemanda(f)
  if (problema !== null) {
    if (f.espera !== 'travada') return travar(problema)
    // já travada: troca a trava só quando a etapa escolhida mudou (a de negócio passa à frente da de manutenção)
    const etapaDe = (m: string | null | undefined) => /^A etapa "([^"]+)" travou/.exec(m ?? '')?.[1]
    const nova = etapaDe(typeof problema === 'string' ? problema : problema.motivo)
    const texto = typeof problema === 'string' ? problema : problema.motivo
    // a trava da máquina que foi ao dono: a mesma etapa, mas agora é item do Decidir (a anterior era da manutenção)
    const foiAoDono =
      texto.includes(MARCA_DA_MAQUINA_AO_DONO) &&
      !(f.esperaMotivo ?? '').includes(MARCA_DA_MAQUINA_AO_DONO)
    return nova !== undefined &&
      etapaDe(f.esperaMotivo) !== undefined &&
      (nova !== etapaDe(f.esperaMotivo) || foiAoDono)
      ? travar(problema)
      : null
  }
  // o desenho depois dos problemas: uma etapa travada aparece para o dono mesmo com desenho pendente
  const doDesenho = passoDoDesenho(f) ?? passoDasTelasDoEstudio(f, r)
  if (doDesenho !== null) return doDesenho
  // uma parte por repositório com código no plano atual (M5c), antes da entrega; o contrato 2 só aceita
  // o evento da Fábrica sem espera
  if (f.espera === null && ['planejada', 'desenho', 'desenvolvida'].includes(f.marco ?? '')) {
    const partes = passoDasPartes(f, r.id)
    if (partes !== null) return partes
  }
  // M5c: depois do plano, as outras partes (além da de entrada) entram em curso
  if (f.marco !== 'recebida' && f.marco !== 'planejada' && f.espera === null) {
    const parada = partesDa(f).find((p) => p.chave !== f.parte.chave && p.estado === 'PLANEJANDO')
    if (parada) {
      return {
        tipo: 'evento',
        chave: `parte_planejada:${r.id}:${parada.chave}`,
        evento: {
          tipo: 'parte_planejada',
          dados: {
            parte: parada.chave,
            plano: `.fabrica/planos/fabrica-2-${r.id}-r${r.numero}.json`,
            prUrl: null,
          },
        },
      }
    }
  }
  if (f.espera === 'travada') {
    // só destrava o que este motor travou
    if (f.ultimaTrava === null) return null
    return {
      tipo: 'evento',
      chave: `${f.ultimaTrava}:fim`,
      evento: { tipo: 'destravada', dados: {} },
    }
  }
  // antes de fechar o plano, uma parte por repositório do plano (o contrato 2 aceita em qualquer espera)

  if (f.espera === 'planejar_comigo' && f.marco === 'planejada') {
    // no "planejar comigo", aprovar a versão exata do plano na conversa é a sessão de planejamento: a etapa
    // espera o dono, então o evento é dele (quem aprovou). Política nunca conclui o que espera o dono.
    if (!r.aprovadaPorId || r.aprovadaPelaPolitica) return null
    // `plano_entregue` é o evento do dono que fecha a sessão de planejamento (o `plano_criado` é da Fábrica)
    return {
      tipo: 'evento',
      chave: `plano:${r.id}`,
      peloDono: r.aprovadaPorId,
      evento: {
        tipo: 'plano_entregue',
        dados: {
          plano: `.fabrica/planos/fabrica-2-${r.id}-r${r.numero}.json`,
          resumo: null,
          artefato: null,
        },
      },
    }
  }
  if (f.espera !== null) return null

  switch (f.marco) {
    case 'recebida':
      return {
        tipo: 'evento',
        chave: `triagem:${r.id}`,
        evento: { tipo: 'triagem', dados: triagem(f, r) },
      }
    case 'planejada':
      return passoDoPlano(r)
    case 'desenvolvida': {
      if (soDesenhoAprovado(f)) {
        return {
          tipo: 'evento',
          chave: `so_desenho:${r.id}`,
          evento: { tipo: 'concluida_so_com_desenho', dados: {} },
        }
      }
      if (f.etapas.length === 0 || !f.etapas.every((e) => FINAIS_OK.includes(e.estado))) return null
      const mergeadas = f.etapas.filter((e) => e.estado === 'mergeada' && e.prUrl !== null)
      if (mergeadas.length === 0) return null
      // uma parte feita por repositório, com os PRs dele (M5c)
      for (const parte of partesDa(f)) {
        if (parte.estado !== 'PLANEJANDO' && parte.estado !== 'EM_CURSO') continue
        const doRepo = mergeadas.filter(
          (e) => repositorioDa(f, e) === parte.repositorio.toLowerCase(),
        )
        if (doRepo.length === 0) continue // parte sem código neste plano: segue sem ela
        const merges = doRepo.map((e) => ({ url: e.prUrl!, ...f.merges[e.prUrl!] }))
        if (merges.some((m) => !m.sha || !m.numero)) return null // o merge ainda não foi sincronizado
        const ultimo = [...merges].sort((a, b) => (a.em ?? '').localeCompare(b.em ?? '')).at(-1)!
        return {
          tipo: 'evento',
          chave: `parte_feita:${r.id}:${parte.chave}`,
          evento: {
            tipo: 'parte_feita',
            dados: {
              parte: parte.chave,
              prs: merges.map((m) => ({ url: m.url, numero: m.numero!, mergeCommit: m.sha! })),
              commit: ultimo.sha!,
              pendencias: [],
            },
          },
        }
      }
      return {
        tipo: 'evento',
        chave: `desenvolvida:${r.id}`,
        evento: { tipo: 'etapa_concluida', dados: { marco: 'desenvolvida' } },
      }
    }
    case 'entregue': {
      // cada parte que chega por publicação pede a sua (M5c); as que chegam por versão esperam a versão
      const semPedido = partesDa(f).filter(
        (p) =>
          p.chegaAoAr === 'PUBLICACAO' &&
          p.pedidoId === null &&
          (p.estado === 'FEITA' || p.estado === 'PUBLICANDO'),
      )
      const proxima = semPedido.find((p) => p.commitAlvo)
      if (proxima) return { tipo: 'publicar', commit: proxima.commitAlvo!, parte: proxima.chave }
      if (semPedido.length > 0) return null
      return {
        tipo: 'evento',
        chave: `entregue:${r.id}`,
        evento: { tipo: 'etapa_concluida', dados: { marco: 'entregue' } },
      }
    }
    default:
      return null
  }
}
