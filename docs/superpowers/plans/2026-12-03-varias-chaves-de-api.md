# Várias chaves de API com teto por chave — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O dono adiciona e remove chaves de API pela aba Cotas, cada uma numa vaga da oficina, e cada chave da fila de
uma demanda ou ideia tem o seu teto em US$.

**Architecture:**
- **Tetos:** o teto único (`tetoApiUsd`) vira um mapa por conta (`tetosApiUsd`). A regra pura da fila, o gasto e o
  roteamento passam a trabalhar por conta.
- **Vagas:** são as contas `fabrica-api-N` que algum worker anuncia e que ainda não têm linha no banco. O serviço cria
  e remove essas linhas. As telas seguem o desenho aprovado.

**Tech Stack:** Next.js (App Router, Server Actions), Prisma + PostgreSQL, Vitest (`unit`, `componentes`, integração).
O Python do worker e do auxiliar não muda; muda só o README.

**Spec:** `docs/superpowers/specs/2026-12-03-varias-chaves-de-api-design.md` (desenho aprovado:
`docs/superpowers/specs/2026-12-03-varias-chaves-de-api-desenho.html`). Base: PRs #390 e #395.

## Global Constraints

- Repositório público: nenhum segredo. Nos testes, a chave é `'sk-ant-teste-' + 'a'.repeat(24)`.
- A chave aberta nunca vai para retorno usado por tela, evento, log ou mensagem de erro. A cifra é a mesma do #395:
  `cifrarSegredo` com o contexto `conta-de-execucao:<conta>`.
- Nome de vaga: `^fabrica-api-\d+$`. A `fabrica-api` original não é vaga e não pode ser removida.
- Teto: `TETO_MINIMO_USD = 0.01`, obrigatório para cada conta `api` da fila. É recusado em conta de assinatura e em
  conta fora da fila.
- Mensagens exatas:
  - `'Sem vaga na oficina. Peça mais vagas.'`
  - `'Em uso na fila de: <títulos, até 3>.'`
  - `'A chave de API original não pode ser removida.'`
  - `'Falta o teto da conta <rótulo>.'`
  - `'Teto de conta que não é chave de API na fila.'`
- Permissão de toda escrita: `configuracoes.gerenciar` (contas). Fila e tetos usam a permissão que já protege criar e
  alterar demanda ou ideia. Nas Server Actions, sessão nula vai para `redirect('/entrar')`.
- Cores só por tokens; nada em `src/components/ui/`.
- Migration nova com timestamp depois da última do main (`20261207000000_chave_da_api_no_banco`).
- Antes de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`. Nunca `git add -A`.

## Review Focus

1. **Demanda antiga com teto único.** Depois da migration, a fila e o teto continuam valendo: o teto vai para
   `fabrica-api`. Teste de integração na Tarefa 2.
2. **Dois "Adicionar" ao mesmo tempo.** Contas diferentes, ou um dos dois recusado sem vaga; nunca duas linhas na mesma
   vaga. Teste na Tarefa 5.
3. **Chave removida que ainda aparece no histórico.** Execuções antigas com `conta = 'fabrica-api-2'` sem linha não
   podem quebrar a aba Cotas nem o cartão da demanda. Teste na Tarefa 4.
4. **Teto de uma chave atingido com outra chave livre.** A fila passa para a próxima chave; ela não espera. Teste na
   Tarefa 3.
5. **A conta que saiu da fila no "Mudar".** O teto dela sai junto, e nenhum teto órfão fica gravado. Teste na
   Tarefa 2.

---

### Task 1: Regras puras — tetos por conta e vagas livres

**Files:**
- Modify: `src/modules/fabrica-operacao/fila.ts`
- Create: `src/modules/fabrica-operacao/vagas.ts`
- Test: `src/modules/fabrica-operacao/fila.spec.ts`, `src/modules/fabrica-operacao/vagas.spec.ts`

**Interfaces:**
- Produces. Esta tarefa só acrescenta funções; o tipo `FilaDeContas` e quem o usa mudam na Tarefa 2, para tudo
  continuar compilando a cada commit.
  - `validarTetos(contas: readonly string[], tetos: Readonly<Record<string, number>>, ligadas: readonly ContaLigada[]):
    ResultadoDaFila`.
  - `tetosHerdados(contas: readonly string[], tetos: Readonly<Record<string, number>>): Record<string, number>`:
    devolve só os tetos das contas que ficaram.
  - `vagasLivres(anunciadas: readonly string[], cadastradas: readonly string[]): string[]`.
  - `ehVaga(chave: string): boolean`.

- [ ] **Step 1: Write the failing tests.**
  - `validarTetos`:
    - Uma fila com duas `api` (`fabrica-api` e `fabrica-api-2`) e os dois tetos é ok.
    - Sem o teto de uma delas, dá `'Falta o teto da conta <rótulo>.'` (o rótulo vem de `ligadas`).
    - Um teto de 0.001 dá `TETO_ABAIXO_DO_MINIMO`.
    - Um teto numa conta de assinatura ou numa conta fora da fila dá `'Teto de conta que não é chave de API na fila.'`.
  - `tetosHerdados`: com a `fabrica-api-2` fora das contas, o teto dela sai.
  - `vagasLivres`:
    - `(['fabrica', 'fabrica-api', 'fabrica-api-10', 'fabrica-api-2', 'fabrica-api-3'], ['fabrica-api', 'fabrica-api-3'])`
      devolve `['fabrica-api-2', 'fabrica-api-10']`.
    - Ignora repetições.
    - `ehVaga('fabrica-api')` é falso e `ehVaga('fabrica-api-2')` é verdadeiro.
- [ ] **Step 2:** Rode `pnpm vitest run --project unit src/modules/fabrica-operacao/fila.spec.ts src/modules/fabrica-operacao/vagas.spec.ts`.
  Esperado: FAIL.
- [ ] **Step 3: Implementar** em `fila.ts` (as duas funções novas) e em `vagas.ts`, sem mudar o que já existe.
- [ ] **Step 4:** Rode `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`. Esperado: verde.
- [ ] **Step 5: Commit.**
  `feat(fabrica): regras de teto por chave e vagas livres`

### Task 2: Dados e gravação dos tetos por conta

**Files:**
- Modify: `prisma/schema.prisma`: `Demanda` e `Ideia` perdem `tetoApiUsd` e ganham `tetosApiUsd Json @default("{}")`.
- Create: `prisma/migrations/20261208000000_tetos_por_chave/migration.sql`. Ela:
  - cria a coluna;
  - preenche `{"fabrica-api": tetoApiUsd}` onde `tetoApiUsd IS NOT NULL AND 'fabrica-api' = ANY("filaDeContas")`;
  - apaga a coluna antiga.
- Modify: todos os pontos que leem ou gravam `tetoApiUsd` (`grep -rn tetoApiUsd src tests`):
  - `fila-do-banco.ts`;
  - `src/modules/demandas/service.ts` (`criarDemanda`, `alterarFilaDaDemanda`);
  - `src/modules/estudio/{service,liberacao,plano-mestre-service,turno}.ts`;
  - `src/modules/fabrica-operacao/{service,planejamento,queries-da-fila,roteamento}.ts`;
  - as Server Actions `demandas/nova/actions.ts` e `demandas/[id]/actions.ts` e a action da ideia, se houver;
  - `campo-da-fila.tsx` e `contas-da-demanda.tsx`.
- Test:
  - `tests/integration/fabrica-operacao-fila-salvar.spec.ts` e `tests/integration/estudio-fila-de-contas.spec.ts`
    (estender);
  - um novo `tests/integration/fabrica-operacao-tetos-migration.spec.ts`;
  - os testes de componente de `campo-da-fila`.

**Interfaces:**
- Consumes: Tarefa 1.
- Produces:
  - `type FilaDeContas = { contas: readonly string[]; tetos: Readonly<Record<string, number>> }`. Substitui
    `tetoApiUsd`.
  - `validarFila` mantém a assinatura e troca a checagem do teto único por `validarTetos`. As regras antigas
    (repetição, executor, modelo) continuam valendo.
  - `filaHerdada` passa a usar `tetosHerdados`.
  - `filaTemChave` continua igual.
  - O formulário envia um campo `teto:<conta>` por conta `api` da fila, com o valor em US$.
  - `lerTetos(form: FormData, contas: string[]): Record<string, number>`, em `fila-do-banco.ts` ou nas actions.
  - Na leitura, `tetosApiUsd` vira `Record<string, number>` por `lerTetosDoBanco(json: unknown)`, que ignora o que
    não é número.
- **Regra provisória da Tarefa 2 para o roteamento**, até a Tarefa 3 trocá-la: onde hoje há um teto só, use
  `tetos['fabrica-api'] ?? null`. Assim nada muda de comportamento nesta tarefa.

- [ ] **Step 1: Write the failing tests.**
  - Salvar uma demanda com a fila `['fabrica-reserva', 'fabrica-api', 'fabrica-api-2']` e os tetos `{fabrica-api: 30,
    fabrica-api-2: 20}` grava esse mapa.
  - "Mudar" tirando `fabrica-api-2` grava só `{fabrica-api: 30}`, sem teto órfão.
  - A ideia herda os tetos na demanda.
  - O teste de migration usa a função de setup que aplica as migrations: crie uma demanda com `tetoApiUsd` pelo SQL de
    antes, aplique a migration e confira o mapa. Se o setup não permitir isso, teste o SQL de conversão direto, num
    `$executeRaw` sobre uma tabela temporária com o mesmo formato.
  - Componente: com duas chaves na fila, aparecem dois campos "até US$"; a assinatura não tem campo; o bloco de teto
    único não existe mais.
- [ ] **Step 2:** Rode os testes. Esperado: FAIL.
- [ ] **Step 3: Implementar.** Siga o desenho aprovado (quadro 3).
- [ ] **Step 4:** Rode `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` e a integração da fila e do
  Estúdio. Esperado: verde.
- [ ] **Step 5: Commit.**

### Task 3: Gasto por conta e roteamento por teto de cada chave

**Files:**
- Modify:
  - `src/modules/fabrica-operacao/gasto-na-chave.ts`;
  - `roteamento.ts` (`ContextoDaFila`, `decidirPelaFila`);
  - os quem chamam: `service.ts` (~317), `planejamento.ts` e `src/modules/estudio/turno.ts` (~1185).
- Test: `roteamento.spec.ts` e um novo `tests/integration/fabrica-operacao-gasto-por-chave.spec.ts`.

**Interfaces:**
- Produces:
  - `gastoPorContaDaDemanda(tx, demandaId): Promise<Map<string, number>>` e `gastoPorContaDaIdeia(tx, ideiaId)`.
  - `contasOcupadasNaDemanda(tx, demandaId): Promise<Set<string>>` e `contasOcupadasNaIdeia(tx, ideiaId)`.
  - Elas substituem as funções que devolvem `number` e `boolean`. Remova as antigas quando não sobrar quem as chame.
  - `ContextoDaFila = { fila: FilaDeContas; gastos: ReadonlyMap<string, number>; ocupadas: ReadonlySet<string> }`.
  - Em `decidirPelaFila`, uma conta `api` não é livre quando:
    - o gasto dela é maior ou igual ao teto dela (motivo `teto`);
    - ela está em `ocupadas` (motivo `ocupada`).
  - O `orcamentoUsd` é `emQuatroCasas(teto - gasto)` **da conta escolhida**.

- [ ] **Step 1: Write the failing tests.**
  - `decidirPelaFila`, com a fila `['fabrica-reserva', 'fabrica-api', 'fabrica-api-2']`, a reserva sem cota e os tetos
    `{fabrica-api: 10, fabrica-api-2: 5}`:
    - gastos `{fabrica-api: 10}`: escolhe `fabrica-api-2`, com troca (motivo `sem_cota`, o da primeira conta) e
      `orcamentoUsd: 5`;
    - `ocupadas` com `{'fabrica-api'}`: escolhe `fabrica-api-2`;
    - as duas no teto: espera.
  - O teste "fila vazia igual a hoje" continua passando.
  - Integração: dois turnos com `custoUsd` em contas diferentes resultam em um mapa com as duas somas.
- [ ] **Step 2:** Rode os testes. Esperado: FAIL.
- [ ] **Step 3: Implementar.** Nesta tarefa, a regra provisória da Tarefa 2 sai e os tetos passam a valer por conta.
- [ ] **Step 4:** Rode a suíte e a integração da fila e do Estúdio. Esperado: verde.
- [ ] **Step 5: Commit.**

### Task 4: Avisos por chave e cartão "Contas" com uma barra por chave

**Files:**
- Modify:
  - `avisos-da-chave.ts`;
  - `service.ts` (~368 e ~1916, onde os avisos são gravados);
  - `queries-da-fila.ts`;
  - `src/app/(app)/demandas/_componentes/contas-da-demanda.tsx`.
- Test: `avisos-da-chave.spec.ts`, o teste de componente de `contas-da-demanda` e
  `tests/integration/fabrica-operacao-avisos-da-chave.spec.ts`.

**Interfaces:**
- Produces:
  - `AvisoDaChave` ganha `conta?: string`. Os avisos antigos não têm o campo e continuam sendo lidos.
  - `novosAvisos(antes, depois, tetos: Record<string, number>, gastos: Map<string, number>, tipoDaConta, jaAvisados)`.
  - `chave_80` e `teto` saem uma vez **por conta** (por exemplo `ja('teto', conta)`) e levam `conta`.
  - A situação do cartão ganha `chaves: { conta: string; rotulo: string; gasto: number; teto: number; noTeto: boolean }[]`.
    Essa lista substitui o par único gasto/teto.

- [ ] **Step 1: Write the failing tests.**
  - `fabrica-api` passa de 80% e depois `fabrica-api-2` passa de 80%: saem dois `chave_80`, um com cada `conta`.
  - O mesmo `chave_80` da mesma conta não sai duas vezes.
  - Componente: duas linhas "Chave X · US$ 4,10 de 20", e a que está no teto mostra o selo "teto".
  - Integração: uma execução antiga com `conta = 'fabrica-api-9'` (sem linha no banco) não quebra o cartão; ela não
    vira linha de barra (Review Focus 3).
- [ ] **Step 2:** Rode os testes. Esperado: FAIL.
- [ ] **Step 3: Implementar.** Siga o desenho aprovado (quadro 4).
- [ ] **Step 4:** Rode a suíte. Esperado: verde.
- [ ] **Step 5: Commit.**

### Task 5: Adicionar e remover chave (serviço)

**Files:**
- Modify: `src/modules/fabrica-operacao/service.ts`, `queries-das-cotas.ts`.
- Test: `tests/integration/fabrica-operacao-vagas.spec.ts`.

**Interfaces:**
- Consumes:
  - `vagasLivres` e `ehVaga` (Tarefa 1).
  - O que o #395 já tem: `normalizarChaveDaApi`, `finalDaChave`, `contextoDaChave`, `cifrarSegredo` e
    `chaveDosSegredos`. Siga o padrão de `salvarChaveDaApi`.
- Produces:
  - `contasAnunciadas(tx): Promise<string[]>`: a união das contas que os workers não revogados declararam, usando a
    mesma regra de validade que `contas-do-banco.ts` aplica a `WorkerDaFabrica.contas`.
  - `adicionarChaveDaApi(sujeito, { rotulo: string; chave: string }): Promise<{ conta: string; rotulo: string }>`.
    Exige `configuracoes.gerenciar` e valida o rótulo (1 a 40 caracteres) e a chave. Numa transação `Serializable`
    (com até 5 tentativas em P2034, como o `moverConta`):
    - escolhe `vagasLivres(...)[0]`;
    - sem vaga, recusa com a mensagem global;
    - cria a linha (`tipo 'api'`, `executor 'claude'`, `modelos` do catálogo do Claude, `modeloPadrao 'sonnet'`,
      `ordem` = maior + 1, `ligada` verdadeiro, a chave cifrada e os campos de troca);
    - grava o evento `conta_criada` (`dados { por, final }`).
  - `removerContaDaApi(sujeito, conta): Promise<{ rotulo: string }>`:
    - recusa a `fabrica-api` e as contas que não são `api`;
    - recusa se alguma demanda ou ideia **não encerrada** tem a conta em `filaDeContas`, com
      `'Em uso na fila de: <títulos, até 3>.'`. Para saber o que está encerrado, use os estados finais que os módulos
      `demandas` e `estudio` já definem. Procure com grep onde eles filtram demandas e ideias encerradas e reutilize; não
      invente uma lista nova;
    - apaga a linha e grava o evento `conta_removida`.
  - `Cotas` ganha `vagasLivres: number`.

- [ ] **Step 1: Write the failing tests.**
  - Sem permissão, as duas funções recusam.
  - Sem vaga anunciada, recusa com a mensagem global.
  - Com as vagas `fabrica-api-2` e `-3` anunciadas, a conta criada é a `fabrica-api-2`, ligada, com a chave cifrada
    (decifra com o contexto da própria conta) e o evento sem a chave.
  - Duas chamadas em paralelo com uma vaga só: uma cria e a outra recusa sem vaga.
  - Duas chamadas em paralelo com duas vagas: as duas criam, em vagas diferentes.
  - Remover é recusado quando uma demanda aberta tem a conta na fila (a mensagem traz o título) e permitido depois de
    encerrar a demanda.
  - A `fabrica-api` recusa com a mensagem global.
  - Depois de remover, a vaga volta a contar como livre.
- [ ] **Step 2:** Rode os testes. Esperado: FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4:** Rode a suíte e a integração. Esperado: verde.
- [ ] **Step 5: Commit.**

### Task 6: Telas da aba Cotas — adicionar e remover

**Files:**
- Modify:
  - `src/app/(app)/fabrica/cotas/painel-de-cotas.tsx`;
  - `actions.ts`;
  - `folha-da-conta.tsx` (o botão "Remover conta" nas vagas).
- Create: `src/app/(app)/fabrica/cotas/nova-chave.tsx`.
- Test: os testes de componente de cotas.

**Interfaces:**
- Consumes: Tarefa 5.
- Produces: `adicionarChaveAction` e `removerContaAction`, no padrão das actions que já existem (zod, sessão,
  `ErroDeDominio` → `{ erro }`, `revalidatePath`). A action de adicionar nunca devolve a chave.

- [ ] **Step 1: Write the failing tests.**
  - O bloco "+ Adicionar chave de API" mostra "2 vagas livres" quando há vaga; sem vaga, mostra
    "Sem vaga na oficina" e não abre nada.
  - A folha "Nova chave de API" tem nome e chave (`type="password"`, `autoComplete="off"`).
  - "Remover conta" aparece só em vaga (não na `fabrica-api`) e abre a confirmação com "A chave é apagada e a vaga fica
    livre de novo."; o erro de "em uso" aparece na folha.
  - Sem `podeAlterar`, nada disso aparece.
- [ ] **Step 2:** Rode os testes. Esperado: FAIL.
- [ ] **Step 3: Implementar**, seguindo o desenho aprovado (quadros 1 e 2). Evite o reset automático de formulário do
  React 19 onde houver campos controlados (lição do #395: use `onSubmit` com `startTransition`).
- [ ] **Step 4:** Rode a suíte. Esperado: verde.
- [ ] **Step 5: Commit.**
- [ ] **Step 6 (controlador): conferência no navegador.** Use um banco temporário com dados fictícios e um worker de
  mentira que anuncie as vagas. No desktop e no celular, confira: adicionar, remover, remover com recusa, campos de teto
  na nova demanda e o cartão da demanda com duas barras.

### Task 7: Vagas na oficina, merge e aceite (controlador)

- [ ] **Step 1:** Revisão final do branch, PR e merge. Depois, confirmar o commit em `/api/versao` e a migration.
- [ ] **Step 2: Preparar as vagas `fabrica-api-2`, `fabrica-api-3` e `fabrica-api-4` na oficina-1**, como foi feito com
  a `fabrica-api`:
  - confirmar que nenhum agente está rodando;
  - `useradd --system`;
  - criar `/srv/fabrica-agente-<vaga>` com 700 e dono a vaga;
  - criar `/etc/sudoers.d/fabrica-api-vagas`, validado com `visudo -cf`;
  - acrescentar as vagas em `/etc/fabrica/contas-api`;
  - acrescentar as vagas no `FABRICA_CONTAS`, guardando cópia do `worker.env`;
  - reiniciar os workers;
  - conferir: `conferir claude` devolve `"api": true` em cada vaga, e a aba Cotas mostra "3 vagas livres".
- [ ] **Step 3: README do worker.** Acrescentar a seção "Como criar mais vagas" com os comandos do Step 2. Vai num PR
  pequeno de docs ou no mesmo PR antes do merge.
- [ ] **Step 4: Aceite com o dono** (spec "Aceite").
