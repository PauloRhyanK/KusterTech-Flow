#!/usr/bin/env bash
# Instala os executores na imagem da caixa, em /opt e do root, como na oficina (fabrica/instalar/p3-executores.sh).
# O Claude é obrigatório; o Codex e o Antigravity entram se o download der certo (sem eles, a conta fica de fora).
set -euo pipefail
case "${ARQUITETURA:-amd64}" in
  arm64) NPM_ARQ=arm64; ALVO=aarch64-unknown-linux-musl; AGY_ARQ=arm64 ;;
  *) NPM_ARQ=x64; ALVO=x86_64-unknown-linux-musl; AGY_ARQ=amd64 ;;
esac
tmp=$(mktemp -d)
install -d -o root -g root -m 755 /opt/claude /opt/codex /opt/agy /opt/fabrica

# pinned-dep-allow: instalador oficial do Claude Code; a versão vem de CLAUDE_VERSAO
curl -fsSL https://claude.ai/install.sh | HOME="$tmp/casa" bash -s -- "${CLAUDE_VERSAO:-stable}"
origem=$(readlink -f "$tmp/casa/.local/bin/claude")
CLAUDE="/opt/claude/claude-$(basename "$origem")"
install -o root -g root -m 755 "$origem" "$CLAUDE"
"$CLAUDE" --version

CODEX=""
if [ -n "${CODEX_VERSAO:-}" ] && (cd "$tmp" && npm pack --silent "@openai/codex@$CODEX_VERSAO-linux-$NPM_ARQ" >/dev/null); then
  tar -xzf "$tmp"/openai-codex-*.tgz -C "$tmp"
  if [ -x "$tmp/package/vendor/$ALVO/bin/codex" ]; then
    cp -a "$tmp/package/vendor/$ALVO" "/opt/codex/codex-$CODEX_VERSAO"
    chown -R root:root "/opt/codex/codex-$CODEX_VERSAO" && chmod -R go-w,a+rX "/opt/codex/codex-$CODEX_VERSAO"
    CODEX="/opt/codex/codex-$CODEX_VERSAO/bin/codex"
    "$CODEX" --version
  fi
fi
[ -n "$CODEX" ] || echo "aviso: Codex não instalado nesta imagem" >&2

AGY=""
manifesto=$(curl -fsSL "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_$AGY_ARQ.json" || true)
campo() { printf '%s' "$manifesto" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'; }
versao=$(campo version); url=$(campo url); sha=$(campo sha512)
if [ -n "$versao" ] && [ -n "$url" ] && [ -n "$sha" ]; then
  case "$url" in *.tar.gz*) arq="$tmp/agy.tar.gz" ;; *) arq="$tmp/agy" ;; esac
  if curl -fsSL -o "$arq" "$url" && [ "$(sha512sum "$arq" | cut -d' ' -f1)" = "$sha" ]; then
    if [ "$arq" = "$tmp/agy.tar.gz" ]; then tar -xzf "$arq" -C "$tmp" antigravity; arq="$tmp/antigravity"; fi
    AGY="/opt/agy/agy-$versao"
    install -o root -g root -m 755 "$arq" "$AGY"
    "$AGY" --version
  fi
fi
[ -n "$AGY" ] || echo "aviso: Antigravity não instalado nesta imagem" >&2

# o `subir` lê daqui o caminho de cada executor para montar as contas do worker
printf '{"claude": "%s", "codex": "%s", "agy": "%s"}\n' "$CLAUDE" "$CODEX" "$AGY" > /opt/fabrica/binarios.json
chmod 644 /opt/fabrica/binarios.json
rm -rf "$tmp"
