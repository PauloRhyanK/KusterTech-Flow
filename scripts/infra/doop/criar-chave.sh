#!/usr/bin/env bash
# Cria a chave de agente `flow-worker` do Doop em nome do dono e a grava como DOOP_CHAVE no .env do
# Flow (0600), sem mostrar a chave em lugar nenhum (D85). O dono só precisa ter criado a conta dele.
# Ver docs/infra/oficina.md, seção "Doop (editor do Canvas)".
#
# Uso (como devops, com o Doop rodando): bash criar-chave.sh [--trocar] [caminho-do-.env-do-Flow]
#   (padrão: ~devops/flow/.env). --trocar apaga a flow-worker que já existe e cria outra.
#
# Como funciona, sem modificar o Doop (AGPL): o Doop guarda cada chave de agente na tabela
# agent_keys só como sha256 do segredo, ligada a uma conta (server/agentKeys.ts e a migração
# 0021_agent_keys no commit 0c34510). Este script faz o mesmo que createAgentKey: gera aqui o
# segredo (dpk_ + 32 caracteres, ~190 bits), manda ao banco do Doop só o hash, e passa o segredo
# por pipe ao gravar-chave.sh. O segredo nunca entra em argumento de comando, log, tela nem no
# contêiner do banco. No fim, confere pela API interna do Doop que a chave é aceita.
set -euo pipefail
umask 077

AQUI="$(cd "$(dirname "$0")" && pwd)"
PROJETO="${DOOP_PROJETO:-doop}"
NOME="flow-worker"
LIMITE_DE_CHAVES=25 # MAX_KEYS do Doop por conta

TROCAR=0
if [[ "${1:-}" == "--trocar" ]]; then TROCAR=1; shift; fi
ENV_FLOW="${1:-$(getent passwd devops 2>/dev/null | cut -d: -f6 || true)/flow/.env}"

erro() { echo "ERRO: $*; nada foi criado" >&2; exit 1; }

[[ -f "$ENV_FLOW" ]] || erro "$ENV_FLOW não existe"
[[ -x "$AQUI/gravar-chave.sh" || -f "$AQUI/gravar-chave.sh" ]] || erro "gravar-chave.sh não está ao lado deste script"

conteiner() { # serviço do projeto compose do Doop
  docker ps -q --filter "label=com.docker.compose.project=$PROJETO" \
    --filter "label=com.docker.compose.service=$1" | head -1
}
DB="$(conteiner db)"
DOOP="$(conteiner doop)"
[[ -n "$DB" && -n "$DOOP" ]] || erro "o Doop (projeto $PROJETO) não está rodando"

# SQL pelo stdin; o banco nunca recebe o segredo, só o hash.
sql() {
  docker exec -i "$DB" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -qtA'
}

# 1. A tabela é a do commit fixado (se o Doop mudar, o script para em vez de gravar errado).
colunas="$(echo "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 'agent_keys';" | sql)"
[[ "$colunas" == "id,secret_hash,user_id,name,start,created_at,last_used_at" ]] ||
  erro "a tabela agent_keys do Doop não é a esperada (versão do Doop diferente da fixada)"

# 2. Uma conta só: a do dono (o cadastro já foi fechado no passo anterior do roteiro).
contas="$(echo 'select id from "user";' | sql)"
[[ -n "$contas" ]] || erro "o Doop ainda não tem conta; o dono precisa criar a dele primeiro"
[[ "$(printf '%s\n' "$contas" | wc -l | tr -d ' ')" == 1 ]] ||
  erro "o Doop tem mais de uma conta; confira quem é o dono antes de criar a chave"
dono="$contas"
[[ "$dono" =~ ^[A-Za-z0-9_-]+$ ]] || erro "id de conta inesperado no Doop"

# 3. Uma flow-worker só.
existentes="$(echo "select id from agent_keys where user_id = '$dono' and name = '$NOME';" | sql)"
if [[ -n "$existentes" && "$TROCAR" -ne 1 ]]; then
  erro "a chave $NOME já existe; para trocar, rode de novo com --trocar"
fi

# 4. Segredo e hash, como createAgentKey: dpk_ + nanoid(32) (alfabeto A-Za-z0-9_-).
aleatorio() { # n caracteres do alfabeto do nanoid
  local s=""
  while ((${#s} < $1)); do s+="$(openssl rand -base64 96 | tr -dc 'A-Za-z0-9')"; done
  printf '%s' "${s:0:$1}"
}
sha256() { if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi | cut -d' ' -f1; }
segredo="dpk_$(aleatorio 32)"
hash="$(printf '%s' "$segredo" | sha256)"
id="$(aleatorio 8)"
[[ "$hash" =~ ^[0-9a-f]{64}$ ]] || erro "não consegui calcular o hash da chave"
agora_ms="$(($(date +%s) * 1000))"
inicio="${segredo:0:8}" # o Doop mostra estes 8 caracteres na lista de chaves, nunca o resto

# 5. Grava no Doop (apagando a anterior, com --trocar, na mesma transação).
apagar=""
if [[ -n "$existentes" ]]; then
  apagar="delete from session where user_id = '$dono' and user_agent in (select 'doop-editor-embed:' || id from agent_keys where user_id = '$dono' and name = '$NOME');
delete from agent_keys where user_id = '$dono' and name = '$NOME';"
fi
criada="$(sql <<SQL
begin;
$apagar
insert into agent_keys (id, secret_hash, user_id, name, start, created_at, last_used_at)
  select '$id', '$hash', '$dono', '$NOME', '$inicio', $agora_ms, null
  where (select count(*) from agent_keys where user_id = '$dono') < $LIMITE_DE_CHAVES
  returning id;
commit;
SQL
)"
[[ "$criada" == "$id" ]] || erro "o Doop recusou a chave (limite de $LIMITE_DE_CHAVES chaves na conta?)"

desfazer() {
  echo "delete from agent_keys where id = '$id';" | sql >/dev/null || true
}

# 6. Grava no .env do Flow (0600), pelo pipe.
if ! printf '%s\n' "$segredo" | bash "$AQUI/gravar-chave.sh" "$ENV_FLOW" >/dev/null; then
  desfazer
  erro "não consegui gravar a chave em $ENV_FLOW; a chave criada no Doop foi apagada"
fi

# 7. Confere de dentro do contêiner do Doop (a borda bloqueia /api/v1): com a chave, uma tela que não
#    existe responde 404; uma chave recusada responderia 401. O segredo vai pelo stdin.
status="$(printf '%s' "$segredo" | docker exec -i "$DOOP" node -e '
let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () =>
  fetch("http://127.0.0.1:" + (process.env.PORT || 4400) + "/api/v1/frames/conferencia-flow-worker/html",
    { headers: { authorization: "Bearer " + s.trim(), "x-doop-agent": "flow-worker" } })
    .then((r) => console.log(r.status), () => console.log("sem-resposta")));' 2>/dev/null || echo sem-resposta)"
unset segredo
if [[ "$status" == 401 || "$status" == 403 || "$status" == sem-resposta ]]; then
  echo "AVISO: a chave foi gravada em $ENV_FLOW, mas o Doop não a aceitou na conferência ($status)." >&2
  exit 1
fi
echo "Chave $NOME criada no Doop (id $id) e gravada em $ENV_FLOW (0600). Suba de novo o worker do Flow."
