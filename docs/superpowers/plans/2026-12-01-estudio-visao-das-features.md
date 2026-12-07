# Visão das features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma tela no Estúdio (`/estudio/visao`) que mostra todas as features aprovadas (planos mestres) com o que está no ar, em execução, esperando o dono e travado, e o motivo de cada parada.

**Architecture:** Só leitura, sem migration. Um modelo puro (`visao.ts`) classifica cada demanda filha e agrega por feature; uma query (`visao-queries.ts`) lê planos `aprovado` e suas filhas e chama o modelo; a tela é um Server Component com um filtro cliente nos contadores. Reaproveita `andamentoDaFilha` (liberação, pendência, dependência) e `rotuloDoEstado`/`inicioDaEspera` (espera da Fábrica) em vez de recriar regras.

**Tech Stack:** Next.js (App Router), Prisma, Vitest (`unit`, `componentes`, integração), Tailwind com tokens semânticos.

**Spec:** desenho aprovado em 01/12/2026 (mockup copiado na Task 4 para `docs/superpowers/specs/2026-12-01-visao-das-features-prototipo/index.html`). Regras vindas de `docs/decisoes-aprovadas.md` (D71 módulos, A16 autorização no servidor, D74 tela conferida no navegador) e `docs/identidade-visual.md`.

## Global Constraints

- Executar a partir de `origin/main` num worktree novo (a branch atual está atrás da P2/P3; `src/app/(app)/estudio` e `src/modules/estudio/plano-mestre*.ts` só existem no main).
- Tudo sob o módulo `estudio` (D71): a página consulta `moduloAtivo('estudio')` como as outras páginas do Estúdio; `estudio` fica atrás de `FLOW_MODULOS_EXTRAS`.
- Leitura exige `exigirPermissao(s, 'desenvolvimento.ler')` e filtra por `escopoDoLeitor` + `podeVerIdeia`, como `obterAndamentoDoPlano`. Nenhuma escrita.
- Componentes não acessam o banco. Cores só por tokens semânticos (`src/lib/ui/tokens.ts`, `globals.css`); nenhum hex nem `bg-blue-600`.
- Sem migration: os campos já existem em `Demanda` (`liberadaEm`, `noArEm`, `encerrada`, `espera`, `esperaMotivo`, `esperaDesde`, `falhasDoTeste`, `planoMestreId`, `ordemNoPlano`, `dependeDe`, `aguardaDecisao`).
- Testes antes do código; antes de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`. `git add` caminho por caminho; nunca push em `main`.
- Texto em português do produto, curto, sem jargão ("Esperando você", "Travada", "No ar", "Em execução", "Não liberada").

## Review Focus

- Leitor sem acesso à ideia: a feature não aparece nem some do total dos contadores (teste na Task 2).
- Plano aprovado cujas filhas foram apagadas (`planoMestreId` vira `null`): feature com 0 filhas não aparece e não quebra a tela (Task 1 e 2).
- Filha com `noArEm` preenchido e `espera` ainda gravada: vale "No ar" (Task 1).
- Filha encerrada sem ir ao ar: aparece como "Encerrada", conta no total e a dependente vira "Esperando você" (Task 1).
- Muitas features: a lista corta em 50 e as "No ar" só entram se a última foi ao ar nos últimos 7 dias (Task 2).

---

## File Structure

- Create `src/modules/estudio/visao.ts` — regras puras: situação da filha, resumo da feature, grupos e contadores.
- Create `src/modules/estudio/visao.spec.ts` — testes unitários do modelo.
- Create `src/modules/estudio/visao-queries.ts` — `obterVisaoDasFeatures`.
- Create `src/modules/estudio/visao-queries.integration.spec.ts` — integração (segue o nome e o local dos testes de integração de `queries.ts` do módulo; conferir o padrão no repo antes de criar).
- Create `src/app/(app)/estudio/visao/page.tsx` — página.
- Create `src/app/(app)/estudio/visao/_componentes/visao.tsx` (cliente, filtro + lista) e `visao.test.tsx`.
- Modify `src/app/(app)/estudio/_componentes/central.tsx` — link "Visão das features" no topo.
- Create `docs/superpowers/specs/2026-12-01-visao-das-features-prototipo/index.html` — mockup aprovado.

---

### Task 1: Modelo puro da visão

**Files:**
- Create: `src/modules/estudio/visao.ts`
- Test: `src/modules/estudio/visao.spec.ts`

**Interfaces:**
- Consumes: `andamentoDaFilha`, `FilhaNaFoto`, `AndamentoDaFilha` de `./plano-mestre`; `rotuloDoEstado`, `TEXTO_DA_ESPERA`, `DemandaNaLista` de `@/modules/demandas/apresentacao`; `inicioDaEspera`, `tempoDeEspera` de `@/modules/demandas/model`.
- Produces:
  - `type SituacaoDaFilha = 'no_ar' | 'travada' | 'espera_voce' | 'em_execucao' | 'nao_liberada' | 'encerrada'`
  - `interface FilhaDaVisao { id: string; ordem: number; titulo: string; href: string; situacao: SituacaoDaFilha; detalhe: string | null; desde: Date | null }`
  - `interface FeatureDaVisao { ideiaId: string; titulo: string; projeto: string; aprovadaEm: Date; filhas: FilhaDaVisao[]; situacao: SituacaoDaFilha; noAr: number; total: number; motivo: { situacao: 'travada' | 'espera_voce' | 'em_execucao'; texto: string; desde: Date | null } | null; foiAoArEm: Date | null }`
  - `type GrupoDaVisao = 'atencao' | 'andamento' | 'no_ar'`
  - `situacaoDaFilha(d: DadosDaFilha, andamento: AndamentoDaFilha): SituacaoDaFilha` onde `DadosDaFilha` é `{ noArEm: Date | null; encerrada: string | null; liberadaEm: Date | null; espera: string | null }`
  - `resumirFeature(filhas: FilhaDaVisao[]): Pick<FeatureDaVisao, 'situacao' | 'noAr' | 'total' | 'motivo' | 'foiAoArEm'>`
  - `grupoDaFeature(f: FeatureDaVisao, agora: Date): GrupoDaVisao | null` (`null` = fora da tela)
  - `contadores(features: FeatureDaVisao[], agora: Date): { travadas: number; esperandoVoce: number; emAndamento: number; noArNoMes: number }` (conta demandas, não features)

- [ ] **Step 1: Write the failing tests** em `visao.spec.ts`:
  - `situacaoDaFilha`: `noArEm preenchido vence espera gravada → no_ar`; `encerrada → encerrada`; `espera 'travada' → travada`; `espera 'teste_falhou' → travada`; `espera 'aprovar_desenho' → espera_voce`; `andamento espera_voce (dependência encerrada) → espera_voce`; `andamento espera_pendencia → espera_voce`; `liberada sem espera → em_execucao`; `não liberada e andamento esperando → nao_liberada`.
  - `resumirFeature`: `prioridade travada > espera_voce > em_execucao > nao_liberada > no_ar` (ex.: `[no_ar, no_ar, em_execucao, travada, nao_liberada]` → `situacao 'travada'`, `noAr 2`, `total 5`, `motivo.texto` igual ao detalhe da travada); `tudo no ar → motivo null e foiAoArEm = a maior data`; `lista vazia → total 0` (a query descarta, o modelo não quebra).
  - `grupoDaFeature`: `travada ou espera_voce → atencao`; `em_execucao ou nao_liberada → andamento`; `tudo no ar há 6 dias → no_ar`; `tudo no ar há 8 dias → null`; `total 0 → null`.
  - `contadores`: `soma demandas por situação em todas as features`; `noArNoMes só conta noArEm do mês de agora, fuso America/Sao_Paulo`.

- [ ] **Step 2: Run** `pnpm test src/modules/estudio/visao.spec.ts` → FAIL (módulo não existe).

- [ ] **Step 3: Implement** `visao.ts` com as assinaturas acima. `detalhe` da filha: travada → `esperaMotivo ?? TEXTO_DA_ESPERA[espera]` (+ " · N falhas no teste" quando `falhasDoTeste > 0`); espera_voce → texto de `TEXTO_DA_ESPERA` ou o `rotulo` do `andamento`; em_execucao → `rotuloDoEstado(...).texto`; nao_liberada → `rotulo` do `andamento` ("Depois da 1 no ar"); no_ar/encerrada → rótulo do `andamento`. `desde` = `inicioDaEspera` nas esperas, `liberadaEm` na execução. `FilhaDaVisao` recebe esses dados já montados pela query (Task 2); aqui só `situacaoDaFilha`, `resumirFeature`, `grupoDaFeature`, `contadores` e uma `montarDetalheDaFilha(d, andamento)` pura que a query chama.

- [ ] **Step 4: Run** o mesmo comando → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/estudio/visao.ts src/modules/estudio/visao.spec.ts
git commit -m "feat(estudio): regras da visão das features"
```

### Task 2: Query da visão

**Files:**
- Create: `src/modules/estudio/visao-queries.ts`
- Test: `src/modules/estudio/visao-queries.integration.spec.ts`

**Interfaces:**
- Consumes: Task 1; `exigirPermissao`, `escopoDoLeitor`, `podeVerIdeia` (mesmos imports de `plano-mestre-queries.ts`); `paraDemandaNaLista` e `SELECAO_DA_DEMANDA_NA_LISTA` de `@/modules/demandas/queries`.
- Produces: `obterVisaoDasFeatures(s: Sujeito, agora: Date): Promise<{ features: FeatureDaVisao[]; contadores: ReturnType<typeof contadores> }>` — features já filtradas por permissão, sem as de grupo `null`, ordenadas por grupo (`atencao`, `andamento`, `no_ar`) e dentro do grupo pela espera mais antiga, máximo 50.

- [ ] **Step 1: Write the failing test** (integração, com o banco de teste): cria projeto, repositório, ideia e plano `aprovado` com 3 filhas (no ar, travada com `espera: 'travada'`, não liberada com `dependeDe`); espera: `features[0].situacao === 'travada'`, `noAr === 1`, `total === 3`, `motivo.texto` com o `esperaMotivo`. Casos: `plano em consolidando não aparece`; `plano aprovado sem filhas não aparece`; `leitor sem acesso à ideia (outro cliente) recebe lista vazia e contadores zerados`; `sem desenvolvimento.ler lança`; `tudo no ar há 8 dias fora, há 6 dias dentro`; `corta em 50`.

- [ ] **Step 2: Run** `set -a && source .env && set +a && pnpm test:integration src/modules/estudio/visao-queries` → FAIL.

- [ ] **Step 3: Implement** `obterVisaoDasFeatures`: uma query `planoMestre.findMany({ where: { estado: 'aprovado' }, select: { ideiaId, titulo, aprovadoEm, projeto (nome), ideia: { clienteId, projetoId }, demandas: { orderBy ordemNoPlano, select: { ...SELECAO_DA_DEMANDA_NA_LISTA, ordemNoPlano, dependeDe, aguardaDecisao, liberadaEm, esperaMotivo, falhasDoTeste } } } })`; filtra por `podeVerIdeia`; busca as pendências abertas de todas as ideias numa só query (`registroDaIdeia`, `tipo: 'pendencia'`, `estado: 'aberta'`) para o `andamentoDaFilha`; monta `FilhaDaVisao` e `FeatureDaVisao`; aplica `grupoDaFeature`, ordena e corta. Sem N+1.

- [ ] **Step 4: Run** o mesmo comando → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/estudio/visao-queries.ts src/modules/estudio/visao-queries.integration.spec.ts
git commit -m "feat(estudio): leitura da visão das features"
```

### Task 3: Tela

**Files:**
- Create: `src/app/(app)/estudio/visao/page.tsx`
- Create: `src/app/(app)/estudio/visao/_componentes/visao.tsx`
- Test: `src/app/(app)/estudio/visao/_componentes/visao.test.tsx`

**Interfaces:**
- Consumes: `obterVisaoDasFeatures` (Task 2); `BadgeDeEstado`/`TomDeEstado` de `@/lib/ui/badge-de-estado`; `EstadoVazio` de `@/lib/ui/estado-vazio`; `Atualizar` de `../../[ideiaId]/plano/_componentes/atualizar` (recarrega a cada `ATUALIZAR_A_CADA_MS`; se não for reutilizável direto, extrair para `src/app/(app)/estudio/_componentes/atualizar.tsx` e apontar o plano mestre para ele).
- Produces: `<Visao dados={...} />` (cliente) e a rota `/estudio/visao`.

- [ ] **Step 1: Write the failing tests** (`componentes`, Testing Library), com dados do desenho aprovado: `mostra os quatro contadores`; `clicar em Travadas deixa só a feature com filha travada e marca aria-pressed`; `clicar de novo limpa o filtro`; `feature travada vem aberta e mostra o motivo e "parada há 2 dias"`; `filha não liberada diz o que a libera`; `a barra tem um segmento por filha e aria-label com as contagens`; `lista vazia mostra o EstadoVazio "Nenhuma feature aprovada ainda"`; `filha travada tem link "Abrir demanda" para /demandas/<id>`.

- [ ] **Step 2: Run** `pnpm test "src/app/(app)/estudio/visao"` → FAIL.

- [ ] **Step 3: Implement.** `page.tsx` segue `plano/page.tsx`: `obterSessao` (nula → `redirect('/entrar')`), módulo `estudio` ativo (senão `notFound()`), chama `obterVisaoDasFeatures(sessao.sujeito, new Date())`, renderiza `<Atualizar />` + `<Visao />` + `<AbasDoEstudio atual="estudio" />`. `Visao` usa `<details>` por feature (aberta quando o grupo é `atencao`), segmentos coloridos por tom (`sucesso`, `execucao`, `erro`, `atencao`, neutro), contadores como botões `aria-pressed`, grupos "Pedem atenção / Em andamento / No ar nos últimos 7 dias", legenda. Uma única ação por filha parada: link "Abrir demanda" (a decisão acontece na página da demanda, `faixa-da-espera`); o botão "Decidir" do mockup vira esse mesmo link com texto "Decidir" quando a situação é `espera_voce` e "Abrir demanda" quando é `travada`. Conforme o mockup aprovado.

- [ ] **Step 4: Run** o mesmo comando → PASS.

- [ ] **Step 5: Commit**

```bash
git add "src/app/(app)/estudio/visao"
git commit -m "feat(estudio): tela da visão das features"
```

### Task 4: Entrada na Central, mockup e conferência

**Files:**
- Modify: `src/app/(app)/estudio/_componentes/central.tsx` (link "Visão das features" ao lado do título, para `/estudio/visao`)
- Modify: `src/app/(app)/estudio/_componentes/central.test.tsx` (se existir; senão o teste de `central`) — `mostra o link para a visão`
- Create: `docs/superpowers/specs/2026-12-01-visao-das-features-prototipo/index.html` (cópia do mockup aprovado: `/private/tmp/claude-501/-Users-paulorhyankuster-projects-Kustertech-flow/8b47cc93-f640-4a2f-ac18-e0d0ac01c3e3/scratchpad/visao-das-features.html`)

- [ ] **Step 1: Write the failing test** do link na Central; **Step 2:** rodar e ver falhar; **Step 3:** implementar o link e copiar o mockup; **Step 4:** rodar e ver passar.

- [ ] **Step 5: Conferir no navegador (D74):** `pnpm build`, subir o app com o banco de teste semeado com as quatro features do mockup, abrir `/estudio/visao` em desktop e celular, claro e escuro; conferir filtro, barra, motivo e links. Anexar captura de tela ao PR.

- [ ] **Step 6: Gate completo e PR:** `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration`; abrir PR (nunca push em `main`); revisão independente antes do merge.

```bash
git add "src/app/(app)/estudio/_componentes/central.tsx" "src/app/(app)/estudio/_componentes/central.test.tsx" docs/superpowers/specs/2026-12-01-visao-das-features-prototipo/index.html
git commit -m "feat(estudio): link da visão das features na Central"
```

---

## Self-review

- Cobertura do desenho: contadores filtrantes (T3), grupos e ordem (T1/T2), barra por filha (T3), motivo e "há quanto tempo" (T1 `desde`, T3), filhas e "libera quando…" (T1 `detalhe`, T3), link para a demanda (T3), tema/celular (T4 passo 5).
- Tipos: `SituacaoDaFilha`, `FilhaDaVisao`, `FeatureDaVisao`, `GrupoDaVisao`, `contadores` usados com os mesmos nomes nas três tasks.
- Decisões novas que o desenho deixou abertas: os contadores contam demandas, não features; "No ar este mês" usa `noArEm` no mês corrente em America/Sao_Paulo; features sem plano mestre aprovado (demandas soltas) ficam fora desta tela; os botões "Decidir" e "Abrir demanda" são um link só para a página da demanda.
