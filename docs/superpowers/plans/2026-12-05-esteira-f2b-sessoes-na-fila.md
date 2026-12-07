# Esteira F2b — PRs das sessões na fila, selo no GitHub e limpeza de verificação órfã — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:**
- PR aberto por uma sessão do Claude, com o rótulo `fila`, entra na mesma fila do main que os PRs da Fábrica.
  - Ele é verificado e revisado pela Fábrica.
  - Só a App mergeia, e o commit recebe o selo `fabrica/fila`.
- O worker que reinicia limpa as verificações que deixou órfãs.

**Architecture:**
- **O PR de sessão vira uma demanda de origem `SESSAO`.** Ela tem um plano de uma etapa só, marcada como
  `externa`, já com `prUrl`, `branch` e `headSha` do PR. A etapa nasce em `aguardando_gates`. Assim o
  caminho existente faz o resto sem código novo: os gates (verificar sobre o main, revisar), a fila
  (`ItemDaFila`), o merge pela App, o fechamento.
- **Diferenças da etapa externa:**
  - o worker usa a `branch` do PR;
  - nunca roda o agente nela (correção, conflito ou orçamento não geram execução);
  - com reprovação, a etapa é cancelada, o PR recebe comentário com os motivos e perde o rótulo `fila`;
  - o PR não é fechado pela varredura de órfãos.
- **Selo:** antes de cada merge pela fila, a App grava o status `fabrica/fila = success` no head. O ruleset
  que exige esse selo é ligado à parte, repositório por repositório, com o OK do dono (fora deste código).
- **Órfãs:** a verificação leva o rótulo `fabrica.dono=<raiz do worker>`. No início, o worker remove os
  contêineres e as redes com o rótulo dele.

**Spec:** `docs/superpowers/specs/2026-12-05-esteira-da-fabrica-design.md` (4.7 parte das sessões, 4.8).

**Fica para depois:** o comando de versão na vez da fila (4.9, segunda metade). Hoje nenhum repositório tem
`versionamento` no config. A F2a já impede a etapa de mexer em versão. Rodar um comando do projeto
pedindo commit na branch exige uma tarefa nova no contêiner, e isso será tratado quando algum projeto
precisar.

## Global Constraints

- **Rótulo:** `fila` (exato). Só vale em PR aberto, de um repositório do catálogo com motor v2, cuja base é o
  branch padrão.
- **Config `.fabrica/config.json`** (lido da base pela App): `verificacaoDaSessao`, uma string, o comando
  que verifica PR de sessão.
  - Sem ele, o Flow comenta no PR "Este repositório não tem `verificacaoDaSessao` em .fabrica/config.json;
    o PR não entra na fila." e remove o rótulo.
  - Para o Flow: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`.
- **A demanda:**
  - `origem: 'sessao'`, título igual ao do PR, `nivel: 'vai_sozinho'`, `temTela: false`;
  - `fonteId` nulo, `chaveDaFonte = pr:<repo>#<numero>` (não duplica);
  - plano aprovado pela política com a etapa `pr-da-sessao` (implementação, papel `engenheiro`,
    `arquivos: ['**']`, `verificacao` do config, `externa: true`, `branch`, `prUrl`, `headSha`).
- **Comentários no PR, com o texto exato:**
  - entrou: `Entrou na fila da Fábrica: verificação, revisão e merge pela fila.`;
  - reprovado: `Saiu da fila: {motivos}. Corrija e ponha o rótulo fila de novo.`;
  - mergeado: nada (o GitHub mostra).
- **Selo:** `POST /repos/{r}/statuses/{sha}` com `state: success`, `context: fabrica/fila`,
  `description: Mergeado pela fila da Fábrica`.
  - Falha ao gravar o selo não impede o merge: registra no log.
  - Com ruleset ligado, o merge falha e o item volta na próxima rodada.
- **Rótulo da verificação:** `fabrica.dono=<str(config.raiz) resolvido>`.
  - O worker passa o valor por `FABRICA_DONO_DA_VERIFICACAO` ao chamar o verificador do kit.
  - A limpeza do início usa
    `docker ps -aq --filter label=fabrica.dono=<dono>`, depois `docker rm -f`, depois
    `docker network ls -q --filter label=fabrica.dono=<dono>` e `docker network rm`.
  - As redes precisam receber o mesmo rótulo.

## Review Focus

1. **O mesmo PR rotulado duas vezes, ou reaberto depois de sair da fila.** Uma demanda só por PR. Quando o PR
   volta com rótulo depois de reprovado, a etapa nasce de novo, na mesma demanda ou numa nova, e o
   resultado não fica preso. Teste na Task 3.
2. **Push novo no PR de sessão enquanto ele está na fila.** O head muda, os gates rodam de novo, como na
   etapa normal. Teste na Task 3.
3. **Correção pedida pela revisão numa etapa externa.** Nada de execução do agente; a etapa sai e o PR
   recebe o comentário. Teste na Task 4.
4. **Worker que reinicia com uma verificação de outro worker rodando.** Ele só remove as dele. Teste na
   Task 1.
5. **Repositório sem `verificacaoDaSessao`.** Comentário e rótulo removido, uma vez só (não repete a cada
   ciclo). Teste na Task 3.

---

### Task 1: Worker — rótulo do dono e limpeza no início

**Files:** `fabrica/scripts/verificacao.py` (`_rotulos` e a rede ganham `fabrica.dono` quando `FABRICA_DONO_DA_VERIFICACAO` existe), `fabrica/worker/worker.py` (define a variável com a raiz; no início, `limpar_verificacoes_orfas(dono, executar=subprocess.run)`), testes em `fabrica/scripts/testes_*.py` / `fabrica/worker/testes_worker.py`.

- [ ] **Testes:**
  - os rótulos incluem o dono quando a variável existe;
  - a limpeza chama `docker ps`/`rm`/`network` só com o filtro do dono (executor falso que grava os
    comandos);
  - falha do docker na limpeza não impede o worker de subir.
- [ ] RED → GREEN → commit `feat(worker): verificação com dono e limpeza das órfãs no início`.

### Task 2: Etapa externa no worker e no Flow

**Files:**
- migration `EtapaOperacional.externa BOOLEAN NOT NULL DEFAULT false`, `branch TEXT`;
- `service.ts` (tarefa de gate e de execução levam `branch`; `pegarTarefa` nunca oferece `executar` para
  externa);
- `fabrica/worker/gates_do_pr.py` (`_branch(tarefa)` usa `tarefa["branch"]` quando há);
- `etapas.ts`/`avaliador.ts` (decisão `corrigir`/`nao_mergeavel` numa externa vira `cancelada`, com o motivo
  `PR de sessão reprovado: …`);
- `orcamento-service.ts` (ignora externa);
- `fecharPrsOrfaos` (ignora externa).

- [ ] **Testes:**
  - verificar e revisar usam a branch do PR;
  - a externa nunca recebe `executar`;
  - `corrigir` na externa cancela;
  - o PR da externa cancelada não é fechado.
- [ ] RED → GREEN → commit `feat(fabrica): etapa externa (PR de sessão) nos gates e na fila`.

### Task 3: Entrada pelo rótulo `fila`

**Files:**
- `src/modules/github/fonte.ts` / `fonte-app.ts` / `fonte-fixtures.ts`: `listarPrsComRotulo(repo, rotulo)` (issues API com `labels=fila&state=open`, só os que são PR) e `removerRotulo(repo, numero, rotulo)`;
- novo `src/modules/fabrica-operacao/fila-de-sessao.ts`: `receberPrsDeSessao(fonte, agora)`, chamado no ciclo do avaliador antes de `avaliarEtapasEmGates`;
- `tests/integration/fabrica-operacao-fila-de-sessao.spec.ts`.

- [ ] **Regras:**
  - Para cada repositório v2 do catálogo e cada PR com o rótulo, sem demanda aberta para
    `pr:<repo>#<numero>` (ou com a etapa cancelada e head novo): lê `verificacaoDaSessao` do config da
    base.
    - **Sem o comando:** comenta e remove o rótulo.
    - **Com o comando:** cria a demanda, o plano aprovado e a etapa externa em `aguardando_gates`, e
      comenta "Entrou na fila…".
  - **Idempotência:** eventos `sessao_na_fila:<repo>#<numero>:<head>`.
- [ ] **Testes:** os casos do Review Focus 1, 2 e 5, mais o caminho feliz ponta a ponta com a fonte de
  fixtures: rótulo → gates → fila → merge com o selo gravado.
- [ ] RED → GREEN → commit `feat(fabrica): PR de sessão com o rótulo fila entra na fila do main`.

### Task 4: Selo e saída da fila

**Files:** `fonte*.ts` (`gravarStatus(repo, sha, estado, contexto, descricao)`), `avaliador.ts` (grava o selo antes de `mergearPullRequest`; na externa reprovada, comenta "Saiu da fila: …" e remove o rótulo).

- [ ] **Testes:**
  - o selo é gravado no head antes do merge;
  - uma falha do selo não impede o merge;
  - externa reprovada recebe o comentário e perde o rótulo, uma vez.
- [ ] RED → GREEN → commit `feat(fabrica): selo fabrica/fila no merge e saída da fila do PR de sessão`.

### Task 5: Config, regra das sessões e docs

- [ ] `.fabrica/config.json` do Flow: `"verificacaoDaSessao": "pnpm format:check && pnpm lint && pnpm typecheck && pnpm test"`.
- [ ] `CLAUDE.md`: a regra "Nunca faça push em `main` fora de PR" passa a dizer: "Abra o PR, ponha o
  rótulo `fila` e não mergeie: a fila da Fábrica verifica, revisa e mergeia."
- [ ] `fabrica/worker/README.md` e `docs/infra/oficina.md`: um parágrafo cada.
- [ ] Commit `docs(fabrica): PR de sessão pela fila`.
