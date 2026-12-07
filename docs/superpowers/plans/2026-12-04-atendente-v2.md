# Atendente no motor v2 — plano da fase 4

> Execução nativa (Claude), com revisão independente no fim.

**Objetivo:** quando o dono escreve na conversa de uma demanda do motor v2 no Decidir, um agente de IA responde em português simples, sabendo da demanda, da trava, das tentativas e do PR, e pode sugerir um dos botões do cartão.

**Spec:** [`docs/superpowers/specs/2026-12-03-decidir-travas-claras-design.md`](../specs/2026-12-03-decidir-travas-claras-design.md) (D8).

## Decisões deste plano

- **Turno `atender`** no mesmo caminho dos turnos do planejador (`TurnoDePlanejamento`, `pegarTurno`, `receberResultadoDoTurno`). O worker que declara `planejamento` o recebe, antes do planejador (o dono está esperando). A rota é a do crítico (Claude Sonnet, com a fila de contas da demanda quando houver). O perfil é o do crítico (as mesmas ferramentas).
- **Quando:** uma conversa aberta com `aguardaAgenteDesde` e `responderA`, de demanda `motor = 'v2'` não encerrada. Um turno por mensagem do dono (`motivo = conversa:<id>:<responderA>`). Até 3 falhas por mensagem, com recuo; na terceira, o Flow escreve na conversa que o atendente não conseguiu e encerra a espera. O atendente legado continua sem ver o v2.
- **Pacote** (`atendimento`): título, pergunta, fatos e o cartão da trava (pergunta, recomendação, fatos, texto técnico até 4000), o pedido da demanda (até 1500), as últimas 30 mensagens da conversa (autor e texto, sem anexos) e as ações válidas (`respostasDoItem`: chave e rótulo). Nenhum segredo vai no pacote.
- **Resposta:** `{ mensagem (1–4000), acaoSugerida?: chave }`. A sugestão só vale se for uma das ações do item; outra é descartada (a mensagem fica). A mensagem é mascarada (`mascararTextos`) antes de gravar, porque o agente leu o repositório. Ela vira a mensagem `AGENTE` da conversa, com o rótulo da ação como botão; o toque no botão segue o caminho da resposta rápida (cartão de fecho).
- **Worker Python:** `planejamento.py` ganha `atender` (prompt `prompts/atender.md`, pacote da tarefa em `atendimento`). Roda o Claude só para leitura numa cópia do repositório, como o planejador.
- **Tela:** na trava com cartão, o botão sugerido pelo agente chama a ação. O bloco "Decidir sem o agente" não aparece (o cartão já tem os botões).

## Tarefas

1. `decidir/atendente-v2.ts` puro: `pacoteDoAtendimento`, `lerRespostaDoAtendente`, `motivoDoAtendimento`/`lerMotivo`. Testes de unidade.
2. Flow: `pegarAtendimento` (oferta) e `aplicarDoAtendente` (resultado), falha com aviso na terceira. Integração: oferta só para v2, um turno por mensagem, resposta grava a mensagem e encerra a espera, sugestão inválida descartada, três falhas avisam.
3. Tela: botão sugerido chama a ação; sem o bloco de espera na trava com cartão. Teste de componente.
4. Worker Python: `atender` em `planejamento.py`, prompt, testes.
5. Navegador, revisão independente, PR.
