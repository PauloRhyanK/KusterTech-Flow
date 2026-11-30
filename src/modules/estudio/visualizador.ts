/**
 * O HTML de uma tela servido ao visualizador próprio do Flow (Review Focus 2). O HTML vem do agente ou do Doop:
 * é conteúdo de fora. Vai sempre por rota do Flow com CSP `sandbox` (origem opaca, sem `allow-same-origin`): não
 * lê cookie, sessão nem a página do Flow. No modo `ver` nenhum script roda; em `selecionar` e `navegar` roda só o
 * script do Flow, com o nonce da resposta (o `<script>` e o `onclick` do desenho continuam bloqueados).
 *
 * Sem `frame-ancestors 'self'`: num documento com CSP `sandbox` a origem é opaca e o `'self'` nunca casa com a
 * página do Flow (o navegador bloqueia o quadro em silêncio). Embutir de outro site não traz nada: o cookie da
 * sessão é `SameSite=Lax` e não vai num iframe de outro site.
 *
 * O script entra no começo do documento (logo depois do doctype), nunca depois do desenho: uma tag ou atributo
 * deixado aberto no fim do HTML não consegue engolir o `<script nonce>` do Flow.
 */
import { CSP_DO_DESENHO } from '@/modules/demandas/arquivos'
import type { ModoDoVisualizador } from './visualizador-mensagem'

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
  var postar = function (msg) { pai.postMessage(msg, '*'); };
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

export function htmlParaOVisualizador(
  html: string,
  modo: ModoDoVisualizador,
  nonce: string,
): string {
  if (modo === 'ver') return html
  if (!NONCE.test(nonce)) throw new Error('Nonce inválido.')
  const script = `<script nonce="${nonce}">${SCRIPT_DO_VISUALIZADOR}(${JSON.stringify({ modo })});</script>`
  const doctype = DOCTYPE.exec(html)?.[0] ?? ''
  return doctype + script + html.slice(doctype.length)
}
