# Reorganização F0 · Estancar — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** tirar do dono as falhas técnicas e mostrar no Início, em segundos, o que espera por ele e quanto falta em cada plano, sem mudar o motor da Fábrica.

**Architecture:** O plantão da F0 é feito de regras: funções puras em `model.ts` e um passo novo no worker TS do Flow. Agente de plantão só entra na F2. O Decidir passa a separar o que é do dono do que é do plantão. Avisos do plantão são gravados uma vez em `EventoOperacional` e enviados pelo Telegram. O Início troca seus blocos pelos três da opção A, lendo consultas que já existem.

**Tech Stack:** Next.js 16, Prisma 7 + Postgres, Vitest (unit, componentes, integração), worker TS (`src/worker`), kit Python (`fabrica/worker`, stdlib).

**Spec:** [`docs/superpowers/specs/2026-12-07-reorganizacao-do-flow-design.md`](../specs/2026-12-07-reorganizacao-do-flow-design.md). Esta é a linha F0 da seção 10; a cerca está na seção 6.3 e o Início na seção 8. Decisões D90–D99 em `docs/decisoes-aprovadas.md`.

## Global Constraints

- O repositório é público. Nenhum dado de cliente, token, IP ou e-mail em código, teste ou documento. Nos testes, use o IP de documentação `203.0.113.10`.
- Regra de negócio é função pura em `src/modules/<m>/model.ts`, com teste unitário escrito antes (CLAUDE.md). Escrita passa por `service` e o serviço revalida o estado.
- Cores só por tokens semânticos (`src/lib/ui/tokens.ts`, `globals.css`): nada de hex nem de classe de cor literal.
- D74: o Início (Task 7) só é codificado depois de o desenho ser aprovado pelo dono, e é conferido no navegador, em desktop e mobile, com capturas.
- Cerca do plantão (D92): sozinho, o plantão só tenta de novo e avisa. Nesta fase ele não apaga, não mexe em segredo e não gasta.
- Texto do Telegram (D84): o que aconteceu, o nome do projeto e um link para o Flow. Nunca trecho de log, código ou dado de cliente.
- Toda migration tem timestamp maior que a última do `main`, que hoje é `20261218000001`. Use `20261219000000`, `…01` e `…02`.
- Antes de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`. Quando a task toca banco, rode também `DATABASE_URL_TEST=…/kustertech_flow_test_f0 pnpm test:integration -- <arquivo>`, num banco próprio. Kit Python: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_*.py'`.
- Um PR por task, com o rótulo `fila`. Nunca `git add -A`. Nunca mergear à mão.

## Review Focus

1. Chega um commit novo enquanto a nova tentativa espera: a tentativa do commit velho não pode publicar por cima do novo (teste na Task 1).
2. Falha permanente parecida com falha de rede, como `Permission denied (publickey)` (chave revogada), não é passageira: vai ao conserto, como hoje (teste na Task 1).
3. Telegram sem configuração ou fora do ar não derruba o ciclo do worker. O aviso continua aparecendo no Início (teste na Task 3).
4. O mesmo problema visto a cada ciclo de 30 s gera um aviso só (teste na Task 3).
5. Um item técnico que sai do Decidir não some: aparece no Início como "o plantão não conseguiu", com o link de hoje (teste na Task 7).

---

### Task 1: Publicação que falhou por rede tenta de novo sozinha

**Files:**
- Modify: `src/modules/fila-de-publicacao/model.ts`, ao lado de `aposFalha` (≈ linha 368)
- Modify: `src/modules/fila-de-publicacao/worker.ts`: `falhar` (≈ 721) e `processarFilaDePublicacao` (≈ 1110)
- Modify: `src/modules/fila-de-publicacao/recepcao.ts`: `registrarChegada` (≈ 87)
- Modify: `prisma/schema.prisma` (`PedidoDePublicacao`). Create: `prisma/migrations/20261219000000_publicacao_nova_tentativa/migration.sql`
- Test: `src/modules/fila-de-publicacao/model.spec.ts`, `tests/integration/fila-de-publicacao-worker.spec.ts`

**Interfaces:**
- Produces:
  - `ESPERAS_DA_NOVA_TENTATIVA_MS: readonly number[] = [120_000, 600_000, 1_800_000]` (2, 10 e 30 min);
  - `ehFalhaPassageira(trecho: string): boolean`;
  - `novaTentativa(e: { trecho: string; tentativa: number }): { esperaMs: number } | null`;
  - colunas `PedidoDePublicacao.tentativa Int @default(0)` e `PedidoDePublicacao.novaTentativaEm DateTime?`;
  - evento `EventoOperacional { entidade: 'repositorio', tipo: 'plantao_nova_tentativa', idExterno: 'plantao-publicacao:<pedidoId>' }`, que a Task 7 conta.

- [ ] **Step 1: testes unitários que falham**

```ts
describe('ehFalhaPassageira', () => {
  test.each([
    'ssh: connect to host 203.0.113.10 port 22: Connection timed out',
    'kex_exchange_identification: read: Connection reset by peer',
    'Could not resolve host: github.com',
    'curl: (22) The requested URL returned error: 502 Bad Gateway',
  ])('passageira: %s', (t) => expect(ehFalhaPassageira(t)).toBe(true))
  test.each([
    'root@203.0.113.10: Permission denied (publickey).',
    'npm ERR! code ELIFECYCLE',
    'Error: Cannot find module',
  ])('não passageira: %s', (t) => expect(ehFalhaPassageira(t)).toBe(false))
})
describe('novaTentativa', () => {
  const rede = 'ssh: connect to host 203.0.113.10 port 22: Connection timed out'
  test('1ª, 2ª e 3ª tentativas esperam 2, 10 e 30 min', () => {
    expect(novaTentativa({ trecho: rede, tentativa: 0 })).toEqual({ esperaMs: 120_000 })
    expect(novaTentativa({ trecho: rede, tentativa: 2 })).toEqual({ esperaMs: 1_800_000 })
  })
  test('depois da 3ª, ou sem ser passageira, não tenta', () => {
    expect(novaTentativa({ trecho: rede, tentativa: 3 })).toBeNull()
    expect(novaTentativa({ trecho: 'npm ERR! code ELIFECYCLE', tentativa: 0 })).toBeNull()
  })
})
```

- [ ] **Step 2:** `pnpm vitest run --project unit src/modules/fila-de-publicacao/model.spec.ts`. Esperado: FAIL, porque as funções ainda não existem.
- [ ] **Step 3:** implemente as duas funções em `model.ts`. `ehFalhaPassageira` testa, sem diferenciar maiúsculas de minúsculas: `Connection timed out`, `Connection (refused|reset)`, `port 22`, `kex_exchange_identification`, `Could not resolve host`, `Temporary failure in name resolution`, `Broken pipe`, `ETIMEDOUT`, `ECONNRESET`, `50[234]`. `Permission denied` sempre faz a função devolver `false`.
- [ ] **Step 4:** rode de novo. Esperado: PASS.
- [ ] **Step 5: testes de integração que falham**, em `fila-de-publicacao-worker.spec.ts`:
  - `falha passageira não abre conserto e marca nova tentativa`: o run falha e `lerFimDoLog` devolve a linha de SSH. Esperado: fila NORMAL, nenhum `PedidoDeConserto`, `novaTentativaEm` igual a agora + 2 min e um evento `plantao_nova_tentativa`.
  - `no horário, cria o pedido de novo com o mesmo commit e tentativa 1`: avance o relógio e rode o ciclo.
  - `quarta falha passageira segue para o conserto`.
  - `pedido mais novo na fila cancela a nova tentativa do commit velho`: `novaTentativaEm` volta a nulo e nenhum pedido é criado.
- [ ] **Step 6:** rode só esse arquivo de integração. Esperado: FAIL.
- [ ] **Step 7:** implemente.
  - Acrescente as duas colunas no schema e na migration.
  - `registrarChegada` ganha `opcoes?: { tentativa?: number }`, gravado no pedido criado.
  - Em `falhar`, leia `lerFimDoLog` antes de `aposFalha` quando houver execução, e reaproveite o trecho para o conserto.
  - Se `novaTentativa` devolver espera, grave `novaTentativaEm` e o evento, e não chame `aposFalha`.
  - Novo passo `dispararNovasTentativas(agora)` no começo de `processarFilaDePublicacao`. Para cada pedido FALHOU com `novaTentativaEm <= agora`: se já existir um pedido mais novo do repositório, apenas zere `novaTentativaEm`. Senão, chame `registrarChegada(..., { sistema: true }, ..., { tentativa: anterior + 1 })` e zere `novaTentativaEm`.
- [ ] **Step 8:** rode o arquivo de integração e os gates. Esperado: PASS.
- [ ] **Step 9:** commit `feat(publicacao): falha de rede tenta de novo sozinha (F0)` e PR com o rótulo `fila`.

### Task 2: Conserto da rodada da noite aprovado sem o dono

**Files:**
- Modify: `src/modules/fabrica-operacao/turnos.ts` (`PlanoParaAPolitica`, `motivosParaODono`, ≈ 235)
- Modify: `src/modules/fabrica-operacao/planejamento.ts` (≈ 1295–1317)
- Modify: `src/modules/fabrica-operacao/rodada-service.ts`
- Test: `src/modules/fabrica-operacao/turnos.spec.ts`, `tests/integration/fabrica-operacao-rodada.spec.ts`

**Interfaces:**
- Produces:
  - `PlanoParaAPolitica.daRodadaDaNoite?: boolean`;
  - `ehDaRodadaDaNoite(tx: Tx, demandaId: string): Promise<boolean>`, em `rodada-service.ts`. Devolve verdadeiro quando existe um `EventoOperacional` de tipo `rodada_vermelha` com `dados.demandaId` igual ao da demanda.

- [ ] **Step 1: testes unitários que falham**
  - `plano da rodada com crítico "ajustar" e comando fora da lista não chama o dono`: `motivosParaODono({ ...base, daRodadaDaNoite: true, critica: 'ajustar', etapas: [{ tipo: 'implementacao', verificacao: 'pnpm test:integration', arquivos: ['src/a.ts'] }] })` devolve `[]`.
  - `plano da rodada que mexe em arquivo de SEMPRE_O_DONO ainda chama o dono`: com o arquivo `.env.production`, devolve uma lista que contém `'O plano mexe em um arquivo que só você libera: .env.production'`.
- [ ] **Step 2:** rode `turnos.spec.ts`. Esperado: FAIL.
- [ ] **Step 3:** em `motivosParaODono`, quando `e.daRodadaDaNoite` for verdadeiro, devolva só os motivos de `doDono`.
- [ ] **Step 4:** rode de novo. Esperado: PASS.
- [ ] **Step 5: teste de integração que falha**, `conserto da rodada é aprovado pela política com crítico "ajustar"`. Monte a rodada vermelha com `receberRodadaDaNoite`, o resultado do planejador e uma crítica `ajustar`. Esperado: plano aprovado e nenhum item `planejamento` no Decidir.
- [ ] **Step 6:** implemente `ehDaRodadaDaNoite` e passe o resultado para `PlanoParaAPolitica` em `planejamento.ts`.
- [ ] **Step 7:** rode a integração e os gates. Esperado: PASS.
- [ ] **Step 8:** commit `feat(fabrica): conserto da rodada da noite não espera o dono (D92, F0)` e PR com `fila`.

O "não repetir do zero o mesmo prazo estourado" da spec já está no `main` (#461: o trabalho parcial vai para um ramo de reserva e o prazo estourado é falha de ambiente). Esta task não mexe nisso. A trava de ambiente que vence 3 voltas deixa de ir ao dono pela Task 4: ela é `tecnico` e vira aviso do plantão.

### Task 3: Aviso do plantão, uma vez, no Telegram

**Files:**
- Create: `src/modules/avisos/model.ts`, `src/modules/avisos/telegram.ts`, `src/modules/avisos/service.ts`
- Create: `src/modules/avisos/model.spec.ts`, `src/modules/avisos/telegram.spec.ts`, `tests/integration/avisos.spec.ts`
- Modify: `.env.example` (as duas variáveis, sem valor), `docker-compose*.yml` (repassar as variáveis ao `web` e ao `worker`)

**Interfaces:**
- Produces:
  - `interface AvisoDoPlantao { chave: string; titulo: string; projeto: string | null; href: string }`;
  - `textoDoAviso(a: AvisoDoPlantao, urlDoFlow: string): string`;
  - `enviarTelegram(texto: string, deps?: { fetch?: typeof fetch; env?: Record<string, string | undefined> }): Promise<'enviado' | 'sem_configuracao' | 'falhou'>`, que lê `FLOW_TELEGRAM_TOKEN` e `FLOW_TELEGRAM_CHAT`;
  - `avisarUmaVez(a: AvisoDoPlantao, agora: Date): Promise<'novo' | 'repetido'>`, que grava `EventoOperacional { idExterno: 'aviso:' + chave, entidade: 'aviso', entidadeId: chave, tipo: 'aviso_do_plantao', origem: 'flow', dados: a }`.

- [ ] **Step 1: testes que falham**
  - `textoDoAviso` não contém nada além de `titulo`, `projeto` e o link montado com `href`.
  - `enviarTelegram`, com `fetch` falso:
    - sem as variáveis, devolve `'sem_configuracao'` e não chama o `fetch`;
    - com resposta 500 ou exceção, devolve `'falhou'` sem lançar;
    - com resposta 200, faz POST em `https://api.telegram.org/bot<token>/sendMessage` com `{ chat_id, text, disable_web_page_preview: true }`;
    - o token nunca aparece no que é registrado em log.
  - `avisarUmaVez` (integração):
    - na primeira chamada devolve `'novo'` e manda uma mensagem;
    - na segunda chamada, com a mesma chave, devolve `'repetido'` e não manda nada;
    - com o Telegram falhando, devolve `'novo'` e o evento fica gravado.
- [ ] **Step 2:** rode os testes. Esperado: FAIL.
- [ ] **Step 3:** implemente.
  - `enviarTelegram` tem um prazo de 10 s, montado com `AbortController`.
  - `avisarUmaVez` cria o evento. Se der violação de unicidade, devolve `'repetido'`, usando o `ehUnicoRepetido` que já existe em `fabrica-operacao`. Só depois de criar o evento chama `enviarTelegram`.
  - D84: o envio é exceção já aprovada à D70.
- [ ] **Step 4:** rode os testes e os gates. Esperado: PASS.
- [ ] **Step 5:** commit `feat(avisos): aviso do plantão uma vez, pelo Telegram (D84, F0)` e PR com `fila`.

### Task 4: Decidir só com o que é do dono

**Files:**
- Modify: `src/modules/decidir/model.ts` (`TipoDeItem`, ≈ 22; `montarPilha`, ≈ 875)
- Modify: `src/modules/decidir/queries.ts` (`obterPilha`, ≈ 350; `contarPilha`, ≈ 440)
- Modify: `src/worker/tarefas.ts`: novo passo `avisarDoPlantao`
- Test: `src/modules/decidir/model.spec.ts`, `tests/integration/decidir-queries.spec.ts`, `tests/integration/avisos.spec.ts`

**Interfaces:**
- Consumes: `avisarUmaVez` e `AvisoDoPlantao` (Task 3).
- Produces:
  - `type ClasseDoItem = 'negocio' | 'aprovar_plano' | 'conferir_tela' | 'tecnico'`;
  - `classeDoItem(item: ItemDaPilha): ClasseDoItem`;
  - `separarPilha(itens: ItemDaPilha[]): { doDono: ItemDaPilha[]; doPlantao: ItemDaPilha[] }`.
  - `obterPilha` devolve as duas listas. `contarPilha` conta só `doDono`.

- [ ] **Step 1: teste unitário em tabela que falha** (`classeDoItem`), um caso por linha da classificação:

| Item | Classe |
|---|---|
| `trava` com `MOTIVO_CONFERIR_TELAS` | `conferir_tela` |
| `trava` de código | `tecnico` |
| `publicacao` `parado-…` | `tecnico` |
| `planejamento` com momento `aprovar` | `aprovar_plano` |
| `planejamento` com momento `pergunta` | `negocio` |
| `planejamento` com momento `aviso` | `tecnico` |
| `etapa_parada` com `tela_nova` | `conferir_tela` |
| `etapa_parada` com `falhas_seguidas` | `tecnico` |
| `desenho` | `conferir_tela` |
| `pedido` e `triagem` | `negocio` |
| `concluir_etapa` | `tecnico` |
| `reuniao` | `negocio` |

  Aviso de publicação que pede para aprovar o merge de arquivo protegido (`pr-do-conserto-…`, se for esse o caso; confira em `apresentacao.ts`) fica `aprovar_plano`. Ressalva de publicação fica `negocio`.
- [ ] **Step 2:** rode. Esperado: FAIL.
- [ ] **Step 3:** implemente `classeDoItem` e `separarPilha`. `obterPilha` passa a devolver `{ doDono, doPlantao, ... }`. Os usos (`/decidir`, `layout.tsx:26`, `inicio/queries.ts:439`) leem `doDono`.
- [ ] **Step 4: integração que falha**
  - `item técnico não conta no menu nem aparece no Decidir`: uma trava `falhas_seguidas` e um pedido. Esperado: `contarPilha` igual a 1.
  - `avisarDoPlantao manda um aviso por item técnico, uma vez`: dois ciclos, um só evento `aviso_do_plantao`. A chave é `item:<id do item>` e o `href` é o link que o item já tem.
- [ ] **Step 5:** implemente o passo `avisarDoPlantao` em `src/worker/tarefas.ts`. Ele lê `doPlantao` e chama `avisarUmaVez` para cada item.
- [ ] **Step 6:** rode a integração e os gates. Esperado: PASS.
- [ ] **Step 7:** commit `feat(decidir): só negócio, aprovar plano e conferir tela chegam ao dono (D93, F0)` e PR com `fila`.

### Task 5: Login vencido chega ao Flow e avisa uma vez

Comece só depois que o PR #472 estiver no `main`: ele mexe nos mesmos arquivos.

**Files:**
- Modify: `fabrica/worker/flow.py` (cabeçalhos do pedido de tarefa, ≈ 126) e `fabrica/worker/worker.py` (`_com_login_vencido`, ≈ 440)
- Modify: `src/app/api/fabrica/operacao/tarefas/route.ts` (≈ 16)
- Modify: `src/modules/fabrica-operacao/contas.ts` (função pura nova) e `src/modules/fabrica-operacao/service.ts` (onde a rota grava `WorkerDaFabrica.contas`; `contextoDeContas` ≈ 283)
- Modify: `prisma/schema.prisma` (`WorkerDaFabrica`). Create: `prisma/migrations/20261219000002_worker_login_vencido/migration.sql`
- Test: `fabrica/worker/testes_flow.py`, `src/modules/fabrica-operacao/contas.spec.ts`, `tests/integration/fabrica-operacao-contas.spec.ts`

**Interfaces:**
- Consumes: `avisarUmaVez` (Task 3).
- Produces:
  - cabeçalho `X-Fabrica-Login-Vencido: <conta>,<conta>`, com as contas dentro da espera do #468;
  - coluna `WorkerDaFabrica.loginVencido String[] @default([])`;
  - `mudancasDeLogin(antes: string[], agora: string[]): { venceram: string[]; voltaram: string[] }`.

- [ ] **Step 1: testes que falham**
  - Python: `test_pedido_de_tarefa_leva_contas_com_login_vencido` (o cabeçalho aparece só quando há conta vencida).
  - TS unitário:
    - `mudancasDeLogin(['a'], ['a', 'b'])` devolve `{ venceram: ['b'], voltaram: [] }`;
    - `mudancasDeLogin(['a'], [])` devolve `{ venceram: [], voltaram: ['a'] }`.
  - Integração:
    - pedido de tarefa com o cabeçalho grava `loginVencido` e um único `aviso_do_plantao`, com chave `login-vencido:<conta>:<workerId>:<ISO do minuto da detecção>`;
    - na segunda chamada igual, nenhum aviso novo;
    - quando a conta volta, grava o evento `aviso_resolvido`.
  - O nome da conta passa pela mesma validação de `X-Fabrica-Contas`. Valor fora do formato é ignorado.
- [ ] **Step 2:** rode. Esperado: FAIL.
- [ ] **Step 3:** implemente o cabeçalho no kit, a leitura na rota, a coluna, `mudancasDeLogin` e as chamadas de `avisarUmaVez` e de resolução.
- [ ] **Step 4:** rode o kit, a integração e os gates. Esperado: PASS.
- [ ] **Step 5:** commit `feat(fabrica): login vencido chega ao Flow e avisa uma vez (F0)` e PR com `fila`. Depois do merge, atualize o kit na oficina e no Mac (veja Implantação).

### Task 6: Projeto novo nasce no motor novo

**Files:**
- Modify: `prisma/schema.prisma:135`. Create: `prisma/migrations/20261219000001_motor_padrao_v2/migration.sql` (`ALTER TABLE "Projeto" ALTER COLUMN "motorPadrao" SET DEFAULT 'v2';`)
- Modify: os testes de integração que criam projeto e esperam o legado, com `motorPadrao: 'legado'` explícito
- Test: `tests/integration/projetos.spec.ts`

- [ ] **Step 1:** teste que falha, `criarProjeto sem motor nasce v2`.
- [ ] **Step 2:** rode. Esperado: FAIL.
- [ ] **Step 3:** mude o default no schema e na migration.
- [ ] **Step 4:** rode `pnpm test:integration` inteiro no banco próprio. Corrija só os testes que dependiam do default, pondo `motorPadrao: 'legado'` explícito. Esperado: PASS.
- [ ] **Step 5:** commit `feat(projetos): projeto novo nasce no motor v2 (F0)` e PR com `fila`.

### Task 7: Início opção A

**Files:**
- Create: `src/modules/inicio/inicio-a.ts` (consulta) e `src/modules/inicio/inicio-a-model.ts` (montagem pura)
- Create: `src/app/(app)/_inicio/espera-voce-a.tsx`, `planos-andando.tsx`, `placar-do-dia.tsx`, com os respectivos `*.test.tsx`
- Modify: `src/app/(app)/page.tsx` (passa a renderizar só os três blocos; os componentes antigos saem da página e o código deles é apagado na F4)
- Test: `src/modules/inicio/inicio-a-model.spec.ts`, `tests/integration/inicio.spec.ts`

**Interfaces:**
- Consumes:
  - `obterPilha().doDono` e `doPlantao` (Task 4);
  - `classeDoItem` (Task 4);
  - `obterVisaoDasFeatures(s, agora)` (`estudio/visao-queries.ts:33`, `FeatureDaVisao { noAr, total, etapa, situacao }`);
  - `listarIdeias` (`estudio/queries.ts:98`);
  - `Demanda.noArEm`, `PedidoDePublicacao.tentativa` (Task 1);
  - `resolvidosSozinhosHoje(agora)` (`decidir/queries.ts:339`);
  - `cartoesDasCotas(agora)` (`queries-das-cotas.ts:30`).
- Produces:

```ts
interface InicioA {
  esperaVoce: { id: string; titulo: string; classe: Exclude<ClasseDoItem, 'tecnico'>; href: string }[]
  planos: { id: string; titulo: string; projeto: string; noAr: number; total: number; fase: string }[]
  conversando: { id: string; titulo: string; projeto: string | null }[]
  placar: {
    noArHoje: number
    plantaoResolveuHoje: number
    plantaoNaoConseguiu: { id: string; titulo: string; href: string }[]
    cotas: { conta: string; tokens7d: number; estado: string }[]
  }
}
```

- [ ] **Step 1: desenho (D74).** Faça o desenho dos três blocos com os tokens de `globals.css`, em desktop e mobile:
  - estado com itens e estado vazio ("Nada espera você agora.");
  - plano com a barra "N de M no ar";
  - placar com "o plantão não conseguiu".

  Mostre ao dono e **pare até ele aprovar**. Guarde o desenho aprovado em `docs/superpowers/specs/desenhos/2026-12-07-inicio-a/`, com dados de exemplo genéricos e sem cliente.
- [ ] **Step 2: testes que falham.**
  - `inicio-a-model.spec.ts`:
    - item técnico nunca entra em `esperaVoce`;
    - feature com `situacao` encerrada não entra em `planos`;
    - ideia `explorando` entra em `conversando`;
    - `plantaoNaoConseguiu` traz o título e o `href` do item técnico.
  - Componentes: render do vazio, da barra (`aria-valuenow`) e do número grande.
  - `inicio.spec.ts`:
    - com uma demanda `noArEm` hoje e outra ontem, `noArHoje` é 1;
    - com um pedido `tentativa = 1` PUBLICADO hoje, `plantaoResolveuHoje` conta 1, somado a `resolvidosSozinhosHoje`.
- [ ] **Step 3:** rode. Esperado: FAIL.
- [ ] **Step 4:** implemente a montagem pura, a consulta e os três componentes, reaproveitando `BarraDeProgresso`, `QuadroDeMetrica`, `TituloDeSecao` e `EstadoVazio` de `src/lib/ui`. Troque o conteúdo de `page.tsx`.
- [ ] **Step 5:** rode os testes e os gates. Esperado: PASS.
- [ ] **Step 6: conferência no navegador (D74).** Abra `/` em desktop e mobile, compare com o desenho aprovado e guarde as capturas no PR.
- [ ] **Step 7:** commit `feat(inicio): Início opção A — espera você, planos andando, placar (D93, F0)` e PR com `fila`.

---

## Ordem e paralelismo

As Tasks 1, 2, 3 e 6 são independentes. Elas mexem em arquivos diferentes, exceto o schema, e cada migration tem o seu timestamp.

- A Task 4 depende da 3.
- A Task 5 depende da 3 e do #472.
- A Task 7 depende das 1, 4 e do desenho aprovado.

## Implantação

1. Os merges seguem a fila. O timer da oficina publica a imagem, e as migrations rodam no deploy.
2. Telegram:
   - Copie o `docker-compose*.yml` novo para `~devops/flow` (o compose não se atualiza sozinho) e ponha `FLOW_TELEGRAM_TOKEN` e `FLOW_TELEGRAM_CHAT` no `.env` da oficina.
   - **Os valores vêm do dono** (é o bot das VPS). Não leia o bot de outra configuração sem o OK dele.
   - Sem os valores, tudo funciona e o aviso fica só no Início.
3. Task 5: atualize o kit na oficina (`~/fabrica-2/kit`: `git pull` e reinício dos `fabrica-worker*`) e no Mac (`~/.fabrica/kit`: `git checkout main`, `git pull` e `launchctl kickstart -k` dos workers).

## Aceite da F0 (da spec)

- Uma semana sem item técnico chegando ao dono. Meça pelos eventos `aviso_do_plantao` contra os itens `doDono`.
- Uma falha de publicação simulada por rede volta sozinha. Use o repositório `fabrica-teste` e um passo que falhe com timeout de SSH na primeira tentativa.
- O Início aprovado no navegador, em desktop e mobile.
