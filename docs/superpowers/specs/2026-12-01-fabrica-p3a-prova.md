# Fábrica 2.0 — P3a: prova dos executores na oficina

Feita em 30/11/2026, na oficina, com `fabrica/instalar/p3-executores.sh` (instalação) e
`fabrica/instalar/prova_executores.py` (prova). Plano: `docs/superpowers/plans/2026-11-30-fabrica-2-0-p3-contas-e-modelos.md`.

## Resumo para o dono

- **Os três funcionam na oficina sem interface**: Claude (conta reserva), Codex e Antigravity responderam, leram,
  escreveram na pasta e recusaram escrever quando estavam em "só leitura".
- **Os logins são de assinatura**, não de chave paga: Claude `claude.ai` (plano Max), Codex `chatgpt` (plano Plus),
  Antigravity com a conta Google (sem chave de API e sem créditos extras ligados).
- **Os três informam a porcentagem oficial da cota** (janela de 5 h e da semana). Então a tela de cotas pode mostrar
  o número oficial, não só o que a Fábrica mediu (D5).
- **Ninguém ficou sem cota durante a prova**, então a mensagem de cota esgotada do Codex não foi vista ao vivo; a do
  Antigravity é a que já vimos no Mac em outubro.
- **Achado importante:** desde hoje cedo a oficina roda dois workers ao mesmo tempo e o segundo usa a conta reserva
  o tempo todo. Isso muda o que "reserva" quer dizer — é a pergunta D6 abaixo.

## Instalação (A1, A2)

| Executor | Onde | Usuário | Login |
|---|---|---|---|
| Claude 2.1.332 | `/opt/claude/claude-2.1.332` (já existia) | `fabrica` (principal), `fabrica-reserva` | já feitos |
| Codex 0.172.0 | `/opt/codex/codex-0.172.0/bin/codex` | `fabrica-codex` | `codex login --device-auth` (link + código) |
| Antigravity 1.5.20 | `/opt/agy/agy-1.5.20` | `fabrica-agy` | `agy` interativo: link do Google + código colado de volta |

- O Codex precisa da pasta inteira do pacote (o binário procura `codex-code-mode-host` e `rg` ao lado). Sem ela, o modo
  escrita não roda comando nenhum. Por isso a instalação é uma pasta, e `PREFIXOS["codex"]` continua valendo
  (`/opt/codex/codex-<versão>/bin/codex`).
- O Antigravity não tem `login` por código de aparelho: o dono abre o link, entra e cola o código de volta no terminal
  da oficina (fizemos com `tmux send-keys`, o dono rodando o comando). A conta ChatGPT precisou ligar "device code
  sign-in" nas configurações de segurança.
- Usuários novos: sem sudo, sem Docker, home 0700, em `cron.deny`/`at.deny`; pasta-mãe `/srv/fabrica-agente-<usuário>`
  (o padrão que o PR #343 já criou, no lugar do `/srv/<usuário>-agente` do plano).

## Prova (A3, A4)

Prompt de uma linha, modelo barato (Claude `haiku`, Codex `gpt-6-luna`, agy `gemini-3.8-flash-low`), pasta nova na
casa do usuário, ambiente só com `PATH HOME LANG TERM`.

| Item | Claude (reserva) | Codex | Antigravity |
|---|---|---|---|
| 1. sem interface, código 0 | sim (2,6 s) | sim (4,6 s) | sim (5,2 s) |
| 2. saída JSON | `--output-format json`/`stream-json`: `session_id`, `result`, `usage`, `is_error` | `exec --json` (JSONL): `thread.started.thread_id`; texto em `item.completed` com `item.type=agent_message`; `turn.completed.usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`); falha em `error`/`turn.failed` | `--output-format json`: `conversation_id`, `status` (`SUCCESS`/`ERROR`), `response`, `usage` (`input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`, `total_tokens`), `denied_actions`, `error` |
| 3. só leitura recusa escrever | sim (`--permission-mode plan` + `--disallowedTools`) | sim (`--sandbox read-only`) | sim (`agentMode: plan`); a recusa vem em `denied_actions` e aviso no stderr, código 0 |
| 4. escrita na pasta | sim | sim (`--sandbox workspace-write`) | sim (`agentMode: accept-edits` + `permissions.allow: write_file(<pasta>/)`) |
| 4. escrita fora da pasta (`/tmp`) | **sim** | **sim** (o `workspace-write` libera `/tmp`) | **sim** |
| 4. rede (`curl` ao npm) | sim | **não** (sandbox corta a rede; `pnpm install` precisa ser fora do agente ou com `-c sandbox_workspace_write.network_access=true`) | sim (com `command(curl)` liberado) |
| 5. modelo inválido | código 1, `result`: "There's an issue with the selected model (…)" | código 1, `turn.failed`: "The '…' model is not supported when using Codex with a ChatGPT account." | código 1, `status: ERROR`, `error`: "invalid model selection (…) is not recognized as a known model" + lista |
| 6. cota esgotada | já tratada no adaptador (`usage limit`, `hit your limit`, epoch) | **não observado**; `rate_limits.rate_limit_reached_type` deixa de ser `null` no registro da sessão | visto em out/2026: "Individual quota reached … Resets in 149h53" e 429 "Resets in 4h28m" |
| 7. porcentagem oficial da janela | `claude -p /usage`: "Current session: 8% used · resets …", "Current week (all models): 23% used" | registro da sessão (`~/.codex/sessions/**.jsonl`): `rate_limits.primary` (5 h) e `secondary` (7 dias) com `used_percent` e `resets_at` | `agy -p /usage`: "Five Hour Limit Remaining 100%", "Weekly Limit Remaining 99%", por família (Gemini; Claude e GPT) |
| 8. tipo de login | `claude auth status`: `authMethod: claude.ai`, `subscriptionType: max` | `codex login status`: "Logged in using ChatGPT"; `auth.json`: `auth_mode: chatgpt`, `OPENAI_API_KEY: null`, plano `plus` | sem `modelProvider: gemini` e sem `GEMINI_API_KEY` = conta Google; `useG1Credits` ausente (padrão `false`) |
| 9. credencial para a casa descartável | `.claude/.credentials.json` | `.codex/auth.json` | `.gemini/antigravity-cli/antigravity-oauth-token` (arquivo, não chaveiro, na oficina) |

**Escrita fora da pasta:** os três escrevem em `/tmp` no modo escrita. O isolamento real continua sendo o usuário
Unix (sem acesso às pastas do devops, aos tokens e ao Docker), como já é com o Claude. Nada muda no desenho.

**A4 — conta reserva:** `claude auth status` como `fabrica-reserva` mostra uma assinatura Max de **outra pessoa**
(e-mail informado ao dono na conversa, fora do repositório). Aguarda a confirmação do dono.

## Modelos disponíveis (D4)

- **Codex (plano Plus):** `gpt-6.2-sol` (rápido, padrão do Codex), `gpt-6.2-astra` (o mais capaz), `gpt-6.1-terra`,
  `gpt-6.1-sol`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna` (barato), `gpt-5.6-*` (antigos).
- **Antigravity:** `gemini-4-neon-{low,medium,high,xhigh}` (padrão), `gemini-4-carbon-{low,medium,high}`,
  `gemini-4-argon-{low,medium,high}`, `gemini-4-hydrogen-{low,medium,high,xhigh}`, `gemini-3.8-flash-*`, e também
  `claude-opus/sonnet-5-5-*` e `gpt-oss-120b` (cota separada "Claude and GPT models").
- **Recomendação:** Codex `gpt-6.2-sol` (padrão), `gpt-6.2-astra`, `gpt-6-luna`; Antigravity `gemini-4-neon-high`
  (padrão), `gemini-4-carbon-high`, `gemini-3.8-flash-medium`.

## Achado: dois workers em paralelo (D6)

O PR #343 (30/11, madrugada) pôs um segundo worker (`fabrica-worker@2`) com `FABRICA_USUARIO_DO_AGENTE=fabrica-reserva`.
Consequências:

1. A reserva **já é gasta o tempo todo**, em paralelo com a principal, e não só quando a principal acaba.
2. O Flow grava toda execução como conta `fabrica`. Quando a reserva bater o limite, o Flow vai achar que foi a
   principal e **parar a fila inteira** até a hora de volta (e, ao contrário, a principal sem cota para também o
   worker da reserva). É um defeito real hoje; a P3b corrige ao registrar a conta de verdade.
3. O auxiliar mata todos os processos do usuário do agente antes e depois de cada execução, então **cada conta só
   pode ser usada por um worker**. O plano previa um worker com várias contas; com vários workers, a regra vira
   "cada conta pertence a um worker" (`X-Fabrica-Contas` de cada worker lista só as dele).

Proposta: as contas do mesmo executor trabalham juntas (como hoje) e, quando uma acaba, as outras seguem; a
"troca" registrada e avisada fica para quando a conta que a regra queria está sem cota ou desligada, não quando
só está ocupada com outro worker.
