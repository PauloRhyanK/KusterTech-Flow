# Fábrica 2.0 — M5: expansão, roteamento e teste no navegador

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** deixar a Fábrica 2.0 pronta para o dono testar com demandas reais de qualquer tipo: quem executa cada tarefa é escolhido por regra (e fica registrado), demanda com tela passa pelo teste no navegador, demanda pode mexer em mais de um repositório do projeto, e o desempenho por modelo e tarefa fica visível. Projetos além do Flow passam ao motor novo um por vez, por decisão do dono.

**Spec:** plano mestre §5 M5 (AC12, AC13, AC17, AC19); lacuna do M3 (QA no navegador) e do M4 (aceite). P3 continua pendente: Codex, Antigravity e a conta reserva **não** entram aqui.

## Global Constraints

- Assinatura apenas. Nenhuma troca de modelo, conta ou executor em silêncio: cada execução registra executor, conta e modelo, e a Operação mostra.
- Sem P3, o único executor é o Claude da conta `fabrica`. A estrutura aceita outros, desligados.
- Agente nunca recebe credencial do GitHub nem do Flow. O teste no navegador é do **worker** (Playwright determinístico), não do agente.
- Tela nova com desenho aprovado antes (D74): o painel de desempenho.

## M5a — Roteamento determinístico

**Files:** `src/modules/fabrica-operacao/roteamento.ts` (puro) + spec; `fabrica/roteamento.json` (matriz versionada); `service.ts` (a tarefa leva `executor`, `conta`, `modelo`); schema `ExecucaoOperacional.executor/conta/modelo`, `TurnoDePlanejamento.conta`; worker usa o modelo da tarefa (só se estiver na lista permitida da config) e registra o que usou; Operação mostra.

- [ ] Matriz: papel × tipo da etapa × risco da triagem → executor e modelo (ex.: implementação de risco alto → Opus; leitura → Sonnet; revisão → Opus; planejador Opus; crítico Sonnet). Regra pura, testada; empate resolvido pela ordem da matriz.
- [ ] Disponibilidade: executor com cota esgotada (último `limite_de_uso` com `retornoEm` no futuro) fica indisponível até lá; sem alternativa autorizada, a tarefa **espera** (já é o comportamento) e a Operação mostra "cota volta às HH:MM".
- [ ] Alternativa autorizada (outra conta ou executor) é um campo da matriz, desligado; só liga com P3 e com o dono.
- [ ] Worker recusa modelo fora da lista dele (erro de configuração, nunca troca sozinho).

## M5b — Teste no navegador (fecha a etapa "Testada")

**Files:** `fabrica/worker/qa.py` (+ testes); `fabrica/worker/qa_navegador.mjs` (Playwright, instalado em `~/fabrica-2/qa`); plano ganha `qa: [{ rota, conferir }]` (validado: obrigatório com tela); Flow: tarefa de QA (`finalidade: 'testar'`) depois dos merges e da versão no ar; capturas viram arquivos CAPTURA da demanda; evento `teste` (passou/falhou com resumo) pelo contrato que já existe.

- [ ] Só em repositório que se publica sozinho (hoje, o Flow): o teste roda **no site no ar**, depois que a versão conferida é a do merge. Em outro repositório, a demanda com tela continua travando em "Testada" com o motivo (até ter ambiente de teste próprio, fora deste M5).
- [ ] O worker entra com um usuário só de leitura do Flow, criado para o QA, com a senha num arquivo 0600 do worker (o agente nunca vê). Para cada rota do plano: abre em computador e celular, espera carregar, falha em erro HTTP, erro no console ou texto "Algo deu errado", e tira as capturas.
- [ ] Falha volta para "desenvolvida" pela regra que já existe (2 falhas → espera do dono).

## M5c — Mais de um repositório

**Files:** `plano.ts` (etapas em repositórios do projeto), `service.ts` (`registrarPlanoAprovado`/`proporRevisaoNa`), `demandas-v2.ts` + `sincronizacao.ts` (uma parte por repositório, `partes_planejadas`), testes.

- [ ] Cada repositório do plano vira uma parte da demanda (contrato 2 já tem partes); cada parte chega ao ar do seu jeito (versão ou fila); a demanda fica no ar quando todas chegam (regra da seção 4, já existente).
- [ ] O planejador recebe os repositórios do projeto no pacote e pode distribuir as etapas entre eles.

## M5d — Painel de desempenho por modelo e tarefa (AC19)

**Files:** desenho `docs/superpowers/specs/2026-11-29-fabrica-desempenho-desenho.html` (aprovar antes); `src/modules/fabrica-operacao/desempenho.ts` (puro) + `queries`; aba "Desempenho" na Fábrica; worker manda uso (tokens) e duração no resultado.

- [ ] Por modelo × tipo de tarefa (implementação, revisão, verificação, planejamento, crítica, desenho, QA), nos últimos 7 e 30 dias: quantas, % que passou de primeira, correções por etapa, falhas técnicas, tempo mediano, tokens.
- [ ] Fila: tempo mediano de espera por tarefa e ocupação do worker. É a medida que decide se vale um segundo worker (M5e).

## M5e — Segundo worker (só se a medição justificar)

- [ ] Com a espera mediana acima de 15 min por 3 dias, propor ao dono um segundo worker (`oficina-2`, mesma máquina ou outra). A Fábrica já aceita vários (reserva por geração, admissão serializada); o trabalho é instalar e dar o token. Sem medição que justifique, não instala.

## Passar outros projetos ao motor novo (por decisão do dono, um por vez)

- [ ] Por projeto: `motorPadrao = 'v2'`, configuração de publicação conferida (fila ou versão), o legado pausado só para ele. Demandas abertas no legado terminam no legado. Retorno: voltar `motorPadrao`.

## Aceite

| Critério | Como |
|---|---|
| AC12 | Cota esgotada: a tarefa espera o horário de volta, a Operação mostra, nada troca de conta |
| AC13 | Cada execução mostra executor, conta e modelo; a regra escolhe Opus para implementação de risco alto |
| AC17 | Demanda com etapas em dois repositórios do mesmo projeto chega ao ar nos dois |
| AC19 | Painel mostra os números por modelo e tarefa com as demandas do piloto |
| QA | Demanda com tela no Flow passa por "Testada" com capturas de computador e celular |

## Ordem

M5a → M5b (o dono testa demandas com tela) → M5d (desenho antes) → M5c → M5e (medição). Cada PR com revisão independente e verificação local completa.

## Revisões independentes (30/11)

| Parte | Achado | Decisão |
|---|---|---|
| M5a | Revisão esperando a cota segurava as outras tarefas vencidas | corrigido: pula para a próxima vencida |
| M5a | Worker só aceitava nomes de modelo da própria config | corrigido: aceita os nomes curtos que o Flow manda |
| M5b | Retomar a demanda não refazia o teste; 3 falhas técnicas valiam para sempre | corrigido: as tentativas contam desde a última retomada ou destrava |
| M5b | Erro de configuração gastava as 3 tentativas em segundos; worker testava repositório que não conhece | corrigido: espera 15 min; o worker declara os repositórios que testa |
| M5b | O papel LEITOR podia pedir busca à IA (gasta cota) | corrigido: a busca exige `projetos.gerenciar` |
| M5b | Docker permissivo para site novo (root, `--ipc host`, pasta inteira gravável) | corrigido: sem root, `--shm-size`, só a saída gravável; rede do host mantida porque o site responde só em 127.0.0.1 |
| M5b | Erro de recurso no console e "Sem permissão" reprovavam o produto | corrigido: recurso ignorado; tela fora do alcance do leitor é erro de configuração |
| M5d | Espera usava a última alteração da dependência (saía 0) | corrigido: da última execução encerrada da dependência |
| M5d | Nota contradizia a conta; pausas por cota contavam contra o modelo | corrigido: nota fiel; limite de uso, cancelada e incerto ficam fora |
| M5d | Barras por dia em janelas de 24 h com rótulo de dia | corrigido: dias do calendário em Brasília |
| M5d | Tarefas ainda esperando não entravam na espera | corrigido: etapas prontas sem execução contam até agora |
| M5d | Tokens com leitura de cache inflavam; turno com falha perdia os tokens | corrigido |

| M5c | Partes só eram declaradas em "planejada"; replanejar que mudava os repositórios não atualizava | corrigido: a lista acompanha o plano atual até a entrega (chave por conjunto de partes); parte sem código que saiu do plano é retirada |
| M5c | Etapa de leitura ou desenho em outro repositório virava parte | corrigido: só etapa de código cria parte |
| M5c | Código só em outro repositório deixava a parte de entrada vazia | corrigido: o plano precisa de código no repositório da demanda |
| M5c | Teste no navegador olhava só a parte de entrada; parte sem responsável só a de entrada | corrigido: o teste usa a parte que chega por versão; o aviso olha todas as partes feitas sem pedido |
| M5c | Parte descartada sumia da foto (o problema da demanda não a via); chave da parte podia terminar em hífen | corrigido |
| M5c (2ª revisão) | Replanejar antes de "desenvolvida" apagava a parte com código já mergeado | corrigido: parte de repositório com etapa mergeada em qualquer versão nunca sai (fica em curso, visível ao dono; fechar sozinha fica para depois) |
