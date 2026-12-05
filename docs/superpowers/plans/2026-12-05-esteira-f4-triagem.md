# Esteira F4 — Triagem na entrada — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Pedido de usuário não vira desenvolvimento sem o dono. A Fábrica analisa o pedido e recomenda
aceitar, ajustar ou recusar. Bug claro e demandas do dono seguem direto.

**Architecture:**
- **Triagem:** toda demanda v2 de origem `USUARIO` nasce com `espera = 'triagem'` (em `abrirDemanda`, pela
  regra pura `triar`), e o planejamento não pega essas demandas.
- **Turno `analisar_pedido`:** um turno novo, no molde do `atender` (PR #404), roda no Sonnet e devolve uma
  classe:
  - `bug_claro`: a espera sai e o planejamento começa;
  - `pedido`: vira um item no Decidir com a análise e três ações. Aceitar limpa a espera. Ajustar troca a
    descrição e limpa a espera. Recusar encerra a demanda e manda a resposta ao relato.

**Spec:** `docs/superpowers/specs/2026-12-05-esteira-da-fabrica-design.md` (4.13, 4.14).

**Decisão do dono:** E2 (05/12).

**Base:** a F3 mergeada (mexe no Decidir também).

## Global Constraints

- `triar(origem)`:
  - `USUARIO` → `'triagem'`;
  - `FLOW`, `SESSAO`, `GLITCHTIP` → `null` (seguem direto).
  - Só vale para o motor v2. O legado não muda.
- **Saída do turno:** `{ classe: 'bug_claro'|'pedido', analise: string (≤ 800), recomendacao: 'aceitar'|'ajustar'|'recusar', textoAjustado?: string (≤ 4000), respostaAoUsuario?: string (≤ 1000) }`.
  - Recomendação `ajustar` exige `textoAjustado`; `recusar` exige `respostaAoUsuario`.
  - Saída fora disso é `saida_invalida`.
- **`bug_claro`** = comportamento quebrado contra uma regra que já existe, com erro, print ou passos que
  mostram isso, e sem mudar regra nem tela. O prompt traz essa definição e diz: na dúvida, `pedido`.
- **Textos do item no Decidir:**
  - pergunta: "Um usuário pediu isto. Seguimos?";
  - botões: "Aceitar", "Ajustar e aceitar", "Recusar";
  - a recomendada vem primeiro e marcada como no resto do Decidir.
- **Recusar** enfileira `EnvioDeAndamento { estado: 'recusado', mensagem: respostaAoUsuario (editável pelo dono), origem: 'paulo' }` no relato da demanda e chama `encerrarDemanda`.
- Demandas que já estão planejadas ou em execução quando a F4 entrar **não** voltam para a triagem.
- **Limpeza (4.14):** um script `scripts/encerrar-demandas-de-teste.ts`:
  - lista as demandas com título `Erro: Error: código ERELATO_TESTE` ou `Erro: GlitchTipSmokeTest%` paradas
    em `recebida`;
  - sem `--confirmar`, só lista; com ele, encerra.
  - O dono confere a lista antes.

## Review Focus

1. **Relato repetido do mesmo usuário** (vira "sinal" da demanda existente). Ele não abre uma triagem nova.
   Teste na Task 1.
2. **Turno de análise que falha 3 vezes.** A demanda vai ao Decidir como `pedido` sem análise, com o aviso
   "a análise falhou". Ela não fica presa. Teste na Task 3.
3. **Ajustar com texto vazio.** É recusado com uma mensagem clara. Teste na Task 4.
4. **Recusar uma demanda sem relato ligado** (origem `USUARIO` sem relato). A demanda é encerrada sem
   envio e sem quebrar. Teste na Task 4.
5. **Pedido de usuário em projeto do motor legado.** Segue o caminho de hoje. Teste na Task 1.

---

### Task 1: Espera `triagem` e a regra `triar`

**Files:** `src/modules/demandas/model.ts` (o tipo `Espera` ganha `'triagem'`; a nova `triar`), `src/modules/demandas/service.ts` (`abrirDemanda` aplica `triar` no v2), `src/modules/fabrica-operacao/planejamento.ts` (`demandasEmPlanejamento`: `NOT: { espera: 'triagem' }`), `src/modules/decidir/model.ts` (`CHAVE_DE_DEMANDA` e o `switch` de `tipoDaDemanda` com `'triagem'`).

- [ ] **Testes:**
  - `triar` pelas 4 origens;
  - integração:
    - relato do usuário abre a demanda v2 com `espera: 'triagem'`;
    - o relato repetido não muda nada;
    - GlitchTip e FLOW nascem sem espera;
    - legado sem espera;
    - `demandasEmPlanejamento` não devolve a de triagem.
- [ ] RED → GREEN → commit `feat(demandas): pedido de usuário nasce em triagem`.

### Task 2: Turno `analisar_pedido` no worker

**Files:** `fabrica/worker/planejamento.py` (`PAPEL`, `PROMPT`, `CAMPO_DO_PACOTE`), `fabrica/worker/prompts/analisar_pedido.md` (novo), `claude_falso.py`, `testes_planejamento.py`.

- [ ] **O prompt:**
  - lê o pacote `analise: { titulo, descricao, relato: { texto, anexos } | null, projeto, regrasConhecidas: itens do catálogo }`;
  - responde entre os marcadores de sempre com o JSON das Global Constraints;
  - "na dúvida, pedido";
  - português simples na `analise` e na `respostaAoUsuario`.
- [ ] **Teste:** o turno com o Claude falso devolve o JSON lido.
- [ ] Commit `feat(worker): turno analisar_pedido`.

### Task 3: Turno `analisar_pedido` no Flow

**Files:**
- migration (CHECK de `TurnoDePlanejamento.finalidade` com `analisar_pedido`; coluna `Demanda.analiseDoPedido Json?`);
- `fabrica-operacao/analise.ts` (novo, no molde de `atendimento.ts`: `pegarAnalise`, `lerAnalise` puro, `aplicarDaAnalise`);
- `planejamento.ts` (chama `pegarAnalise` em `pegarTurno`; despacho em `receberResultadoDoTurno`; `falhar`);
- `service.ts` (`TarefaParaWorker.finalidade` ganha `'analisar_pedido'`; campo `analise?` no pacote).

- [ ] **Regras:**
  - `pegarAnalise` escolhe uma demanda `USUARIO` com `espera: 'triagem'`, sem `analiseDoPedido` e sem turno
    aberto, e roteia como `criticar`, risco médio (Sonnet).
  - `aplicarDaAnalise`:
    - grava `analiseDoPedido`;
    - `bug_claro` limpa a espera, com o evento `triagem_bug_claro`;
    - `pedido` mantém a espera.
  - Na 3ª falha seguida, `analiseDoPedido = { falhou: true }` e o item vai ao Decidir sem recomendação.
- [ ] **Testes:**
  - `lerAnalise`: válida; `ajustar` sem texto é inválida; `recusar` sem resposta é inválida;
  - integração:
    - o turno é oferecido;
    - o `bug_claro` libera o planejamento;
    - o `pedido` fica no Decidir;
    - 3 falhas marcam `falhou`.
- [ ] RED → GREEN → commit `feat(fabrica): a Fábrica analisa o pedido do usuário antes de planejar`.

### Task 4: Item do Decidir e as três ações

**Files:** `src/modules/decidir/model.ts` (tipo de item `triagem`, com pergunta, fatos `analise` e `recomendacao`, e o pedido original), `cartao.ts` / `confirmacao.ts` (efeitos `aceitar_pedido`, `ajustar_pedido {texto}`, `recusar_pedido {resposta}`), `demandas/service.ts` + `transicoes.ts` (eventos `triagem_aceita {descricao?}` e `triagem_recusada`), os componentes do Decidir.

- [ ] **Efeitos:**
  - **aceitar:** limpa a espera.
  - **ajustar:** grava a descrição nova (≥ 1 caractere útil) e limpa a espera.
  - **recusar:** enfileira o `EnvioDeAndamento` `recusado`, se houver relato, e `encerrarDemanda`.
  - O texto da resposta vem pré-preenchido com `respostaAoUsuario` e é editável.
- [ ] **Testes:**
  - o cartão com a pergunta, os botões e a recomendada primeiro;
  - integração das 3 ações;
  - ajustar vazio é recusado;
  - recusar sem relato não quebra;
  - componente: a resposta é editável antes de confirmar.
- [ ] RED → GREEN → commit `feat(decidir): pedido de usuário com aceitar, ajustar e recusar`.
- [ ] **Conferir no navegador (D74):** o cartão segue o padrão dos cartões existentes do Decidir (sem tela
  nova). Mostrar ao dono por captura de tela antes do merge.

### Task 5: Limpeza, docs e entrega

- [ ] O script de limpeza, com teste de integração: sem `--confirmar` não muda nada; com ele, encerra só os
  títulos listados.
- [ ] `docs/infra/oficina.md`: um parágrafo sobre a triagem.
- [ ] Revisão independente (Opus), correções, PR e merge.
- [ ] Na oficina:
  1. Flow;
  2. kit (`git pull` + restart dos 3 workers, que declaram o turno novo);
  3. rodar o script de limpeza sem `--confirmar` e mostrar a lista ao dono antes de confirmar.
