# Fábrica 2.0 — M3: relatório do piloto no Flow

**Data:** 28/11/2026 · **Plano:** [`2026-11-28-fabrica-2-0-m3-piloto.md`](../plans/2026-11-28-fabrica-2-0-m3-piloto.md) · **Decisão P1:** piloto no Flow, legado pausado só para ele

**M3 concluído.** Demandas novas do projeto KusterTech Flow são do motor novo; CAISv2, flowia e os demais seguem no legado.

## Como está ligado

- `Projeto(KusterTech Flow).motorPadrao = 'v2'`; nenhuma demanda do Flow estava em curso no legado na troca.
- `ConfiguracaoDePublicacao(KusterTech-Flow)`: `deployAutomatico = true`, `urlDaVersao = http://web:3000/api/versao` (a imagem leva `FLOW_COMMIT`).
- Worker `fabrica-worker` habilitado na oficina (Sonnet executa, Opus revisa, prazo de 1 h).
- Planos: até o M4, escritos na sessão e aprovados pelo dono antes de registrar (`fabrica-operacao plano`).

## Demandas do piloto

| Demanda | PR | Do pedido ao ar | Etapas | Intervenção técnica do dono |
|---|---|---|---|---|
| Atualizar o guia da oficina com a Fábrica 2.0 | [#277](https://github.com/PauloRhyanK/KusterTech-Flow/pull/277) | 16 min (17:19 → 17:35) | executar 50 s · verificar 4 min · revisar 39 s | nenhuma |
| Aviso claro quando uma correção não muda nada | [#278](https://github.com/PauloRhyanK/KusterTech-Flow/pull/278) | 20 min (19:55 → 20:15) | executar 10 min (TDD + suíte inteira) · verificar 4 min · revisar 19 s | nenhuma |

Nas duas: triagem e plano registrados pelo motor, verificação em contêiner limpo e revisão cega no mesmo SHA, merge pelo Flow com a GitHub App, parte fechada quando `/api/versao` mostrou um commit que contém o merge (no #277, a versão no ar era um merge posterior que o contém; confirmado com `git merge-base --is-ancestor`).

## Critério de saída do M3

| Critério | Situação |
|---|---|
| Evidências vinculadas ao SHA | ok — verificação e revisão gravadas por SHA; merge pelo SHA |
| Confirmação da versão real | ok — `/api/versao` conferido; demanda fecha só com o commit no ar |
| Recuperação | ok — exercícios do M2c (reinício, cancelamento, resultado incerto) com o mesmo worker |
| Rollback | ok por decisão do dono (28/11): vale a prova ao vivo de 19/11 da atualização da oficina (imagem quebrada recusada, volta automática à anterior, aviso no Início), o mesmo mecanismo que publica as demandas do motor novo; ver `docs/infra/oficina.md` |
| Nenhuma regressão crítica, sem publicação duplicada | ok — a fila dispensa pedidos do Flow (`deployAutomatico`) e nunca dispara |

## Observações para os próximos marcos

- O agente rodou a suíte inteira do Flow na própria cópia (10 min). Ajustar as regras do pedido para rodar só as verificações do escopo (PRINCIPIOS.md, item 5).
- Os PRs saem no nome do dono, porque o worker usa o token do GitHub do kit. Um usuário próprio da Fábrica fica como sugestão.
- O motor novo ainda não faz desenho nem teste no navegador: demanda com tela trava pedindo o dono (M4/M5).
- Reforço sugerido na oficina, não aplicado: `kernel.yama.ptrace_scope=1`.

## Próximo

M4 — planejamento colaborativo no Flow ("Planejar comigo"), crítico, aprovação da revisão exata e conhecimento por projeto.
