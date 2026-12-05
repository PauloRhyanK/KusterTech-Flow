# Esteira F2a — Verificação sobre o main atual e fila de merge — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O Flow só mergeia um PR da Fábrica por vez em cada repositório. Cada merge acontece depois de uma
verificação do PR juntado com o main **atual**. As verificações não disputam a máquina, e um PR de etapa
superada é fechado.

**Architecture:**
- **Worker:** a tarefa `verificar` junta o main na cópia sem fazer push e verifica o resultado. A resposta
  devolve `shaBase`, o main usado. Uma trava de arquivo por máquina deixa rodar só N verificações ao mesmo
  tempo.
- **Flow:** uma tabela nova, `ItemDaFila`, guarda a fila. Quando os gates aprovam, o avaliador põe o PR na
  fila em vez de mergear. A cada ciclo, o PR da vez de cada repositório é decidido por uma regra pura:
  - mergeia, se a verificação foi feita sobre o main atual;
  - manda verificar de novo, se o main andou;
  - devolve, se a verificação ficar vermelha.
- **Escopo:** os arquivos de versão entram no "nunca" do escopo da F1.

**Tech Stack:** Python stdlib (`fcntl`), TypeScript, Prisma + migration SQL, Vitest, unittest.

**Spec:** `docs/superpowers/specs/2026-12-05-esteira-da-fabrica-design.md` (4.5, 4.6, 4.7 só para etapas,
4.9 só a parte do escopo, 4.10). Ficam para a **F2b**:
- PRs de sessão na fila (4.7, rótulo `fila`);
- o selo `fabrica/fila` e o ruleset (4.8);
- o comando de versão na vez da fila (4.9).

## Global Constraints

- `ItemDaFila.estado`:
  - `aguardando`
  - `na_vez`
  - `mergeado`
  - `devolvido`
  - `cancelado`
- Fila por repositório: no máximo um `na_vez`, garantido por índice único parcial escrito à mão na
  migration.
- A verificação **sem** `shaBase` vem de worker antigo e segue o caminho de hoje: mergeia direto.
- `FABRICA_VERIFICACOES_POR_MAQUINA` vale 1 por padrão. A trava fica em `FABRICA_TRAVA_DA_VERIFICACAO`
  (padrão `~/.fabrica-verificacao`, com os arquivos `vaga-<n>.lock`). Os workers da oficina rodam todos
  como `devops`, então o mesmo `~` vale para todos.
- O prazo do verificador só começa a contar depois que a vaga foi pega. Enquanto espera, o worker confere
  `cancelar` a cada 5 s.
- Os arquivos de versão vêm de `versionamento.arquivos` do config da base. Com `versionamento.campoDoPackage`,
  o campo `version` do `package.json` não pode mudar em relação à base.
- O texto do comentário do PR órfão é exatamente: `Substituído pela versão {N} do plano; este PR não entra.`
  Quando a etapa foi cancelada, o texto é `Etapa cancelada; este PR não entra.`
- Testes:
  - worker: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_*.py'`;
  - Flow: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` e `pnpm test:integration`.

## Review Focus

1. **O main andou enquanto o PR esperava na fila.** O PR é verificado de novo sobre o main novo e só
   depois mergeado. Testes na Task 5 e na Task 6.
2. **Dois PRs do mesmo repositório aprovados no mesmo ciclo.** Só um fica `na_vez`. Teste na Task 6.
3. **PR que já contém o main** (o merge não muda nada). A verificação roda sobre o próprio head, sem commit
   vazio. Teste na Task 1.
4. **PR com conflito com o main.** A verificação vem vermelha e diz quais arquivos têm conflito. A etapa
   volta para correção. Teste na Task 1.
5. **Worker antigo, sem `shaBase`.** O PR mergeia como hoje e a fila não trava. Teste na Task 6.

---

### Task 1: Worker — verificar o PR juntado com o main

**Files:** Modify `fabrica/worker/gates_do_pr.py` (`verificar`) · Test `fabrica/worker/testes_gates_do_pr.py`

**Interfaces:**
- Consumes: `Workspace.juntar_base(copia, base) -> list[str]` e `Workspace.commitar_local(copia, msg) -> str`
  (F1).
- Produces: o resultado `{"tipo": "verificacao", "sha": <head do PR>, "codigo": int, "shaBase": <sha do main>, "saida"?: str}`.

- [ ] **Step 1: Testes que falham**
  - `test_verifica_o_pr_juntado_com_o_main_e_devolve_o_sha_base`: o main ganha um commit depois do PR.
    - O verificador falso recebe um sha diferente do head.
    - A árvore exportada contém o arquivo novo do main.
    - O resultado tem `sha == tarefa["sha"]` e `shaBase == sha do main`.
  - `test_pr_que_ja_contem_o_main_verifica_o_proprio_head`: o verificador recebe `tarefa["sha"]`, e
    `shaBase` é o sha do main.
  - `test_conflito_com_o_main_e_vermelho_com_os_arquivos`:
    - `codigo == 1`;
    - a saída contém `"conflito com o main"` e o nome do arquivo;
    - o verificador não é chamado.
- [ ] **Step 2: Rodar e ver falhar** (`-p 'testes_gates_do_pr.py'`).
- [ ] **Step 3: Implementar.**
  - Depois de conferir o head, leia o sha do main (`rev-parse refs/heads/<base>`).
  - Se o main é ancestral do head (`merge-base --is-ancestor`), verifique o head.
  - Senão, rode `juntar_base`:
    - com conflito, devolva vermelho com `"o PR tem conflito com o main nestes arquivos:\n- …"`;
    - sem conflito, faça `commitar_local(copia, "fabrica: verificação sobre o main")` e verifique esse sha.
  - A config do contêiner continua vindo da cópia (o head), como hoje.
- [ ] **Step 4: Rodar a suíte do worker e ver passar.**
- [ ] **Step 5: Commit** `feat(worker): verificação sobre o PR juntado com o main atual`.

### Task 2: Worker — uma verificação por vez em cada máquina

**Files:** Create `fabrica/worker/vaga.py` · Modify `gates_do_pr.py`, `checagem.py` · Test `fabrica/worker/testes_vaga.py`

**Interfaces:**
- Produces: `vaga_de_verificacao(cancelar: threading.Event | None = None, pasta: str | None = None, vagas: int | None = None)`.
  - É um context manager que segura uma `vaga-<n>.lock` com `fcntl.flock(LOCK_EX | LOCK_NB)`.
  - Tenta as N vagas; sem nenhuma livre, dorme 5 s e tenta de novo.
  - Com `cancelar` ligado, levanta `VagaCancelada`.

- [ ] **Step 1: Testes que falham**
  - `test_segunda_espera_a_primeira_soltar` (2 threads, vagas=1).
  - `test_duas_vagas_rodam_juntas`.
  - `test_cancelar_enquanto_espera_levanta_vaga_cancelada`.
  - `test_pasta_e_vagas_vem_do_ambiente`.
  - Mais um teste em `testes_checagem.py` e outro em `testes_gates_do_pr.py`: o verificador é chamado dentro
    da vaga. Use uma vaga falsa injetada que registra a entrada e a saída.
- [ ] **Step 2–4:** Implementar e ver passar.
  - `gates_do_pr.verificar` ganha o parâmetro `vaga=vaga.vaga_de_verificacao`.
  - `checagem.rodar_checagem` ganha `vaga=None`, e o worker passa a real.
  - `VagaCancelada` no worker vira `{"tipo": "cancelada"}`.
- [ ] **Step 5: Commit** `feat(worker): uma verificação por vez em cada máquina`.

### Task 3: Worker — arquivos de versão fora do escopo

**Files:** Modify `fabrica/worker/escopo.py`, `worker.py` · Test `testes_escopo.py`, `testes_worker.py`

**Interfaces:**
- Produces:
  - `versionamento_da_config(texto: str | None) -> tuple[list[str], bool]`: devolve `(arquivos, campoDoPackage)`;
  - `versao_do_package(texto: str | None) -> str | None`.

- [ ] **Step 1: Testes que falham**
  - `test_versionamento_da_config` (lista válida, inválida e ausente).
  - `test_versao_do_package`.
  - Em `testes_worker.py`, `test_mudar_changelog_e_fora_do_escopo`: o config da base tem
    `versionamento.arquivos=["CHANGELOG.md"]` e o agente escreve `CHANGELOG.md` com `arquivos=["**"]`.
    Espere `fora_do_escopo`.
  - `test_mudar_o_campo_version_e_fora_do_escopo`: com `campoDoPackage`, um `package.json` com outra
    `version` termina com o resumo contendo `package.json (campo version)`.
- [ ] **Step 2–4:** Implementar e ver passar.
  - No `_problema_antes_do_push`, `nunca` = `versionamento.arquivos`.
  - Com `campoDoPackage` e a `version` da cópia diferente da `version` da base, acrescente
    `"package.json (campo version)"` à lista do `fora`.
- [ ] **Step 5: Commit** `feat(worker): arquivos de versão ficam para a publicação`.

### Task 4: Flow — `shaBase` na evidência da verificação

**Files:** Modify `src/modules/fabrica-operacao/recepcao.ts` (schema `verificacao`), `service.ts` (`ResultadoDeGate`, `aplicarResultadoDeGate`: `dados = {codigo, saida?, shaBase?}`) · Test `tests/integration/fabrica-operacao.spec.ts`

- [ ] **Step 1: Teste de integração.** Uma verificação com `shaBase: 'c'.repeat(40)` grava
  `dados.shaBase`. Um `shaBase` que não tem 40 caracteres hex é recusado (422 na recepção HTTP).
- [ ] **Step 2–4:** Implementar e ver passar.
- [ ] **Step 5: Commit** `feat(fabrica): a verificação guarda o main usado (shaBase)`.

### Task 5: Flow — tabela e regra da fila

**Files:**
- Create `prisma/migrations/20261211000000_fila_do_main/migration.sql`
- Modify `prisma/schema.prisma` (model `ItemDaFila`)
- Create `src/modules/fabrica-operacao/fila-do-main.ts`
- Test `fila-do-main.spec.ts`

**Interfaces:**
- Produces:
  - o model `ItemDaFila { id, repositorioId, prNumero Int, prUrl, origem String @default("etapa"), etapaId String?, estado String @default("aguardando"), headSha, motivo String?, entrouEm DateTime @default(now()), atualizadoEm DateTime @updatedAt }`:
    - `@@index([repositorioId, estado])`;
    - índice parcial `ItemDaFila_um_na_vez ON "ItemDaFila"("repositorioId") WHERE estado = 'na_vez'`;
    - índice parcial `ItemDaFila_um_aberto_por_etapa ON "ItemDaFila"("etapaId") WHERE estado IN ('aguardando','na_vez')`;
  - `promover(itens: {id, repositorioId, estado, entrouEm}[]): string[]`: devolve os ids que passam a
    `na_vez`, o mais antigo `aguardando` de cada repositório que não tem um item `na_vez`;
  - `decidirNaVez(e: { headDoPr: string | null; headDoItem: string; estadoDoPr: 'ABERTO'|'FECHADO'|'MERGEADO'; mainAtual: string; verificacao: { codigo: number; shaBase?: string } | null }): 'mergear' | 'reverificar' | 'aguardar' | 'devolver' | 'cancelar' | 'ja_mergeado'`.

- [ ] **Step 1: Testes que falham** (`fila-do-main.spec.ts`)
  - `promover`:
    - um por repositório;
    - o mais antigo primeiro;
    - repositório com item `na_vez` não promove ninguém.
  - `decidirNaVez`:
    - PR `MERGEADO` → `ja_mergeado`;
    - `FECHADO` → `cancelar`;
    - head diferente → `cancelar` (a etapa volta aos gates pelo avaliador);
    - verificação nula → `aguardar`;
    - código ≠ 0 → `devolver`;
    - código 0 sem `shaBase` → `mergear` (worker antigo);
    - código 0 com `shaBase === mainAtual` → `mergear`;
    - código 0 com `shaBase !== mainAtual` → `reverificar`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** a migration (o SQL gerado pelo `prisma migrate diff`, mais os dois índices
  parciais à mão) e as funções puras.
- [ ] **Step 4:** `pnpm db:generate && pnpm vitest run src/modules/fabrica-operacao/fila-do-main.spec.ts` → PASS.
- [ ] **Step 5: Commit** `feat(fabrica): tabela e regra da fila do main`.

### Task 6: Flow — avaliador usa a fila

**Files:**
- Modify `src/modules/fabrica-operacao/avaliador.ts`: no ramo de merge, enfileira em vez de mergear;
  `processarFila(fonte, agora)` é chamada por `avaliarEtapasEmGates`.
- Test `tests/integration/fabrica-operacao-gates.spec.ts` (com a fonte de fixtures; a fixture ganha
  `lerCabecaDoBranchPadrao` controlável, se ainda não tiver).

**Interfaces:**
- Consumes: `promover`, `decidirNaVez` (Task 5); `fonte.lerCabecaDoBranchPadrao(ref)`;
  `fonte.lerPullRequestParaMerge`; `fonte.mergearPullRequest`.
- Produces: `processarFila(fonte: FonteGitHub, agora: Date): Promise<{ mergeados: number }>`.

- [ ] **Step 1: Testes de integração que falham**
  - `gates aprovados põem o PR na fila e ele mergeia na vez, sobre o main verificado`:
    - etapa com verificação `shaBase = main`;
    - depois de um ciclo, o item fica `mergeado` e a etapa `mergeada`.
  - `main andou: a verificação velha sai e o PR é verificado de novo antes do merge`:
    - a evidência com `shaBase` antigo é apagada;
    - `mergearPullRequest` não é chamado;
    - o item continua `na_vez`;
    - `pegarTarefa` oferece `verificar` para a etapa.
  - `dois PRs do mesmo repositório: só um na vez; o segundo espera o primeiro mergear`.
  - `PRs de repositórios diferentes andam juntos`.
  - `verificação sem shaBase (worker antigo) mergeia direto`.
  - `verificação vermelha na vez devolve o item e a etapa vai para correção pelo caminho de hoje`.
  - `nao_mergeavel na hora do merge devolve o item e chama aplicarConflitoComABase`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
  - **Avaliador:** a decisão `mergear` do avaliador faz upsert do item `aguardando` para `(etapaId, headSha)`.
    Se já existe um aberto para a etapa com outro head, cancele o antigo.
  - **`processarFila`:** numa transação com `pg_advisory_xact_lock(hashtext('fabrica-fila-do-main'))`:
    - aplique `promover`;
    - para cada item `na_vez`, leia o PR, o main e a evidência `verificacao` do `headSha`;
    - aplique `decidirNaVez`.
  - **`mergear`:** reuse o caminho de hoje (`mergearPullRequest` + `aplicar(... confirmarMerge)`) e marque
    o item `mergeado`.
  - **`reverificar`:** apague a evidência `verificacao` daquele `(etapaId, sha)`. O `oferecerGate` oferece
    a verificação de novo.
  - **`devolver`/`cancelar`:** marque o item e deixe a etapa seguir pelo avaliador. Nada a mais.
  - **`seguradaPelaMudanca`:** continua valendo antes de enfileirar.
- [ ] **Step 4:** `pnpm test:integration` → PASS. `pnpm test` → PASS.
- [ ] **Step 5: Commit** `feat(fabrica): merge pela fila do main, um PR por vez por repositório`.

### Task 7: Flow — fechar o PR órfão

**Files:** Modify `src/modules/fabrica-operacao/avaliador.ts` · Test `tests/integration/fabrica-operacao-gates.spec.ts`

**Interfaces:** Consumes `fonte.comentarEFecharIssue(ref, numero, comentario, { jaComentado })`. A API de
issues fecha PR.

- [ ] **Step 1: Testes que falham**
  - `etapa superada pela versão N tem o PR fechado com o comentário`. A fixture registra o fechamento com o
    texto exato das Global Constraints.
  - `etapa cancelada com prUrl aberto é fechada uma vez só`: no segundo ciclo, não fecha de novo.
- [ ] **Step 2–4:** Implementar e ver passar.
  - No ramo `superada`, depois de `aplicar` devolver `true`, feche o PR.
  - Um passo novo em `avaliarEtapasEmGates` pega as etapas `cancelada` com `prUrl`, sem evento
    `pr_fechado`, e fecha cada PR.
  - Registre um `EventoOperacional` `pr_fechado`, com o `idExterno` `pr_fechado:<etapaId>`, para não
    repetir.
- [ ] **Step 5: Commit** `feat(fabrica): PR de etapa superada ou cancelada é fechado`.

### Task 8: Docs e entrega

- [ ] **Docs:**
  - `fabrica/worker/README.md`: seção "Fila do main", com o `shaBase`, a vaga e as variáveis.
  - `docs/infra/oficina.md`: uma linha dizendo que a Fábrica mergeia um PR por vez por repositório, sempre
    verificado sobre o main atual.
- [ ] **Ordem de entrega:**
  1. Flow (o merge do PR atualiza o Flow pelo timer).
  2. `git pull` do kit e restart dos 3 workers (`systemctl --user restart fabrica-worker fabrica-worker@2 fabrica-worker@3`).
  3. Conferir no banco que os itens da fila andam.
- [ ] **Commit** `docs(fabrica): fila do main`.
