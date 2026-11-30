# Estúdio de Planejamento — P1a: Doop instalado e medido (30/11/2026)

## Resumo para o dono

1. **Cabe na oficina, com folga:** o Doop usa cerca de **200 MB** de memória parado e cerca de **540 MB** depois que tira a primeira foto de tela; o banco dele usa mais **45 MB**. Somando tudo, fica abaixo de **0,7 GB** dos 7,8 GB.
2. **Quase não usa processador parado** (menos de 1% de um núcleo). Ele só pesa por alguns segundos quando gera imagens das telas.
3. **Funciona sem chave de IA paga:** criar telas, ler e gravar telas, ver o histórico de versões e marcar uma tela como "pronta para desenvolvimento" funcionaram só com uma chave interna do próprio Doop.
4. **Pode ser mostrado dentro do Flow** (em um quadro embutido): o Doop não bloqueia isso. O login só funciona embutido se o Doop e o Flow estiverem no mesmo endereço de máquina (portas diferentes servem).
5. **Cuidados:** o navegador interno que gera as imagens tentou falar com servidores do Google, e o aviso de "tela mudou" (webhook) não existe para edição de tela, só para criação e comentários. As duas coisas têm solução simples (bloquear a saída de rede e consultar periodicamente).

---

## Detalhes técnicos

### Ambiente do teste

- Mac do dono, Docker 29.6.1 (Docker Desktop, VM com 7,75 GiB).
- Código: clone do repositório oficial em `scratchpad/canvas-eval/doop` (commit `0c34510`, "release desktop 0.15.1"; CLI 0.16.0). Código **não modificado**.
- Não há imagem publicada (ghcr.io) para o servidor: o `docker-compose.yml` oficial usa `build: .`. Foi construído o `Dockerfile` oficial sem alterações.
- Compose próprio em `scratchpad/canvas-eval/doop-teste/compose.yml` (cópia do oficial com: projeto `doop-teste`, porta `127.0.0.1:4410:4400`, `BETTER_AUTH_URL=http://localhost:4410`, sem variáveis de IA/SMTP). Segredos em `doop-teste/.env` (permissão 600), gerados com `openssl rand -hex 32`. Nenhuma chave de IA definida.
- Conta de teste local criada por `POST /api/auth/sign-up/email`; chave de agente criada por `POST /api/agent-keys` (sessão da conta). Nada foi instalado em máquina remota.

Comandos:

```bash
cd scratchpad/canvas-eval/doop-teste
docker compose -p doop-teste build          # 7 min 28 s (rede lenta; a maior parte foi download)
docker compose -p doop-teste up -d
docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' doop-teste-doop-1 doop-teste-db-1
```

### 1. Tamanho e memória

| Item | Valor |
| --- | --- |
| Imagem `doop-teste:local` (Node 26 slim + Chromium + fontes) | 503 MB compactada / 2,08 GB em disco |
| Imagem `postgres:16-alpine` | 114 MB compactada / 831 MB em disco (listagem do Docker Desktop) |
| Doop parado, 14 s a 78 s após subir | **220 MiB**, CPU 0,3–1,0% |
| Postgres do Doop parado | **45 MiB**, CPU ~0% |
| Após criar 1 canvas com 20 telas (1440×900, ~1,3 KB de HTML cada) | Doop **160 MiB** (coleta de lixo), Postgres 46 MiB |
| Durante 1 screenshot + exportação de 12 PNGs | pico amostrado **556 MiB**, CPU 78% (de 1 núcleo); `memory.peak` do cgroup **640 MiB** (inclui cache) |
| Depois do primeiro screenshot, parado | **522–538 MiB** — o Chromium fica residente (5 processos ~550 MB RSS somados com o Node de ~210 MB) |
| Após reiniciar o contêiner | 199 MiB |

Observações:

- O Chromium local **não fecha sozinho** quando ocioso: `idleCloseMs` só é aplicado com `REMOTE_BROWSER_URL` (`server/screenshot.ts:126-137`). Na prática o regime permanente é ~540 MiB depois de qualquer imagem.
- `RENDER_CONCURRENCY` tem padrão 4 (`server/env.ts:298`). Para a oficina, usar `RENDER_CONCURRENCY=1` limita o pico.
- `PREVIEW_RENDERS_PER_MIN` tem padrão 12 (`server/env.ts:323`): a exportação de 20 telas parou no 13º PNG com HTTP 429. O worker precisa respeitar esse limite ou o valor deve ser aumentado.
- O Postgres separado pode ser dispensado: o Doop aceita `DATABASE_URL`, então ele pode usar um banco próprio dentro do Postgres que o Flow já usa (economiza ~45 MiB e um contêiner).

**Conta para a oficina (7,8 GB):** Doop no pior caso estável ~0,55 GB + pico de render ~0,1 GB a mais + banco ~0,05 GB ⇒ **~0,7 GB**. Cabe ao lado do Flow, do Postgres e de um agente, desde que sobre ~1 GB livre hoje. Recomenda-se `mem_limit: 900m` no contêiner.

### 2. CPU parado

0,3–1,6% (Doop) e 0–2% (Postgres) em amostras de 10–20 s. Desprezível.

### 3. Embutir em iframe de outra origem

- `curl -D -` em `/`, `/c/<id>`, `/api/v1/...` e `/mcp`: **nenhum** `X-Frame-Options` nem `Content-Security-Policy` (e portanto nenhum `frame-ancestors`). Não há código de "frame busting" em `src/` (`window.top` não aparece).
- Conferido no navegador: uma página em `http://localhost:4411` com `<iframe src="http://localhost:4410/c/<canvas>">` mostrou o Doop normalmente (tela de login).
- **Não existe configuração para permitir só uma origem**: como não há cabeçalho nenhum, qualquer site pode embutir. Para restringir, o proxy (Caddy) do Flow deve adicionar `Content-Security-Policy: frame-ancestors <origem do Flow>`.
- O cookie de sessão é `better-auth.session_token; HttpOnly; SameSite=Lax`. Em iframe ele só é enviado se o Flow e o Doop forem do **mesmo site** (mesmo domínio registrável; porta diferente não importa). Ex.: Flow em `https://oficina.<tailnet>.ts.net` e Doop em `https://oficina.<tailnet>.ts.net:4410` funcionam; domínios diferentes não. `TRUSTED_ORIGINS` (`server/env.ts:125`) só controla CORS/origens confiáveis do login, não o enquadramento.

### 4. Caminho do worker (sem IA)

Funcionou **sem nenhuma chave de IA**. O CLI é servido pelo próprio servidor e não tem dependências:

```bash
curl -s -o cli-bin/doop.mjs http://127.0.0.1:4410/cli/doop.mjs      # 92 KB, versão 0.16.0
export DOOP_SERVER=http://127.0.0.1:4410 DOOP_API_KEY=dpk_... DOOP_AGENT_NAME=worker-teste
node cli-bin/doop.mjs whoami --json
node cli-bin/doop.mjs link --create "Canvas Teste P1a"            # cria o canvas e .doop/config.json
node cli-bin/doop.mjs frames --json                               # lista telas
node cli-bin/doop.mjs pull                                        # 20 arquivos em designs/*.html
node cli-bin/doop.mjs diff designs/tela-1.html                    # diff local x canvas
node cli-bin/doop.mjs push designs/tela-1.html --json             # outcome: pushed
node cli-bin/doop.mjs call list_frame_versions frame_id=<id> --json
node cli-bin/doop.mjs call set_frame_approval frame_id=<id> status=ready_for_dev --json
node cli-bin/doop.mjs screenshot designs/tela-1.html              # PNG em 1,1 s
node cli-bin/doop.mjs export --all --format png -o export/        # 429 após 12 imagens
```

Autenticação:

- Chave de agente `dpk_…` (`server/agentKeys.ts:22`), criada em **Settings → Agent keys** ou por `POST /api/agent-keys` com sessão (`server/index.ts:1835`); listar/revogar em `GET`/`DELETE /api/agent-keys[/:id]` (`server/index.ts:1831`, `:1841`).
- Variáveis do CLI: `DOOP_API_KEY`, `DOOP_SERVER`, `DOOP_AGENT_NAME` (`docs/cli.md`). Sem `doop login`, nada é gravado em disco (o teste usou `HOME` temporário).
- A chave só vale em `/api/v1/*` e `/mcp`. As rotas `/api/*` do editor exigem cookie de sessão: `GET /api/canvases` com Bearer respondeu **401** (middleware em `server/index.ts:1109-1131`).
- Códigos de saída do CLI: 0 ok, 3 conflito, 4 chave recusada, 5 não encontrado, 6 timeout do `wait`.

### 5. Endpoints (arquivo:linha no commit `0c34510`)

**API de agente (Bearer `dpk_…`), `server/agentApi.ts`:**

| Rota | Linha | Uso |
| --- | --- | --- |
| `GET /api/v1/frames/:id/html` (`?form=rendered`) | 202 | HTML da tela; `ETag` = versão |
| `PUT /api/v1/frames/:id/html` com `If-Match: "<versão>"` | 218 | Substitui; versão velha ⇒ **409 `conflict`** (testado) |
| `POST /api/v1/canvases/:id/frames?name=&width=&height=&page=` | 251 | Cria tela (20 criadas assim) |

**Ferramentas MCP (`POST /mcp`, `server/index.ts:3967`; pelo CLI com `doop call`), `server/mcp.ts`:**

| Ferramenta | Linha | Uso |
| --- | --- | --- |
| `list_canvases` | 589 | Lista canvases |
| `get_canvas` (filtro `approval_status`: `draft`/`ready_for_dev`/`needs_review`) | 676 / 687 | Telas, páginas, aprovação |
| `get_frame` | 1602 | Tela com HTML e aprovação |
| `get_comments` | 1115 | Comentários com `elementId` |
| `get_frame_screenshot` | 2412 | PNG |
| `set_frame_approval` (`ready_for_dev` \| `draft`) | 2595 | Aprovação |
| `list_frame_versions` / `restore_frame_version` | 2625 / 2654 | Histórico |

**Rotas do editor (somente cookie de sessão), `server/index.ts`:** `GET /api/canvases` 1847, `GET /api/canvases/:id` 1933, `PUT /api/frames/:id/approval` 3425, `GET /api/frames/:id/versions` 3489, `GET /api/frames/:id/versions/:versionId` 3494, `POST .../restore` 3508, `POST /api/frames/:id/element-id` 3573.

**Aprovação (testado):** `set_frame_approval ready_for_dev` gravou `approval.approvedBy` = dono da chave e `approvedVia` = nome do agente. Ao editar o HTML depois, o estado passou sozinho para **`needs_review`** (`server/store.ts:1559`). Atenção: quem tiver a chave pode aprovar; no Flow a aprovação deve continuar sendo do Flow, e o worker só espelha.

**Versões (testado):** cada substituição grava a versão anterior (quem, quando, tamanho, sem HTML na lista).

**Webhooks:** `Settings → Webhooks` (`server/webhookRoutes.ts`, montado em `server/index.ts:1464`). Eventos existentes (`shared/webhooks.ts:3-10`): `comment.created`, `comment.replied`, `comment.resolved`, `frame.created`, `task.completed`, `task.failed` (+ `ping`). **Não há evento de tela editada nem de aprovação.** Assinatura HMAC-SHA256 em `X-Doop-Signature`. URLs privadas (localhost, rede interna) são recusadas a menos que `WEBHOOK_ALLOW_PRIVATE_URLS=true`. Para mudanças de HTML/aprovação, o worker deve consultar (`doop frames --json` / `get_canvas`) periodicamente ou usar `doop wait` para comentários.

### 6. Protótipo e "link do elemento"

- Protótipo: atributos no próprio HTML (`shared/prototype.ts:1-14`): `data-doop-on="click|hover|press|delay|key"` + `data-doop-action="navigate:<frameId>|back|overlay|close-overlay|scroll-to|url"`, opcionais `data-doop-transition` e `data-doop-duration`; vários em `data-doop-interactions='[...]'`. Como vivem no HTML, passam por `pull/push` e pelo histórico.
- Link do elemento (`src/lib/elementLink.ts:7-15`): é uma URL `/c/<canvas>?frame=<frame>&element=<id>`, onde `<id>` é o atributo **`data-doop-id`** gravado no HTML da tela (não é seletor CSS). O editor calcula um seletor posicional e pede ao servidor para carimbar o id (`POST /api/frames/:id/element-id`, `server/index.ts:3573`).
- **Usável sem a IA do Doop:** sim. O worker lê o link (ou o `elementId` de um comentário via `get_comments`), busca o HTML da tela e localiza `[data-doop-id="<id>"]`; isso vira seletor para o nosso agente. Nada disso depende do agente do Doop.

### 7. Telemetria e rede de saída

- PostHog desligado por padrão: no servidor, sem `VITE_POSTHOG_KEY`/`POSTHOG_KEY` as capturas são ignoradas (`server/analytics.ts:17-28`); no cliente, a chave é de build (`src/lib/posthog.ts:24`, `Dockerfile` ARG sem valor). Para garantir: não passar esses ARGs/variáveis no build e no runtime. A rota `/relay` existe mas só repassa se o cliente tiver chave.
- Agente do Doop desligado sem `ANTHROPIC_API_KEY` (log de partida confirma); nenhuma conta externa foi ligada.
- Conexões abertas observadas no contêiner (`/proc/net/tcp`): o processo **Node não** tinha conexões externas; o **serviço de rede do Chromium** abriu três para IPs do Google (uma na porta 80, duas na 443), apesar de `--disable-background-networking`. A interface web também carrega Google Fonts no navegador do usuário (`index.html:30-31`), e o renderizador permite `fonts.googleapis.com`/`fonts.gstatic.com` (`server/screenshot.ts:191-192`).
- Recomendação: na oficina, rodar o contêiner numa rede Docker sem saída (`internal: true`) ou bloquear egresso no firewall; definir `SECRETS_ENCRYPTION_KEYS` (o log avisa que credenciais ficam sem criptografia sem ela).

### 8. Desligar e religar

Desligado com `docker compose -p doop-teste down` (imagens, volume `doop-teste_doop-pg` e pasta mantidos). Para religar:

```bash
cd scratchpad/canvas-eval/doop-teste
docker compose -p doop-teste up -d     # http://localhost:4410, mesma conta e chave do .env
```

Apagar tudo depois: `docker compose -p doop-teste down -v && docker image rm doop-teste:local`.

### Bloqueios e riscos

1. Sem webhook de edição/aprovação: sincronização do Flow por consulta periódica.
2. Leitura de canvases, versões e aprovação pela chave de agente só via MCP (`doop call`), não por REST simples.
3. Chromium residente (+~330 MiB) após a primeira imagem e tentativas de saída para o Google: limitar memória e bloquear egresso.
4. Login embutido exige mesmo site (cookie `SameSite=Lax`); restringir quem pode embutir pelo proxy.
5. Licença AGPL-3.0: uso interno sem modificar está ok; se modificarmos e oferecermos a terceiros pela rede, temos que publicar as mudanças.
