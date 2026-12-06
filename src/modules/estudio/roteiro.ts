/**
 * Regras puras do roteiro de etapas (pacotes grandes): a conferência determinística do que o turno `consolidar`
 * propõe como `roteiro` e a divisão de uma etapa (`dividir`) no detalhamento. O agente só propõe; o service lê,
 * decide aqui e grava. Problemas em português, curtos; [] = válido.
 */
import { normalizado } from '@/modules/conhecimento/extracao'
import type { EtapaDoRoteiro, RoteiroProposto } from './contrato'
import { ordemTopologica } from './plano-mestre'

export const ESTADOS_DA_ETAPA = [
  'aguardando',
  'detalhando',
  'em_execucao',
  'no_ar',
  'parada',
  'substituida',
] as const
export type EstadoDaEtapa = (typeof ESTADOS_DA_ETAPA)[number]

/** Por que uma etapa parou e espera o dono (spec 3.5; `falhas_seguidas`: o detalhamento falhou 3 vezes seguidas). */
export const MOTIVOS_DA_PARADA = [
  'critico_esgotado',
  'importantes_sem_decisao',
  'pendencia_bloqueante',
  'tela_nova',
  'divisoes_esgotadas',
  'base_nao_foi_ao_ar',
  'falhas_seguidas',
  'repositorio_saiu',
  'projeto_arquivado',
] as const
export type MotivoDaParada = (typeof MOTIVOS_DA_PARADA)[number]

const TEXTO_DA_PARADA: Record<MotivoDaParada, string> = {
  critico_esgotado: 'O crítico não aprovou o plano da etapa em três rodadas.',
  importantes_sem_decisao:
    'O crítico deixou pontos importantes no plano da etapa que pedem a sua decisão.',
  pendencia_bloqueante: 'A etapa espera uma pendência que bloqueia. Responda no Estúdio.',
  tela_nova: 'A etapa precisa de uma tela que ainda não foi aprovada.',
  divisoes_esgotadas: 'A etapa pediu para ser dividida de novo, além do limite.',
  base_nao_foi_ao_ar: 'Uma demanda da base foi encerrada sem ir ao ar.',
  falhas_seguidas: 'Não consegui seguir com a etapa sozinho. Veja a conversa da ideia.',
  repositorio_saiu: 'O repositório de uma demanda da etapa não está mais disponível.',
  projeto_arquivado: 'O projeto foi arquivado: a etapa não abre demandas.',
}

/** O motivo da parada em português, para o cartão do Decidir. */
export function textoDaParada(motivo: string): string {
  return (MOTIVOS_DA_PARADA as readonly string[]).includes(motivo)
    ? TEXTO_DA_PARADA[motivo as MotivoDaParada]
    : 'A etapa parou e espera você.'
}

/** A mensagem de sistema na conversa da ideia quando a etapa para. */
export const mensagemDaParada = (chave: string, motivo: MotivoDaParada) =>
  `A etapa ${chave} parou e espera você. ${textoDaParada(motivo)}`

/** Quantas vezes uma etapa de origem pode ser dividida (a terceira vira parada para o dono). */
export const MAX_DIVISOES = 2

/** Etapa como o Flow guarda: chaves vão além de e12 quando há divisão (`/^e\d+$/`). */
export type EtapaGuardada = EtapaDoRoteiro & {
  estado: EstadoDaEtapa
  /** Chave da etapa original de que esta nasceu por divisão (a raiz); `null` se veio do roteiro. */
  origem: string | null
  /** Quantas divisões já saíram desta etapa (só a raiz conta). */
  divisoes: number
}

export interface ContextoDoRoteiro {
  /** Caminhos do índice do pacote. */
  indice: string[]
  telasAprovadas: string[]
  pendenciasBloqueantes: string[]
}

export function validarRoteiro(r: RoteiroProposto, ctx: ContextoDoRoteiro): string[] {
  const problemas: string[] = []
  const chaves = r.etapas.map((e) => e.chave)
  const vistas = new Set<string>()
  for (const c of chaves) {
    if (vistas.has(c)) problemas.push(`A chave ${c} aparece mais de uma vez.`)
    vistas.add(c)
  }
  if (r.etapas.some((_, i) => !vistas.has(`e${i + 1}`))) {
    problemas.push(`As etapas têm de ser numeradas de e1 a e${r.etapas.length}, sem pular.`)
  }
  const titulos = new Set<string>()
  for (const e of r.etapas) {
    const t = normalizado(e.titulo)
    if (titulos.has(t)) problemas.push(`Duas etapas têm o mesmo título: "${e.titulo}".`)
    titulos.add(t)
  }

  for (const e of r.etapas) {
    for (const dep of new Set(e.dependeDe)) {
      if (dep === e.chave) problemas.push(`A etapa ${e.chave} depende dela mesma.`)
      else if (!vistas.has(dep)) {
        problemas.push(`A etapa ${e.chave} depende de ${dep}, que não existe no roteiro.`)
      }
    }
  }
  if (r.etapas.every((e) => e.dependeDe.length > 0)) {
    problemas.push('Nenhuma etapa pode começar: todas dependem de outra.')
  }
  if (temCiclo(r.etapas)) problemas.push('As dependências entre as etapas formam um ciclo.')

  // um caminho terminado em `/` é uma pasta: cobre todo arquivo debaixo dela (pacote grande chega agrupado por
  // pasta e `materiais` vai até 40); pasta sem arquivo no índice é erro, como caminho desconhecido
  const cobertos = new Set<string>()
  const cobrir = (caminho: string): boolean => {
    const achados = caminho.endsWith('/')
      ? ctx.indice.filter((c) => c.startsWith(caminho))
      : ctx.indice.filter((c) => c === caminho)
    for (const c of achados) cobertos.add(c)
    return achados.length > 0
  }
  for (const e of r.etapas) {
    for (const m of e.materiais) {
      if (!cobrir(m)) problemas.push(`A etapa ${e.chave} cita ${m}, que não está no índice.`)
    }
  }
  for (const f of r.arquivosFora) {
    if (!cobrir(f.caminho))
      problemas.push(`${f.caminho} está em arquivos fora, mas não está no índice.`)
  }
  const sem = ctx.indice.filter((c) => !cobertos.has(c))
  if (sem.length > 0) {
    const mostra = sem.slice(0, 5).join(', ')
    problemas.push(
      `${sem.length} arquivo(s) do índice sem etapa nem arquivos fora: ${mostra}${sem.length > 5 ? '…' : ''}.`,
    )
  }

  const aprovadas = new Set(ctx.telasAprovadas)
  const donas = new Map<string, string>()
  let telaRepetida = false
  for (const e of r.etapas) {
    if (e.telas.some((t) => !aprovadas.has(t))) {
      problemas.push(`A etapa ${e.chave} usa uma tela sem desenho aprovado.`)
    }
    for (const t of new Set(e.telas)) {
      const dona = donas.get(t)
      if (dona !== undefined && dona !== e.chave) telaRepetida = true
      donas.set(t, e.chave)
    }
  }
  if (telaRepetida) problemas.push('Uma tela está em mais de uma etapa.')

  const aguardadas = new Set(r.etapas.flatMap((e) => e.aguarda))
  if (ctx.pendenciasBloqueantes.some((p) => !aguardadas.has(p))) {
    problemas.push('Há pendência bloqueante aberta que nenhuma etapa aguarda.')
  }
  return problemas
}

function temCiclo(etapas: readonly { chave: string; dependeDe: readonly string[] }[]): boolean {
  // `ordemTopologica` põe o que sobra num ciclo no fim: uma dependência válida que vem depois dela é ciclo
  const pos = new Map(ordemTopologica(etapas).map((c, i) => [c, i]))
  return etapas.some((e) =>
    e.dependeDe.some((d) => d !== e.chave && pos.has(d) && pos.get(d)! > pos.get(e.chave)!),
  )
}

const numeroDaChave = (c: string) => Number(c.slice(1))

/**
 * Substitui a etapa `chave` por 2 ou 3 novas: ganham as próximas chaves livres (depois da maior existente),
 * a primeira herda as dependências da dividida, as demais encadeiam, e quem dependia da dividida passa a depender
 * da última. A dividida vira `substituida`. A conta de divisões é da origem raiz. Não muta a entrada.
 */
export function aplicarDivisao(
  etapas: readonly EtapaGuardada[],
  chave: string,
  novas: readonly EtapaDoRoteiro[],
): EtapaGuardada[] {
  const alvo = etapas.find((e) => e.chave === chave)
  if (alvo === undefined) throw new Error('etapa_inexistente')
  if (alvo.estado === 'substituida') throw new Error('etapa_ja_substituida')
  if (novas.length < 2 || novas.length > 3) throw new Error('divisao_invalida')
  const raiz = alvo.origem ?? alvo.chave
  const dona = etapas.find((e) => e.chave === raiz)
  if ((dona?.divisoes ?? 0) >= MAX_DIVISOES) throw new Error('divisoes_esgotadas')

  const maior = Math.max(...etapas.map((e) => numeroDaChave(e.chave)))
  const chavesNovas = novas.map((_, i) => `e${maior + 1 + i}`)
  const ultima = chavesNovas[chavesNovas.length - 1]!
  const criadas: EtapaGuardada[] = novas.map((n, i) => ({
    ...n,
    chave: chavesNovas[i]!,
    dependeDe: i === 0 ? [...alvo.dependeDe] : [chavesNovas[i - 1]!],
    estado: 'aguardando',
    origem: raiz,
    divisoes: 0,
  }))
  const religadas = etapas.map((e): EtapaGuardada => {
    const dependeDe = e.dependeDe.includes(chave)
      ? [...new Set(e.dependeDe.map((d) => (d === chave ? ultima : d)))]
      : e.dependeDe
    if (e.chave === chave) return { ...e, estado: 'substituida' }
    if (e.chave === raiz) return { ...e, dependeDe, divisoes: e.divisoes + 1 }
    return { ...e, dependeDe }
  })
  // a raiz pode ser a própria dividida: soma a divisão sem perder o estado
  return [
    ...religadas.map((e) =>
      e.chave === chave && e.chave === raiz ? { ...e, divisoes: e.divisoes + 1 } : e,
    ),
    ...criadas,
  ]
}

/**
 * Quais etapas que aguardam podem ser detalhadas agora (spec 3.4): a etapa sem dependência fica pronta; a que
 * depende, só quando cada etapa de que depende está no ar (marcada `no_ar`, ou com demandas e todas
 * `encerrada = 'no_ar'`). Se alguma demanda de uma dependência foi encerrada sem ir ao ar (cancelada, recusada), a
 * etapa para (`base_nao_foi_ao_ar`, spec 3.5): o roteiro não avança sobre uma base que não existe. A etapa que
 * detalha ou executa e tem demanda própria encerrada sem ir ao ar também para (nunca ficaria no ar). Só as etapas
 * `aguardando` podem ficar prontas; as demais ficam como estão.
 */
export function etapasProntas(
  etapas: readonly EtapaGuardada[],
  demandas: readonly { etapaChave: string; encerrada: string | null }[],
): { prontas: string[]; paradas: { chave: string; motivo: 'base_nao_foi_ao_ar' }[] } {
  const porChave = new Map(etapas.map((e) => [e.chave, e]))
  const daEtapa = (chave: string) => demandas.filter((d) => d.etapaChave === chave)
  const noAr = (chave: string) => {
    if (porChave.get(chave)?.estado === 'no_ar') return true
    const ds = daEtapa(chave)
    return ds.length > 0 && ds.every((d) => d.encerrada === 'no_ar')
  }
  const semBase = (chave: string) =>
    daEtapa(chave).some((d) => d.encerrada !== null && d.encerrada !== 'no_ar')
  const prontas: string[] = []
  const paradas: { chave: string; motivo: 'base_nao_foi_ao_ar' }[] = []
  for (const e of etapas) {
    // a etapa com demanda própria encerrada sem ir ao ar nunca ficaria no ar: para também
    if ((e.estado === 'detalhando' || e.estado === 'em_execucao') && semBase(e.chave)) {
      paradas.push({ chave: e.chave, motivo: 'base_nao_foi_ao_ar' })
      continue
    }
    if (e.estado !== 'aguardando') continue
    if (e.dependeDe.some(semBase)) paradas.push({ chave: e.chave, motivo: 'base_nao_foi_ao_ar' })
    else if (e.dependeDe.every(noAr)) prontas.push(e.chave)
  }
  return { prontas, paradas }
}

/** As etapas de que `chave` depende, direta ou indiretamente (sem ela mesma), em ordem de chave. */
export function antecessoras(
  etapas: readonly { chave: string; dependeDe: readonly string[] }[],
  chave: string,
): string[] {
  const porChave = new Map(etapas.map((e) => [e.chave, e]))
  const vistas = new Set<string>()
  const pilha = [...(porChave.get(chave)?.dependeDe ?? [])]
  while (pilha.length > 0) {
    const c = pilha.pop()!
    if (c === chave || vistas.has(c) || !porChave.has(c)) continue
    vistas.add(c)
    pilha.push(...porChave.get(c)!.dependeDe)
  }
  return [...vistas].sort((x, y) => numeroDaChave(x) - numeroDaChave(y))
}
