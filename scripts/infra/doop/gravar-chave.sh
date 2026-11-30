#!/usr/bin/env bash
# Grava a chave de agente do Doop (dpk_…) como DOOP_CHAVE no .env do Flow (D85): só o worker do Flow
# a usa. Ver docs/infra/oficina.md, seção "Doop (editor do Canvas)".
#
# Uso: bash gravar-chave.sh [caminho-do-.env-do-Flow]   (padrão: ~devops/flow/.env)
#   - no terminal: cole a chave quando pedir (não aparece na tela);
#   - por pipe: ... | bash gravar-chave.sh
# A chave nunca é impressa nem passada como argumento. O .env do Flow continua 0600.
set -euo pipefail
umask 077

ENV_FLOW="${1:-$(getent passwd devops 2>/dev/null | cut -d: -f6 || true)/flow/.env}"
[[ -f "$ENV_FLOW" ]] || { echo "$ENV_FLOW não existe; nada foi gravado" >&2; exit 1; }

chave=""
if [[ -t 0 ]]; then
  read -rs -p "Chave do Doop (dpk_…): " chave
  echo
else
  IFS= read -r chave || true
fi
chave="${chave%$'\r'}"
if ! [[ "$chave" =~ ^dpk_[A-Za-z0-9_-]{16,}$ ]]; then
  echo "isso não parece uma chave de agente do Doop (começa com dpk_); nada foi gravado" >&2
  exit 1
fi

temporario=$(mktemp "$(dirname "$ENV_FLOW")/.env.XXXXXX")
trap 'rm -f "$temporario"' EXIT
while IFS= read -r linha || [[ -n "$linha" ]]; do
  # qualquer forma da linha (com espaços na frente ou export): nunca ficam duas DOOP_CHAVE
  [[ "$linha" =~ ^[[:space:]]*(export[[:space:]]+)?DOOP_CHAVE= ]] && continue
  printf '%s\n' "$linha"
done <"$ENV_FLOW" >"$temporario"
printf 'DOOP_CHAVE=%s\n' "$chave" >>"$temporario"
chmod 600 "$temporario"
# Rodando como root, o .env continua do dono de antes (devops), senão o compose dele não o lê.
if [[ $EUID -eq 0 ]]; then chown --reference="$ENV_FLOW" "$temporario"; fi
mv "$temporario" "$ENV_FLOW"
trap - EXIT
echo "DOOP_CHAVE gravada em $ENV_FLOW (0600). Suba de novo o worker do Flow para ele ler."
