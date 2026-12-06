# Fábrica em vários aparelhos — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Workers da Fábrica rodam em aparelhos diferentes (oficina, Mac), com login das IAs uma vez por aparelho e espera de 15 min para o portátil que dorme.

**Architecture:** O Flow ganha `AparelhoDaFabrica` com um token por aparelho; o worker continua sendo a unidade de reserva. O agente, fora da oficina, roda num contêiner com o mesmo `fabrica_agente.py`. A espera do portátil é uma folga na reserva, só no sinal e na reatribuição.

**Tech Stack:** Next.js, Prisma/PostgreSQL, Vitest; worker em Python (só biblioteca padrão), Docker, launchd.

**Spec:** `docs/superpowers/specs/2026-12-06-fabrica-em-varios-aparelhos-design.md`

## Global Constraints

- Nunca `git add -A`. PR com o rótulo `fila`, sem merge manual.
- Escrita passa por `service` com `exigirPermissao`. Regra nova é função pura com teste antes.
- Nenhum segredo, IP ou e-mail no repositório.
- `ESPERA_DO_PORTATIL_MS = 15 * 60_000`, contada do último sinal. Vaga do aparelho: inteiro de 1 a 8.
- Token do aparelho: prefixo `fa_`; o worker manda `Bearer fa_<segredo>.<vaga>`.
- Worker antigo (`fw_`, sem cabeçalho novo) segue funcionando igual. A oficina não é reiniciada.
- Não tocar em `falhas.ts`, `orcamento-service.ts`, `sincronizacao.ts` (PRs #419–#422 abertos).
- Antes de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`.
- Integração: banco próprio `kustertech_flow_test_aparelhos` em `DATABASE_URL_TEST`.

## Review Focus

1. Token `fa_` com vaga fora de 1–8, sem vaga ou com texto: 401, nenhum worker criado (Tarefa 2).
2. Aparelho revogado: os workers dele param de autenticar na hora (Tarefa 2).
3. Sinal do portátil depois de a execução ter sido reatribuída (geração nova): `obsoleto`, mesmo dentro dos 15 min (Tarefa 3).
4. Worker de caixa e worker de usuário Unix declaram a mesma conta: o de caixa tem a conta; o de usuário segue a regra do mais antigo entre os de usuário (Tarefa 4).
5. Portátil que nunca se conectou ou está fora do ar: não aparece em "problemas" da saúde nem derruba a contagem de máquinas ativas a ponto de alarmar (Tarefa 5).

---

## Parte 1 — PR do Flow

### Tarefa 1: Prova do login compartilhado (spike, sem código do produto)

- [ ] Montar à mão uma imagem mínima com o Claude Code e duas caixas com a mesma pasta de login montada; rodar `claude -p` nas duas ao mesmo tempo, e de novo depois de o acesso vencer.
- [ ] Anotar o resultado na spec (seção 3): pasta montada direto funciona, ou vale a saída da renovação num lugar só. A Tarefa 7 segue o que a prova mostrar.

### Tarefa 2: Aparelho, token e vaga

**Files:** `prisma/schema.prisma`, `prisma/migrations/20261215000000_aparelho_da_fabrica/migration.sql`, `src/modules/fabrica-operacao/tokens.ts` (+ `tokens.spec.ts`), `src/modules/fabrica-operacao/service.ts`, `scripts/fabrica-operacao.ts`, `tests/integration/fabrica-operacao-aparelhos.spec.ts`

**Interfaces (produz):**

- `AparelhoDaFabrica { id, nome @unique, portatil Boolean @default(false), tokenHash String? @unique, criadoPorId, criadoEm, revogadoEm }`; `WorkerDaFabrica.aparelhoId String?`; `WorkerDaFabrica.tokenHash` passa a `String?` (worker de aparelho não tem token próprio).
- `PREFIXO_DO_TOKEN_DO_APARELHO = 'fa_'`
- `lerCredencial(authorization: string | null): { tipo: 'worker'; token: string } | { tipo: 'aparelho'; token: string; vaga: number } | null`
- `criarAparelho(sujeito, nome: string, portatil: boolean): Promise<{ id: string; token: string }>`; `revogarAparelho(sujeito, nome: string): Promise<void>`
- `autenticarWorker(authorization)` mantém a assinatura; com `fa_`, faz upsert do worker `<aparelho>-<vaga>`.

- [ ] Teste puro (`tokens.spec.ts`): `fw_abc` → worker; `fa_abc.2` → aparelho vaga 2; `fa_abc`, `fa_abc.0`, `fa_abc.9`, `fa_abc.x`, `fa_abc.2.3` → null. Rodar e ver falhar.
- [ ] Implementar `lerCredencial`; `extrairTokenDoWorker` continua existindo (usa `lerCredencial`).
- [ ] Migration: tabela, colunas e o aparelho `oficina` (fixo, sem token, `criadoPorId` do worker mais antigo) ligado aos workers `oficina-%`, só se existirem.
- [ ] Teste de integração: criar aparelho `mac` portátil; `autenticarWorker('Bearer <token>.1')` cria `mac-1` ligado ao aparelho e devolve o mesmo id na segunda vez; `.2` cria outro; vaga inválida → null e nenhum worker; aparelho revogado → null; worker `mac-1` pausado → null; token `fw_` segue valendo.
- [ ] Implementar no `service.ts` (`exigirPermissao(sujeito, 'configuracoes.gerenciar')` nas duas escritas) e os comandos `aparelho-criar <nome> [--portatil]` / `aparelho-revogar <nome>` no script.
- [ ] Verdes; commit.

### Tarefa 3: Espera do portátil

**Files:** `src/modules/fabrica-operacao/reserva.ts` (+ `reserva.spec.ts`), `service.ts` (`renovarReserva`, `reatribuirVencida`), `tests/integration/fabrica-operacao-aparelhos.spec.ts`

**Interfaces (produz):**

- `ESPERA_DO_PORTATIL_MS = 900_000`
- `folgaDaReserva(portatil: boolean): number` — `ESPERA_DO_PORTATIL_MS - DURACAO_DA_RESERVA_MS` para portátil, `0` para fixo. A reserva expira 120 s depois do último sinal, então "vencida há menos que a folga" = "último sinal há menos de 15 min".

- [ ] Teste puro: `folgaDaReserva(true) === 780_000`, `folgaDaReserva(false) === 0`. Falhar, implementar, passar.
- [ ] Integração (com `mac-1` portátil e um worker fixo): sinal 10 min depois do último → `renovado`; 16 min → `obsoleto`; fixo 3 min → `obsoleto`; `pegarTarefa` de outro worker aos 10 min não recebe o `reconciliar` da execução do Mac, aos 16 min recebe; depois de reatribuída, o sinal do Mac → `obsoleto`.
- [ ] `renovarReserva`: lê o worker com `aparelho.portatil`; a condição vira `reservaExpiraEm > agora - folga`. `reatribuirVencida`: duas condições em `OR` (worker de aparelho portátil: `lte agora - folga`; os demais: `lte agora`), repetidas no `updateMany` condicional.
- [ ] Verdes; commit.

### Tarefa 4: Contas compartilhadas

**Files:** `src/modules/fabrica-operacao/contas.ts` (+ `contas.spec.ts`), `service.ts` (`registrarContas`, `contextoDeContas`), `recepcao.ts` (`pedirTarefa` ganha `isolamento: string | null = null`), `src/app/api/fabrica/operacao/tarefas/route.ts`, `tests/integration/fabrica-operacao-contas.spec.ts`

**Interfaces (produz):**

- `registrarContas(workerId, cabecalho, agora, isolamento: string | null = null)` grava `{ contas, em, compartilha: isolamento === 'caixa' }`.
- `contasDeCadaWorker(vivos: { id: string; contas: string[]; explicita: boolean; compartilha: boolean }[]): Map<string, Set<string>>` — pura, em `contas.ts`: worker que compartilha fica com todas as que declarou; entre os que não compartilham, a conta declarada por mais de um fica com o primeiro da lista (mais antigo); worker sem cabeçalho (`explicita: false`) não disputa e fica com as suas.

- [ ] Testes puros: dois de caixa com `fabrica` → os dois têm; dois de usuário → só o primeiro; um de cada → os dois (Review Focus 4); antigo sem cabeçalho mantém `fabrica`.
- [ ] Implementar e trocar o laço de `contextoDeContas` pela função (mesmo resultado para os casos de hoje: a suíte `fabrica-operacao-contas` continua verde).
- [ ] Integração: dois workers do mesmo aparelho com `X-Fabrica-Isolamento: caixa` e a mesma conta recebem, cada um, uma etapa.
- [ ] Rota lê `x-fabrica-isolamento`. Verdes; commit.

### Tarefa 5: Tela Operação por aparelho

**Files:** `src/modules/fabrica-operacao/painel.ts` (+ `painel.spec.ts`), `queries.ts`, `src/app/(app)/fabrica/operacao/painel-de-operacao.tsx` (+ `.test.tsx`)

**Interfaces (produz):**

- `DadosDoPainel.maquinas[n]` ganha `aparelho: { nome: string; portatil: boolean } | null`.
- `Painel.maquinas[n].estado` ganha `'dormindo' | 'fora_do_ar'`.
- `Painel.aparelhos: { nome: string; portatil: boolean; resumo: string; estado: 'normal' | 'dormindo' | 'fora_do_ar'; workers: Painel['maquinas'] }[]` — worker sem aparelho vira um aparelho com o próprio nome.

Textos (do desenho): `Dormindo · espera até HH:MM`, `Parou em · <tarefa>`, `Fora do ar`, `Fora do ar há <duração>`, `<n> workers · <m> trabalhando`, selo `portátil`.

- [ ] Testes puros: portátil com tarefa e sinal há 5 min → `dormindo`, resumo com a hora (último sinal + 15 min); portátil sem tarefa e sem sinal → `fora_do_ar`; portátil com sinal há 20 min → `fora_do_ar`; fixo sem sinal → `sem_sinal` como hoje; `linhasDaSaude` não lista portátil dormindo/fora do ar (Review Focus 5); agrupamento e resumo.
- [ ] Implementar em `painel.ts`; `queries.ts` passa o aparelho.
- [ ] Teste de componente: cartão por aparelho com os workers dentro; implementar com os tokens existentes (`op-luz` ganha os dois estados em `globals.css`).
- [ ] Conferir no navegador com dados de teste (claro/escuro, celular). Verdes; commit.

### Tarefa 6: PR do Flow

- [ ] `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`, integração das suítes `fabrica-operacao*`.
- [ ] Revisão independente do diff; corrigir o que for real.
- [ ] Push, PR com rótulo `fila`.

## Parte 2 — PR do kit (depois do PR 1 no ar)

### Tarefa 7: Agente na caixa

**Files:** `fabrica/aparelho/Dockerfile`, `fabrica/worker/workspace.py` (`AgenteEmCaixa`), `fabrica/worker/config.py` (`isolamento`, `vaga`, `pasta_das_contas`), `fabrica/worker/flow.py` (token com vaga, cabeçalho), `fabrica/worker/worker.py` (escolha do agente), testes ao lado.

**Interfaces (produz):**

- `Config.isolamento: str = "usuario"` (`FABRICA_ISOLAMENTO`), `Config.vaga: int | None` (`FABRICA_VAGA`), `Config.pasta_das_contas` (`FABRICA_PASTA_DAS_CONTAS`, padrão `~/.fabrica/contas`), `Config.imagem_do_agente` (`FABRICA_IMAGEM_DO_AGENTE`, padrão `fabrica-agente`).
- `AgenteEmCaixa(conta: str, pasta_das_contas, imagem, raiz)` com a interface de `AgenteIsolado`. Prefixo: `docker run --rm -i --network bridge --cap-drop ALL --security-opt no-new-privileges --pids-limit 512 --label fabrica.dono=<raiz> -v <volume da execução>:/srv/fabrica-agente -v <pasta da conta>:/home/agente <imagem> fabrica-agente`. O volume da execução é um volume Docker por worker, removido no `limpar_tudo`.
- `Flow` manda `Bearer <token>.<vaga>` quando há vaga e `X-Fabrica-Isolamento` ao pedir tarefa.

- [ ] Testes: comando montado (sem socket do Docker, sem home do usuário, sem `--privileged`); `config` lê as variáveis e recusa vaga fora de 1–8 e isolamento desconhecido; `flow` monta o token e o cabeçalho; `usuario` continua o padrão.
- [ ] Implementar; a montagem da pasta do login segue o resultado da Tarefa 1.
- [ ] `python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_*.py'` verde; commit.

### Tarefa 8: Subir, entrar, parar

**Files:** `fabrica/aparelho/subir`, `fabrica/aparelho/entrar`, `fabrica/aparelho/parar` (Python, executáveis), `fabrica/aparelho/aparelho.py` (lógica testável), `fabrica/aparelho/testes_aparelho.py`, `fabrica/worker/README.md` (seção "Outros aparelhos").

**Interfaces (produz):** `aparelho.env_do_worker(nome, n, flow_url, mac: bool) -> str`, `aparelho.plist(n, raiz) -> str`, `aparelho.unit(n) -> str`, `aparelho.conferir_requisitos() -> list[str]` (o que falta, em português).

- [ ] Testes do conteúdo gerado (env com `FABRICA_ISOLAMENTO=caixa`, `FABRICA_VAGA`, raiz por worker, `FABRICA_VERIFICACOES_POR_MAQUINA=2` no Mac; plist com `caffeinate -is` e `KeepAlive`; nenhum segredo no conteúdo).
- [ ] Implementar os três comandos conforme a seção 6 da spec. Commit.
- [ ] PR do kit com rótulo `fila`, avisando que é sensível (`fabrica/**`).

## Parte 3 — Aceite no Mac (com o OK do dono)

- [ ] `aparelho-criar mac --portatil` em produção; token em `~/.fabrica/token` (0600).
- [ ] `entrar` nas contas; `subir --nome mac --workers 2`; conferir a tela.
- [ ] Tarefa real concluída pelo Mac; dois workers com a mesma conta ao mesmo tempo.
- [ ] Tampa fechada 5 min (continua) e 20 min (outro aparelho refaz, nada no Decidir).
