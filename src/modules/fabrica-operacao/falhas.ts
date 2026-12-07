/**
 * Classifica a falha de uma execução (D1 da spec das travas claras): `ambiente` é a máquina (disco, Docker,
 * rede, demora) e não diz nada sobre o código; a Fábrica tenta de novo sem contar para o teto (D2).
 * Motivo desconhecido conta como `codigo`: o agente tenta corrigir antes de chamar o dono.
 */

export type CategoriaDaFalha = 'ambiente' | 'configuracao' | 'codigo' | 'decisao'

/** Motivos do worker que vêm da máquina (textos de `fabrica/worker`). */
const DE_AMBIENTE: readonly RegExp[] = [
  // exceção do worker só quando é da máquina (I/O, rede, prazo do git); o resto pode ser o commit ou um defeito
  /^erro no worker: (interrompido|OSError|TimeoutExpired|ConnectionError|ConnectionResetError|URLError|BrokenPipeError)\b/,
  /^erro no worker: ErroDeGit: git (fetch|clone|worktree)\b/,
  /^erro no worker: ErroDeGit: .*passou de \d+ s/,
  // juntar o main sem nenhum arquivo em conflito é o git da máquina (trava, disco, espelho); conflito de verdade
  // volta ao agente pelo caminho normal e nunca chega aqui
  /^erro no worker: ErroDeGit: git merge da base falhou/,
  // o GitHub fora do ar ou a rede da oficina: o worker grava o nome da exceção de rede ou o HTTP 5xx
  // (`fabrica/worker/github.py`); 401, 403 e 422 são do token ou do pedido e seguem como código
  /^erro no worker: ErroDoGitHub: .*: (URLError|TimeoutError|ConnectionError|ConnectionResetError|ConnectionRefusedError|RemoteDisconnected|IncompleteRead|SSLError|OSError|HTTP 5\d\d)$/,
  // o login da conta do agente venceu: nada a corrigir no código. Ancorado no começo: o mesmo texto dentro de
  // "o navegador falhou: …" é o site testado e continua contando para o limite do teste
  /^(Failed to authenticate|OAuth session expired)/,
  /ENOSPC|No space left/,
  /^o docker não respondeu a tempo/,
  /^não consegui exportar o commit/,
  /^verificador:/,
  /código 124|estourou o tempo/,
  /^prazo de \d+ s estourado/,
  /terminou com código \d+ sem resultado/,
  /^reconciliação: nada entregue/,
  /^o teste no navegador (passou do prazo|não devolveu o resultado)/,
  /^o navegador não rodou/,
  /^as telas aprovadas não chegaram/,
]

/** Chave de API e orçamento (`MOTIVO_*` do worker): só o dono ajusta. */
const DE_CONFIGURACAO: readonly RegExp[] = [
  /orçamento da chave esgotado/,
  /conta da chave de API sem orçamento/,
  /chave de API exige agente isolado/,
  /tarefa da chave de API sem a chave/,
  /pacote com a chave de API/,
  /chave de API em conta que não é de API/,
  /a chave de API só vale para o Claude/,
  /orçamento só vale para a chave do Claude/,
  // o verificador marca como interno, mas é a config do repositório (contêiner, comando, imagem)
  /config de contêiner inválida|comando inválido/,
  /manifest unknown|pull access denied|repository does not exist/,
]

/** O texto é de algo que só o dono ajusta (chave, orçamento, config do repositório). */
export const ehMotivoDeConfiguracao = (motivo: string) =>
  DE_CONFIGURACAO.some((p) => p.test(motivo))

/**
 * O motivo é de configuração já no começo (no meio de uma reprovação, o mesmo texto fala do código). O que
 * vem depois de `verificador:` é a saída do Docker, onde o texto aparece em qualquer ponto.
 */
export const comecaComoConfiguracao = (motivo: string) =>
  motivo.startsWith('verificador: ')
    ? ehMotivoDeConfiguracao(motivo)
    : DE_CONFIGURACAO.some((p) => motivo.search(p) === 0)

/** Parece máquina, mas é o próprio commit: conflito com a base ou export recusado (symlink, caminho). */
const DO_CODIGO = /conflito|conflict|export inválido|ExportInvalido/i

export function classificarFalha(
  r: { tipo?: unknown; motivo?: unknown } | null | undefined,
): CategoriaDaFalha {
  if (typeof r !== 'object' || r === null) return 'codigo'
  if (r.tipo === 'erro_de_configuracao') return 'configuracao'
  if (r.tipo !== 'falha_tecnica' || typeof r.motivo !== 'string') return 'codigo'
  const motivo = r.motivo
  if (ehMotivoDeConfiguracao(motivo)) return 'configuracao'
  if (DO_CODIGO.test(motivo)) return 'codigo'
  if (DE_AMBIENTE.some((p) => p.test(motivo))) return 'ambiente'
  return 'codigo'
}

export const ehFalhaDeAmbiente = (r: { tipo?: unknown; motivo?: unknown } | null | undefined) =>
  classificarFalha(r) === 'ambiente'

/**
 * Teto de segurança (revisão da fase 1): um erro que só parece de ambiente (teste que sempre estoura o
 * tempo, execução que derruba o worker) não pode repetir para sempre sem chamar o dono.
 */
export const MAX_FALHAS_DE_AMBIENTE = 10

/** Depois de quanto tempo a etapa travada pela máquina volta a tentar sozinha. */
export const ESPERA_DA_TRAVA_DE_AMBIENTE_MIN = 120
/** Voltas automáticas antes de chamar o dono: a máquina não se recuperou ou o erro só parece de ambiente. */
export const MAX_VOLTAS_DA_TRAVA_DE_AMBIENTE = 3

/** Começo do motivo da trava da máquina que foi ao dono (`precisa do dono` é categoria de decisão). */
export const MARCA_DA_MAQUINA_AO_DONO = 'precisa do dono: a máquina continua falhando'

const TRAVA_DE_AMBIENTE = /^a máquina falhou \d+ vezes seguidas( na (verificação|revisão))?: /

export type VoltaDaTravaDeAmbiente =
  { tipo: 'voltar'; estado: 'pendente' | 'aguardando_gates' } | { tipo: 'dono'; motivo: string }

/**
 * A trava da máquina não aparece no Decidir (é da manutenção) e ninguém a retomava: a etapa ficava parada em
 * silêncio. Passado o tempo de espera, ela volta sozinha para onde estava (o gate ou a execução); depois de algumas
 * voltas sem sair do lugar, vai ao dono com um motivo de decisão. `null`: não é trava da máquina ou ainda é cedo.
 */
export function voltaDaTravaDeAmbiente(
  e: {
    motivo: string | null
    temPr: boolean
    bloqueadaEm: Date
    externa?: boolean
    /** O PR de sessão estava com o agente (conflito com a base ou correção da revisão): volta a ele como a etapa da Fábrica. */
    comOAgente?: boolean
  },
  voltasFeitas: number,
  agora: Date,
): VoltaDaTravaDeAmbiente | null {
  const achado = TRAVA_DE_AMBIENTE.exec(e.motivo ?? '')
  if (!achado) return null
  // falhou no gate com o PR aberto: volta ao gate; senão, a execução recomeça
  const estado = achado[1] && e.temPr ? 'aguardando_gates' : 'pendente'
  // o PR de sessão sem pedido para o agente não volta a ele: sem como voltar ao gate, é o dono que resolve, e na hora (esperar as
  // duas horas seria deixá-lo parado em silêncio sem nenhuma volta possível)
  if (e.externa && estado === 'pendente' && e.comOAgente !== true) {
    return {
      tipo: 'dono',
      motivo: `${MARCA_DA_MAQUINA_AO_DONO} e este PR de sessão não tem como voltar à verificação sozinho`,
    }
  }
  if (agora.getTime() - e.bloqueadaEm.getTime() < ESPERA_DA_TRAVA_DE_AMBIENTE_MIN * 60_000)
    return null
  if (voltasFeitas >= MAX_VOLTAS_DA_TRAVA_DE_AMBIENTE) {
    // por letra, não por unidade: meio emoji no fim faria o jsonb do evento da trava recusar o texto
    const original = Array.from((e.motivo ?? '').slice(achado[0].length))
      .slice(0, 300)
      .join('')
    return {
      tipo: 'dono',
      motivo: `${MARCA_DA_MAQUINA_AO_DONO} depois de ${voltasFeitas} voltas automáticas (${original})`,
    }
  }
  return { tipo: 'voltar', estado }
}

/** Turno `testar` encerrado: só a falha que não é de ambiente gasta uma das tentativas do teste. */
export function contaParaOTetoDoTeste(t: { falhou: boolean; resultado: unknown }): boolean {
  return t.falhou && !ehFalhaDeAmbiente(t.resultado as { tipo?: unknown } | null)
}

/** Teste no navegador esgotado: 3 falhas que não são da máquina, ou o teto de segurança das da máquina. */
export function testeEsgotado(
  turnos: { falhou: boolean; resultado: unknown }[],
  maxFalhas: number,
): boolean {
  const falhas = turnos.filter((t) => t.falhou)
  const doCodigo = falhas.filter(contaParaOTetoDoTeste).length
  return doCodigo >= maxFalhas || falhas.length - doCodigo >= MAX_FALHAS_DE_AMBIENTE
}

/** Falhas de ambiente seguidas numa máquina antes de ela aparecer com problema na tela da Fábrica. */
export const FALHAS_PARA_O_PROBLEMA_DA_MAQUINA = 4

/**
 * As últimas execuções encerradas da máquina (mais nova primeiro): todas de ambiente → o motivo da mais nova.
 */
export function problemaDaMaquina(resultados: unknown[]): string | null {
  const ultimas = resultados.slice(0, FALHAS_PARA_O_PROBLEMA_DA_MAQUINA)
  if (ultimas.length < FALHAS_PARA_O_PROBLEMA_DA_MAQUINA) return null
  // a reconciliação roda em outra máquina (a que reconcilia): não culpa esta
  const daMaquina = (r: unknown) =>
    ehFalhaDeAmbiente(r as { tipo?: unknown } | null) &&
    !String((r as { motivo?: unknown }).motivo).startsWith('reconciliação:')
  if (!ultimas.every(daMaquina)) return null
  return String((ultimas[0] as { motivo: string }).motivo).slice(0, 120)
}

const SUCESSO = (r: unknown): boolean => {
  const x = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>
  if (x.tipo === 'pr_aberto' || x.tipo === 'desenho') return true
  if (x.tipo === 'verificacao') return x.codigo === 0
  if (x.tipo === 'revisao') {
    return (x.veredito as { resultado?: unknown } | undefined)?.resultado === 'aprovado'
  }
  return false
}

/**
 * "Resolvidos sozinhos hoje" no Decidir (D9): etapas em que uma falha da máquina foi seguida de um sucesso (PR
 * aberto, verificação que passou, revisão aprovada, desenho), sem nenhuma outra falha no meio. Cada etapa conta
 * uma vez; a retomada do dono não conta, porque só o sucesso de uma execução fecha a sequência.
 */
export function contarResolvidosSozinhos(
  execucoes: { etapaId: string; resultado: unknown; encerradaEm: Date }[],
): number {
  const porEtapa = new Map<string, typeof execucoes>()
  for (const x of execucoes) porEtapa.set(x.etapaId, [...(porEtapa.get(x.etapaId) ?? []), x])
  let resolvidas = 0
  for (const lista of porEtapa.values()) {
    let esperando = false
    let resolveu = false
    for (const x of [...lista].sort((a, b) => a.encerradaEm.getTime() - b.encerradaEm.getTime())) {
      if (ehFalhaDeAmbiente(x.resultado as { tipo?: unknown } | null)) esperando = true
      else if (SUCESSO(x.resultado)) {
        if (esperando) resolveu = true
        esperando = false
      } else esperando = false
    }
    if (resolveu) resolvidas++
  }
  return resolvidas
}

/** Meia-noite de hoje em São Paulo (UTC−3, sem horário de verão desde 2019). */
export function inicioDoDiaEmSaoPaulo(agora: Date): Date {
  const FUSO_MS = 3 * 60 * 60 * 1000
  const DIA_MS = 24 * 60 * 60 * 1000
  const local = agora.getTime() - FUSO_MS
  return new Date(local - (local % DIA_MS) + FUSO_MS)
}
