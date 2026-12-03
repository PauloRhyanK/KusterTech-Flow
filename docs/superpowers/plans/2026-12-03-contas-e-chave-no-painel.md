# Contas e chave de API no painel — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O dono coloca, troca e apaga a chave de API da Anthropic e edita as contas da Fábrica pela aba Cotas, sem
SSH; a chave mora cifrada no banco e chega ao Claude só pelo pipe do auxiliar.

**Architecture:**
- **Banco e serviço:** quatro campos novos em `ContaDeExecucao` guardam a chave cifrada (`src/lib/segredos.ts`). As
  regras puras de edição ficam num `model` novo e o serviço grava com `exigirPermissao`.
- **Roteamento:** passa a exigir chave na conta `api` e o modelo escolhido nas contas de assinatura.
- **Worker:** as respostas da API do worker levam `chaveApi` só nas tarefas e turnos da conta `api`. O worker repassa
  a chave ao auxiliar pela primeira linha de um pipe na entrada padrão.
- **Auxiliar:** reconhece os usuários de chave por `/etc/fabrica/contas-api` e deixa de ler `/etc/fabrica/chaves`.

**Tech Stack:** Next.js (App Router, Server Actions), Prisma + PostgreSQL, Vitest (`unit`, `componentes`, integração),
Python 3 stdlib no worker e no auxiliar.

**Spec:** `docs/superpowers/specs/2026-12-03-contas-e-chave-no-painel-design.md` (desenho aprovado:
`docs/superpowers/specs/2026-12-03-contas-e-chave-no-painel-desenho.html`). Base: spec e código da fila de contas
(`2026-12-01-fila-de-contas-e-chave-de-api-design.md`, PR #390).

## Global Constraints

- Repositório público: nenhum segredo, nenhuma chave de exemplo que pareça real (use `sk-ant-teste-` seguido de 24 `a`
  nos testes).
- A chave aberta nunca aparece em: retorno de função usada por tela, `EventoOperacional`, log, mensagem de erro,
  argumento de processo, variável de ambiente do `sudo` ou arquivo (inclusive temporário).
- Formato da chave (TS e Python iguais): `^sk-ant-[A-Za-z0-9_-]{20,}$`, depois de tirar os espaços das pontas.
- Contexto da cifra: `conta-de-execucao:<chave da conta>` (ex.: `conta-de-execucao:fabrica-api`).
- Permissão de toda escrita: `configuracoes.gerenciar`. Server Actions: sessão nula → `redirect('/entrar')`.
- Rótulo da conta: 1 a 40 caracteres depois de `trim`.
- Lista de usuários de chave no auxiliar: `/etc/fabrica/contas-api`, `root:root`, `0644`, um usuário por linha.
- Cores só pelos tokens (`src/lib/ui/tokens.ts`, `globals.css`); nenhum hex nem classe de cor literal.
- Migration nova com timestamp depois de `20261206010000_conta_fabrica_api`.
- Antes de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`; no worker,
  `cd fabrica/worker && python3 -m unittest discover`.
- Nunca `git add -A`.

## Review Focus

1. Chave colada com espaço ou quebra de linha no fim (copiar e colar): é aceita sem os espaços, nunca gravada com
   eles. Teste na Tarefa 1.
2. Um `FLOW_CHAVE_DOS_SEGREDOS` trocado ou ausente na hora de mandar a tarefa ao worker: a conta `api` não roda e a
   tarefa espera, sem erro 500 e sem vazar nada. Teste na Tarefa 4.
3. A mensagem de erro do Claude ecoa a chave (ex.: "invalid x-api-key sk-ant-…"): ela chega ao Flow mascarada. Teste na
   Tarefa 5.
4. Dois cliques em "Mover" ou duas abas editando a mesma conta: a ordem nunca fica com duas contas na mesma posição.
   Teste na Tarefa 2.
5. Apagar a chave com uma execução em andamento na conta `api`: a execução atual termina e a próxima tarefa não sai na
   chave. Teste na Tarefa 3 (conta desligada não é livre) e na Tarefa 2 (apagar desliga).

---

### Task 1: Campos da chave e regras puras de edição

**Files:**
- Modify: `prisma/schema.prisma` (model `ContaDeExecucao`)
- Create: `prisma/migrations/20261207000000_chave_da_api_no_banco/migration.sql`
- Create: `src/modules/fabrica-operacao/edicao-da-conta.ts`
- Test: `src/modules/fabrica-operacao/edicao-da-conta.spec.ts`

**Interfaces:**
- Produces:
  - `normalizarChaveDaApi(bruta: string): string | null`: a chave sem espaços nas pontas, ou `null` se não casar com
    o formato.
  - `finalDaChave(chave: string): string`: os 4 últimos caracteres.
  - `contextoDaChave(conta: string): string`: devolve `` `conta-de-execucao:${conta}` ``.
  - `validarEdicao(executor: string, entrada: { rotulo: string; modelos: string[]; modeloPadrao: string }):
    { ok: true; valor: { rotulo: string; modelos: string[]; modeloPadrao: string } } | { ok: false; erro: string }`.
  - `modelosDoExecutor(executor: string): string[]`: as chaves de `MODELOS` (`contas.ts`) daquele executor, na ordem
    do catálogo.
  - Campos no Prisma: `chaveApiCifrada String?`, `chaveApiFinal String?`, `chaveApiTrocadaEm DateTime?`,
    `chaveApiTrocadaPorId String?`.

- [ ] **Step 1: Write the failing tests** (`edicao-da-conta.spec.ts`)
  - `normalizarChaveDaApi('  sk-ant-teste-' + 'a'.repeat(24) + '\n')` → a chave sem espaços.
  - `normalizarChaveDaApi('sk-ant-curta')` → `null`.
  - `normalizarChaveDaApi('sk-proj-' + 'a'.repeat(24))` → `null`.
  - Uma chave com espaço no meio → `null`.
  - `finalDaChave('sk-ant-teste-aaaa4f2a')` → `'4f2a'`.
  - `contextoDaChave('fabrica-api')` → `'conta-de-execucao:fabrica-api'`.
  - `validarEdicao('claude', { rotulo: ' Claude reserva ', modelos: ['opus', 'sonnet'], modeloPadrao: 'sonnet' })` →
    ok, com rótulo `'Claude reserva'`.
  - Rótulo vazio ou com 41 caracteres → erro `'O nome precisa ter de 1 a 40 caracteres.'`.
  - `modelos: []` → erro `'Escolha pelo menos um modelo.'`.
  - Um modelo de outro executor (`'gpt-6.2-sol'` em `claude`) → erro `'Modelo fora do catálogo deste executor.'`.
  - Um modelo repetido → erro `'Modelo repetido.'`.
  - `modeloPadrao` fora de `modelos` → erro `'O modelo padrão precisa estar entre os liberados.'`.
  - `modelosDoExecutor('claude')` → `['opus', 'sonnet', 'haiku']`.

- [ ] **Step 2:** Run `pnpm vitest run --project unit src/modules/fabrica-operacao/edicao-da-conta.spec.ts`. Expected:
  FAIL (módulo inexistente).
- [ ] **Step 3: Implement** `edicao-da-conta.ts`. `modelosDoExecutor` precisa saber o executor de cada modelo em
  `MODELOS`: acrescente o campo `executor` em cada entrada de `MODELOS` em `contas.ts` e exporte o mapa. Não mude os
  rótulos nem as notas.
- [ ] **Step 4: Schema e migration.** A migration só faz `ALTER TABLE "ContaDeExecucao" ADD COLUMN` dos quatro
  campos, todos anuláveis. Gere-a com `pnpm prisma migrate dev --create-only` num banco de teste e renomeie a pasta
  para o nome acima.
- [ ] **Step 5:** Run the test again, then `pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add prisma/schema.prisma prisma/migrations/20261207000000_chave_da_api_no_banco src/modules/fabrica-operacao/edicao-da-conta.ts src/modules/fabrica-operacao/edicao-da-conta.spec.ts src/modules/fabrica-operacao/contas.ts
  git commit -m "feat(fabrica): campos da chave de API e regras de edição da conta"
  ```

### Task 2: Serviço da chave e da edição de contas

**Files:**
- Modify: `src/modules/fabrica-operacao/service.ts` (perto de `alternarConta`, linha ~486)
- Test: `tests/integration/fabrica-operacao-chave-e-edicao.spec.ts`

**Interfaces:**
- Consumes: Task 1, `cifrarSegredo`, `chaveDosSegredos` e `MENSAGEM_SEM_CHAVE` de `src/lib/segredos.ts`.
- Produces (todas `exigirPermissao(sujeito, 'configuracoes.gerenciar')`; erros de regra como `ErroDeDominio`):
  - `salvarChaveDaApi(sujeito: Sujeito, conta: string, bruta: string): Promise<{ rotulo: string; final: string }>`
  - `apagarChaveDaApi(sujeito: Sujeito, conta: string): Promise<{ rotulo: string }>`
  - `editarConta(sujeito: Sujeito, conta: string, entrada: { rotulo: string; modelos: string[]; modeloPadrao: string }):
    Promise<{ rotulo: string }>`
  - `moverConta(sujeito: Sujeito, conta: string, direcao: 'acima' | 'abaixo'): Promise<void>`
  - `alternarConta` passa a recusar `ligada=true` em conta `tipo='api'` sem `chaveApiCifrada`, com
    `'Salve a chave antes de ligar.'`.
  - Eventos: `EventoOperacional` com `entidade='conta'`, `entidadeId=<chave da conta>`, `origem='painel'`, tipos
    `chave_api_salva` (dados `{ por, final }`), `chave_api_apagada` (`{ por }`), `conta_editada`
    (`{ por, rotulo, modelos, modeloPadrao }`) e `conta_movida` (`{ por, direcao }`). `idExterno` é um UUID novo.

- [ ] **Step 1: Write the failing integration tests**
  - Sem permissão, as quatro funções recusam e o banco não muda.
  - `salvarChaveDaApi` em conta `assinatura` → `'Só a conta de API guarda chave.'`.
  - Chave fora do formato → `'Chave da Anthropic inválida.'`.
  - Depois de salvar:
    - `chaveApiCifrada` não contém o texto aberto;
    - `decifrarSegredo(cifrada, 'conta-de-execucao:fabrica-api', chave)` devolve a chave;
    - com o contexto `'conta-de-execucao:fabrica'`, lança erro;
    - `chaveApiFinal` tem os 4 últimos caracteres;
    - `chaveApiTrocadaPorId` é o usuário.
  - Sem `FLOW_CHAVE_DOS_SEGREDOS` (apague a variável no teste e restaure depois), recusa com `MENSAGEM_SEM_CHAVE`.
  - `apagarChaveDaApi` limpa os quatro campos e deixa `ligada=false`, mesmo se estava ligada.
  - `alternarConta(…, 'fabrica-api', true)` sem chave recusa; com chave, liga.
  - `editarConta` grava os campos válidos e recusa com a mensagem da Tarefa 1.
  - `moverConta`:
    - troca a `ordem` com a vizinha;
    - na ponta não muda nada;
    - duas chamadas em paralelo (`Promise.all`) deixam as ordens sem repetição.
  - Os eventos existem, e nenhum `dados` serializado contém a chave aberta (`JSON.stringify(dados).includes(chave)`
    falso).
- [ ] **Step 2:** Run with `pnpm vitest run --config vitest.integration.config.ts tests/integration/fabrica-operacao-chave-e-edicao.spec.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `moverConta` roda numa transação `Serializable` (ou com `SELECT … FOR UPDATE` nas duas linhas) para não deixar
    ordem repetida.
  - Nenhuma mensagem de erro inclui a entrada.
  - `salvarChaveDaApi` também grava `atualizadaPorId`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add src/modules/fabrica-operacao/service.ts tests/integration/fabrica-operacao-chave-e-edicao.spec.ts
  git commit -m "feat(fabrica): salvar, apagar chave de API e editar contas pelo serviço"
  ```

### Task 3: Roteamento exige chave e o modelo escolhido

**Files:**
- Modify: `src/modules/fabrica-operacao/roteamento.ts` (`ContaLigada`, `decidirPelaFila`)
- Modify: `src/modules/fabrica-operacao/contas-do-banco.ts` (preenche o campo novo)
- Modify: `src/modules/fabrica-operacao/queries-da-fila.ts` (situação "sem chave" no cartão Contas da demanda)
- Test: `src/modules/fabrica-operacao/roteamento.spec.ts`, mais o teste de `queries-da-fila` que já existe

**Interfaces:**
- Produces: `ContaLigada.temChave?: boolean` (só faz sentido em `tipo='api'`; `contas-do-banco` preenche com
  `chaveApiCifrada !== null`).

- [ ] **Step 1: Write the failing tests** em `roteamento.spec.ts`, no bloco de `decidirPelaFila`:
  - Fila `['fabrica-reserva', 'fabrica-api']`, reserva sem cota, `fabrica-api` com `temChave: false` → espera, motivo
    `'sem_cota'` (o da primeira).
  - A mesma fila com `temChave: true` → escolhe `fabrica-api`, com troca `sem_cota`.
  - Fila `['fabrica-reserva', 'fabrica']`, modelo escolhido `claude:opus` e reserva com `modelos: ['sonnet']` → escolhe
    `fabrica`, com troca motivo `'desligada'`.
  - `tarefa='verificar'` continua ignorando tudo isso.
  - O teste de "fila vazia igual a hoje" continua passando sem mudança.
- [ ] **Step 2:** Run `pnpm vitest run --project unit src/modules/fabrica-operacao/roteamento.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - No cálculo de `motivo` de `decidirPelaFila`, `'desligada'` passa a valer também para:
    - `conta.tipo === 'api' && conta.temChave !== true`;
    - `conta.tipo === 'assinatura' && !conta.modelos.includes(modeloEscolhido.modelo)`.
  - Em `queries-da-fila`, quando a primeira conta da fila é `api` sem chave, a situação de espera mostra o texto
    `'Chave de API sem chave configurada'`.
- [ ] **Step 4:** Run the unit tests and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add src/modules/fabrica-operacao/roteamento.ts src/modules/fabrica-operacao/roteamento.spec.ts src/modules/fabrica-operacao/contas-do-banco.ts src/modules/fabrica-operacao/queries-da-fila.ts <teste de queries-da-fila>
  git commit -m "feat(fabrica): fila pula conta de API sem chave e conta sem o modelo escolhido"
  ```

### Task 4: A chave vai ao worker só na tarefa da conta de API

**Files:**
- Create: `src/modules/fabrica-operacao/chave-para-o-worker.ts`
- Modify: os pontos que montam a resposta do worker com `orcamentoUsd`:
  - `src/modules/fabrica-operacao/service.ts` (~1286 e ~1535);
  - `src/modules/fabrica-operacao/planejamento.ts` (~646);
  - `src/modules/estudio/turno.ts` (~1354 e ~1447);
  - `src/modules/estudio/turno-plano-mestre.ts` (~529 e ~613).
- Test: `tests/integration/fabrica-operacao-chave-para-o-worker.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`contextoDaChave`), `decifrarSegredo`, `chaveDosSegredos`.
- Produces: `chaveParaOWorker(conta: string): Promise<string | null>`.
  - Lê a linha da conta.
  - Devolve a chave aberta só se `tipo === 'api'`, `ligada` e `chaveApiCifrada !== null`.
  - Se a decifragem falhar ou faltar `FLOW_CHAVE_DOS_SEGREDOS`, devolve `null` e registra um `EventoOperacional`
    `chave_api_ilegivel` (`entidade='conta'`, sem a chave).
- Regra para quem monta a resposta:
  - sem conta `api`: nada muda e o campo `chaveApi` nem aparece;
  - com conta `api` e chave: entra `chaveApi`;
  - com conta `api` e `chaveParaOWorker` devolvendo `null`: **a tarefa não é entregue**. Ela volta para a fila do
    mesmo jeito que volta quando não há conta livre (use o mesmo caminho de "espera" que cada ponto já tem).

- [ ] **Step 1: Write the failing integration tests**
  - Uma demanda com fila `['fabrica-api']`, teto 10 e a chave salva pela Tarefa 2: o pedido de tarefa do worker (pela
    função de serviço que a rota usa) devolve `chaveApi` igual à chave salva e `orcamentoUsd` 10.
  - Uma demanda sem fila: a resposta não tem a propriedade `chaveApi`.
  - Com a chave cifrada corrompida (escreva `'x'` em `chaveApiCifrada` direto no banco): nenhuma tarefa é entregue, e
    existe o evento `chave_api_ilegivel`.
  - O mesmo para um turno do Estúdio com a fila `['fabrica-api']` (`turno.ts`).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement** `chave-para-o-worker.ts` and call it in each point, right where `orcamentoUsd` is set.
- [ ] **Step 4:** Run the tests and the integration tests of the fila
  (`tests/integration/fabrica-operacao-fila-*.spec.ts`, `estudio-fila-de-contas.spec.ts`). Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add src/modules/fabrica-operacao/chave-para-o-worker.ts src/modules/fabrica-operacao/service.ts src/modules/fabrica-operacao/planejamento.ts src/modules/estudio/turno.ts src/modules/estudio/turno-plano-mestre.ts tests/integration/fabrica-operacao-chave-para-o-worker.spec.ts
  git commit -m "feat(fabrica): a chave de API vai ao worker só na tarefa da conta de API"
  ```

### Task 5: Worker repassa a chave por pipe e a mascara

**Files:**
- Modify: `fabrica/worker/worker.py` (onde lê `orcamentoUsd` ~202, o reset ~213 e ~423, `_rodar_agente` ~576, e
  onde recebe o pacote do `entregar`)
- Modify: `fabrica/worker/adaptador_claude.py` (`rodar` / `_rodar`, ~195)
- Modify: todo ponto do worker que lê `orcamentoUsd` de um turno (planejamento e Estúdio; `grep -n orcamentoUsd
  fabrica/worker/*.py`). Cada um passa a ler `chaveApi` junto, com o mesmo ciclo de vida.
- Test: `fabrica/worker/testes_worker.py`, `fabrica/worker/testes_adaptador_claude.py` (os arquivos que já testam
  esses pontos)

**Interfaces:**
- Consumes: o campo `chaveApi` da Tarefa 4.
- Produces:
  - `adaptador_claude.rodar(..., segredo: str | None = None)`. Com `segredo`, a entrada padrão do processo é a ponta
    de leitura de um `os.pipe()`. Uma thread escreve `segredo + "\n"` e depois a `entrada` (se houver) e fecha a ponta
    de escrita. Sem `segredo`, o comportamento atual não muda.
  - `worker.mascarar(texto: str, segredo: str | None) -> str`: troca o valor por `[chave]`.

- [ ] **Step 1: Write the failing tests**
  - `rodar` com `segredo` num comando falso (`python3 -c` que lê a primeira linha da entrada e imprime o tamanho dela)
    → o processo recebeu a chave. `comando` e `ambiente` passados ao `Popen` não contêm a chave (use um `Popen`
    espião). Nenhum `tempfile` foi criado com ela (use um espião em `tempfile.TemporaryFile`, cujo conteúdo escrito
    não contém a chave).
  - `segredo` com `entrada` grande (1 MB): o processo recebe as duas partes, sem travar (prazo de 10 s).
  - Uma tarefa com `chaveApi` cujo agente devolve saída e erro contendo a chave → o resultado enviado ao Flow (resumo,
    motivo, log) só tem `[chave]`.
  - O pacote do `entregar` contendo a chave → a execução vira `falha_tecnica` com motivo
    `'pacote com a chave de API'`, e nada é commitado.
  - Depois da tarefa e no conserto, `self._chave` volta a `None`, como `_orcamento`.
  - Conta `api` sem `chaveApi` na tarefa → `falha_tecnica` com motivo `'tarefa da chave de API sem a chave'`, sem rodar
    o agente.
- [ ] **Step 2:** Run `cd fabrica/worker && python3 -m unittest testes_worker testes_adaptador_claude`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - A chave fica em `self._chave` ao lado de `self._orcamento`, com o mesmo ciclo de vida.
  - `_rodar_agente` passa `segredo=self._chave` ao `self.rodar`.
  - Mascare antes de qualquer `log` ou envio.
- [ ] **Step 4:** Run the whole suite: `python3 -m unittest discover`. Expected: OK.
- [ ] **Step 5: Commit**
  ```bash
  git add fabrica/worker/worker.py fabrica/worker/adaptador_claude.py fabrica/worker/testes_worker.py fabrica/worker/testes_adaptador_claude.py
  git commit -m "feat(worker): chave de API por pipe, mascarada e barrada no pacote"
  ```

### Task 6: Auxiliar reconhece usuários de chave pela lista e lê a chave da entrada

**Files:**
- Modify: `fabrica/worker/fabrica_agente.py` (sai `CHAVES`, `chave_de_api`, `_ler_a_chave`, `MAX_ARQUIVO_DA_CHAVE`;
  mudam `conferir`, `_tem_chave_de_api`, `entregar`, `rodar` e a docstring do topo)
- Modify: `fabrica/worker/README.md` (a seção da conta `api`)
- Test: `fabrica/worker/testes_fabrica_agente.py`

**Interfaces:**
- Produces:
  - `CONTAS_API = "/etc/fabrica/contas-api"`.
  - `conta_de_api() -> bool`: o usuário atual está na lista. O arquivo é aberto com `O_NOFOLLOW`, e o `fstat` confere
    arquivo comum, `st_nlink == 1`, dono 0, grupo 0 e modo `0644`. Sem arquivo → `False`. Inseguro →
    `Recusado("lista de contas de API insegura")`.
  - `ler_chave_da_entrada() -> str`: lê de `fd 0`, byte a byte, até `\n`, no máximo 300 bytes, e confere o formato
    das Global Constraints. Fora disso → `Recusado("chave de API inválida")`, sem o valor na mensagem.
  - `conferir('claude')` para usuário da lista → `"api": True`; para os outros → `"api": False`.
  - `rodar` com usuário da lista e executor `claude`: a chave vem de `ler_chave_da_entrada()` e o resto da entrada
    segue para o processo. Usuário da lista com outro executor → `Recusado`. Usuário fora da lista → o caminho de
    assinatura de hoje, sem ler a entrada.
  - `entregar` para usuário da lista: recusa o pacote se ele casar com `rb"sk-ant-[A-Za-z0-9_-]{20,}"`.

- [ ] **Step 1: Write the failing tests** (no padrão dos testes do auxiliar de hoje, com o caminho da lista apontado
  para um arquivo temporário pelo atributo do módulo)
  - Lista com o usuário atual, `0644`, de dono root (simule com o espião de `fstat` que os testes já usam) →
    `conta_de_api()` verdadeiro.
  - Atalho, modo `0664`, dono não-root ou dois nomes (hard link) → `Recusado`.
  - Sem arquivo → falso.
  - `ler_chave_da_entrada` com `"sk-ant-teste-" + "a"*24 + "\nresto"` → a chave, e `"resto"` continua legível na
    entrada.
  - Sem `\n` em 300 bytes ou formato errado → `Recusado`, e a mensagem não contém a entrada.
  - `rodar` de usuário da lista → o `env` do `Popen` tem `ANTHROPIC_API_KEY` com a chave, e `argv` não tem.
  - Usuário fora da lista com chave na entrada → a chave é ignorada e ele segue o caminho de assinatura.
  - `entregar` de usuário da lista com `sk-ant-…` num arquivo → `Recusado("pacote com a chave de API")`.
  - Não sobra nenhum teste nem código que leia `/etc/fabrica/chaves`.
- [ ] **Step 2:** Run `python3 -m unittest testes_fabrica_agente`. Expected: FAIL.
- [ ] **Step 3: Implement.** Mantenha o `_repassar` (mascarar a saída) do jeito que está.
- [ ] **Step 4: README.** Troque a seção que manda criar `/etc/fabrica/chaves/fabrica-api.env` pela preparação da
  Tarefa 9 e por "a chave é colada na aba Cotas do Flow".
- [ ] **Step 5:** Run `python3 -m unittest discover`. Expected: OK.
- [ ] **Step 6: Commit**
  ```bash
  git add fabrica/worker/fabrica_agente.py fabrica/worker/testes_fabrica_agente.py fabrica/worker/README.md
  git commit -m "feat(auxiliar): usuários de chave por /etc/fabrica/contas-api e chave pela entrada"
  ```

### Task 7: Dados da aba Cotas para a conta de API

**Files:**
- Modify: `src/modules/fabrica-operacao/cotas.ts` (`CartaoDeCota`, `ContaCadastrada`, `resumoDasCotas`)
- Modify: `src/modules/fabrica-operacao/queries-das-cotas.ts`
- Test: `src/modules/fabrica-operacao/cotas.spec.ts`

**Interfaces:**
- Produces:
  - Em `CartaoDeCota`:
    - `tipo: 'assinatura' | 'api'`;
    - `estado` ganha `'sem_chave'` (conta `api` sem chave, ligada ou não);
    - `chave: { final: string; trocadaEm: Date; trocadaPor: string | null } | null`, só em `api`;
    - `gasto7dUsd: number | null`: a soma de `custoUsd` de `ExecucaoOperacional` e `TurnoDePlanejamento` na conta nos
      últimos 7 dias; `null` em assinatura.
  - Em `ContaCadastrada`: `tipo`, `modelos`, `modeloPadrao` e os dados da chave.
  - Em `Cotas`: `catalogo: Record<string, { valor: string; rotulo: string }[]>` (os modelos por executor, para a folha)
    e o total de contas, para "2ª de 6".

- [ ] **Step 1: Write the failing tests** em `cotas.spec.ts`:
  - Conta `api` sem chave → `estado: 'sem_chave'` mesmo se `ligada`.
  - Conta `api` com chave e livre → `'livre'`, com `chave.final`.
  - `gasto7dUsd` soma só os custos dentro dos 7 dias.
  - As contas de assinatura continuam com os mesmos estados de hoje.
- [ ] **Step 2:** Run `pnpm vitest run --project unit src/modules/fabrica-operacao/cotas.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** A soma do gasto vai em `queries-das-cotas.ts` (uma consulta por tabela, agrupada por
  `conta`). O nome de quem trocou vem do usuário de `chaveApiTrocadaPorId`.
- [ ] **Step 4:** Run `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add src/modules/fabrica-operacao/cotas.ts src/modules/fabrica-operacao/cotas.spec.ts src/modules/fabrica-operacao/queries-das-cotas.ts
  git commit -m "feat(fabrica): aba Cotas sabe da chave de API e do gasto em US$"
  ```

### Task 8: Telas — cartão da conta de API e folha "Editar conta"

**Files:**
- Modify: `src/app/(app)/fabrica/cotas/painel-de-cotas.tsx`
- Modify: `src/app/(app)/fabrica/cotas/chave-da-conta.tsx` (travada em `sem_chave`)
- Modify: `src/app/(app)/fabrica/cotas/actions.ts`
- Create: `src/app/(app)/fabrica/cotas/folha-da-conta.tsx`
- Create: `src/app/(app)/fabrica/cotas/bloco-da-chave.tsx`
- Test: `src/app/(app)/fabrica/cotas/painel-de-cotas.test.tsx`, `src/app/(app)/fabrica/cotas/folha-da-conta.test.tsx`
- Modify, se precisar de cor de estado: `src/app/globals.css` (classe `cota-cartao[data-estado=sem_chave]`, usando o
  token de atenção)

**Interfaces:**
- Consumes: Tarefas 2 e 7.
- Produces: as Server Actions `salvarChaveAction`, `apagarChaveAction`, `editarContaAction` e `moverContaAction`, no
  padrão de `alternarContaAction`:
  - `zod` na entrada;
  - `obterSessao` nulo → `redirect('/entrar')`;
  - `ErroDeDominio` vira `{ erro }`;
  - `revalidatePath('/fabrica/cotas')`.
  - `salvarChaveAction` nunca devolve o valor recebido. Em erro, o campo volta vazio.

- [ ] **Step 1: Write the failing component tests**
  - Cartão `api` sem chave: mostra "Sem chave configurada" e a chave liga/desliga está desabilitada.
  - Cartão `api` com chave: mostra "chave …4f2a" e o gasto em US$ no lugar dos tokens.
  - Sem `podeAlterar`, não aparece o botão "Editar".
  - Na folha de uma conta de assinatura:
    - os modelos são as opções do catálogo do executor;
    - o modelo padrão só lista os liberados;
    - a posição mostra "2ª de 6".
  - Na folha da conta `api` sem chave: um campo `type="password"` e "Salvar chave".
  - Na folha da conta `api` com chave: "termina em …4f2a", "Trocar" e "Apagar". "Apagar" abre a confirmação com o
    texto "As demandas com a chave na fila vão esperar outra conta.".
  - Nenhum elemento renderizado contém uma chave inteira.
- [ ] **Step 2:** Run `pnpm vitest run --project componentes 'src/app/(app)/fabrica/cotas'`. Expected: FAIL.
- [ ] **Step 3: Implement**, seguindo o desenho aprovado:
  - a folha lateral usa o componente de folha que o Estúdio já usa (`folha-do-especialista.tsx` como referência);
  - no celular, a folha ocupa a tela;
  - textos exatamente como no desenho.
- [ ] **Step 4:** Run `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`. Expected: tudo verde.
- [ ] **Step 5: Conferência no navegador (D74).**
  - Suba um banco temporário com dados fictícios e uma chave de teste no formato das Global Constraints, e abra
    `/fabrica/cotas` no desktop e no celular.
  - Confira: salvar, trocar e apagar a chave; editar; mover; o cartão travado sem chave.
  - O console não pode ter erros.
  - Apague o banco temporário no fim.
- [ ] **Step 6: Commit**
  ```bash
  git add 'src/app/(app)/fabrica/cotas/painel-de-cotas.tsx' 'src/app/(app)/fabrica/cotas/chave-da-conta.tsx' 'src/app/(app)/fabrica/cotas/actions.ts' 'src/app/(app)/fabrica/cotas/folha-da-conta.tsx' 'src/app/(app)/fabrica/cotas/bloco-da-chave.tsx' 'src/app/(app)/fabrica/cotas/painel-de-cotas.test.tsx' 'src/app/(app)/fabrica/cotas/folha-da-conta.test.tsx'
  git commit -m "feat(fabrica): editar contas e a chave de API na aba Cotas"
  ```

### Task 9: Merge, preparação na oficina e aceite

Feita pelo orquestrador, não por um implementador. Merge e produção foram autorizados pelo dono em 03/12/2026
("sobe ela em produção").

- [ ] **Step 1:**
  - Faça a revisão final do branch.
  - Abra o PR e faça o merge.
  - Espere `/api/versao` da oficina mostrar o commit do merge.
  - Confira que a migration foi aplicada.
- [ ] **Step 2: Atualize o kit e o auxiliar** (como no PR #390):
  - confira que nenhum agente está rodando;
  - faça `git merge --ff-only` no `~/fabrica-2/kit`;
  - guarde o auxiliar atual em `/usr/local/sbin/fabrica-agente.antes-contas-painel`;
  - instale o novo e reinicie `fabrica-worker` e `fabrica-worker@2`;
  - rode `python3 -m unittest discover` no kit; as 6 falhas de ambiente conhecidas (Archify e `/bin/sh`) são
    aceitas, e qualquer outra falha **para antes de instalar**.
- [ ] **Step 3: Preparação única** (spec §6):
  - `sudo useradd --system --no-create-home --shell /usr/sbin/nologin fabrica-api`;
  - `sudo install -d -o fabrica-api -g fabrica-api -m 700 /srv/fabrica-agente-fabrica-api`;
  - acrescente `fabrica-api` à linha do `fabrica-worker` no sudoers do auxiliar, com `visudo -c`;
  - `printf 'fabrica-api\n' | sudo install -o root -g root -m 644 /dev/stdin /etc/fabrica/contas-api`;
  - acrescente `{"chave":"fabrica-api","tipo":"api"}` ao `FABRICA_CONTAS` do `worker.env` da oficina-1;
  - reinicie o `fabrica-worker`;
  - `sudo -u fabrica-api /usr/local/sbin/fabrica-agente conferir claude` precisa devolver `"api": true`.
- [ ] **Step 4:** Peça ao dono para colar a chave na aba Cotas e ligar a conta.
- [ ] **Step 5: Aceite com o dono** (spec "Aceite"):
  - registre o resultado;
  - registre a mensagem real da CLI quando o `--max-budget-usd` estoura (pendência do PR #390);
  - corrija `MOTIVO_DO_ORCAMENTO` se ela for diferente.
