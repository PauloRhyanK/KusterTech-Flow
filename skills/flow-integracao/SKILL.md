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
curl -fsS -X POST "$FLOW_URL/api/publicacoes" -H "authorization: Bearer $FLOW_PUBLICACAO_TOKEN" \
  -H 'content-type: application/json' -d "{\"repositorio\":\"$REPO\",\"descricao\":\"<resumo ≤200>\"}"
```

`201` = na fila (não é publicado). Acompanhe `GET /api/publicacoes/<id>` até `publicado`, `dispensado`, `recusado`, `falhou` ou `cancelado`. Não peça publicação de demanda que a Fábrica já entregou: ela pede sozinha.

## Entrega e merge

PR normal, de branch isolada, com a evidência da verificação no corpo. Nunca `git push` em `main` nem merge que ignore checks ou regras do repositório. Se o repositório adota a fila da Fábrica, abra o PR com o rótulo `fila` e deixe a fila verificar e mergear.

## Capacidades reutilizáveis

Antes de criar um componente novo, procure por termo no Flow: **Conhecimento › Busca › Só capacidades** (precisa de login; não existe rota por token). Sem acesso, procure no próprio repositório e pergunte ao dono. Leia só a ficha relevante e siga o link de fonte/commit.

## Limites

Uma autoridade por demanda. Zero segredos em commits, PRs, logs ou demandas. Aprendizado reutilizável só com evidência (fonte, commit, escopo).
