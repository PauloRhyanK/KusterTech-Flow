# A caixa do agente (aparelhos fora da oficina). Construída a partir da pasta `fabrica/`:
#   docker build -t fabrica-agente -f fabrica/aparelho/Dockerfile fabrica
# Traz o mesmo auxiliar da oficina (`fabrica_agente.py`) e os executores em /opt, todos do root. O agente roda
# como `fabrica-<vaga>`, sem sudo, sem Docker e sem nada do aparelho além do volume da execução e do login.
FROM node:22-bookworm-slim AS node

FROM python:3.13-bookworm
ARG TARGETARCH
ARG CLAUDE_VERSAO=stable
ARG CODEX_VERSAO=0.172.0

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && ln -s ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack \
 && corepack enable \
 && ln -sf /usr/local/bin/python3 /usr/bin/python3

COPY aparelho/instalar-executores.sh /tmp/instalar-executores.sh
RUN CLAUDE_VERSAO="$CLAUDE_VERSAO" CODEX_VERSAO="$CODEX_VERSAO" ARQUITETURA="$TARGETARCH" \
    bash /tmp/instalar-executores.sh && rm /tmp/instalar-executores.sh

# um usuário por vaga do aparelho (o limite de processos é por usuário); a casa é o ponto de montagem do login
RUN for n in 1 2 3 4 5 6 7 8 9 10 11 12; do \
      useradd --uid $((1000 + n)) --no-create-home --home-dir /home/fabrica-$n --shell /usr/sbin/nologin fabrica-$n \
      && install -d -o fabrica-$n -g fabrica-$n -m 700 /home/fabrica-$n /srv/fabrica-agente-fabrica-$n; \
    done

COPY --chown=root:root --chmod=755 worker/fabrica_agente.py /usr/local/sbin/fabrica-agente
# servidor MCP do Estúdio (sessão ao vivo): o Claude o abre por stdio e ele só fala com o socket montado
COPY --chown=root:root --chmod=755 worker/mcp_estudio.py /usr/local/sbin/mcp-estudio
USER fabrica-1
WORKDIR /
