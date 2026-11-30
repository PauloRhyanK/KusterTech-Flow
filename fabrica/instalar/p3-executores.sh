#!/usr/bin/env bash
# P3a — instala Codex e Antigravity (agy) na oficina, SEM login, e cria os usuários de agente.
# Roda como devops (com sudo). Idempotente. Os logins são feitos pelo dono depois (ver o relatório da P3a).
#
#   bash fabrica/instalar/p3-executores.sh
#
# Versões fixas: mude aqui para atualizar (o binário antigo fica, o worker aponta para o caminho exato).
set -euo pipefail

CODEX_VERSAO="${CODEX_VERSAO:-0.172.0}"
AGY_MANIFESTO="https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# --- Codex: pasta vendor do pacote npm da plataforma (o binário precisa do codex-code-mode-host e do rg ao lado) ---
CODEX="/opt/codex/codex-$CODEX_VERSAO/bin/codex"
if [ ! -x "$CODEX" ]; then
  (cd "$tmp" && npm pack --silent "@openai/codex@$CODEX_VERSAO-linux-x64" >/dev/null)
  tar -xzf "$tmp"/openai-codex-*.tgz -C "$tmp"
  vendor="$tmp/package/vendor/x86_64-unknown-linux-musl"
  [ -x "$vendor/bin/codex" ] || { echo "binário do codex não encontrado no pacote" >&2; exit 1; }
  sudo install -d -o root -g root -m 755 /opt/codex
  sudo rm -f "/opt/codex/codex-$CODEX_VERSAO"   # instalação antiga, só o binário
  sudo cp -a "$vendor" "/opt/codex/codex-$CODEX_VERSAO"
  sudo chown -R root:root "/opt/codex/codex-$CODEX_VERSAO"
  sudo chmod -R go-w,a+rX "/opt/codex/codex-$CODEX_VERSAO"
fi
"$CODEX" --version

# --- Antigravity: mesmo manifesto e conferência SHA-512 do instalador oficial, mas para /opt/agy ---
manifesto=$(curl -fsSL "$AGY_MANIFESTO")
campo() { printf '%s' "$manifesto" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'; }
AGY_VERSAO=$(campo version)
if [ ! -x "/opt/agy/agy-$AGY_VERSAO" ]; then
  url=$(campo url); sha=$(campo sha512)
  case "$url" in *.tar.gz*) arq="$tmp/agy.tar.gz" ;; *) arq="$tmp/agy" ;; esac
  curl -fsSL -o "$arq" "$url"
  [ "$(sha512sum "$arq" | cut -d' ' -f1)" = "$sha" ] || { echo "SHA-512 do agy não confere" >&2; exit 1; }
  if [ "$arq" = "$tmp/agy.tar.gz" ]; then tar -xzf "$arq" -C "$tmp" antigravity; arq="$tmp/antigravity"; fi
  sudo install -d -o root -g root -m 755 /opt/agy
  sudo install -o root -g root -m 755 "$arq" "/opt/agy/agy-$AGY_VERSAO"
fi
"/opt/agy/agy-$AGY_VERSAO" --version

# --- usuários de agente: sem sudo, sem Docker, home 0700, sem cron/at; pasta-mãe do auxiliar ---
for u in fabrica-codex fabrica-agy; do
  id "$u" >/dev/null 2>&1 || sudo useradd --create-home --shell /bin/bash "$u"
  sudo chmod 700 "/home/$u"
  sudo install -d -o "$u" -g "$u" -m 700 "/srv/fabrica-agente-$u"
  for f in /etc/cron.deny /etc/at.deny; do
    sudo grep -qx "$u" "$f" 2>/dev/null || echo "$u" | sudo tee -a "$f" >/dev/null
  done
  if id -nG "$u" | grep -qwE 'sudo|docker|adm'; then echo "$u está em grupo proibido" >&2; exit 1; fi
done

echo "ok: codex $CODEX_VERSAO, agy $AGY_VERSAO, usuários fabrica-codex e fabrica-agy (sem login)"
