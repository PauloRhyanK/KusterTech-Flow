# Fila de contas e chave de API — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a demanda (e a ideia do Estúdio) ganha uma fila de contas do mesmo executor, com a chave de API da
Anthropic como reserva autorizada e com teto em US$.

**Architecture:** a chave é uma `ContaDeExecucao` de `tipo = 'api'` (usuário Unix `fabrica-api`). Uma função pura
nova, `decidirPelaFila`, escolhe a primeira conta livre da fila a cada tarefa. O gasto na chave é a soma de `custoUsd`
das execuções e turnos em conta `api`. O worker passa `--max-budget-usd` com o que resta do teto. O auxiliar só
injeta a chave para o usuário que tem o arquivo dela.

**Tech Stack:** Next.js + Prisma + PostgreSQL (Flow), Vitest, Playwright; worker e auxiliar em Python (`unittest`).

**Spec:** `docs/superpowers/specs/2026-12-01-fila-de-contas-e-chave-de-api-design.md` (decisões F1–F6).

## Global Constraints

- Fila vazia = comportamento de hoje, sem nenhuma mudança (D6, D1, D2, D3 intactas).
- A conta `api` nunca é escolhida sem estar na fila da demanda/ideia.
- Um executor por fila (F5). Só chave da Anthropic (F2): conta `api` só com `executor = 'claude'`.
- Conta `api` na fila ⇒ `tetoApiUsd > 0` (F1).
- `verificar` ignora a fila (F4).
- A chave nunca entra no repositório, no banco, em log, em registro de execução ou em tela. O agente não lê nem
  escreve o arquivo da chave; quem o coloca é o dono.
- Toda escrita: Server Action valida sessão (`redirect('/entrar')`) e delega ao serviço, que chama
  `exigirPermissao(sujeito, 'projetos.gerenciar')` e revalida o estado (A16).
- Migration com timestamp posterior a `20261205040000_estudio_comparacao_largura` (ou à última do main no dia).
- Tela: desenho aprovado pelo dono antes do código e conferido no navegador (D74). Sem hex nem cor Tailwind literal.
- Antes de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`. Nunca `git add -A`.

## Ponto em aberto (decidir com o dono antes da Tarefa 9)

A spec pede avisos pelo **Telegram**, mas o Flow ainda não envia nada ao Telegram: isso é o E19 do Estúdio, que
espera o dono criar o bot. Este plano grava os quatro avisos na demanda e os mostra na tela (Tarefa 9). O envio pelo
Telegram fica para quando o E19 existir, a não ser que o dono prefira esperar o E19 antes de fechar esta entrega.

## Interpretação registrada (Estúdio)

Na ideia, `parceiro` (quem conversa) e `modeloEscolhido` (quem faz a demanda) podem ser de executores diferentes. A
fila da ideia é validada contra o executor de `modeloEscolhido`; sem ele, contra o do `parceiro`. Turno do Estúdio
cujo executor não é o da fila (ex.: especialista em outro executor) ignora a fila e segue como hoje. A demanda criada
da ideia herda fila e teto; o gasto da demanda começa em zero (o gasto é por demanda e por ideia, separados).

## Review Focus

1. A conta da regra está fora do ar (ligada, sem worker que a declare) e a fila tem só ela: a demanda espera com
   `voltaEm = null`, sem cair em outra conta. Teste na Tarefa 3.
2. O dono tira a chave da fila (ou zera o teto) com uma tarefa já rodando nela: a tarefa termina, e a próxima não usa
   a chave. Teste na Tarefa 3 (decisão sem a conta na fila) e na Tarefa 6 (salvar fila com execução aberta é aceito).
3. A conta `fabrica-api` é desligada no banco: a fila pula a chave como `desligada`, e a demanda espera se não
   sobrar nada. Teste na Tarefa 3.
4. Gasto exatamente igual ao teto: a chave não serve (`gasto < teto`, estrito). Teste na Tarefa 3.
5. Custo ausente no resultado do worker (CLI sem `total_cost_usd`): a execução grava `custoUsd = null`, conta como 0,
   e o Flow registra um aviso "custo não informado" na demanda. Teste na Tarefa 4.

---

### Tarefa 1: Banco

**Files:**
- Modify: `prisma/schema.prisma` (`ContaDeExecucao`, `Demanda`, `Ideia`, `ExecucaoOperacional`, `TurnoDePlanejamento`)
- Create: `prisma/migrations/<timestamp>_fila_de_contas/migration.sql`

**Interfaces:**
- Produces: `ContaDeExecucao.tipo String @default("assinatura")`; `Demanda.filaDeContas String[] @default([])`,
  `Demanda.tetoApiUsd Decimal? @db.Decimal(10, 2)`; os mesmos dois campos em `Ideia`;
  `ExecucaoOperacional.custoUsd Decimal? @db.Decimal(12, 4)`; `TurnoDePlanejamento.custoUsd Decimal? @db.Decimal(12, 4)`;
  `Demanda.avisosDaChave Json @default("[]")` (lista de `{ tipo, em }`, Tarefa 9).

- [ ] **Step 1:** editar o schema com os campos acima, com `///` explicando cada um.
- [ ] **Step 2:** `pnpm prisma migrate dev --create-only --name fila_de_contas`; conferir que o SQL só adiciona colunas
  com default (nenhuma linha atual muda de comportamento).
- [ ] **Step 3:** `pnpm db:generate && pnpm typecheck` — verde.
- [ ] **Step 4:** commit `feat(fabrica): campos da fila de contas e da chave de API`.

### Tarefa 2: Validação da fila (regra pura)

**Files:**
- Create: `src/modules/fabrica-operacao/fila.ts`, `src/modules/fabrica-operacao/fila.spec.ts`
- Modify: `src/modules/fabrica-operacao/roteamento.ts` (`ContaLigada` ganha `tipo: 'assinatura' | 'api'`),
  `src/modules/fabrica-operacao/contas-do-banco.ts` (lê `tipo`)

**Interfaces:**
- Produces:
  - `type FilaDeContas = { contas: readonly string[]; tetoApiUsd: number | null }`
  - `validarFila(fila: FilaDeContas, executor: ContaLigada['executor'], modelo: string, ligadas: readonly ContaLigada[]): { ok: true } | { ok: false; erro: string }`
  - `filaTemChave(fila: FilaDeContas, ligadas: readonly ContaLigada[]): boolean`

- [ ] **Step 1: testes que falham** em `fila.spec.ts`:
  - fila vazia → ok;
  - `['fabrica-reserva', 'fabrica-api']` com teto 50, executor `claude`, modelo `opus` → ok;
  - conta de outro executor (`fabrica-codex`) → erro `'A fila só pode ter contas do mesmo executor.'`;
  - conta repetida → erro `'Conta repetida na fila.'`;
  - conta inexistente ou desligada → erro `'Essa conta não está ligada.'`;
  - conta de assinatura sem o modelo → erro `'A conta <rotulo> não tem esse modelo.'`;
  - `fabrica-api` na fila e teto `null` ou `0` → erro `'Com a chave de API na fila, o teto em US$ é obrigatório.'`;
  - conta `api` com executor diferente de `claude` → erro `'Só a chave da Anthropic é aceita por enquanto.'`.
- [ ] **Step 2:** `pnpm vitest run src/modules/fabrica-operacao/fila.spec.ts` — FAIL.
- [ ] **Step 3:** implementar `validarFila` e `filaTemChave` em `fila.ts`; `contasLigadas` mapeia `tipo` (valor
  desconhecido vira `'assinatura'`).
- [ ] **Step 4:** rodar o teste — PASS; `pnpm test` inteiro verde (os specs atuais de `ContaLigada` ganham
  `tipo: 'assinatura'` nos dados de teste).
- [ ] **Step 5:** commit `feat(fabrica): validação da fila de contas`.

### Tarefa 3: `decidirPelaFila` e o roteamento

**Files:**
- Modify: `src/modules/fabrica-operacao/roteamento.ts`, `src/modules/fabrica-operacao/roteamento.spec.ts`

**Interfaces:**
- Consumes: `FilaDeContas` (Tarefa 2).
- Produces:
  - `interface ContextoDaFila { fila: FilaDeContas; gastoNaChaveUsd: number }`
  - `decidirPelaFila(tarefa: TipoDeTarefa, risco: Risco, modeloEscolhido: Escolha, ctx: ContextoDaFila, contas: readonly ContaLigada[], semCotaAte: ReadonlyMap<string, Date>, agora: Date): { decisao: Decisao; orcamentoUsd: number | null } | { espera: Date | null }`
  - `trocou.motivo` ganha `'teto'`.
  - `rotear(...)` ganha o último parâmetro opcional `fila: ContextoDaFila | null = null`; `Rotada` ganha
    `orcamentoUsd: number | null` (o que resta do teto quando a conta é `api`; senão `null`).

Regras (da spec, §3): percorre `ctx.fila.contas` em ordem; assinatura livre = está em `contas` (ligada e declarada) e
sem `semCotaAte` futuro; `api` livre = está em `contas`, sem `semCotaAte` futuro (erro de crédito
da chave chega por aí, como `limite_de_uso`) e `gastoNaChaveUsd < tetoApiUsd`. Modelo: `implementacao | leitura | desenho` usam `modeloEscolhido.modelo`; as outras
tarefas usam o da `MATRIZ` se a conta o tiver, senão `modeloEscolhido.modelo`. Conta que não é a primeira da fila =
`trocou` com `de = fila[0]` e motivo da primeira (`sem_cota`, `desligada` ou `teto`). `verificar` ou fila vazia →
caminho atual. `paraOWorker` com fila: só a conta decidida serve (sem trocar por outra do worker).

- [ ] **Step 1: testes que falham** em `roteamento.spec.ts`, bloco `describe('decidirPelaFila')`:
  - reserva livre → reserva, `trocou: null`, `orcamentoUsd: null`;
  - reserva sem cota até 15h, chave livre, gasto 10 de 50 → `fabrica-api`, `trocou: { de: 'fabrica-reserva', motivo: 'sem_cota' }`, `orcamentoUsd: 40`;
  - mesma situação às 15h01 → volta para `fabrica-reserva`;
  - gasto 50 de 50 (igual) e reserva sem cota → `{ espera: <15h> }` (Review Focus 4);
  - `semCotaAte` de `fabrica-api` no futuro (crédito acabou) → chave pulada;
  - `fabrica-api` desligada (fora de `contas`) e reserva sem cota → espera (Review Focus 3);
  - fila só com a reserva, fora do ar → `{ espera: null }` (Review Focus 1);
  - fila sem a chave (o dono a tirou), reserva sem cota → espera, nunca a chave (Review Focus 2);
  - `revisar` com fila → conta da fila, modelo `opus` (da `MATRIZ`);
  - `verificar` com fila → `conteiner`, como hoje;
  - `rotear` com `fila = null` dá exatamente o mesmo resultado de hoje em todos os casos existentes (os testes atuais
    continuam passando sem alteração);
  - `rotear` sem fila nunca devolve `fabrica-api`, mesmo com todas as assinaturas sem cota;
  - `paraOWorker` com fila: worker sem a conta decidida → `null`.
- [ ] **Step 2:** `pnpm vitest run src/modules/fabrica-operacao/roteamento.spec.ts` — FAIL.
- [ ] **Step 3:** implementar `decidirPelaFila`; `rotear` usa a fila quando `fila` não é nula e a tarefa não é
  `verificar`; o caminho sem fila filtra contas `api` de `contas.todas` antes de `decidir`.
- [ ] **Step 4:** rodar — PASS; `pnpm test` verde.
- [ ] **Step 5:** commit `feat(fabrica): roteamento pela fila de contas`.

### Tarefa 4: Gasto, teto e envio ao worker

**Files:**
- Create: `src/modules/fabrica-operacao/gasto-na-chave.ts`, `src/modules/fabrica-operacao/gasto-na-chave.integration.spec.ts`
  (seguir o sufixo dos testes de integração existentes no módulo)
- Modify: `src/modules/fabrica-operacao/service.ts` (`rotaCom`/`rotaDoWorker`, a montagem da tarefa ~l.1228,
  `EnvioDeResultado`, gravação do resultado ~l.1495), `src/app/api/fabrica/operacao/tarefas/route.ts`,
  `src/app/api/fabrica/operacao/execucoes/[id]/resultado/route.ts` (schema do corpo)

**Interfaces:**
- Consumes: `ContextoDaFila`, `rotear(..., fila)` (Tarefa 3).
- Produces:
  - `gastoNaChaveDaDemanda(tx, demandaId: string): Promise<number>` — soma `ExecucaoOperacional.custoUsd`
    (via `etapa → plano.demandaId`) e `TurnoDePlanejamento.custoUsd` (`demandaId`) onde `conta` é de `tipo = 'api'`.
  - `gastoNaChaveDaIdeia(tx, ideiaId: string): Promise<number>` — mesma soma pelos turnos com `ideiaId`.
  - `EnvioDeResultado.custoUsd?: number`; a tarefa enviada ao worker ganha `orcamentoUsd: number | null`.
  - `Rota` ganha o parâmetro `fila?: ContextoDaFila | null`.

- [ ] **Step 1: testes de integração que falham**:
  - demanda com duas execuções em `fabrica-api` (1,25 e 2,50) e uma em `fabrica-reserva` (9,00) → gasto `3.75`;
  - turno do Estúdio em `fabrica-api` com `demandaId` entra na soma;
  - resultado do worker com `custoUsd: 1.5` grava `1.5000` na execução;
  - resultado sem `custoUsd` em conta `api` grava `null` e acrescenta `{ tipo: 'custo_nao_informado' }` em
    `Demanda.avisosDaChave` (Review Focus 5);
  - tarefa roteada para `fabrica-api` sai com `orcamentoUsd = teto − gasto`.
- [ ] **Step 2:** `set -a && source .env && set +a && pnpm test:integration -- gasto-na-chave` — FAIL.
- [ ] **Step 3:** implementar as consultas; ao montar a tarefa da etapa, ler `filaDeContas`/`tetoApiUsd` da demanda
  junto de `modeloEscolhido` (l.1228) e passar `ContextoDaFila` à rota; aceitar e gravar `custoUsd` no resultado.
- [ ] **Step 4:** rodar — PASS; `pnpm test` verde.
- [ ] **Step 5:** commit `feat(fabrica): gasto e teto da chave de API por demanda`.

### Tarefa 5: Estúdio

**Files:**
- Modify: `src/modules/estudio/turno.ts` (`escolherConta`, ~l.1203), `src/modules/fabrica-operacao/roteamento.ts`
  (`decidirNoEstudio`), `src/modules/estudio/liberacao.ts` (~l.196), `src/modules/estudio/plano-mestre-service.ts`
  (~l.599), o ponto onde o turno do Estúdio grava o fim (tokens) para gravar `custoUsd`; specs correspondentes.

**Interfaces:**
- Consumes: `decidirPelaFila` (Tarefa 3), `gastoNaChaveDaIdeia` (Tarefa 4).
- Produces: `decidirNoEstudio(escolha, contas, declaradas, semCotaAte, agora, fila: ContextoDaFila | null = null)`
  com o mesmo retorno de hoje mais `orcamentoUsd: number | null` no caso de conta.

- [ ] **Step 1: testes que falham**:
  - `decidirNoEstudio` com fila `['fabrica-reserva', 'fabrica-api']`, reserva sem cota → `fabrica-api` com orçamento;
  - executor da escolha diferente do da fila → ignora a fila (resultado de hoje);
  - `decidirNoEstudio` sem fila nunca devolve conta `api`;
  - integração: liberar a ideia (`liberacao.ts`) e o plano mestre criam a demanda com `filaDeContas` e `tetoApiUsd`
    iguais aos da ideia.
- [ ] **Step 2:** rodar os specs — FAIL.
- [ ] **Step 3:** implementar; `escolherConta` lê `filaDeContas`/`tetoApiUsd` da ideia e monta `ContextoDaFila`.
- [ ] **Step 4:** rodar — PASS; `pnpm test` verde.
- [ ] **Step 5:** commit `feat(estudio): fila de contas na ideia e herança na demanda`.

### Tarefa 6: Salvar fila e teto

**Files:**
- Modify: `src/modules/demandas/service.ts` (criar demanda ~l.350 e um `alterarFilaDaDemanda` novo),
  `src/modules/estudio/service.ts` (gravar na ideia junto de `modeloEscolhido`), Server Actions correspondentes;
  testes de integração dos dois serviços.

**Interfaces:**
- Consumes: `validarFila` (Tarefa 2).
- Produces: `alterarFilaDaDemanda(sujeito, demandaId: string, fila: FilaDeContas): Promise<void>`; a entrada de criar
  demanda e de gravar a ideia ganha `filaDeContas?: string[]` e `tetoApiUsd?: number | null`.

- [ ] **Step 1: testes de integração que falham**:
  - sem permissão `projetos.gerenciar` → erro de permissão;
  - fila inválida → `ErroDeDominio` com a mensagem de `validarFila`;
  - fila sem `modeloEscolhido` → `'Escolha o modelo antes da fila de contas.'`;
  - fila válida com chave e teto 50 → gravada; teto sem chave na fila → gravado como `null`;
  - alterar a fila com uma execução aberta na demanda é aceito (Review Focus 2);
  - subir o teto apaga o aviso `teto` pendente da demanda.
- [ ] **Step 2:** rodar — FAIL.
- [ ] **Step 3:** implementar, revalidando as contas ligadas dentro da transação.
- [ ] **Step 4:** rodar — PASS; `pnpm test` verde.
- [ ] **Step 5:** commit `feat(fabrica): salvar a fila de contas e o teto da chave`.

### Tarefa 7: Worker

**Files:**
- Modify: `fabrica/worker/config.py` (`Conta` ganha `tipo`, lido de `FABRICA_CONTAS`, padrão `assinatura`),
  `fabrica/worker/adaptador_claude.py` (`montar_comando` aceita `max_custo_usd: float | None`; `_LIMITE` passa a
  reconhecer `credit balance is too low` e `insufficient_quota`), `fabrica/worker/worker.py` (lê `orcamentoUsd` da
  tarefa, envia `custoUsd` com o resultado, declara o tipo da conta), `fabrica/worker/estudio.py` (o mesmo nos turnos);
  testes em `testes_adaptador_claude.py`, `testes_worker.py`, `testes_estudio.py`.

**Interfaces:**
- Consumes: `orcamentoUsd` na tarefa e `custoUsd` no resultado (Tarefa 4).

- [ ] **Step 1: testes que falham**:
  - `montar_comando(..., max_custo_usd=40.0)` contém `--max-budget-usd 40.0`; com `None`, não contém;
  - saída com `Credit balance is too low` → `Saida("limite_de_uso", ...)`;
  - o envio do resultado inclui `custoUsd` igual ao `total_cost_usd` do fim do stream;
  - `FABRICA_CONTAS` com `"tipo": "api"` e executor `codex` → `ValueError` (só Claude, F2).
- [ ] **Step 2:** `cd fabrica/worker && python3 -m unittest testes_adaptador_claude testes_worker testes_estudio` — FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar — PASS.
- [ ] **Step 5:** commit `feat(worker): orçamento da chave de API e custo no resultado`.

### Tarefa 8: Auxiliar aceita a chave só para o usuário dela

**Files:**
- Modify: `fabrica/worker/fabrica_agente.py` (`conferir`, comando `rodar`), `fabrica/worker/testes_fabrica_agente.py`,
  `fabrica/worker/README.md` (instalação da conta `fabrica-api`)

**Interfaces:**
- Produces: arquivo `/etc/fabrica/chaves/<usuario>.env` (dono `root`, grupo `<usuario>`, modo `0640`, linha única
  `ANTHROPIC_API_KEY=...`). `conferir('claude')` devolve também `"api": true` quando o arquivo existe com esse dono e
  modo.

Regras: `rodar` aceita a conta se `assinatura` **ou** `api`; com `api`, injeta só `ANTHROPIC_API_KEY` no `ambiente`
(nada mais do arquivo) e só para o executor `claude`. Arquivo com dono, grupo ou modo diferentes → recusado
(`Recusado("arquivo da chave inseguro")`). A chave nunca é impressa, nem em erro.

- [ ] **Step 1: testes que falham** (com arquivo temporário e `os.stat` simulado, como os testes atuais):
  - arquivo correto → `conferir` com `api: true`; `rodar` monta o ambiente com `ANTHROPIC_API_KEY`;
  - modo `0644` ou dono não-root → recusado;
  - arquivo com outras variáveis → só `ANTHROPIC_API_KEY` passa;
  - executor `codex` com arquivo presente → sem chave no ambiente;
  - sem arquivo e sem assinatura → recusado como hoje;
  - nenhuma mensagem de erro contém o valor da chave.
- [ ] **Step 2:** `python3 -m unittest testes_fabrica_agente` — FAIL.
- [ ] **Step 3:** implementar; atualizar o README com os passos da oficina (Tarefa 11).
- [ ] **Step 4:** rodar — PASS.
- [ ] **Step 5:** commit `feat(fabrica): auxiliar roda a conta de chave de API`.

### Tarefa 9: Avisos da chave

**Files:**
- Create: `src/modules/fabrica-operacao/avisos-da-chave.ts`, `src/modules/fabrica-operacao/avisos-da-chave.spec.ts`
- Modify: `src/modules/fabrica-operacao/service.ts` (depois de rotear e depois de gravar o custo)

**Interfaces:**
- Produces:
  - `type AvisoDaChave = { tipo: 'passou_para_chave' | 'chave_80' | 'teto' | 'voltou_para_assinatura' | 'custo_nao_informado'; em: string }`
  - `novosAvisos(antes: { contaAtual: string | null; gasto: number }, depois: { contaAtual: string; gasto: number }, teto: number | null, tipoDaConta: (chave: string) => 'assinatura' | 'api', jaAvisados: readonly AvisoDaChave[]): AvisoDaChave['tipo'][]`

- [ ] **Step 1: testes que falham**:
  - assinatura → `api` dá `['passou_para_chave']`;
  - gasto de 39 para 41 com teto 50 dá `['chave_80']`, uma vez só por demanda;
  - gasto chega a 50 dá `['teto']`;
  - `api` → assinatura dá `['voltou_para_assinatura']`;
  - nenhuma mudança → `[]`.
- [ ] **Step 2:** rodar — FAIL.
- [ ] **Step 3:** implementar e gravar em `Demanda.avisosDaChave`. O envio ao Telegram fica fora (ver "Ponto em
  aberto").
- [ ] **Step 4:** rodar — PASS; `pnpm test` verde.
- [ ] **Step 5:** commit `feat(fabrica): avisos da chave de API na demanda`.

### Tarefa 10: Telas

**Files:**
- Desenho: `docs/superpowers/specs/2026-12-01-fila-de-contas-desenho/` (HTML estático, aprovado pelo dono **antes**
  do código)
- Modify: o campo "Quem faz o trabalho" em `src/app/(app)/demandas/nova/page.tsx` e no formulário da ideia do Estúdio;
  a tela da demanda (linha "Rodando agora" e avisos); componentes em `src/lib/ui/` se precisar; testes `*.test.tsx`.

**Interfaces:**
- Consumes: `alterarFilaDaDemanda` e as entradas da Tarefa 6; `gastoNaChaveDaDemanda` (Tarefa 4);
  `Demanda.avisosDaChave` (Tarefa 9).
- Produces: `opcoesDaFila(contas: readonly ContaLigada[], executor): { chave: string; rotulo: string; tipo: 'assinatura' | 'api' }[]` em `contas.ts`.

Textos fixados pela spec: "Rodando agora: <rótulo da conta>"; "Chave de API · US$ 12,40 de 50" (formato
`US$ <gasto com 2 casas, vírgula> de <teto>`).

- [ ] **Step 1:** fazer o desenho (campo da fila: adicionar, remover e reordenar contas do executor; teto que só aparece
  com a chave na fila; linha "Rodando agora"; avisos) e **parar** até o dono aprovar.
- [ ] **Step 2: testes de componente que falham**: o teto só aparece com `fabrica-api` na fila; reordenar muda a ordem
  enviada; "Chave de API · US$ 12,40 de 50" com gasto `12.4` e teto `50`; sem fila, o campo é igual ao de hoje.
- [ ] **Step 3:** `pnpm vitest run --project componentes` — FAIL; implementar; PASS.
- [ ] **Step 4:** conferir no navegador (desktop e celular) com `pnpm dev`; capturas no PR.
- [ ] **Step 5:** commit `feat(fabrica): fila de contas nas telas da demanda e do Estúdio`.

### Tarefa 11: Oficina e aceite (com o dono)

**Files:** nenhum no repositório além do README da Tarefa 8.

- [ ] **Step 1:** criar o usuário `fabrica-api` na oficina-1, incluí-lo no sudoers do `fabrica-worker` e no
  `FABRICA_CONTAS` (`"tipo": "api"`, executor `claude`, modelos liberados pelo dono); reiniciar o worker.
- [ ] **Step 2:** **o dono** cria `/etc/fabrica/chaves/fabrica-api.env` (root:fabrica-api, 0640). O agente não lê nem
  escreve esse arquivo.
- [ ] **Step 3:** ligar a linha `ContaDeExecucao` `fabrica-api` (`tipo = 'api'`, `executor = 'claude'`).
- [ ] **Step 4:** `sudo -u fabrica-api … fabrica-agente conferir claude` → `"api": true`.
- [ ] **Step 5: aceite**: demanda com fila `fabrica-reserva → fabrica-api` e teto US$ 2; forçar a reserva sem cota;
  conferir a troca registrada, os avisos, o gasto subindo, a espera no teto, e a volta para a reserva quando a cota
  volta.
