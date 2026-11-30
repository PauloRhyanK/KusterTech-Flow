# Fábrica 2.0 — P3: conta reserva, Codex, Antigravity, modelo escolhido e cotas

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** quando a cota da conta Claude principal acabar, a Fábrica segue sozinha na conta reserva (e, se o dono quiser, no Codex ou no Antigravity), sempre avisando na tela; o dono pode escolher o modelo de uma demanda; e uma tela mostra as cotas de cada conta.

**Architecture:** "conta" passa a ser uma linha de cadastro no Flow (`ContaDeExecucao`: executor, usuário Unix, modelos, ligada ou não, ordem) e um usuário Unix isolado na oficina (um login por usuário). O roteamento puro (`roteamento.ts`) ganha uma cadeia de alternativas ligadas; a troca acontece só no Flow, na hora de criar a execução, e fica registrada (`contaPrevista` ≠ `conta`). O worker roda qualquer executor pelo mesmo contrato (`montar_comando` / `classificar`), um adaptador por CLI.

**Tech Stack:** Next.js 16 + Prisma 7 + Vitest (Flow); Python 3 só com biblioteca padrão (worker); CLIs `claude` 2.1.x, `codex` e `agy` instalados em `/opt` na oficina.

**Spec:** decisão do dono de 29/11/2026 (P3 = sim, tudo automático, sem mudar o jeito de funcionar), plano mestre `2026-11-27-fabrica-2-0-plano-de-implementacao.md` (§1 tabela dos executores, Q7, P3) e M5a (`2026-11-29-fabrica-2-0-m5-expansao.md`).

---

## Para o dono (em português simples)

**O que muda para você:** nada no jeito de pedir. Quando a conta principal do Claude acabar a cota, a Fábrica passa para a reserva sozinha e mostra um aviso ("a principal volta às 19h; seguindo na reserva"). Você ganha uma tela "Contas e cotas" e, na demanda, um campo opcional "Modelo".

**O que só você pode fazer (logins e aprovações):**

1. **Codex:** entrar com a sua conta do ChatGPT. Eu deixo o comando rodando na oficina e te mando um link e um código; você abre no seu navegador e entra. Eu nunca vejo a senha.
2. **Antigravity:** entrar com a sua conta Google do mesmo jeito (se o Antigravity não tiver entrada por código, a P3a descobre o caminho e eu te explico antes).
3. **Conta reserva do Claude:** já está com login na oficina (conferido em 30/11). Só confirmar que é a conta certa quando eu mostrar o e-mail que ela informa.
4. **Aprovar dois desenhos** antes do código: a tela "Contas e cotas" e o campo "Modelo" na demanda.
5. **Ligar cada coisa** na tela, depois do teste de aceite: primeiro a reserva, depois Codex, depois Antigravity. Cada uma tem a chave para desligar na hora.

**Decisões que preciso de você** (minha recomendação em negrito):

| # | Pergunta | Recomendo |
|---|---|---|
| D1 | Quando as **duas** contas Claude acabarem, o trabalho vai para Codex/Antigravity ou espera? | **Implementação, desenho e leitura vão (Codex, depois Antigravity); revisão, planejamento e crítica esperam o Claude voltar**, para o juiz da qualidade não mudar |
| D2 | O modelo que você escolhe numa demanda vale para quê? | **Só para quem faz o trabalho.** A revisão continua com o revisor de sempre, para ser independente |
| D3 | Se o modelo que você escolheu ficar sem cota, troca ou espera? | **Espera e avisa.** Escolha sua nunca é trocada sozinha |
| D4 | Quais modelos aparecem na lista de cada executor? | A P3a lista o que cada assinatura oferece; **você escolhe 2–3 por executor** |
| D5 | A tela de cotas pode mostrar só o que a Fábrica mediu (tokens nas últimas 5 h e 7 dias, quando acabou e quando volta) quando o executor não informa a porcentagem oficial? | **Sim**: porcentagem só aparece se o próprio executor informar; nada inventado |

**Respostas do dono (30/11/2026, depois da P3a):** D1–D5 como recomendado acima. Conta reserva confirmada (assinatura
de outra pessoa, com o acordo dela). **D6 (nova):** o segundo worker já usava a reserva em paralelo (PR #343); o dono
escolheu que as contas Claude **trabalham juntas**, cada uma no seu worker, e que a troca registrada e avisada é só
quando a conta que a regra queria está sem cota ou desligada. Por isso a migration já nasce com a reserva ligada, e
cada conta pertence a um worker só (o auxiliar mata os processos do usuário do agente). Relatório:
`docs/superpowers/specs/2026-12-01-fabrica-p3a-prova.md`.

**Riscos (e o que o plano faz com cada um):**

- **Troca silenciosa** é proibida: toda troca fica registrada na execução, aparece com a etiqueta "na reserva" (ou "no Codex") na Operação e gera uma faixa de aviso enquanto durar.
- **Termos das assinaturas:** o login da assinatura do Claude só é usado pelo próprio Claude Code (a linha de comando oficial), nunca copiado para outro programa ou SDK. O mesmo vale para o Codex (login do ChatGPT só no `codex`) e o Antigravity (só no `agy`). Usar duas assinaturas Claude suas, uma como reserva, foi decisão sua em 29/11; se a Anthropic entender isso como contornar limite, a conta pode ser restringida — por isso a reserva tem chave própria para desligar.
- **Cobrança fora da assinatura:** o worker se recusa a rodar um executor cujo login for chave de API paga (Codex com `OPENAI_API_KEY`, Claude com `ANTHROPIC_API_KEY`, Antigravity com créditos extras `useG1Credits` ligados).
- **Sua cota pessoal:** se o Codex e o Antigravity usarem as mesmas contas que você usa no Mac, a Fábrica gasta da mesma cota. A tela de cotas mostra quanto foi da Fábrica.
- **Qualidade diferente:** Codex e Antigravity seguem o `AGENTS.md` do repositório e passam pelos mesmos gates (verificação e revisão do Claude); o painel de Desempenho já separa por modelo, então dá para ver se um deles erra mais.

---

## Global Constraints

- Assinatura apenas; nenhuma API paga. Ambiente do agente sem `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` (lista branca já existe em `adaptador_claude.AMBIENTE_PERMITIDO`).
- Login de assinatura só no CLI oficial dele, nunca lido nem reaproveitado pelo worker (o auxiliar só **copia** o arquivo para a casa descartável da execução e devolve a renovação, como já faz com o Claude).
- Nenhuma troca de conta, executor ou modelo sem registro: `ExecucaoOperacional.contaPrevista` e `TurnoDePlanejamento.contaPrevista` guardam a escolha da regra; `conta`/`modelo` guardam o que rodou.
- Modelo escolhido pelo dono numa demanda nunca é trocado (D3).
- Contas novas nascem **desligadas** (`ligada = false`); só o dono liga, na tela.
- Agente nunca recebe credencial do GitHub nem do Flow; cada conta é um usuário Unix próprio, sem sudo, sem Docker, e só lê o próprio login.
- Tela nova ou mudada com desenho aprovado antes (D74) e conferida no navegador.
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` verdes antes de cada commit; worker: `python3 -m unittest discover -s fabrica/worker -p 'testes_*.py'`.
- Nunca `git add -A`. Repositório público: nenhum e-mail de conta, token ou caminho de credencial com dado real no código.

## Review Focus

1. **Cota da reserva também acaba** — com principal e reserva sem cota, a tarefa de revisão espera (não vai ao Codex) e a Operação mostra a hora de volta da que volta primeiro. Teste: `alternativa: revisão com as duas contas Claude sem cota → null` (Task B1).
2. **Worker sem a conta que o Flow escolheu** (login caiu, usuário não instalado) — o Flow só escolhe conta que o worker declarou em `X-Fabrica-Contas`; a conta aparece como "sem login" na tela de cotas. Teste: `pedirTarefa não entrega tarefa de conta não declarada` (Task B2).
3. **Correção de uma etapa que rodou na reserva** — a correção segue a regra de novo (pode voltar para a principal), e a revisão repetida continua usando a regra da revisão, não a conta da execução anterior. Teste em B2.
4. **Mensagem de limite de outro CLI** com formato diferente — Codex/agy com cota esgotada devem virar `limite_de_uso` (com `retornoEm` quando houver), nunca `falha_tecnica` que conta como falha da etapa. Testes nos adaptadores (D1, D2), com as mensagens reais coletadas na P3a.
5. **Desligar uma conta no meio de uma execução** — a execução em curso termina; só as próximas deixam de usá-la. Teste: `contaDesligada não cancela execução aberta` (Task B2).

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `prisma/schema.prisma` + migration `p3_contas` | `ContaDeExecucao`; `contaPrevista` em execução e turno; `WorkerDaFabrica.contas`; `Demanda.modeloEscolhido` |
| `src/modules/fabrica-operacao/roteamento.ts` | cadeia de alternativas, escolha explícita do dono |
| `src/modules/fabrica-operacao/contas.ts` (novo) | leitura do cabeçalho `X-Fabrica-Contas`, validação de `executor:modelo` |
| `src/modules/fabrica-operacao/cotas.ts` (novo) | resumo puro das cotas para a tela |
| `src/modules/fabrica-operacao/service.ts`, `recepcao.ts` | usar a cadeia, registrar `contaPrevista`, declarar contas |
| `src/app/(app)/fabrica/cotas/` (novo) | tela "Contas e cotas" com chaves |
| `src/app/(app)/fabrica/operacao/painel-de-operacao.tsx` | etiqueta "na reserva"/"no Codex" e faixa de aviso |
| `src/app/(app)/demandas/_componentes/formulario-nova-demanda.tsx` | campo "Modelo" |
| `fabrica/worker/config.py` | `FABRICA_CONTAS` |
| `fabrica/worker/executores.py` (novo) | registro `executor → adaptador` |
| `fabrica/worker/adaptador_codex.py`, `adaptador_agy.py` (novos) + falsos de teste | comando e classificação de cada CLI |
| `fabrica/worker/fabrica_agente.py` | pasta-mãe por usuário, binários e credenciais por executor, `conferir` |
| `fabrica/worker/workspace.py`, `worker.py` | agente da conta da tarefa |
| `fabrica/instalar/` (roteiro da oficina) | usuários, sudoers, `/opt/codex`, `/opt/agy` |

---

## P3a — Prova na oficina (sem código de produção)

Mesmo formato da prova do M0 (`prova_adaptador_claude.py`). Resultado: `docs/superpowers/specs/2026-12-01-fabrica-p3a-prova.md` com o que cada CLI faz de fato.

- [ ] **A1. Instalar sem login:** `codex` em `/opt/codex/codex-<versão>` e `agy` em `/opt/agy/agy-<versão>` (root, 0755, versão fixa). Criar usuários `fabrica-codex` e `fabrica-agy` (sem sudo, sem Docker, home 0700) e pastas `/srv/<usuário>-agente` (dono o usuário, 0700). Registrar os comandos em `fabrica/instalar/p3-executores.sh`.
- [ ] **A2. Logins do dono:** `sudo -iu fabrica-codex /opt/codex/codex-<v> login --device-auth` (dono abre o link e digita o código); idem para o `agy` pelo método que ele tiver. Se o `agy` não tiver entrada sem navegador na máquina, **parar e perguntar ao dono** (não copiar credencial do Mac sem ele).
- [ ] **A3. Roteiro de prova** `fabrica/instalar/prova_executores.py` (roda como cada usuário, prompt de uma linha, modelo barato), registrando para Claude-reserva, Codex e agy:
  1. responde sem interface e sai com código 0;
  2. saída JSON: onde estão a sessão, o texto final e o uso de tokens;
  3. modo só leitura recusa escrever (Codex `--sandbox read-only`; agy pela política de permissões de `.agents/`);
  4. modo escrita grava na pasta e não fora dela; se precisa de rede para `pnpm install`;
  5. `--model`: quais modelos a assinatura aceita (para a D4) e a mensagem de modelo inválido;
  6. mensagem real de cota esgotada (texto guardado no relatório; se não acontecer na prova, buscar na documentação oficial e marcar "não observado");
  7. se a saída informa a **porcentagem usada da janela** (para a D5);
  8. tipo de login: assinatura ou chave paga (onde fica e como conferir sem ler o segredo);
  9. arquivos de credencial que a casa descartável precisa (caminho exato).
- [ ] **A4. Reserva do Claude:** como `fabrica-reserva`, `claude -p "responda ok" --model haiku --output-format json`; mostrar ao dono o e-mail da conta (de `claude` `/status` ou do arquivo de conta, sem token) para ele confirmar.
- [ ] **Aceite:** dono lê o resumo do relatório e responde D1–D5.

## P3b — Flow: contas, cadeia de alternativas e registro da troca

### Task B1: regra pura da escolha

**Files:** Modify `src/modules/fabrica-operacao/roteamento.ts`, `roteamento.spec.ts`; Create `contas.ts`, `contas.spec.ts`.

**Interfaces — Produces:**
```ts
export type Executor = 'claude' | 'codex' | 'agy' | 'conteiner'
export interface Escolha { executor: Executor; conta: string | null; modelo: string | null }
export interface ContaLigada {
  chave: string           // 'fabrica' | 'fabrica-reserva' | 'fabrica-codex' | 'fabrica-agy'
  executor: Exclude<Executor, 'conteiner'>
  ordem: number
  modeloPadrao: string
  modelos: readonly string[]
}
/** Tarefas que podem sair do Claude quando as duas contas Claude acabam (D1). */
export const PODE_TROCAR_DE_EXECUTOR: readonly TipoDeTarefa[] = ['implementacao', 'leitura', 'desenho']
export type Decisao =
  | { escolha: Escolha; trocou: null }
  | { escolha: Escolha; trocou: { de: string; motivo: 'sem_cota' | 'desligada' } }
export function decidir(
  tarefa: TipoDeTarefa, risco: Risco, contas: readonly ContaLigada[],
  semCotaAte: ReadonlyMap<string, Date>, agora: Date, escolhaDoDono: Escolha | null,
): Decisao | null
// contas.ts
export function lerContasDeclaradas(cabecalho: string | null): Set<string>
export function lerModeloEscolhido(valor: string, contas: readonly ContaLigada[]): Escolha | null // 'codex:gpt-x'
```
`ALTERNATIVA_AUTORIZADA` e `disponivel` saem (substituídos por `decidir`). `contas` já vem filtrada: ligada no Flow **e** declarada pelo worker.

- [ ] **Escrever os testes (falham):**
  - `principal com cota → fabrica, trocou null`
  - `principal sem cota, reserva ligada → fabrica-reserva, mesmo modelo, trocou {de:'fabrica', motivo:'sem_cota'}`
  - `principal desligada → reserva com motivo 'desligada'`
  - `implementação com as duas Claude sem cota → fabrica-codex com modeloPadrao do Codex`
  - `revisão com as duas Claude sem cota → null` (Review Focus 1)
  - `verificar → conteiner sempre, sem conta`
  - `escolhaDoDono com cota → ela mesma, trocou null`; `escolhaDoDono sem cota → null` (D3)
  - `escolhaDoDono vale só para implementacao/leitura/desenho; revisar ignora` (D2)
  - `lerModeloEscolhido('codex:inexistente') → null`; `('claude:opus') → {executor:'claude', conta:'fabrica', modelo:'opus'}`
  - `lerContasDeclaradas('fabrica, fabrica-reserva') → Set{2}`; `null → Set vazio`
- [ ] Rodar `pnpm exec vitest run src/modules/fabrica-operacao/roteamento.spec.ts src/modules/fabrica-operacao/contas.spec.ts` — FALHA.
- [ ] Implementar: mesma conta-base da matriz; alternativas em `ordem` crescente, primeiro as do mesmo executor (mantém o modelo), depois as de outro executor (usa `modeloPadrao`) só se a tarefa está em `PODE_TROCAR_DE_EXECUTOR`.
- [ ] Rodar de novo — PASSA. Commit `feat(fabrica): cadeia de contas no roteamento (P3b)`.

### Task B2: banco, admissão e cabeçalho do worker

**Files:** `prisma/schema.prisma` + migration `20261201000000_p3_contas`; `service.ts` (`semCotaAte`, `rotaCom`, criação de execução e turno); `recepcao.ts` (`pedirTarefa` lê `x-fabrica-contas`); rota `src/app/api/fabrica/operacao/tarefas/route.ts`; teste de integração `service.contas.integration.spec.ts`.

**Interfaces — Consumes:** `decidir`, `lerContasDeclaradas` (B1). **Produces:**
```prisma
model ContaDeExecucao {
  chave        String   @id      // = usuário Unix na oficina
  executor     String            // claude | codex | agy
  rotulo       String            // "Claude principal", "Claude reserva", "Codex", "Antigravity"
  ordem        Int
  ligada       Boolean  @default(false)
  modeloPadrao String
  modelos      Json              // string[]
  atualizadaEm DateTime @updatedAt
  atualizadaPorId String?
}
// ExecucaoOperacional e TurnoDePlanejamento: contaPrevista String?
// WorkerDaFabrica: contas Json?  (lista declarada no último pedido, com a hora)
// Demanda: modeloEscolhido String?  ('executor:modelo')
```
Migration insere `fabrica` (ligada **true**, é a de hoje), `fabrica-reserva`, `fabrica-codex`, `fabrica-agy` (todas `false`; modelos de Codex/agy conforme D4). `TarefaParaWorker` ganha `conta: string | null` e `executor`.

- [ ] **Testes de integração (falham):** `pedirTarefa não entrega tarefa de conta não declarada`; `principal sem cota e reserva ligada+declarada → execução com conta 'fabrica-reserva' e contaPrevista 'fabrica'`; `contaDesligada não cancela execução aberta`; `correção depois de execução na reserva volta à principal quando ela tem cota`; `revisão repetida segue a regra da revisão`; `worker sem cabeçalho X-Fabrica-Contas → trata como só 'fabrica'` (worker antigo continua funcionando).
- [ ] Rodar `set -a && source .env && set +a && pnpm test:integration -- service.contas` — FALHA.
- [ ] Implementar; `semCotaAte` continua por conta (já é).
- [ ] PASSA; `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` verdes. Commit `feat(fabrica): contas de execução e troca registrada (P3b)`.

## P3c — Worker: várias contas Claude (liga a reserva)

### Task C1: auxiliar e agente por conta

**Files:** `fabrica/worker/fabrica_agente.py`, `testes_fabrica_agente.py`, `workspace.py`, `testes_workspace.py`, `config.py`, `worker.py`, `testes_worker.py`, `fabrica/instalar/p3-executores.sh`.

**Interfaces — Produces:**
```python
# fabrica_agente.py
def base_do_usuario(nome: str) -> str            # '/srv/fabrica-agente-<nome>' (PR #343); 'fabrica' → '/srv/fabrica-agente'
PREFIXOS = {"claude": "/opt/claude/claude-", "codex": "/opt/codex/codex-", "agy": "/opt/agy/agy-"}
CREDENCIAIS = {"claude": (".claude/.credentials.json",), "codex": (".codex/auth.json",), "agy": (...)}  # agy: caminho da P3a
# novo comando: `fabrica-agente conferir <executor>` → JSON {"login": bool, "assinatura": bool}, sem conteúdo
# config.py
@dataclasses.dataclass
class Conta: chave: str; executor: str; binario: str; modelos: tuple[str, ...]
Config.contas: dict[str, Conta]      # de FABRICA_CONTAS (JSON); sem ela: {"fabrica": Conta("fabrica","claude",config.claude,("opus","sonnet","haiku"))}
# worker.py
Worker._agente(conta: str) -> workspace_.AgenteIsolado | workspace_.AgenteLocal
Worker.contas_declaradas() -> str      # 'fabrica,fabrica-reserva' — só as que `conferir` aprovou
```
`Workspace.levar_ao_agente(copia, agente)`, `Workspace.limpar(copia, agente)` recebem o agente da tarefa. O `_rodar_agente` mata e roda com o agente da tarefa. `_modelo` passa a aceitar só `Config.contas[conta].modelos`.

- [ ] **Testes (falham):** `base_do_usuario('fabrica-reserva') == '/srv/fabrica-reserva-agente'`; `rodar recusa binário fora de PREFIXOS`; `casa descartável de execução codex só tem .codex/auth.json`; `conferir com chave de API paga → assinatura False`; `tarefa com conta fabrica-reserva roda com sudo -u fabrica-reserva`; `tarefa com conta que o worker não tem → erro_de_configuracao, nada roda`; `contas_declaradas omite conta com login falho`.
- [ ] Rodar `python3 -m unittest discover -s fabrica/worker -p 'testes_*.py'` — FALHA.
- [ ] Implementar. Worker manda `X-Fabrica-Contas` em `flow.pedir_tarefa`; refaz o `conferir` a cada 10 min.
- [ ] PASSA. Commit `feat(fabrica): worker roda a conta escolhida pelo Flow (P3c)`.

### Task C2: instalar e ligar a reserva (aceite com o dono)

- [ ] Na oficina: reinstalar o auxiliar (root), linha de sudoers `devops ALL=(fabrica-reserva) NOPASSWD: /usr/local/sbin/fabrica-agente`, `/srv/fabrica-reserva-agente`, `FABRICA_CONTAS` no `worker.env`, `git pull` do kit e reinício do worker (pedir o OK do dono antes do reinício).
- [ ] **Aceite AC-P3-1:** com a reserva ligada, desligar a principal na tela por uma demanda de teste em `PauloRhyanK/fabrica-teste` → a execução roda na reserva, a Operação mostra "na reserva", a principal é religada e a seguinte volta a ela.

## P3d — Worker: adaptadores Codex e Antigravity

### Task D1: adaptador do Codex

**Files:** Create `fabrica/worker/adaptador_codex.py`, `codex_falso.py`, `testes_adaptador_codex.py`, `executores.py`; Modify `adaptador_claude.py` (`rodar(..., classificar=classificar)`), `worker.py`.

**Interfaces — Produces:**
```python
# mesmo contrato do adaptador_claude
def montar_comando(binario: str, pedido: str, modelo: str, modo: str, sessao: str | None = None) -> list[str]
def classificar(codigo: int, saida: str, erro: str, agora: datetime) -> adaptador_claude.Saida
def tokens(saida: adaptador_claude.Saida) -> int
# executores.py
ADAPTADORES: dict[str, module] = {"claude": adaptador_claude, "codex": adaptador_codex, "agy": adaptador_agy}
```
Comando-base: `codex exec --json --model <m> --sandbox read-only|workspace-write --skip-git-repo-check -- <PREFIXO_DO_PEDIDO+pedido>`; opções exatas conferidas na P3a (o pedido nunca vira opção).

- [ ] **Testes (falham), com as saídas reais guardadas na P3a:** `leitura usa sandbox read-only`; `escrita usa workspace-write`; `pedido começando com -- não vira opção`; `classificar ok → sessão e uso`; `mensagem de cota → limite_de_uso com retornoEm`; `modelo inválido → erro_de_configuracao`; `saída sem evento final → falha_tecnica`; `tokens soma entrada+saída sem cache`.
- [ ] FALHA → implementar → PASSA. Commit `feat(fabrica): adaptador do Codex (P3d)`.

### Task D2: adaptador do Antigravity

Igual à D1 em `adaptador_agy.py`, `agy_falso.py`, `testes_adaptador_agy.py`. Comando-base: `agy -p <pedido> --model <m> --output-format json`; permissões por arquivo de configuração na casa descartável (o auxiliar escreve a política de `.agents/` adaptada: leitura = sem shell e sem escrita; escrita = só a pasta da execução, shell com a lista de negação). `useG1Credits` sempre `false` na casa. Mesmos oito testes, mais `casa do agy tem useG1Credits false` e `negação suave (denied_actions) com nada entregue → falha_tecnica com o motivo`.

- [ ] FALHA → implementar → PASSA. Commit `feat(fabrica): adaptador do Antigravity (P3d)`.

### Task D3: exercício real (aceite com o dono)

- [ ] Sudoers para `fabrica-codex` e `fabrica-agy`; `FABRICA_CONTAS` com as quatro; atualizar e reiniciar o worker (OK do dono).
- [ ] **Aceite AC-P3-2:** em `fabrica-teste`, uma demanda com "Modelo: Codex" e outra com "Modelo: Antigravity" chegam a PR, passam verificação e revisão do Claude, e o Desempenho mostra cada uma no seu modelo. Depois o dono liga as contas para a troca automática (D1).

## P3e — Escolher o modelo na demanda (desenho B antes)

- [ ] **Desenho B** `docs/superpowers/specs/2026-12-01-fabrica-p3-modelo-na-demanda-desenho.html`: campo "Modelo" (padrão "A Fábrica escolhe"), lista agrupada por executor só com contas ligadas, aviso curto "se a cota acabar, a demanda espera"; e como a página da demanda mostra o modelo escolhido. Decidir com o dono se ele substitui o "Planejamento pesado" de hoje. **Aprovação do dono antes do código.**
- [ ] **Task E1:** `actions.ts` aceita `modeloEscolhido` validado por `lerModeloEscolhido` (B1) no `service` de demandas; `formulario-nova-demanda.test.tsx`: `mostra só contas ligadas`; `envia 'codex:<modelo>'`; `padrão envia vazio`. Service passa `escolhaDoDono` ao `decidir`. Integração: `demanda com modeloEscolhido sem cota → tarefa espera, nada troca`. Conferir no navegador (computador e celular). Commit `feat(fabrica): modelo escolhido na demanda (P3e)`.

## P3f — Tela "Contas e cotas" e avisos (desenho A antes)

- [ ] **Desenho A** `docs/superpowers/specs/2026-12-01-fabrica-p3-contas-e-cotas-desenho.html`: aba "Cotas" na Fábrica; um cartão por conta (nome, executor, estado `livre` / `sem cota até HH:MM` / `sem login` / `desligada`, tokens da Fábrica nas últimas 5 h e 7 dias, tarefas que foram para ela por troca, porcentagem oficial só se houver — D5) e a chave liga/desliga; faixa de aviso na Operação ("Claude principal sem cota até 19:00 — seguindo na reserva") e etiqueta na linha da execução. **Aprovação do dono antes do código.**
- [ ] **Task F1 — regra pura** `cotas.ts` + spec:
```ts
export interface CartaoDeCota {
  chave: string; rotulo: string; executor: string; ligada: boolean
  estado: 'livre' | 'sem_cota' | 'sem_login' | 'desligada'
  voltaEm: Date | null; tokens5h: number; tokens7d: number; trocas7d: number
  usoOficial: { janela: string; percentual: number } | null
}
export function resumoDasCotas(contas, medidas, semCotaAte, declaradas, agora): CartaoDeCota[]
export function faixaDeAviso(cartoes: readonly CartaoDeCota[]): string | null
```
  Testes: `conta ligada não declarada há 10 min → sem_login`; `tokens5h soma só execuções e turnos encerrados nas últimas 5 h daquela conta`; `trocas7d conta execuções com contaPrevista ≠ conta`; `faixa só aparece com conta ligada sem cota e outra assumindo`; `todas sem cota → faixa diz que a fila espera e quando volta`.
- [ ] **Task F2 — tela e chaves:** `src/app/(app)/fabrica/cotas/page.tsx` + componente + `.test.tsx`; Server Action `alternarConta(chave)` → `service.alternarConta` com `exigirPermissao(sujeito, 'configuracoes.gerenciar')`, revalida e grava `atualizadaPorId`; aba só com o módulo ligado (catálogo D71). Faixa e etiqueta em `painel-de-operacao.tsx`. Se a P3a provou a porcentagem oficial, o worker a envia no resultado (`usoDaConta`) e ela é guardada na execução. Conferir no navegador. Commit `feat(fabrica): contas e cotas (P3f)`.
- [ ] **Aceite AC-P3-3:** dono abre "Cotas", vê as quatro contas, desliga e religa uma, e vê a faixa quando a principal estiver sem cota.

---

## Ordem e dependências

```
P3a (prova + logins do dono) ──┬── P3b (Flow) ──┐
desenhos A e B (em paralelo) ──┤                 ├── P3c (reserva) ── AC-P3-1 ── liga a reserva
                               └── P3d (Codex, agy) ─────────────── AC-P3-2 ── liga Codex/agy
P3b + desenho B ── P3e        P3b + desenho A ── P3f ── AC-P3-3
```
A reserva pode ligar antes de Codex e Antigravity: é a parte de maior valor e menor risco.

## Aceite

| Critério | Como |
|---|---|
| AC-P3-1 | Tarefa vai para a reserva quando a principal está sem cota ou desligada; troca visível e registrada; volta à principal depois |
| AC-P3-2 | Demanda com Codex e com Antigravity chega a PR e passa nos gates; Desempenho separa por modelo |
| AC-P3-3 | Tela de cotas com as quatro contas, chaves funcionando, faixa de aviso |
| AC-P3-4 | Modelo escolhido sem cota: a demanda espera e a tela diz até quando; nada troca |
| AC-P3-5 | Worker recusa conta com login de API paga (teste do `conferir` e prova na P3a) |

## Fora deste plano

- Busca com IA e extração de reuniões continuam só na conta principal (rodam fora da fila); a tela de cotas avisa que esse uso não entra na medida.
- Segundo worker, Codex/agy como revisores e troca automática de modelo dentro do mesmo executor.
