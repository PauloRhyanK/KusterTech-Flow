#!/usr/bin/env bash
# Gera o .env do Doop na oficina (D85). Ver docs/infra/oficina.md, seção "Doop (editor do Canvas)".
#
# Uso (em ~devops/doop): bash gerar-env.sh <origem-do-flow> <endereço-do-doop> <domínio-do-e-mail-do-dono>
#   ex.: bash gerar-env.sh https://<host>.<tailnet>.ts.net https://<host>.<tailnet>.ts.net:8445 exemplo.com
#
# - Os segredos são gerados aqui (openssl) e gravados direto no .env com permissão 0600; nunca
#   aparecem na tela, em argumento de comando nem em log.
# - Recusa sobrescrever um .env existente (apagar o .env perde a criptografia das credenciais e a
#   senha do banco do Doop).
# - As três linhas de imagem saem com "troque-me": o runbook põe a tag construída e os digests.
# - SIGNUP_EMAIL_DOMAINS começa com o domínio do dono (só ele cria a conta); depois da conta criada,
#   o runbook troca por fechado.invalid.
set -euo pipefail
umask 077

DESTINO="${DOOP_ENV:-.env}"

if [[ $# -ne 3 ]]; then
  echo "uso: bash gerar-env.sh <origem-do-flow> <endereço-do-doop> <domínio-do-e-mail-do-dono>" >&2
  exit 2
fi
flow_origem=$1
doop_url=$2
dominio=$3

[[ "$flow_origem" =~ ^https://[A-Za-z0-9.-]+$ ]] ||
  { echo "origem do Flow inválida: use https://<host> (sem porta, sem barra no fim)" >&2; exit 2; }
[[ "$doop_url" =~ ^https://[A-Za-z0-9.-]+:[0-9]+$ ]] ||
  { echo "endereço do Doop inválido: use https://<host>:<porta> (sem barra no fim)" >&2; exit 2; }
[[ "$dominio" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] ||
  { echo "domínio inválido: só o domínio do e-mail, sem @ (ex.: exemplo.com)" >&2; exit 2; }
[[ "${doop_url%:*}" == "$flow_origem" ]] ||
  { echo "o Doop precisa estar no mesmo host do Flow (outra porta), para o login funcionar embutido" >&2; exit 2; }

if [[ -e "$DESTINO" ]]; then
  echo "$DESTINO já existe; não sobrescrevo (os segredos dele estão em uso)" >&2
  exit 1
fi
command -v openssl >/dev/null || { echo "openssl não instalado" >&2; exit 1; }

senha_db=$(openssl rand -hex 32)
segredo_auth=$(openssl rand -hex 32)
# Formato do .env.example do Doop (commit 0c34510): pares id:chave, chave de 32 bytes em base64.
chave_cripto="k1:$(openssl rand -base64 32)"
if ! [[ "$chave_cripto" =~ ^k1:[A-Za-z0-9+/]{43}=$ ]]; then
  echo "chave de criptografia fora do formato id:base64(32 bytes); nada foi gravado" >&2
  exit 1
fi

temporario=$(mktemp "$(dirname "$DESTINO")/.env.XXXXXX")
trap 'rm -f "$temporario"' EXIT
{
  echo "# .env do Doop (gerado por gerar-env.sh em $(date '+%F %T')). Nunca copie para o repositório."
  echo "DOOP_IMAGEM=troque-me"
  echo "POSTGRES_IMAGEM=troque-me"
  echo "CADDY_IMAGEM=troque-me"
  echo "POSTGRES_PASSWORD=$senha_db"
  echo "BETTER_AUTH_SECRET=$segredo_auth"
  echo "SECRETS_ENCRYPTION_KEYS=$chave_cripto"
  echo "BETTER_AUTH_URL=$doop_url"
  echo "FLOW_ORIGEM=$flow_origem"
  echo "SIGNUP_EMAIL_DOMAINS=$dominio"
} >"$temporario"
chmod 600 "$temporario"
# ln + rm em vez de mv: falha se o .env apareceu no meio do caminho, em vez de sobrescrevê-lo.
ln "$temporario" "$DESTINO"
rm -f "$temporario"
trap - EXIT
echo "$DESTINO gravado (0600). Falta pôr as três imagens (DOOP_IMAGEM, POSTGRES_IMAGEM, CADDY_IMAGEM)."
