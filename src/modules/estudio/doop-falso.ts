/**
 * Doop falso, em memória, para os testes (nenhum teste depende de Doop rodando). Segue o contrato gravado em
 * `__fixtures__/doop/`: a versão é um número que anda a cada gravação e a cada mudança de aprovação; editar
 * uma tela aprovada a põe em `needs_review`.
 */
import {
  ErroDoDoop,
  type ClienteDoop,
  type FrameNoDoop,
  type ResultadoDaGravacao,
  type TipoDeErroDoDoop,
} from './doop'

interface FrameFalso {
  canvasId: string
  nome: string
  pagina: string
  largura: number
  altura: number
  html: string
  versao: number
  aprovacao: FrameNoDoop['aprovacao']
}

export class ClienteDoopFalso implements ClienteDoop {
  readonly canvases = new Map<string, { nome: string }>()
  readonly frames = new Map<string, FrameFalso>()
  /** Cada chamada, na ordem (operação e argumentos sem o HTML). */
  readonly chamadas: { op: string; id?: string; seVersao?: string | null; estado?: string }[] = []
  /** Erro forçado em toda chamada até ser limpo. */
  erro: TipoDeErroDoDoop | null = null
  /** Frames cuja próxima gravação responde 409 (como se o dono tivesse editado no meio). */
  readonly conflitoNaProxima = new Set<string>()
  /** O dono edita o frame no Doop logo antes da próxima gravação do Flow chegar (corrida que gera o 409). */
  readonly edicaoAntesDaGravacao = new Map<string, string>()
  /** O dono edita o frame no Doop logo antes de a próxima mudança de aprovação do Flow chegar. */
  readonly edicaoAntesDaAprovacao = new Map<string, string>()
  /** Frames cuja próxima aprovação o Doop recusa ("the design is still streaming"). */
  readonly aprovacaoRecusada = new Set<string>()
  /**
   * Como o Doop real: ao gravar pelo cliente, carimba `data-doop-id` nas tags e injeta o
   * `<link data-doop-webfonts>` (o HTML lido de volta não é igual ao enviado).
   */
  carimbar = false
  private relogio = 1796057956719
  private ids = 0

  private conferir(op: string, extra: Omit<ClienteDoopFalso['chamadas'][number], 'op'> = {}) {
    this.chamadas.push({ op, ...extra })
    if (this.erro) throw new ErroDoDoop(this.erro, 'erro forçado no Doop falso')
  }

  private proximaVersao(): number {
    return ++this.relogio
  }

  async criarCanvas(nome: string) {
    this.conferir('criarCanvas')
    const id = `canvasFalso${++this.ids}`
    this.canvases.set(id, { nome })
    return { id }
  }

  async lerCanvas(canvasId: string) {
    this.conferir('lerCanvas', { id: canvasId })
    if (!this.canvases.has(canvasId)) return null
    const frames: FrameNoDoop[] = [...this.frames.entries()]
      .filter(([, f]) => f.canvasId === canvasId)
      .map(([id, f]) => ({
        id,
        nome: f.nome,
        pagina: f.pagina,
        largura: f.largura,
        altura: f.altura,
        versao: String(f.versao),
        aprovacao: f.aprovacao,
        vazio: f.html === '',
      }))
    return { frames }
  }

  async criarFrame(
    canvasId: string,
    e: { nome: string; pagina: string; largura: number; altura: number },
  ) {
    this.conferir('criarFrame', { id: canvasId })
    if (!this.canvases.has(canvasId)) throw new ErroDoDoop('resposta_invalida', 'sem canvas')
    const id = `frameFalso${++this.ids}`
    const versao = this.proximaVersao()
    this.frames.set(id, { canvasId, ...e, html: '', versao, aprovacao: 'draft' })
    return { id, versao: String(versao) }
  }

  async lerHtml(frameId: string) {
    this.conferir('lerHtml', { id: frameId })
    const f = this.frames.get(frameId)
    return f ? { html: f.html, versao: String(f.versao) } : null
  }

  async gravarHtml(
    frameId: string,
    html: string,
    seVersao: string | null,
  ): Promise<ResultadoDaGravacao> {
    this.conferir('gravarHtml', { id: frameId, seVersao })
    const f = this.frames.get(frameId)
    if (!f) return { tipo: 'sumiu' }
    const doDono = this.edicaoAntesDaGravacao.get(frameId)
    if (doDono !== undefined) {
      this.edicaoAntesDaGravacao.delete(frameId)
      this.escrever(f, doDono)
    }
    if (this.conflitoNaProxima.delete(frameId)) return { tipo: 'conflito' }
    if (seVersao !== null && seVersao !== String(f.versao)) return { tipo: 'conflito' }
    this.escrever(f, this.carimbar ? carimbado(html) : html)
    return { tipo: 'ok', versao: String(f.versao) }
  }

  async definirAprovacao(frameId: string, estado: 'ready_for_dev' | 'draft') {
    this.conferir('definirAprovacao', { id: frameId, estado })
    const f = this.frames.get(frameId)
    if (!f || this.aprovacaoRecusada.delete(frameId)) return null
    const doDono = this.edicaoAntesDaAprovacao.get(frameId)
    if (doDono !== undefined) {
      this.edicaoAntesDaAprovacao.delete(frameId)
      this.escrever(f, doDono)
    }
    f.aprovacao = estado
    f.versao = this.proximaVersao()
    return { versao: String(f.versao) }
  }

  // ---- o que o dono faz dentro do Doop (sem passar pelo cliente) ----

  /** O dono edita a tela no editor do Doop. */
  editarNoDoop(frameId: string, html: string): void {
    this.escrever(this.frame(frameId), html)
  }

  /** O dono marca "pronta para desenvolvimento" dentro do Doop. */
  aprovarNoDoop(frameId: string): void {
    const f = this.frame(frameId)
    f.aprovacao = 'ready_for_dev'
    f.versao = this.proximaVersao()
  }

  /** O dono cria uma tela no Doop. */
  criarNoDoop(canvasId: string, e: { nome: string; pagina: string; html: string }): string {
    const id = `frameFalso${++this.ids}`
    this.frames.set(id, {
      canvasId,
      nome: e.nome,
      pagina: e.pagina,
      largura: 1440,
      altura: 900,
      html: e.html,
      versao: this.proximaVersao(),
      aprovacao: 'draft',
    })
    return id
  }

  apagarNoDoop(frameId: string): void {
    this.frames.delete(frameId)
  }

  private frame(frameId: string): FrameFalso {
    const f = this.frames.get(frameId)
    if (!f) throw new Error(`frame ${frameId} não existe no Doop falso`)
    return f
  }

  private escrever(f: FrameFalso, html: string): void {
    f.html = html
    f.versao = this.proximaVersao()
    if (f.aprovacao === 'ready_for_dev') f.aprovacao = 'needs_review'
  }
}

let carimbos = 0
function carimbado(html: string): string {
  const comIds = html.replace(/<([A-Za-z][A-Za-z0-9-]*)(?=[\s>])/g, (_m, tag: string) => {
    return `<${tag} data-doop-id="d${++carimbos}"`
  })
  return `<link rel="stylesheet" data-doop-webfonts href="https://fonts.exemplo.invalid/css">${comIds}`
}
