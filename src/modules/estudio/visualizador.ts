/**
 * O HTML de uma tela servido ao visualizador próprio do Flow (Review Focus 2). O HTML vem do agente ou do Doop:
 * é conteúdo de fora. Vai sempre por rota do Flow com CSP `sandbox` (origem opaca, sem `allow-same-origin`): não
 * lê cookie, sessão nem a página do Flow. No modo `ver` nenhum script roda; em `selecionar` e `navegar` roda só o
 * script do Flow, com o nonce da resposta (o `<script>` e o `onclick` do desenho continuam bloqueados).
 *
 * Sem `frame-ancestors 'self'`: num documento com CSP `sandbox` a origem é opaca e o `'self'` nunca casa com a
 * página do Flow (o navegador bloqueia o quadro em silêncio). Sem ele, outra origem do mesmo site (outra porta
 * ou subdomínio do host da tailnet, onde o cookie `SameSite=Lax` da sessão vai) pode embutir esta rota e mostrar
 * uma tela a quem tem sessão; de outro site o cookie não vai. O impacto é baixo: a rota só exibe (GET, sem efeito,
 * sem dado além do próprio desenho), o quadro é sandbox sem `allow-same-origin` e o que ele posta só vale para a
 * página-mãe que tem o token do quadro.
 *
 * Toda `<meta http-equiv>` sai do HTML antes de servir (em qualquer modo): um `refresh` levaria o quadro para fora
 * do Flow, e o site de lá poderia postar mensagens com o mesmo `source`. Além disso, cada quadro tem um token
 * aleatório (na `src`, injetado no `cfg` do script e exigido em toda mensagem) e o `QuadroDaTela` recarrega o quadro
 * que navegou (segundo `load`).
 *
 * O script entra no começo do documento (logo depois do doctype), nunca depois do desenho: uma tag ou atributo
 * deixado aberto no fim do HTML não consegue engolir o `<script nonce>` do Flow.
 */
import { CSP_DO_DESENHO } from '@/modules/demandas/arquivos'
import { TOKEN_DO_QUADRO, type ModoDoVisualizador } from './visualizador-mensagem'

export {
  mensagemDoVisualizadorSchema,
  modoDoVisualizador,
  type MensagemDoVisualizador,
  type ModoDoVisualizador,
} from './visualizador-mensagem'

const NONCE = /^[A-Za-z0-9+/]{16,64}={0,2}$/

const BASE = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
}

export function cabecalhosDaTela(modo: ModoDoVisualizador, nonce: string): Record<string, string> {
  if (modo === 'ver') {
    return { ...BASE, 'Content-Security-Policy': CSP_DO_DESENHO }
  }
  if (!NONCE.test(nonce)) throw new Error('Nonce inválido.')
  return {
    ...BASE,
    'Content-Security-Policy': [
      'sandbox allow-scripts',
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      "style-src 'unsafe-inline'",
      'img-src data: blob:',
      'font-src data:',
      "connect-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ].join('; '),
  }
}

/**
 * O script do Flow (uma expressão de função que recebe `{ modo }`). Guarda as referências do DOM antes de o
 * desenho ser lido (o desenho não consegue sobrepor `parent`, `closest` nem `getAttribute`), nunca lê nada do pai e
 * posta com o alvo `*` (a origem do iframe é opaca; a página-mãe confere o `source` e o esquema).
 */
export const SCRIPT_DO_VISUALIZADOR = `(function (cfg) {
  'use strict';
  var pai = window.parent;
  var doc = document;
  var E = Element.prototype;
  var closest = E.closest;
  var attr = E.getAttribute;
  var postar = function (msg) { msg.token = cfg.token; pai.postMessage(msg, '*'); };
  var marcado = null;
  var corte = function (s, n) { return String(s || '').replace(/\\s+/g, ' ').trim().slice(0, n); };
  var seletorPosicional = function (el) {
    var partes = [];
    while (el && el.nodeType === 1 && el !== doc.documentElement) {
      var tag = el.tagName.toLowerCase();
      if (tag === 'body') { partes.unshift('body'); break; }
      var i = 1;
      var irmao = el;
      while ((irmao = irmao.previousElementSibling)) i++;
      partes.unshift(tag + ':nth-child(' + i + ')');
      el = el.parentElement;
    }
    return partes.join('>');
  };
  var naoNavega = function (ev) {
    var link = closest.call(ev.target, 'a[href],area[href]');
    if (link) ev.preventDefault();
  };
  doc.addEventListener('submit', function (ev) { ev.preventDefault(); }, true);
  if (cfg.modo === 'selecionar') {
    doc.addEventListener('click', function (ev) {
      if (!(ev.target instanceof Element)) return;
      ev.preventDefault();
      ev.stopPropagation();
      var el = ev.target;
      if (marcado) { marcado.style.outline = ''; marcado.style.outlineOffset = ''; }
      marcado = el;
      el.style.outline = '2px solid Highlight';
      el.style.outlineOffset = '2px';
      var comId = closest.call(el, '[data-doop-id]');
      postar({
        tipo: 'selecionado',
        doopId: comId ? attr.call(comId, 'data-doop-id') : null,
        seletor: seletorPosicional(el),
        nome: corte(attr.call(el, 'aria-label') || el.textContent, 60) || el.tagName.toLowerCase(),
        texto: corte(el.textContent, 120)
      });
    }, true);
  } else if (cfg.modo === 'navegar') {
    doc.addEventListener('click', function (ev) {
      if (!(ev.target instanceof Element)) return;
      naoNavega(ev);
      var alvo = closest.call(ev.target, '[data-ir],[data-doop-action^="navigate:"]');
      if (!alvo) return;
      ev.preventDefault();
      var ir = attr.call(alvo, 'data-ir');
      if (ir) { postar({ tipo: 'navegar', telaId: ir }); return; }
      var acao = attr.call(alvo, 'data-doop-action') || '';
      postar({ tipo: 'navegar', frameId: acao.slice('navigate:'.length) });
    }, true);
  }
})`

const DOCTYPE = /^\s*<!doctype[^>]*>/i
const ABRE_META = /<meta(?=[\s/>])/gi

/** Onde o navegador fecha a tag que começa em `i`: o primeiro `>` fora de um valor de atributo entre aspas. */
function fimDaTag(html: string, i: number): number {
  let j = i
  while (j < html.length) {
    const c = html[j]
    if (c === '>') return j + 1
    j++
    if (c !== '=') continue
    while (j < html.length && /\s/.test(html[j]!)) j++
    const aspa = html[j]
    if (aspa === '"' || aspa === "'") {
      const fecha = html.indexOf(aspa, j + 1)
      if (fecha < 0) return html.length
      j = fecha + 1
    }
  }
  return html.length
}

/**
 * Tira toda `<meta>` com `http-equiv` (refresh, CSP, cookie…), em qualquer caixa e espaçamento. Aspas só contam
 * depois de `=`, como no navegador; repete até estabilizar, porque tirar uma tag pode emendar outra.
 */
export function semMetaHttpEquiv(html: string): string {
  let atual = html
  for (;;) {
    let saida = ''
    let desde = 0
    for (const m of atual.matchAll(ABRE_META)) {
      if (m.index < desde) continue
      const fim = fimDaTag(atual, m.index + m[0].length)
      if (/http-equiv/i.test(atual.slice(m.index, fim))) {
        saida += atual.slice(desde, m.index)
        desde = fim
      }
    }
    saida += atual.slice(desde)
    if (saida === atual) return saida
    atual = saida
  }
}

/** O token do quadro vindo da URL; fora do formato vira vazio (e a página-mãe recusa as mensagens). */
export function tokenDoQuadro(v: string | null | undefined): string {
  return v && TOKEN_DO_QUADRO.test(v) ? v : ''
}

export function htmlParaOVisualizador(
  html: string,
  modo: ModoDoVisualizador,
  nonce: string,
  token: string | null = null,
): string {
  const limpo = semMetaHttpEquiv(html)
  if (modo === 'ver') return limpo
  if (!NONCE.test(nonce)) throw new Error('Nonce inválido.')
  const cfg = JSON.stringify({ modo, token: tokenDoQuadro(token) })
  const script = `<script nonce="${nonce}">${SCRIPT_DO_VISUALIZADOR}(${cfg});</script>`
  const doctype = DOCTYPE.exec(limpo)?.[0] ?? ''
  return doctype + script + limpo.slice(doctype.length)
}

/**
 * Diagramas da conversa (E9). O HTML de um diagrama (Archify ou HTML simples do parceiro) é conteúdo de fora:
 * só sai pela rota do material, numa origem opaca (`sandbox` sem `allow-same-origin`), sem rede, sem
 * formulário e sem `<base>`. Os scripts do próprio Archify rodam (ele precisa deles), mas não alcançam o Flow.
 */
export const CSP_DO_DIAGRAMA =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; " +
  "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; " +
  "form-action 'none'; base-uri 'none'; frame-ancestors 'self'"

export function cabecalhosDoDiagrama(): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CSP_DO_DIAGRAMA,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  }
}

const ID_A_MARCAR = /^[A-Za-z0-9_-]{1,80}$/

/** Os `data-doop-id` a realçar vindos da URL (`?marcar=a,b`): só os do formato, até 40. */
export function idsParaMarcar(v: string | null | undefined): string[] {
  return (v ?? '')
    .split(',')
    .filter((id) => ID_A_MARCAR.test(id))
    .slice(0, 40)
}

/**
 * Comparar versões (tela 5): contorna os elementos que mudaram. Só CSS (o modo `ver` não roda script), com a
 * cor de destaque do sistema; os ids já passaram por `idsParaMarcar`.
 */
export function marcarElementos(html: string, ids: readonly string[]): string {
  const validos = ids.filter((id) => ID_A_MARCAR.test(id))
  if (validos.length === 0) return html
  const seletor = validos.map((id) => `[data-doop-id="${id}"]`).join(',')
  const estilo = `<style>${seletor}{outline:2px dashed Highlight !important;outline-offset:2px !important}</style>`
  const doctype = DOCTYPE.exec(html)?.[0] ?? ''
  return doctype + estilo + html.slice(doctype.length)
}
