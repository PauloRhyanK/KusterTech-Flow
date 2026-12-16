---
name: flow-integracao
description: Use quando a tarefa precisar pedir trabalho ou acompanhar uma demanda no KusterTech Flow, publicar um commit de main pela fila de publicação, ou consultar capacidades reutilizáveis do ecossistema. Funciona em qualquer projeto KusterTech, em qualquer IDE; sem o Flow, siga o trabalho local.
---

# Integração com o KusterTech Flow

Só carregue esta skill para: (a) abrir ou acompanhar uma demanda, (b) publicar, (c) buscar uma capacidade. O Flow é opcional: se não responder, registre uma linha de handoff e continue o trabalho local autorizado.

## Ambiente (fora do repositório)

```sh
REPO=$(git remote get-url origin | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')   # dono/repo
ENV_ARQ="$HOME/.config/kustertech-flow/$(basename "$REPO" | tr 'A-Z' 'a-z').env"
set -a; . "$ENV_ARQ"; set +a   # no mesmo comando que usa os tokens
```

Variáveis: `FLOW_URL`, `FLOW_DEMANDAS_TOKEN` (`fd_…`), `FLOW_PUBLICACAO_TOKEN` (`fp_…`, só para publicar). O dono cria os tokens em Configurações › Demandas / Publicação; cada um aparece uma única vez. `401` = token ausente, errado ou revogado: peça ao dono, não tente outro. Nunca imprima, versione ou ponha token em texto de demanda.

## Demandas (`Authorization: Bearer $FLOW_DEMANDAS_TOKEN`)

- **Abrir**: `POST $FLOW_URL/api/demandas` com `{repositorio:"dono/repo", titulo(≤120), temTela(bool, obrigatório), descricao?(≤4000), tipo?(defeito|ideia|ajuste|funcao_nova), nivel?(planejar_comigo|aprovar_desenho|vai_sozinho), chave?, anexos?(≤3)}`. Responde `201 {id,etapa,url}`. Na dúvida, não envie `nivel`.
- **Idempotência**: use uma `chave` UUID nova por demanda e, em timeout, reenvie o mesmo corpo com a mesma `chave` (`200` devolve a demanda já aberta). A `chave` não atualiza nada: reusar com outro corpo descarta o pedido novo sem erro.
- **Acompanhar**: `GET $FLOW_URL/api/demandas/<id>` (no máximo 1 por minuto). Leia `etapa.nome`, `espera` e `encerrada`.
- **Não existe rota de atualização.** Para acrescentar contexto, abra outra demanda (outra `chave`) ou peça ao dono. Não duplique uma demanda que a Fábrica ou o Paperclip já assumiram. Entregar plano (`POST /api/demandas/<id>/plano`) só quando o dono pedir.
- Escreva o pedido como a outra pessoa leria: o que está errado ou se quer, para quem, como saber que ficou certo. Sem logs longos nem transcrições.

## Publicar (`Authorization: Bearer $FLOW_PUBLICACAO_TOKEN`)

Só o HEAD de `main` já mergeado. Nunca deploy à mão nem workflow disparado pelo GitHub.

```sh
DESCRICAO="<resumo ≤200>"
CORPO=$(jq -n --arg repositorio "$REPO" --arg descricao "$DESCRICAO" '{repositorio:$repositorio,descricao:$descricao}')
curl -sS -X POST "$FLOW_URL/api/publicacoes" -H "authorization: Bearer $FLOW_PUBLICACAO_TOKEN" \
  -H 'content-type: application/json' --data "$CORPO" -w '\nHTTP %{http_code}\n'
```

O `jq --arg` escapa aspas e barras do resumo, então ele não injeta campos. Sem `-f`, o corpo do erro aparece: `409` e `422` explicam o motivo (ex.: HEAD que não é de `main`, ou campo inválido). Leia a mensagem antes de tentar de novo.

`201` = na fila (não é publicado). Acompanhe `GET /api/publicacoes/<id>` até `publicado`, `dispensado`, `recusado`, `falhou` ou `cancelado`. Não peça publicação de demanda que a Fábrica já entregou: ela pede sozinha.

## Entrega e merge

PR normal, de branch isolada, com a evidência da verificação no corpo. Nunca `git push` em `main` nem merge que ignore checks ou regras do repositório. Se o repositório adota a fila da Fábrica, revise o próprio diff e abra o PR com o rótulo `fila-direta`: a fila mergeia sem revisor de IA. Use `fila` (a Fábrica revisa) só quando o dono pedir, ou em mudança de dinheiro, permissões ou login, migration de banco ou exclusão de dados.

## Capacidades reutilizáveis

Antes de criar um componente novo, procure por termo no Flow: **Conhecimento › Busca › Só capacidades** (precisa de login; não existe rota por token). Sem acesso, procure no próprio repositório e pergunte ao dono. Leia só a ficha relevante e siga o link de fonte/commit.

## Origem e instalação

Esta pasta (`skills/flow-integracao/`) é a fonte canônica; nenhum projeto guarda cópia. Cada projeto ou IDE aponta para ela por link simbólico, por exemplo `ln -s <caminho-do-flow>/skills/flow-integracao <projeto>/.claude/skills/flow-integracao` (para Claude Code; outras IDEs usam a pasta de skills delas).

**Pendência de decisão:** nenhuma decisão aprovada em `docs/decisoes-aprovadas.md` cobre uma skill universal por link simbólico. O número D18 citado no PR de origem não serve: lá a D18 é a Página Entregas. Até o dono aprovar e numerar a decisão, esta skill não tem respaldo em D-número.

## Limites

Uma autoridade por demanda. Zero segredos em commits, PRs, logs ou demandas. Aprendizado reutilizável só com evidência (fonte, commit, escopo).
