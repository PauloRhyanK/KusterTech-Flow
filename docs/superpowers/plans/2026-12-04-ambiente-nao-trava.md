# Ambiente não trava — plano da fase 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** uma falha da máquina (disco, Docker, rede, demora) nunca conta para o teto de falhas nem trava a etapa para o dono. A Fábrica tenta de novo com espera crescente e marca a máquina com problema a partir da 4ª falha seguida.

**Architecture:** a função pura `classificarFalha` separa ambiente de código pelo tipo e pelo texto do motivo. Três caminhos passam a consultá-la: o resultado da etapa (`aplicarResultado` mais o serviço), a falha de um gate (`aplicarResultadoDeGate`) e o teste no navegador (turno `testar`). A tela da Fábrica lê as últimas execuções de cada máquina.

**Tech Stack:** Next.js, Prisma/PostgreSQL, Vitest.

**Spec:** [`docs/superpowers/specs/2026-12-03-decidir-travas-claras-design.md`](../specs/2026-12-03-decidir-travas-claras-design.md), decisões D1 e D2, fase 1.

## Global Constraints

- Esperas de ambiente: 5, 15, 30 e 60 min, e 60 min daí em diante.
- Uma falha de ambiente não soma `falhasTecnicas`, não soma falha de gate e não conta para `MAX_FALHAS_DO_TESTE`.
- O motivo desconhecido conta como `codigo`, e o caminho dele não muda.
- A máquina fica com problema a partir da 4ª execução encerrada seguida com falha de ambiente. Nada vai para o Telegram.
- `falhasDeAmbiente` mede só a sequência atual: volta a 0 com qualquer resultado que não seja de ambiente. É um contador de espera, não um teto.

## Review Focus

1. Um ErroDeGit de merge com conflito precisa continuar como `codigo`. Teste em `falhas.spec.ts`.
2. Um motivo de chave ou orçamento (`MOTIVO_*`) é `configuracao` e não pode cair em ambiente por conter "código". Teste em `falhas.spec.ts`.
3. Numa etapa que já tem PR, uma falha de ambiente na correção volta para `pendente` e mantém o `prUrl`. Teste em `etapas.spec.ts`.
4. Uma falha de ambiente no gate não pode bloquear a etapa nem depois de 5 vezes. Teste no `aplicarResultadoDeGate` puro (`gates-da-etapa.spec.ts`) ou na integração.
5. O teste no navegador com 3 falhas de ambiente e 1 de código ainda não está esgotado. Teste em `falhas.spec.ts` sobre `contaParaOTetoDoTeste`.

---

### Task 1: Classificação e espera de ambiente

**Files:**
- Create: `src/modules/fabrica-operacao/falhas.ts` e `falhas.spec.ts`
- Modify: `src/modules/fabrica-operacao/agenda.ts` e `agenda.spec.ts`

**Interfaces:**
- Produces:
  - `type CategoriaDaFalha = 'ambiente' | 'configuracao' | 'codigo' | 'decisao'`
  - `classificarFalha(r: { tipo: string; motivo?: unknown } | null | undefined): CategoriaDaFalha`
  - `ehFalhaDeAmbiente(r): boolean`
  - `contaParaOTetoDoTeste(t: { falhou: boolean; resultado: unknown }): boolean`
  - `problemaDaMaquina(resultados: unknown[]): string | null`, sobre as últimas 4 execuções encerradas, da mais nova para a mais antiga. Devolve o motivo da mais nova, cortado em 120.
  - `proximaTentativaDeAmbiente(falhasDeAmbienteDepois: number, agora: Date): Date` e `RECUOS_DE_AMBIENTE_MIN = [5, 15, 30, 60]`, em `agenda.ts`.

Regras de `classificarFalha`:
- O tipo `erro_de_configuracao` é `configuracao`.
- Com o tipo `falha_tecnica`:
  - os motivos de chave e orçamento são `configuracao`;
  - os padrões de ambiente da spec são `ambiente`;
  - `erro no worker:` com "conflito" ou "conflict" é `codigo`.
- Todo o resto é `codigo`. `decisao` não sai daqui nesta fase.

Os padrões de ambiente são casados como regex no motivo:
- `^erro no worker:`
- `ENOSPC|No space left`
- `^o docker não respondeu a tempo`
- `^não consegui exportar o commit`
- `^verificador:`
- `código 124|estourou o tempo`
- `^prazo de \d+ s estourado`
- `terminou com código \d+ sem resultado`
- `^reconciliação: nada entregue`
- `^o teste no navegador (passou do prazo|não devolveu o resultado)`
- `^o navegador não rodou`
- `^as telas aprovadas não chegaram`

Os motivos de configuração, também casados no motivo:
- `orçamento da chave esgotado`
- `conta da chave de API sem orçamento`
- `chave de API exige agente isolado`
- `tarefa da chave de API sem a chave`
- `pacote com a chave de API`
- `chave de API em conta que não é de API`
- `a chave de API só vale para o Claude`
- `orçamento só vale para a chave do Claude`

- [ ] Testes que falham em `falhas.spec.ts`:
  - um `test.each` com um exemplo real de cada padrão acima, por exemplo `'erro no worker: OSError: [Errno 28] No space left on device'` e `'o Claude terminou com código 1 sem resultado'`, todos dando `ambiente`;
  - `'erro no worker: ErroDeGit: git merge falhou (conflito)'` dá `codigo`;
  - `'execução terminou sem PR'`, `{tipo:'sem_pr'}` e `{tipo:'saida_invalida', motivo:'x'}` dão `codigo`;
  - um `test.each` com os motivos de configuração e com `{tipo:'erro_de_configuracao'}` dá `configuracao`;
  - `null` e `{}` dão `codigo`;
  - `problemaDaMaquina` com 3 de ambiente devolve `null`; com 4 de ambiente devolve o motivo da primeira; com 4 em que uma é `{tipo:'pr_aberto'}` devolve `null`;
  - `contaParaOTetoDoTeste` é `false` para `falhou:false` e para uma falha de ambiente, e `true` para `{falhou:true, resultado:{tipo:'falha_tecnica', motivo:'o navegador falhou: x'}}`.
- [ ] Em `agenda.spec.ts`, `proximaTentativaDeAmbiente` com 1, 2, 3, 4 e 9 falhas espera 5, 15, 30, 60 e 60 min.
- [ ] Rodar `pnpm vitest run src/modules/fabrica-operacao/falhas.spec.ts src/modules/fabrica-operacao/agenda.spec.ts` e ver FAIL. Implementar. Rodar de novo e ver PASS.
- [ ] Commit.

### Task 2: A etapa não trava por ambiente

**Files:**
- Modify: `src/modules/fabrica-operacao/etapas.ts` e `etapas.spec.ts`
- Modify: `prisma/schema.prisma`, com a migration nova `prisma/migrations/20261204120000_falhas_de_ambiente/migration.sql`
- Modify: `src/modules/fabrica-operacao/service.ts` (`paraEtapa`, o resultado de executar perto da linha 2232 e `devolverDesenho`)
- Modify: `src/modules/fabrica-operacao/sincronizacao.ts`, onde `destravarEtapasRetomadas` zera `falhasDeAmbiente` junto com `falhasTecnicas`

**Interfaces:**
- Consumes: `ehFalhaDeAmbiente` e `proximaTentativaDeAmbiente` da Task 1.
- Produces: `Etapa.falhasDeAmbiente: number` e a coluna `EtapaOperacional.falhasDeAmbiente Int @default(0)`.

Comportamento de `aplicarResultado`:
- Para `falha_tecnica` de ambiente, devolve `{ estado: 'pendente', falhasDeAmbiente: +1, motivo: 'esperando a máquina: ' + motivo }` com `falhasTecnicas` e `prUrl` iguais.
- Qualquer outro resultado aplicado a uma etapa em execução zera `falhasDeAmbiente`.

No serviço, a espera fica assim: com `nova.falhasDeAmbiente > linha.falhasDeAmbiente`, usa `proximaTentativaDeAmbiente(nova.falhasDeAmbiente, agora)`; senão, a regra de hoje.

- [ ] Testes que falham em `etapas.spec.ts`:
  - 5 falhas de ambiente seguidas deixam a etapa `pendente`, com `falhasTecnicas` 0 e `falhasDeAmbiente` 5;
  - a etapa com `prUrl` mantém o `prUrl` e volta a `pendente`;
  - depois de 2 de ambiente, um `pr_aberto` deixa `falhasDeAmbiente` em 0;
  - 3 falhas de código continuam bloqueando, como hoje.
  - Ajustar as fábricas de etapa dos specs existentes com `falhasDeAmbiente: 0`.
- [ ] Implementar. Rodar `pnpm prisma migrate dev --create-only --name falhas_de_ambiente`, ou escrever o SQL à mão: `ALTER TABLE "EtapaOperacional" ADD COLUMN "falhasDeAmbiente" INTEGER NOT NULL DEFAULT 0;`. Depois, `pnpm db:generate`.
- [ ] Rodar `pnpm vitest run src/modules/fabrica-operacao` e `pnpm typecheck`, tudo verde.
- [ ] Commit.

### Task 3: O gate não trava por ambiente

**Files:**
- Modify: `src/modules/fabrica-operacao/service.ts`, em `aplicarResultadoDeGate` (por volta das linhas 1730–1770)
- Test: o spec de integração que já cobre o gate, encontrado com `grep -rl "MAX_FALHAS_DE_GATE\|verificação falhou" src tests`

Comportamento: a contagem `falhas` ignora as execuções anteriores de ambiente. Se o `registrado` atual for de ambiente:
- incrementa `falhasDeAmbiente` da etapa;
- grava o motivo `esperando a máquina: …`;
- grava `proximaTentativaEm = proximaTentativaDeAmbiente(falhasDeAmbiente + 1)`;
- nunca bloqueia.

- [ ] Teste de integração que falha: 5 verificações seguidas com `{tipo:'falha_tecnica', motivo:'verificador: docker não respondeu'}` no mesmo SHA deixam a etapa em `aguardando_gates`, sem bloquear. Três `falha_tecnica` com o motivo `x` continuam bloqueando.
- [ ] Implementar. Rodar `pnpm test:integration` no arquivo do gate, verde.
- [ ] Commit.

### Task 4: O teste no navegador não esgota por ambiente

**Files:**
- Modify: `src/modules/fabrica-operacao/planejamento.ts`, perto da linha 744 (oferta do `testar`) e da linha 990 (`tentarDepoisDe` da falha)
- Modify: `src/modules/fabrica-operacao/sincronizacao.ts`, perto da linha 276 (`teste.esgotado`)

**Interfaces:**
- Consumes: `contaParaOTetoDoTeste` e `proximaTentativaDeAmbiente`.

Mudanças:
- As duas contagens passam a buscar `{ falhou, resultado }` e a filtrar com `contaParaOTetoDoTeste`. A da sincronização troca `count` por `findMany` e filtra.
- O `tentarDepoisDe` de um `testar` com falha de ambiente usa `proximaTentativaDeAmbiente(n)`, onde `n` é o número de falhas de ambiente seguidas mais 1.

- [ ] Teste de integração que falha: 4 turnos `testar` com falha de ambiente no mesmo commit não deixam `esgotado` e o turno continua sendo oferecido depois da espera.
- [ ] Implementar. Rodar os testes de integração de planejamento e sincronização, verde.
- [ ] Commit.

### Task 5: Máquina com problema na tela da Fábrica

**Files:**
- Modify: `src/modules/fabrica-operacao/queries.ts`, no select dos workers: `ultimas: execucoes where encerradaEm not null, orderBy encerradaEm desc, take 4, select resultado`
- Modify: `src/modules/fabrica-operacao/painel.ts` e `painel.spec.ts`
- Modify: `src/app/(app)/fabrica/operacao/painel-de-operacao.tsx`

**Interfaces:**
- Consumes: `problemaDaMaquina`.
- Produces: `DadosDoPainel.maquinas[].problema?: string | null` e `Painel.maquinas[].problema: string | null`.

Na tela, segue o padrão da linha do toolkit: `<p className="text-xs text-erro" title="A Fábrica tenta de novo sozinha">Problema na máquina: {m.problema}</p>`.

- [ ] Teste que falha em `painel.spec.ts`: o `problema` passa do dado para a máquina em todos os estados (livre, ocupada e sem sinal).
- [ ] Implementar. Rodar `pnpm vitest run src/modules/fabrica-operacao/painel.spec.ts`, verde.
- [ ] Conferir a tela `/fabrica/operacao` no navegador, em desktop e celular, com a linha aparecendo (D74).
- [ ] Commit.

### Fechamento

- [ ] Rodar `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`, verde.
- [ ] Revisão independente do branch.
- [ ] Abrir o PR.
