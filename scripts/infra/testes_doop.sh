#!/usr/bin/env bash
# Testes da instalação do Doop na oficina (D85): compose, Caddyfile, scripts de segredo e backup.
# Precisa de docker (só `docker compose config`, que não sobe nada) e python3.
# A conferência ao vivo do Caddyfile usa uma imagem caddy:2* que já esteja na máquina
# (ou CADDY_TESTE_IMAGEM); sem nenhuma, baixa caddy:2-alpine. Se mesmo assim não rodar, o teste
# termina com código 2 e um aviso: pulo não conta como sucesso.
# Roda em bash 3.2 (macOS) e em bash 5 (Debian): bash scripts/infra/testes_doop.sh
set -u
AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$AQUI/../.." && pwd)"
DOOP="$AQUI/doop"
FALHAS=0
TOTAL=0
TMP="$(mktemp -d)"
LIMPAR=()
PULADOS=()
limpar() {
  local item
  for item in ${LIMPAR[@]+"${LIMPAR[@]}"}; do eval "$item" >/dev/null 2>&1; done
  rm -rf "$TMP"
}
trap limpar EXIT

confere() { # descrição, esperado, obtido
  TOTAL=$((TOTAL + 1))
  if [[ "$2" == "$3" ]]; then echo "ok   $1"; else
    echo "FALHA $1: esperado [$2], obtido [$3]"
    FALHAS=$((FALHAS + 1))
  fi
}
sim_nao() { if "$@"; then echo sim; else echo nao; fi; }
modo() { # permissão octal de um arquivo, no Linux e no macOS
  stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"
}
# Avalia uma expressão python sobre o JSON do stdin (d); imprime sim/nao.
json_sim() {
  python3 -I -c 'import json,sys
d=json.load(sys.stdin)
print("sim" if ('"$1"') else "nao")' 2>&1
}

# ---------------------------------------------------------------- compose do Doop
COMPOSE_DOOP="$TMP/doop.json"
docker compose -f "$DOOP/compose.yml" --env-file "$DOOP/env.exemplo" config --format json \
  >"$COMPOSE_DOOP" 2>"$TMP/doop.err" || cat "$TMP/doop.err"
cd_json() { json_sim "$1" <"$COMPOSE_DOOP"; }

confere "doop não publica porta" sim "$(cd_json 'not d["services"]["doop"].get("ports")')"
confere "db não publica porta" sim "$(cd_json 'not d["services"]["db"].get("ports")')"
confere "doop e db só na rede doop_interno" sim "$(cd_json 'all(list(d["services"][s]["networks"])==["interno"] for s in ("doop","db")) and d["networks"]["interno"]["name"]=="doop_interno"')"
confere "doop_interno é internal (sem saída)" sim "$(cd_json 'd["networks"]["interno"].get("internal") is True')"
confere "só a borda está fora da rede interna" sim "$(cd_json '[s for s,v in d["services"].items() if set(v["networks"])-{"interno"}]==["borda"]')"
confere "borda publica só 127.0.0.1:4420" sim "$(cd_json '[(p["host_ip"],str(p["published"]),p["target"]) for s in d["services"].values() for p in s.get("ports") or []]==[("127.0.0.1","4420",4420)]')"
confere "doop tem mem_limit 900m e memswap 1200m" sim "$(cd_json 'int(d["services"]["doop"]["mem_limit"])==900*2**20 and int(d["services"]["doop"]["memswap_limit"])==1200*2**20')"
confere "db 256m e borda 64m" sim "$(cd_json 'int(d["services"]["db"]["mem_limit"])==256*2**20 and int(d["services"]["borda"]["mem_limit"])==64*2**20')"
confere "doop com RENDER_CONCURRENCY=1, sem verificação de e-mail, pt-BR" sim "$(cd_json 'd["services"]["doop"]["environment"]["RENDER_CONCURRENCY"]=="1" and d["services"]["doop"]["environment"]["REQUIRE_EMAIL_VERIFICATION"]=="false" and d["services"]["doop"]["environment"]["DEFAULT_LOCALE"]=="pt-BR"')"
confere "nenhuma variável ANTHROPIC, POSTHOG, SMTP, STRIPE ou OPENAI no doop" sim "$(cd_json 'not [k for k in d["services"]["doop"]["environment"] if any(x in k.upper() for x in ("ANTHROPIC","POSTHOG","SMTP","STRIPE","OPENAI","GOOGLE_","GITHUB_","OIDC_"))]')"
confere "doop com SIGNUP_EMAIL_DOMAINS definido (cadastro restrito)" sim "$(cd_json 'd["services"]["doop"]["environment"].get("SIGNUP_EMAIL_DOMAINS")')"
confere "compose não tem build:" nao "$(sim_nao grep -Eq '^[[:space:]]*build:' "$DOOP/compose.yml")"
confere "todas as imagens vêm do .env" 0 "$(grep -E '^[[:space:]]*image:' "$DOOP/compose.yml" | grep -vc '\${')"
confere "doop tem healthcheck em /healthz e a borda espera ele saudável" sim "$(cd_json '"/healthz" in " ".join(d["services"]["doop"]["healthcheck"]["test"]) and d["services"]["borda"]["depends_on"]["doop"]["condition"]=="service_healthy"')"
confere "projeto se chama doop (o backup procura o db dele)" sim "$(cd_json 'd["name"]=="doop"')"

# ---------------------------------------------------------------- Caddyfile
CADDY="$DOOP/Caddyfile"
matcher="$(grep -E '^[[:space:]]*@agente[[:space:]]+path_regexp' "$CADDY" | awk '{print $3}')"
# Confere a expressão do Caddyfile com o motor de regex do python (RE2 do Go aceita o mesmo subconjunto).
regex_bloqueia() {
  python3 -I -c 'import re,sys; print("sim" if re.search(sys.argv[1], sys.argv[2]) else "nao")' "$matcher" "$1"
}
for rota in /api/v1/frames/x/html /api/v1 '/api/v1;x' /api/v1.json /api/v10 /mcp /mcpx /mcp/x /cli/doop.mjs \
  /API/V1/frames /Mcp //mcp //api/v1/x /editor/embed-ticket /editor/whoami /api/editor/connect; do
  confere "Caddyfile bloqueia $rota" sim "$(regex_bloqueia "$rota")"
done
for rota in / /c/abc /api/auth/get-session /api/auth/sign-in/email /api/canvases /api/agent-keys /assets/x.js /healthz; do
  confere "Caddyfile deixa passar $rota" nao "$(regex_bloqueia "$rota")"
done
confere "Caddyfile responde 404 no @agente" sim "$(sim_nao grep -Eq '^[[:space:]]*respond[[:space:]]+@agente[[:space:]]+404' "$CADDY")"
confere "Caddyfile põe frame-ancestors da origem do Flow" sim "$(sim_nao grep -qF 'Content-Security-Policy "frame-ancestors {$FLOW_ORIGEM}"' "$CADDY")"
confere "Caddyfile sem API de administração" sim "$(sim_nao grep -Eq '^[[:space:]]*admin off' "$CADDY")"
confere "Caddyfile tem um só reverse_proxy, para doop:4400" "reverse_proxy doop:4400" "$(grep -E '^[[:space:]]*reverse_proxy' "$CADDY" | tr -s ' \t' ' ' | sed 's/^ //')"

IMG_CADDY="${CADDY_TESTE_IMAGEM:-$(docker image ls --format '{{.Repository}}:{{.Tag}}' 'caddy:2*' 2>/dev/null | head -1)}"
if [[ -z "$IMG_CADDY" ]]; then
  IMG_CADDY=caddy:2-alpine
  docker pull -q "$IMG_CADDY" >/dev/null 2>&1 || true
fi
if docker image inspect "$IMG_CADDY" >/dev/null 2>&1; then
  echo "(conferência ao vivo com $IMG_CADDY)"
  rede="doop-teste-$$"
  docker network create "$rede" >/dev/null && LIMPAR+=("docker network rm $rede")
  falso=$(docker run -d --rm --network "$rede" --network-alias doop "$IMG_CADDY" \
    caddy respond --listen :4400 "editor do doop")
  LIMPAR=("docker rm -f $falso" ${LIMPAR[@]+"${LIMPAR[@]}"})
  borda=$(docker run -d --rm --network "$rede" -e FLOW_ORIGEM=https://flow.exemplo.invalid \
    -v "$CADDY:/etc/caddy/Caddyfile:ro" -p 127.0.0.1::4420 "$IMG_CADDY")
  LIMPAR=("docker rm -f $borda" ${LIMPAR[@]+"${LIMPAR[@]}"})
  porta=$(docker port "$borda" 4420/tcp | head -1 | sed 's/.*://')
  base="http://127.0.0.1:$porta"
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    [[ "$(curl -s "$base/" 2>/dev/null)" == "editor do doop" ]] && break
    sleep 0.5
  done
  codigo() { curl -s -o /dev/null -w '%{http_code}' "$base$1"; }
  confere "ao vivo: / chega no editor (200)" 200 "$(codigo /)"
  confere "ao vivo: corpo vem do doop" "editor do doop" "$(curl -s "$base/c/x")"
  confere "ao vivo: frame-ancestors da origem do Flow" "frame-ancestors https://flow.exemplo.invalid" \
    "$(curl -sI "$base/" | tr -d '\r' | grep -i '^content-security-policy:' | sed 's/^[^:]*: //')"
  confere "ao vivo: sem cabeçalho Server" "" "$(curl -sI "$base/" | grep -i '^server:')"
  for rota in /api/v1/frames/x/html /api/v1 '/api/v1;x' /api/v1.json /api/v10 /mcp /mcpx /mcp/x \
    /cli/doop.mjs /cli /API/V1/frames /Mcp //mcp //api/v1/x /api/v%31/x /editor/embed-ticket /api/editor/connect; do
    confere "ao vivo: $rota responde 404" 404 "$(codigo "$rota")"
  done
  for rota in /api/auth/get-session /api/canvases /c/abc; do
    confere "ao vivo: $rota continua chegando no editor" 200 "$(codigo "$rota")"
  done
else
  PULADOS+=("conferência ao vivo do Caddyfile (sem imagem caddy:2* e sem conseguir baixar)")
fi

# ---------------------------------------------------------------- gerar-env.sh
FLOW_T=https://oficina.exemplo.invalid
DOOP_T=https://oficina.exemplo.invalid:8445
G="$TMP/gerar"
mkdir -p "$G"
saida="$(cd "$G" && bash "$DOOP/gerar-env.sh" "$FLOW_T" "$DOOP_T" exemplo.invalid 2>&1)"
confere "gerar-env.sh cria .env" sim "$(sim_nao test -f "$G/.env")"
confere "gerar-env.sh grava .env 0600" 600 "$(modo "$G/.env")"
vazou=nao
for var in POSTGRES_PASSWORD BETTER_AUTH_SECRET SECRETS_ENCRYPTION_KEYS; do
  valor="$(grep "^$var=" "$G/.env" | cut -d= -f2-)"
  [[ -n "$valor" && "$saida" == *"$valor"* ]] && vazou=sim
  [[ -n "$valor" && "$saida" == *"${valor#k1:}"* ]] && vazou=sim
done
confere "gerar-env.sh não imprime segredo" nao "$vazou"
confere "gerar-env.sh: segredos de 64 hex" 2 "$(grep -Ec '^(POSTGRES_PASSWORD|BETTER_AUTH_SECRET)=[0-9a-f]{64}$' "$G/.env")"
confere "gerar-env.sh: chave de criptografia no formato id:base64(32 bytes)" 32 \
  "$(grep '^SECRETS_ENCRYPTION_KEYS=k1:' "$G/.env" | cut -d: -f2- | python3 -I -c 'import base64,sys; print(len(base64.b64decode(sys.stdin.read().strip(), validate=True)))' 2>&1)"
confere "gerar-env.sh: cadastro restrito ao domínio do dono" "SIGNUP_EMAIL_DOMAINS=exemplo.invalid" "$(grep '^SIGNUP_EMAIL_DOMAINS=' "$G/.env")"
confere "gerar-env.sh: endereços do Flow e do Doop" "BETTER_AUTH_URL=$DOOP_T|FLOW_ORIGEM=$FLOW_T" "$(grep -E '^(BETTER_AUTH_URL|FLOW_ORIGEM)=' "$G/.env" | tr '\n' '|' | sed 's/|$//')"
confere "gerar-env.sh: imagens com marcador troque-me" 3 "$(grep -Ec '^(DOOP|POSTGRES|CADDY)_IMAGEM=troque-me$' "$G/.env")"
confere "gerar-env.sh: .env gerado passa no compose" sim \
  "$(sim_nao docker compose -f "$DOOP/compose.yml" --env-file "$G/.env" config -q)"
antes="$(cat "$G/.env")"
(cd "$G" && bash "$DOOP/gerar-env.sh" "$FLOW_T" "$DOOP_T" exemplo.invalid >/dev/null 2>&1)
confere "gerar-env.sh recusa sobrescrever (sai com erro)" 1 "$?"
confere "gerar-env.sh recusa sobrescrever (.env igual)" sim "$(sim_nao test "$(cat "$G/.env")" == "$antes")"
G2="$TMP/gerar2"
mkdir -p "$G2"
(cd "$G2" && bash "$DOOP/gerar-env.sh" "$FLOW_T" https://outro.exemplo.invalid:8445 exemplo.invalid >/dev/null 2>&1)
confere "gerar-env.sh recusa Doop em outro host (o cookie não iria no iframe)" nao "$(sim_nao test -e "$G2/.env")"
(cd "$G2" && bash "$DOOP/gerar-env.sh" "$FLOW_T" "$DOOP_T" dono@exemplo.invalid >/dev/null 2>&1)
confere "gerar-env.sh recusa e-mail no lugar do domínio" nao "$(sim_nao test -e "$G2/.env")"
confere "gerar-env.sh não deixa temporário para trás" 0 "$(find "$G" "$G2" -name '.env.*' | wc -l | tr -d ' ')"

# ---------------------------------------------------------------- gravar-chave.sh
K="$TMP/flow"
mkdir -p "$K"
printf 'POSTGRES_PASSWORD=x\nDOOP_CHAVE=dpk_antiga_antiga_antiga_00\nWEB_PORT=13000\n' >"$K/.env"
chmod 600 "$K/.env"
chave_nova="dpk_AbCdEfGhIjKlMnOpQrStUv_-0123456"
saida="$(printf '%s\n' "$chave_nova" | bash "$DOOP/gravar-chave.sh" "$K/.env" 2>&1)"
confere "gravar-chave.sh troca a DOOP_CHAVE" "DOOP_CHAVE=$chave_nova" "$(grep '^DOOP_CHAVE=' "$K/.env")"
confere "gravar-chave.sh mantém o resto do .env" "POSTGRES_PASSWORD=x|WEB_PORT=13000" "$(grep -v '^DOOP_CHAVE=' "$K/.env" | tr '\n' '|' | sed 's/|$//')"
confere "gravar-chave.sh mantém 0600" 600 "$(modo "$K/.env")"
confere "gravar-chave.sh não imprime a chave" nao "$(sim_nao test "${saida#*"$chave_nova"}" != "$saida")"
antes="$(cat "$K/.env")"
printf 'sk-ant-nao-e-do-doop-123456789\n' | bash "$DOOP/gravar-chave.sh" "$K/.env" >/dev/null 2>&1
confere "gravar-chave.sh recusa chave sem prefixo dpk_ (sai com erro)" 1 "$?"
confere "gravar-chave.sh recusa chave sem prefixo dpk_ (.env igual)" sim "$(sim_nao test "$(cat "$K/.env")" == "$antes")"
printf 'A=1\n' >"$K/sem-chave.env"
chmod 600 "$K/sem-chave.env"
printf '%s\n' "$chave_nova" | bash "$DOOP/gravar-chave.sh" "$K/sem-chave.env" >/dev/null 2>&1
confere "gravar-chave.sh acrescenta quando não havia" "A=1|DOOP_CHAVE=$chave_nova" "$(tr '\n' '|' <"$K/sem-chave.env" | sed 's/|$//')"
confere "gravar-chave.sh acrescenta e mantém 0600" 600 "$(modo "$K/sem-chave.env")"
printf 'A=1\nexport DOOP_CHAVE=dpk_velha_velha_velha_velha_0\n  DOOP_CHAVE=dpk_outra_outra_outra_outra_0\nB=2\n' >"$K/export.env"
chmod 600 "$K/export.env"
printf '%s\n' "$chave_nova" | bash "$DOOP/gravar-chave.sh" "$K/export.env" >/dev/null 2>&1
confere "gravar-chave.sh troca DOOP_CHAVE com export e espaços (uma só no fim)" "A=1|B=2|DOOP_CHAVE=$chave_nova" "$(tr '\n' '|' <"$K/export.env" | sed 's/|$//')"
printf '%s\n' "$chave_nova" | bash "$DOOP/gravar-chave.sh" "$K/nao-existe.env" >/dev/null 2>&1
confere "gravar-chave.sh recusa .env do Flow inexistente" 1 "$?"
confere "gravar-chave.sh não deixa temporário para trás" 0 "$(find "$K" -name '.env.*' | wc -l | tr -d ' ')"

# ---------------------------------------------------------------- backup-oficina.sh --simular
B="$TMP/backup"
mkdir -p "$B/bin" "$B/casa" "$B/estado"
cat >"$B/bin/docker" <<'FALSO'
#!/usr/bin/env bash
# docker falso: só o contêiner db do projeto doop existe, quando DOOP_RODANDO=sim
if [[ "$1" == ps ]]; then
  [[ "${DOOP_RODANDO:-}" == sim && "$*" == *"com.docker.compose.project=doop"* && "$*" == *"service=db"* ]] && echo doopdb123
  exit 0
fi
[[ "$1" == volume ]] && exit 1
echo "docker $*" >>"$CHAMADAS_DOCKER"
FALSO
cat >"$B/bin/restic" <<'FALSO'
#!/usr/bin/env bash
echo "restic $*" >>"$CHAMADAS_RESTIC"
exit 0
FALSO
printf '#!/usr/bin/env bash\necho "devops:x:1000:1000::%s:/bin/bash"\n' "$B/casa" >"$B/bin/getent"
printf '#!/usr/bin/env bash\nexit 0\n' >"$B/bin/logger"
chmod +x "$B/bin/"*
: >"$B/backup.env"
: >"$B/docker.log"
: >"$B/restic.log"
backup_simulado() {
  env PATH="$B/bin:$PATH" DOOP_RODANDO="$1" CHAMADAS_DOCKER="$B/docker.log" CHAMADAS_RESTIC="$B/restic.log" \
    OFICINA_BACKUP_ENV="$B/backup.env" OFICINA_DIR_ESTADO="$B/estado" OFICINA_LOG_BACKUP="$B/backup.log" \
    bash "$RAIZ/scripts/infra/backup-oficina.sh" --simular 2>&1
}
saida="$(backup_simulado sim)"
confere "backup --simular menciona a tag doop quando o contêiner existe" sim "$(sim_nao grep -qF '[simular] pg_dump do doop -> restic (tag doop)' <<<"$saida")"
confere "backup --simular não faz dump de verdade" "" "$(cat "$B/docker.log")"
confere "backup --simular não roda forget" nao "$(sim_nao grep -q forget "$B/restic.log")"
saida="$(backup_simulado nao)"
rc=$?
confere "backup sem Doop rodando só registra" sim "$(sim_nao grep -qF 'Doop não está rodando; sem backup dele' <<<"$saida")"
confere "backup sem Doop rodando não falha" 0 "$rc"

# ---------------------------------------------------------------- Flow: só o worker conhece o Doop
# Só `docker compose config`: nenhuma rede é criada (a doop_interno é externa e não precisa existir).
flow_json() { # arquivos do compose...
  local args=() f
  for f in "$@"; do args+=(-f "$RAIZ/$f"); done
  POSTGRES_PASSWORD=teste docker compose "${args[@]}" --env-file /dev/null config --format json 2>"$TMP/flow.err" ||
    cat "$TMP/flow.err" >&2
}
for combo in "docker-compose.yml" "docker-compose.yml docker-compose.oficina.yml"; do
  # shellcheck disable=SC2086
  flow_json $combo >"$TMP/flow.json"
  fj() { json_sim "$1" <"$TMP/flow.json"; }
  confere "[$combo] DOOP_CHAVE só aparece no serviço worker" sim "$(fj '[s for s,v in d["services"].items() if "DOOP_CHAVE" in (v.get("environment") or {})]==["worker"]')"
  confere "[$combo] DOOP_URL_INTERNA só no worker" sim "$(fj '[s for s,v in d["services"].items() if "DOOP_URL_INTERNA" in (v.get("environment") or {})]==["worker"]')"
  confere "[$combo] web tem DOOP_URL_PUBLICA" sim "$(fj '"DOOP_URL_PUBLICA" in d["services"]["web"]["environment"]')"
  confere "[$combo] nenhum valor do compose contém dpk_" sim "$(fj '"dpk_" not in json.dumps(d)')"
done
flow_json docker-compose.yml docker-compose.oficina.yml >"$TMP/flow.json"
confere "oficina: só o worker está na rede doop_interno" sim "$(json_sim '[s for s,v in d["services"].items() if "doop" in (v.get("networks") or {})]==["worker"]' <"$TMP/flow.json")"
confere "oficina: worker continua na rede default" sim "$(json_sim '"default" in d["services"]["worker"]["networks"]' <"$TMP/flow.json")"
confere "oficina: doop_interno é externa (criada pelo projeto doop)" sim "$(json_sim 'd["networks"]["doop"].get("external") is True and d["networks"]["doop"]["name"]=="doop_interno"' <"$TMP/flow.json")"
confere "compose base não usa a rede do Doop (dev sem Doop sobe)" sim "$(flow_json docker-compose.yml | json_sim '"doop" not in (d.get("networks") or {})')"
confere ".env.example traz as três variáveis sem valor" 3 "$(grep -Ec '^# (DOOP_URL_INTERNA|DOOP_URL_PUBLICA|DOOP_CHAVE)=' "$RAIZ/.env.example")"

# ---------------------------------------------------------------- criar-chave.sh (recusas, com docker falso)
CC="$TMP/criar"
mkdir -p "$CC/bin"
cat >"$CC/bin/docker" <<'FALSO'
#!/usr/bin/env bash
# docker falso: projeto doop rodando (se FALSO_RODANDO=sim); o psql responde pelo conteúdo do SQL.
if [[ "$1" == ps ]]; then
  [[ "${FALSO_RODANDO:-sim}" == sim ]] && { [[ "$*" == *service=db* ]] && echo dbfalso || echo doopfalso; }
  exit 0
fi
sql="$(cat)"
echo "$sql" >>"$FALSO_LOG"
case "$sql" in
  *information_schema*) echo "${FALSO_COLUNAS:-id,secret_hash,user_id,name,start,created_at,last_used_at}" ;;
  *'from "user"'*) [[ -n "${FALSO_CONTAS:-}" ]] && printf '%b\n' "$FALSO_CONTAS" ;;
  *) : ;;
esac
FALSO
chmod +x "$CC/bin/docker"
criar_falso() { # FALSO_RODANDO FALSO_CONTAS FALSO_COLUNAS
  printf 'A=1\n' >"$CC/.env"
  chmod 600 "$CC/.env"
  : >"$CC/log"
  env PATH="$CC/bin:$PATH" FALSO_LOG="$CC/log" FALSO_RODANDO="$1" FALSO_CONTAS="$2" FALSO_COLUNAS="$3" \
    bash "$DOOP/criar-chave.sh" "$CC/.env" >/dev/null 2>&1
  echo "rc=$? insert=$(grep -c 'insert into' "$CC/log") env=$(tr '\n' '|' <"$CC/.env")"
}
confere "criar-chave.sh recusa com o Doop parado" "rc=1 insert=0 env=A=1|" "$(criar_falso nao 'u1' '')"
confere "criar-chave.sh recusa sem conta do dono" "rc=1 insert=0 env=A=1|" "$(criar_falso sim '' '')"
confere "criar-chave.sh recusa com mais de uma conta" "rc=1 insert=0 env=A=1|" "$(criar_falso sim 'u1\nu2' '')"
confere "criar-chave.sh recusa tabela agent_keys diferente da fixada" "rc=1 insert=0 env=A=1|" "$(criar_falso sim 'u1' 'id,secret,user_id')"
confere "criar-chave.sh: o segredo nunca vai ao banco (só o hash)" 0 "$(grep -c 'dpk_' "$CC/log")"
confere "criar-chave.sh não passa segredo em argumento de comando" 0 "$(grep -Ec '(docker|psql|curl)[^|]*\$segredo' "$DOOP/criar-chave.sh")"

# ---------------------------------------------------------------- criar-chave.sh ao vivo (opcional)
# Contra um Doop de teste já rodando com uma conta só: DOOP_TESTE_PROJETO=doop-teste bash ...
if [[ -n "${DOOP_TESTE_PROJETO:-}" ]]; then
  db_t=$(docker ps -q --filter "label=com.docker.compose.project=$DOOP_TESTE_PROJETO" --filter label=com.docker.compose.service=db | head -1)
  doop_t=$(docker ps -q --filter "label=com.docker.compose.project=$DOOP_TESTE_PROJETO" --filter label=com.docker.compose.service=doop | head -1)
  sql_t() { docker exec -i "$db_t" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qtA'; }
  aceita() { # chave pelo stdin -> status HTTP da API de agente, de dentro do contêiner do Doop
    docker exec -i "$doop_t" node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>fetch("http://127.0.0.1:4400/api/v1/frames/x/html",{headers:{authorization:"Bearer "+s.trim()}}).then(r=>console.log(r.status)))'
  }
  if [[ -n "$(echo "select id from agent_keys where name = 'flow-worker';" | sql_t)" ]]; then
    PULADOS+=("criar-chave.sh ao vivo (já existe uma flow-worker em $DOOP_TESTE_PROJETO)")
  else
    LIMPAR+=("echo \"delete from agent_keys where name = 'flow-worker';\" | docker exec -i $db_t sh -c 'psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -qtA'")
    V="$TMP/vivo"
    mkdir -p "$V"
    printf 'A=1\n' >"$V/.env"
    chmod 600 "$V/.env"
    saida="$(DOOP_PROJETO="$DOOP_TESTE_PROJETO" bash "$DOOP/criar-chave.sh" "$V/.env" 2>&1)"
    confere "ao vivo: criar-chave.sh cria a chave" 0 "$?"
    k1="$(grep '^DOOP_CHAVE=' "$V/.env" | cut -d= -f2-)"
    confere "ao vivo: chave gravada no .env do Flow, 0600" "sim 600" "$(sim_nao test -n "$k1") $(modo "$V/.env")"
    confere "ao vivo: a chave não aparece na saída" nao "$(sim_nao test "${saida#*"$k1"}" != "$saida")"
    confere "ao vivo: o Doop aceita a chave (404 numa tela que não existe)" 404 "$(printf '%s' "$k1" | aceita)"
    confere "ao vivo: o Doop guarda só o hash" 0 "$(echo "select count(*) from agent_keys where secret_hash = '$k1' or start = '$k1';" | sql_t)"
    DOOP_PROJETO="$DOOP_TESTE_PROJETO" bash "$DOOP/criar-chave.sh" "$V/.env" >/dev/null 2>&1
    confere "ao vivo: recusa uma segunda flow-worker sem --trocar" 1 "$?"
    DOOP_PROJETO="$DOOP_TESTE_PROJETO" bash "$DOOP/criar-chave.sh" --trocar "$V/.env" >/dev/null 2>&1
    k2="$(grep '^DOOP_CHAVE=' "$V/.env" | cut -d= -f2-)"
    confere "ao vivo: --trocar grava outra chave" sim "$(sim_nao test -n "$k2" -a "$k2" != "$k1")"
    confere "ao vivo: --trocar revoga a anterior (401) e a nova vale (404)" "401 404" "$(printf '%s' "$k1" | aceita) $(printf '%s' "$k2" | aceita)"
    confere "ao vivo: uma flow-worker só" 1 "$(echo "select count(*) from agent_keys where name = 'flow-worker';" | sql_t)"
  fi
else
  echo "nota: criar-chave.sh ao vivo não rodou (defina DOOP_TESTE_PROJETO com um Doop de teste rodando)"
fi

echo
echo "$((TOTAL - FALHAS))/$TOTAL ok"
[[ "$FALHAS" -eq 0 ]] || exit 1
if [[ ${#PULADOS[@]} -gt 0 ]]; then
  for p in "${PULADOS[@]}"; do echo "AVISO: pulado: $p"; done
  echo "AVISO: ${#PULADOS[@]} bloco(s) pulado(s); isto não é sucesso completo"
  exit 2
fi
