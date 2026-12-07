# Esteira F1 — PR só sai verde, dentro do escopo, com motivo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O worker só faz push quando a mudança do agente está dentro dos arquivos da etapa e passou na
checagem rápida. Toda execução que termina sem PR grava o motivo.

**Architecture:**
- **Worker (Python):** ganha duas regras isoladas, em `escopo.py` e `checagem.py`. Também ganha um laço
  de até 2 voltas ao agente dentro da mesma execução, antes do push. O commit e o push do `workspace.py`
  se separam, para a checagem rodar sobre um commit local que nunca sai da máquina.
- **Flow (TS):** aceita `sem_pr` com `motivo` e `resumo`, manda `arquivos` na tarefa, e põe o resumo da
  tentativa sem PR no pedido da próxima execução.

**Tech Stack:**
- worker: Python 3 stdlib, `unittest`;
- Flow: TypeScript, Zod, Prisma, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-05-esteira-da-fabrica-design.md` (itens 4.1–4.4).

## Global Constraints

- Motivos de `sem_pr`, exatamente estes:
  - `sem_mudancas`
  - `checagem_vermelha`
  - `fora_do_escopo`
  - `desenho_sem_arquivo`
  - `nao_implementacao`
- Limites de texto: `resumo` tem até 1000 caracteres. O trecho da saída da checagem segue o limite de hoje
  (`LIMITE_DA_SAIDA = 4000`, `gates_do_pr.trecho_da_saida`).
- No máximo **2 voltas** ao agente por execução (`MAX_VOLTAS = 2`). Na terceira reprovação, a execução
  termina `sem_pr`.
- `checagemRapida.prazo`:
  - padrão `600`;
  - válido entre `60` e `1800` (inteiro);
  - fora disso, o worker devolve `erro_de_configuracao`.
- A checagem lê o `.fabrica/config.json` **da base** (`ws.ler_na_base`), nunca o da cópia do agente.
- Sem `checagemRapida`, a checagem usa o `verificacao` da etapa com o prazo da checagem. Sem `verificacao`
  no config (nem contêiner), não há checagem e a execução segue como hoje.
- **Protegidos fixos:** `.fabrica/**`, `.claude/**`, `.warren/**`, `.env*`. A eles se soma a lista
  `protegidos` do config da base.
- **Acompanhantes permitidos:**
  - `x.spec.ts`, `x.test.ts`, `x.spec.tsx`, `x.test.tsx` na mesma pasta de um `x.ts`/`x.tsx` permitido;
  - `testes_x.py` na mesma pasta de um `x.py` permitido;
  - `pnpm-lock.yaml` quando `package.json` é permitido.
- Worker antigo sem `motivo`: o Flow trata como `sem_mudancas`.
- Português simples em todo texto que o dono pode ler.
- Testes do worker: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_*.py'`.
- Testes do Flow: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`.

## Review Focus

1. **Renomear ou apagar um arquivo de fora da etapa.** O caminho antigo conta como mudado e é recusado.
   Teste em `testes_workspace.py` (Task 2) e em `testes_escopo.py` (Task 1).
2. **Caminho com acento ou espaço.** O `$ARQUIVOS` sai com aspas de shell e os caminhos vêm crus do
   `-z`. Testes nas Tasks 2 e 3.
3. **Agente que afrouxa o `.fabrica/config.json`.** A checagem e os protegidos vêm da base, e mexer no
   config já é fora do escopo. Teste na Task 3.
4. **Correção num PR que já existe com a checagem vermelha.** Nada é enviado e a etapa volta a
   `pendente` com o pedido. A verificação vermelha do SHA atual não é apagada. Teste na Task 5.
5. **Etapa nova (sem PR, `correcoes = 0`) com a checagem vermelha.** A próxima execução recebe o resumo
   como correção. Teste do `levaPedido` na Task 5.

---

### Task 1: Regra de escopo (`escopo.py`)

**Files:**
- Create: `fabrica/worker/escopo.py`
- Test: `fabrica/worker/testes_escopo.py`

**Interfaces:**
- Consumes: `globs.casa_glob(caminho, glob)` de `fabrica/scripts/globs.py`, importado como em
  `gates_do_pr.py` (`sys.path.append(.../scripts)`).
- Produces:
  - `PROTEGIDOS_FIXOS: tuple[str, ...]`;
  - `protegidos_da_config(texto: str | None) -> list[str]`: lê `protegidos` do JSON; inválido ou ausente
    vira `[]`;
  - `fora_do_escopo(mudados: list[str], arquivos: list[str], protegidos: list[str], nunca: list[str] = ()) -> list[str]`:
    devolve os caminhos recusados, em ordem e sem repetir. Com `arquivos` vazio, só valem protegidos e
    `nunca`.

- [ ] **Step 1: Escrever os testes que falham**

```python
class TestesDoEscopo(unittest.TestCase):
    def test_dentro_dos_globs_passa(self):
        self.assertEqual(fora_do_escopo(["src/a/b.ts"], ["src/a/**"], []), [])
    def test_fora_dos_globs_volta(self):
        self.assertEqual(fora_do_escopo(["src/a/b.ts", "src/c.ts"], ["src/a/**"], []), ["src/c.ts"])
    def test_teste_ao_lado_e_acompanhante(self):
        self.assertEqual(fora_do_escopo(["src/x.ts", "src/x.spec.ts", "src/y.test.tsx"], ["src/x.ts", "src/y.tsx"], []), [])
    def test_teste_python_ao_lado(self):
        self.assertEqual(fora_do_escopo(["w/testes_escopo.py"], ["w/escopo.py"], []), [])
    def test_lockfile_so_com_package_json(self):
        self.assertEqual(fora_do_escopo(["pnpm-lock.yaml"], ["package.json"], []), [])
        self.assertEqual(fora_do_escopo(["pnpm-lock.yaml"], ["src/**"], []), ["pnpm-lock.yaml"])
    def test_protegido_vence_o_glob(self):
        self.assertEqual(fora_do_escopo([".fabrica/config.json"], ["**"], list(PROTEGIDOS_FIXOS)), [".fabrica/config.json"])
        self.assertEqual(fora_do_escopo([".env.local"], ["**"], list(PROTEGIDOS_FIXOS)), [".env.local"])
    def test_protegidos_da_config(self):
        self.assertEqual(protegidos_da_config('{"protegidos": ["infra/**"]}'), ["infra/**"])
        self.assertEqual(protegidos_da_config("não é json"), [])
        self.assertEqual(protegidos_da_config(None), [])
    def test_nunca_vence_o_glob(self):
        self.assertEqual(fora_do_escopo(["CHANGELOG.md"], ["**"], [], ["CHANGELOG.md"]), ["CHANGELOG.md"])
    def test_sem_arquivos_so_protegidos(self):
        self.assertEqual(fora_do_escopo(["qualquer.ts", ".claude/x"], [], list(PROTEGIDOS_FIXOS)), [".claude/x"])
    def test_caminho_com_acento_e_espaco(self):
        self.assertEqual(fora_do_escopo(["docs/ação nova.md"], ["docs/**"], []), [])
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_escopo.py'`

Expected: `ModuleNotFoundError: No module named 'escopo'`

- [ ] **Step 3: Implementar `escopo.py`**

- `PROTEGIDOS_FIXOS = (".fabrica/**", ".claude/**", ".warren/**", ".env*")`. Copie de
  `gates-da-etapa.ts:PROTEGIDOS_DA_ETAPA` e confira que é a mesma lista.
- Um caminho passa quando:
  - não casa nenhum protegido nem nenhum `nunca`; e
  - casa um glob de `arquivos`, ou é acompanhante de um caminho que casa (regras em Global Constraints).
- Acompanhante se decide pelo nome: tire o sufixo de teste e confira se o nome de origem casa algum glob.
  Para `.ts`/`.tsx`, tente as duas extensões.

- [ ] **Step 4: Rodar e ver passar** — mesmo comando. Expected: `OK`.

- [ ] **Step 5: Commit**

```bash
git add fabrica/worker/escopo.py fabrica/worker/testes_escopo.py
git commit -m "feat(worker): regra de escopo da etapa (F1 da esteira)"
```

---

### Task 2: Workspace — arquivos mudados, commit local e push separados

**Files:**
- Modify: `fabrica/worker/workspace.py` (classe `Workspace`: `tem_mudancas`, `entregar`)
- Test: `fabrica/worker/testes_workspace.py`

**Interfaces:**
- Produces, todos em `Workspace`:
  - `arquivos_mudados(copia: Copia) -> list[str]`: caminhos mudados na cópia limpa contra o HEAD,
    incluindo os não rastreados. Uma renomeação devolve os dois caminhos. Usa
    `git status --porcelain=v1 -z --untracked-files=all` e chama depois de `tem_mudancas`.
  - `commitar_local(copia: Copia, mensagem: str) -> str`: `add -A` + commit `--no-verify` com o `AUTOR`;
    devolve o SHA.
  - `desfazer_commit_local(copia: Copia) -> None`: `reset --mixed HEAD~1`. Os arquivos ficam, o commit
    some.
  - `enviar(copia: Copia, branch: str, url: str, cabecalho: str | None = None) -> None`: o push de hoje.
  - `entregar(...)` continua com a mesma assinatura e passa a ser `commitar_local` + `enviar`.

- [ ] **Step 1: Escrever os testes que falham.** Use o repositório git temporário que os testes de
  `testes_workspace.py` já montam.
  - `test_arquivos_mudados_inclui_novo_apagado_e_renomeado`: na cópia, crie `novo.txt`, apague
    `velho.txt` e renomeie `a.txt` → `b/ç d.txt`. Espere o conjunto
    `{"novo.txt", "velho.txt", "a.txt", "b/ç d.txt"}`.
  - `test_commit_local_e_desfazer`: `sha = commitar_local(...)`; `head(copia) == sha`. Depois de
    `desfazer_commit_local`, `head(copia)` volta ao anterior e `arquivos_mudados` mostra os mesmos
    arquivos.
  - `test_entregar_continua_igual`: o teste de `entregar` que já existe segue verde, sem mudança.

- [ ] **Step 2: Rodar e ver falhar**

Run: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_workspace.py'`

Expected: `AttributeError: 'Workspace' object has no attribute 'arquivos_mudados'`

- [ ] **Step 3: Implementar.** No `-z` do porcelain v1, uma renomeação traz o caminho antigo como campo
  seguinte. Ou use `--no-renames` no `status` (git ≥ 2.18), que lista apagado e novo separados.

- [ ] **Step 4: Rodar e ver passar** — mesmo comando. Expected: `OK`.

- [ ] **Step 5: Commit**

```bash
git add fabrica/worker/workspace.py fabrica/worker/testes_workspace.py
git commit -m "feat(worker): arquivos mudados e commit local antes do push"
```

---

### Task 3: Checagem rápida (`checagem.py`)

**Files:**
- Create: `fabrica/worker/checagem.py`
- Test: `fabrica/worker/testes_checagem.py`

**Interfaces:**
- Consumes:
  - `Workspace.commitar_local`, `desfazer_commit_local`, `ler_na_base` (Task 2);
  - `gates_do_pr.trecho_da_saida`;
  - o verificador do kit, `verificar(repo_dir, sha, comando, *, conteiner) -> {"codigo", "saida", "interno"?, "imagemIndisponivel"?}`.
- Produces:
  - `PRAZO_PADRAO = 600`, `PRAZO_MAXIMO = 1800`;
  - `checagem_da_config(texto_da_base: str | None, verificacao_da_etapa: str) -> dict | None | str`:
    - `{"comando": str, "conteiner": dict}`, com `conteiner["prazo"]` já definido;
    - `None` quando não há contêiner de `verificacao` no config;
    - uma `str` com o motivo quando o bloco é inválido.
  - `rodar_checagem(ws, copia, verificador, checagem: dict, mudados: list[str], segredos=()) -> dict`, que
    devolve um destes:
    - `{"ok": True}`;
    - `{"ok": False, "saida": str}`;
    - `{"falha": {"tipo": "falha_tecnica", "motivo": str}}`.
    
    Sempre desfaz o commit local, num `finally`.

- [ ] **Step 1: Escrever os testes que falham.** Use um verificador falso que grava os argumentos.
  - `test_usa_checagem_rapida_da_base`: o texto da base tem `checagemRapida.comando = "pnpm x $ARQUIVOS"`
    e `prazo 300`. Espere `comando == "pnpm x $ARQUIVOS"` e `conteiner["prazo"] == 300`.
  - `test_sem_checagem_usa_verificacao_da_etapa_com_prazo_padrao`: espere
    `comando == "pnpm test"` (o da etapa) e `conteiner["prazo"] == 600`.
  - `test_sem_conteiner_nao_ha_checagem`: o config sem `verificacao` devolve `None`.
  - `test_prazo_invalido_e_motivo`: `prazo: 5000` devolve uma `str` que contém `checagemRapida.prazo`.
  - `test_arquivos_vao_com_aspas`: com `mudados = ["a b.ts", "c;rm.ts"]`, o comando recebido pelo
    verificador contém `'a b.ts' 'c;rm.ts'` no lugar de `$ARQUIVOS` (`shlex.quote`, unidos por espaço).
  - `test_vermelha_devolve_trecho_e_desfaz_commit`: o verificador devolve `codigo 1` e `saida "erro X"`.
    Espere `{"ok": False, "saida": "erro X"}` e o HEAD de volta ao de antes.
  - `test_tempo_esgotado_e_falha_de_ambiente`: `codigo 124` devolve `falha.motivo` igual a
    `"a checagem rápida estourou o tempo (código 124)"`.
  - `test_verificador_interno_e_falha_tecnica`: `{"interno": True, "saida": "docker"}` devolve
    `falha.motivo` começando com `"verificador: "`.
  - `test_config_da_copia_nao_vale`: chame com a base sem `checagemRapida` e a cópia com uma checagem
    `"true"`. Espere o comando da etapa (a função recebe só o texto da base).

- [ ] **Step 2: Rodar e ver falhar**

Run: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_checagem.py'`

Expected: `ModuleNotFoundError`

- [ ] **Step 3: Implementar `checagem.py`.**
  - O contêiner é o `verificacao` do config da base (o mesmo de `gates_do_pr.verificar`), com `prazo`
    trocado pelo da checagem.
  - O SHA passado ao verificador é o do `commitar_local`.

- [ ] **Step 4: Rodar e ver passar** — mesmo comando. Expected: `OK`.

- [ ] **Step 5: Commit**

```bash
git add fabrica/worker/checagem.py fabrica/worker/testes_checagem.py
git commit -m "feat(worker): checagem rápida antes do push"
```

---

### Task 4: Worker — pedido completo, voltas ao agente e `sem_pr` com motivo

**Files:**
- Modify: `fabrica/worker/worker.py` (`montar_pedido`, `Worker._executar`, os `return {"tipo": "sem_pr"}`)
- Modify: `fabrica/worker/adaptador_claude.py`, `adaptador_codex.py`, `adaptador_agy.py`: constante
  `RETOMA_SESSAO` (`True` no Claude, `False` nos outros)
- Test: `fabrica/worker/testes_worker.py` (com `claude_falso.py` e o `verificador` injetado no `Worker`)

**Interfaces:**
- Consumes: `escopo.fora_do_escopo`, `escopo.protegidos_da_config`, `escopo.PROTEGIDOS_FIXOS` (Task 1);
  `Workspace.arquivos_mudados` (Task 2); `checagem.checagem_da_config`, `checagem.rodar_checagem`
  (Task 3); `tarefa["arquivos"]: list[str]`, que pode faltar em Flow antigo e aí vale `[]` (Task 5).
- Produces:
  - `MAX_VOLTAS = 2`;
  - `pedido_da_volta(problema: dict) -> str`;
  - resultados `{"tipo": "sem_pr", "motivo": <um dos 5>, "resumo"?: str}`.

- [ ] **Step 1: Escrever os testes que falham**
  - `test_pedido_traz_verificacao_e_arquivos`: `montar_pedido` de uma implementação com
    `verificacao = "pnpm test"` e `arquivos = ["src/**"]` contém `pnpm test`, `src/**` e a frase sobre
    versão: "Não mude número de versão, CHANGELOG nem a pasta versoes/: isso é da publicação."
  - `test_checagem_vermelha_volta_ao_agente_e_depois_entrega`: o verificador falso devolve `1` e depois
    `0`. Espere:
    - o agente chamado 2 vezes;
    - na 2ª, o comando com `--resume` e a sessão da 1ª;
    - o pedido da 2ª contendo a saída;
    - o resultado `pr_aberto`.
  - `test_tres_vermelhas_terminam_sem_pr`: o verificador devolve sempre `1`. Espere:
    - o agente chamado 3 vezes;
    - `{"tipo": "sem_pr", "motivo": "checagem_vermelha"}` com `resumo` de até 1000 caracteres;
    - **nenhum push** (o falso do GitHub não recebeu PR).
  - `test_fora_do_escopo_volta_e_depois_sem_pr`: o agente falso muda `fora.txt` todas as vezes, com
    `arquivos = ["src/**"]`. Espere `motivo "fora_do_escopo"`, `resumo` contendo `fora.txt` e a
    checagem nunca chamada.
  - `test_codex_nao_retoma_e_repete_o_pedido`: com o executor `codex`, a 2ª chamada leva
    `montar_pedido(...)` inteiro mais `pedido_da_volta(...)`.
  - `test_agente_desfaz_tudo_vira_sem_mudancas`: na volta, o agente desfaz tudo. Espere
    `motivo "sem_mudancas"`.
  - `test_sem_mudancas_leva_resumo_do_agente`: o agente não muda nada e escreve `"não achei o erro"`.
    Espere `{"tipo":"sem_pr","motivo":"sem_mudancas","resumo":"não achei o erro"}`.
  - `test_leitura_e_desenho_tem_motivo`: a etapa de leitura dá `nao_implementacao`; o desenho sem
    arquivo dá `desenho_sem_arquivo`.
  - `test_checagem_tempo_esgotado_e_falha_tecnica`: com `124`, o resultado é `falha_tecnica` com o
    motivo da Task 3 e sem nova volta.

- [ ] **Step 2: Rodar e ver falhar**

Run: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_worker.py'`

Expected: as novas falham; as antigas passam.

- [ ] **Step 3: Implementar.** Ordem no `_executar` depois de `tem_mudancas` e dos `conflitos_restantes`:
  1. Calcule `mudados`.
  2. Rode `fora_do_escopo` (protegidos fixos + config da base).
  3. Se o escopo passou, rode a checagem.
  4. Se houver problema e `volta < MAX_VOLTAS`, rode o agente de novo:
     - `sessao=saida.sessao` quando `adaptador.RETOMA_SESSAO`;
     - pedido `pedido_da_volta(problema)` (ou o pedido inteiro + a volta, sem retomar);
     - trate falha como hoje (`gates_do_pr.resultado_de_falha`);
     - chame `tem_mudancas` de novo.
  5. Sem problema: `entregar` e `_abrir_pr`, como hoje.
  - Textos do `pedido_da_volta`:
    - escopo: "Você mudou arquivos fora desta etapa. Desfaça a mudança nestes arquivos e não mexa neles:\n- …"
    - checagem: "A checagem rápida da Fábrica falhou. Corrija sem sair dos arquivos da etapa e rode a checagem antes de terminar. Fim da saída:\n…"

- [ ] **Step 4: Rodar a suíte inteira do worker**

Run: `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_*.py'`

Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add fabrica/worker/worker.py fabrica/worker/adaptador_claude.py fabrica/worker/adaptador_codex.py fabrica/worker/adaptador_agy.py fabrica/worker/testes_worker.py
git commit -m "feat(worker): escopo e checagem rápida antes do push, sem_pr com motivo"
```

---

### Task 5: Flow — contrato `sem_pr` com motivo, `arquivos` na tarefa, pedido da tentativa

**Files:**
- Modify: `src/modules/fabrica-operacao/etapas.ts`:
  - tipo `ResultadoDaExecucao`;
  - caso `sem_pr` em `aplicarResultadoDaExecucao`;
  - `levaPedido`;
  - nova `pedidoDaTentativaSemPr`.
- Modify: `src/modules/fabrica-operacao/recepcao.ts:89` (schema `sem_pr`).
- Modify: `src/modules/fabrica-operacao/service.ts`:
  - `TarefaParaWorker` e o objeto devolvido perto da linha 1961 ganham `arquivos: linha.arquivos`;
  - `receberResultado` grava `pedidoDeCorrecao`.
- Modify: `src/modules/fabrica-operacao/trava.ts:63` (texto com o motivo).
- Test: `etapas.spec.ts`, `trava.spec.ts`, `falhas.spec.ts`, e um teste de integração em
  `src/modules/fabrica-operacao/*.integration.spec.ts` (siga o padrão do arquivo de integração que
  testa `receberResultado`).

**Interfaces:**
- Produces:
  - `MOTIVOS_SEM_PR` (tupla `as const` com os 5 valores) e `type MotivoSemPr`;
  - `{ tipo: 'sem_pr'; motivo?: MotivoSemPr; resumo?: string }`;
  - `PREFIXO_SEM_PR = 'A última tentativa não chegou ao PR'`;
  - `pedidoDaTentativaSemPr(anterior: string | null, motivo: MotivoSemPr, resumo: string | null): string`:
    devolve `${anterior}\n\n${PREFIXO_SEM_PR} (${rotulo}):\n${resumo}`, sem o `anterior` quando nulo,
    cortado nas últimas 4000 letras;
  - `levaPedido(e)` passa a receber também `pedidoDeCorrecao: string | null`.

- [ ] **Step 1: Escrever os testes que falham** (`etapas.spec.ts`)

```ts
test('sem_pr checagem_vermelha numa etapa com PR volta a pendente, sem ir aos gates', () => {
  const depois = aplicarResultado(etapaComPr, { tipo: 'sem_pr', motivo: 'checagem_vermelha', resumo: 'erro X' })
  expect(depois.estado).toBe('pendente')
  expect(depois.falhasTecnicas).toBe(etapaComPr.falhasTecnicas + 1)
  expect(depois.motivo).toContain('checagem rápida')
})
test('sem_pr fora_do_escopo sem PR é falha técnica com a lista no motivo', () => {
  const depois = aplicarResultado(etapaNova, { tipo: 'sem_pr', motivo: 'fora_do_escopo', resumo: 'fora.txt' })
  expect(depois.motivo).toContain('fora da etapa')
  expect(depois.motivo).toContain('fora.txt')
})
test('sem_pr sem motivo (worker antigo) segue como sem_mudancas', () => {
  expect(aplicarResultado(etapaComPr, { tipo: 'sem_pr' }).estado).toBe('aguardando_gates')
})
test('pedidoDaTentativaSemPr junta ao anterior e corta em 4000', () => {
  const p = pedidoDaTentativaSemPr('corrija Y', 'checagem_vermelha', 'z'.repeat(5000))
  expect(p.length).toBe(4000)
  expect(pedidoDaTentativaSemPr(null, 'fora_do_escopo', 'a.txt')).toMatch(/^A última tentativa não chegou ao PR/)
})
test('levaPedido: etapa nova com pedido da tentativa sem PR leva o pedido', () => {
  expect(levaPedido({ correcoes: 0, prUrl: null, tipo: 'implementacao', pedidoDeCorrecao: 'A última tentativa não chegou ao PR (x):\ny' })).toBe(true)
  expect(levaPedido({ correcoes: 0, prUrl: null, tipo: 'implementacao', pedidoDeCorrecao: null })).toBe(false)
})
```

  Mais estes testes:
  - **`trava.spec.ts`:** o texto de `sem_pr` com `checagem_vermelha` é
    `'Terminei sem abrir PR: a checagem rápida ficou vermelha'`.
  - **`falhas.spec.ts`:** `classificarFalha` do motivo de `checagem_vermelha` e do de `fora_do_escopo`
    dá `'codigo'`. O motivo `"a checagem rápida estourou o tempo (código 124)"` dá `'ambiente'`.
  - **Integração:**
    - `receberResultado` com `sem_pr`/`checagem_vermelha` grava o `resultado` com `motivo` e `resumo` e
      põe o `pedidoDeCorrecao` com o prefixo;
    - a evidência de verificação vermelha do `headSha` **continua** lá;
    - a próxima `pegarTarefa` da etapa traz `correcao` com o resumo e `arquivos` iguais aos da etapa;
    - o schema recusa um `motivo` fora da lista.

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm vitest run src/modules/fabrica-operacao/etapas.spec.ts src/modules/fabrica-operacao/trava.spec.ts src/modules/fabrica-operacao/falhas.spec.ts`

Expected: FAIL (`pedidoDaTentativaSemPr` não existe).

- [ ] **Step 3: Implementar.**
  - **Rótulos:**
    - `sem_mudancas`: "o agente não mudou nada";
    - `checagem_vermelha`: "a checagem rápida ficou vermelha";
    - `fora_do_escopo`: "o agente mexeu em arquivos fora da etapa";
    - `desenho_sem_arquivo`: "o desenho não foi escrito";
    - `nao_implementacao`: "etapa sem código".
  - **Motivo da etapa:** `${rotulo}` ou `${rotulo}: ${primeiros 300 do resumo}`.
  - **Comportamento:**
    - `sem_mudancas` (ou sem motivo) mantém o comportamento de hoje;
    - `checagem_vermelha` e `fora_do_escopo` fazem sempre `falhaTecnica` com o rótulo, mesmo com `prUrl`.
  - **`receberResultado`:** grava `pedidoDeCorrecao = pedidoDaTentativaSemPr(linha.pedidoDeCorrecao, motivo, resumo)`
    só para esses dois motivos. Os outros chamadores de `levaPedido` passam o `pedidoDeCorrecao` da linha.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`

Depois, com o Postgres de pé:

Run: `set -a && source .env && set +a && pnpm test:integration -- fabrica-operacao`

Expected: tudo verde.

- [ ] **Step 5: Commit**

```bash
git add src/modules/fabrica-operacao/etapas.ts src/modules/fabrica-operacao/etapas.spec.ts src/modules/fabrica-operacao/recepcao.ts src/modules/fabrica-operacao/service.ts src/modules/fabrica-operacao/trava.ts src/modules/fabrica-operacao/trava.spec.ts src/modules/fabrica-operacao/falhas.spec.ts <arquivo de integração>
git commit -m "feat(fabrica): sem_pr com motivo e resumo, arquivos na tarefa, pedido da tentativa sem PR"
```

---

### Task 6: Configuração do Flow, guia e entrega na oficina

**Files:**
- Modify: `.fabrica/config.json`. Arquivo protegido: o PR precisa do OK do dono.

```json
"checagemRapida": {
  "comando": "corepack pnpm format:check && corepack pnpm lint && corepack pnpm typecheck && corepack pnpm vitest related --run --passWithNoTests $ARQUIVOS",
  "prazo": 900
}
```

- Modify: `fabrica/worker/README.md` (seção nova "Checagem rápida e escopo": o que roda, os motivos de
  `sem_pr` e como configurar).
- Modify: `docs/guias/` (o guia da oficina que explica "Tentar de novo"). Em linguagem simples:
  "a Fábrica só abre PR que passou na checagem".

**Ordem de entrega:**
1. **Merge dos PRs das Tasks 1–5.** O Flow aceita o resultado novo antes de o worker mandar. A Task 5
   pode ir antes das Tasks 1–4.
2. **Atualizar o kit na oficina,** com o OK do dono: `git pull` em `~/fabrica-2/kit` e restart só de
   `fabrica-worker` e `fabrica-worker@2`. O `@3` segue mascarado.
3. **Exercício no `PauloRhyanK/fabrica-teste`:** uma demanda com formatação quebrada de propósito e uma
   que pede para mexer fora da lista. Conferir no banco:
   - `resultado.motivo` de cada uma;
   - que nenhum PR vermelho foi aberto.
4. **Merge do config do Flow** (passo 1 desta Task) e medição da tabela da seção 3 da spec, 14 dias
   antes e depois.

**Cache dos pacotes:** a spec (4.2) pede um volume de cache do armazém de pacotes. Esta fase só mede: o
tempo da checagem fica no `resultado` da execução. Se a mediana passar de 5 minutos no exercício, o cache
entra como tarefa própria, antes da F2. Isso evita mexer no isolamento do contêiner sem necessidade.

- [ ] **Step 1:** PR com o config, o README e o guia. Não mergear sem o OK do dono.
- [ ] **Step 2:** Exercício na oficina, com o resultado anotado no PR.
- [ ] **Step 3:** Agendar a medição: consulta de 14 dias, a mesma da spec, em 19/12/2026.
