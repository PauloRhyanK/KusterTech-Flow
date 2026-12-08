# Estúdio como sessão ao vivo — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a conversa do Estúdio vira uma sessão do Claude viva por ideia, mantida por um processo novo na oficina (o
*atendente*). Ela responde na hora, mostra o andamento ao vivo, lembra entre mensagens e registra decisões, pendências e
telas por ferramentas MCP, sem o JSON final.

**Architecture:** o atendente é um processo Python (`fabrica/worker/atendente.py`) que reaproveita a caixa, as contas e o
`ClienteFlow` do worker. Ele faz espera longa nas mensagens novas e mantém um `claude --input-format stream-json` aberto
por ideia, dentro da caixa, com HOME persistente por ideia para o `--resume`. Um servidor MCP sem rede (`mcp_estudio.py`)
roda dentro da caixa e repassa as chamadas ao atendente por um socket Unix montado; o atendente chama o Flow com o token
dele. No Flow, rotas novas `/api/estudio/atendente/*` recebem eventos, ferramentas e o fechamento da resposta; a tela lê
a resposta em curso por SSE.

**Tech Stack:** Next.js 16 (App Router, route handlers), Prisma 7 + Postgres, Zod, Vitest, Testing Library; Python 3 só
com a biblioteca padrão (worker); Claude CLI 2.1.x (`stream-json`).

**Spec:** `docs/superpowers/specs/2026-12-07-estudio-sessao-ao-vivo-design.md` · **Desenho:** `docs/superpowers/specs/2026-12-07-estudio-sessao-ao-vivo-desenho.html`

## Global Constraints

- **Valores fixados pela spec:** espera longa de **25 s**; ociosidade de **20 min**; no máximo **3** sessões abertas
  (`FABRICA_ATENDENTE_SESSOES`, padrão 3); para em **90 %** do teto de gasto da ideia; Autônomo segue até **8** respostas
  sem o dono; "sem sinal" depois de **2 min** sem evento; "fora do ar" depois de **60 s** sem pedido do atendente.
- **Nomes fixados:** worker do atendente `oficina-estudio`; unit `fabrica-atendente`; rotas
  `/api/estudio/atendente/{proximas,eventos,ferramentas,fechar}`, `/api/estudio/ideias/[id]/ao-vivo` (SSE) e
  `/api/estudio/ideias/[id]/parar`.
- **Ferramentas e limites:** `propor_decisao` texto ≤ 500; `abrir_pendencia` ≤ 500; `registrar_material` título ≤ 200;
  `perguntar` texto ≤ 1000 e ≤ 4 opções de ≤ 120; `gravar_tela` nome ≤ 80, resumo ≤ 120. Texto acima do limite é **cortado**
  com `cortado()` de `@/modules/fabrica-operacao/contrato-do-planejamento`, nunca recusado. Dado inválido devolve
  `{ erro }` ao agente.
- **Segurança:**
  - Todo texto do agente passa por `mascararTextos` (`src/modules/estudio/especialistas.ts`) antes de gravar.
  - O agente nunca vê token: o MCP só fala com o socket.
  - A web e o navegador só entram com a ideia liberada (`opcoes_do_agente`).
  - Toda escrita do dono passa por um service com `exigirPermissao`.
  - Server Actions sem sessão fazem `redirect('/entrar')` (A16).
- **Projeto:**
  - Regras puras ficam em `model.ts` com teste antes.
  - Sem hex nem classe de cor literal fora de `tokens.ts`/`globals.css`.
  - Nunca `git add -A`.
  - Antes de cada commit, `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` verdes.
  - No worker, `python3 -m unittest` no módulo tocado.
  - Tela conferida no navegador (D74).
- **Só o Claude** no atendente. Codex e Antigravity seguem no turno antigo.
- **Ideias fora do atendente:** só ideias com `sessaoAoVivo = true` usam o atendente; as outras seguem no turno de hoje.
  Com o atendente fora do ar há mais de 60 s, as ideias ligadas voltam ao turno de hoje sozinhas (reserva).

## Decisões deste plano (onde a spec deixa a escolha)

- **SSE sem `pg_notify`:** a rota SSE lê a `RespostaAoVivo` a cada 1 s e manda quando a `versao` muda. O Flow não tem
  cliente `pg` cru e a Prisma não faz `LISTEN`. O efeito para o dono é o mesmo (≤ 1 s).
- **Espera longa por consulta:** `proximas` também consulta o banco a cada 1 s até 25 s, sem `LISTEN`.
- **Gasto registrado como turno:** cada resposta fechada grava um `TurnoDePlanejamento` (`finalidade: 'conversar'`,
  `resultado.via: 'sessao'`, com `custoUsd` e `tokens`). O gasto por ideia e o histórico continuam vindo dos turnos, sem
  mudar `gastoPorContaDaIdeia`.
- **HOME persistente:** a sessão usa `casa-sessao-<ideiaId>` no volume da caixa, que não é apagada entre aberturas,
  para o `--resume` achar a sessão.
- **Login vencido, primeira versão:** a resposta fecha com a nota "o login da conta X venceu" e o atendente não troca
  sozinho de conta. O cartão no Decidir e a troca automática de conta ficam para depois; a reserva (turno da fila, que já
  troca de conta) cobre o caso quando o dono desliga o interruptor.
- **Oficina com caixa:** o atendente usa `FABRICA_ISOLAMENTO=caixa` na oficina, onde o Docker já roda as verificações.
  O login da conta é feito uma vez com `fabrica/aparelho/entrar fabrica claude` (passo do dono na Task 11).

## Review Focus

1. **Mensagem do dono durante a resposta:** entra na sessão em curso, não abre uma segunda sessão, e a ordem fica certa.
   Teste na Task 9 (`test_mensagem_no_meio_entra_na_mesma_sessao`).
2. **Atendente cai com resposta pela metade:** o texto parcial vira mensagem com a nota, nada fica preso. Na reabertura,
   a `RespostaAoVivo` órfã com mais de 2 min é fechada pelo Flow. Teste na Task 3 (`resposta órfã vira mensagem com a
   nota de erro`).
3. **Ideia arquivada ou consolidada no meio da sessão:** `fechar` e as ferramentas respondem 409 e o atendente encerra a
   sessão sem gravar. Teste na Task 3.
4. **Duas mensagens seguidas antes de o atendente buscar:** as duas são entregues, em ordem, numa resposta de `proximas`.
   Teste na Task 2.
5. **Interruptor desligado com sessão aberta:** `proximas` passa a mandar `fechar: [ideiaId]` e o atendente fecha o
   processo; a próxima mensagem volta ao turno de hoje. Teste na Task 2 e na Task 9.

---

### Task 1: Banco — sessão na ideia, resposta ao vivo e passos

**Files:**
- Modify: `prisma/schema.prisma` (models `Ideia`, `MensagemDaIdeia`; novo `RespostaAoVivo`)
- Create: `prisma/migrations/20261219000000_estudio_sessao_ao_vivo/migration.sql`
- Test: `tests/integration/estudio-sessao-ao-vivo.spec.ts` (criado aqui, cresce nas tasks 2–4)

**Interfaces:**
- Produces:
  - **`Ideia`:** `sessaoAoVivo Boolean @default(false)`, `sessaoClaude String?`, `sessaoConta String?`,
    `sessaoAbertaEm DateTime?`.
  - **`MensagemDaIdeia`:** `passos Json?`, com `{ rotulo: string; estado: 'feito' | 'erro' }[]`, e
    `entregueAoAtendenteEm DateTime?`.
  - **`RespostaAoVivo`:** `id`, `ideiaId @unique`, `estado String` (rótulo curto: "Pensando…", "Lendo X"),
    `texto String @default("")`, `passos Json @default("[]")`, `pergunta Json?`, `versao Int @default(0)`,
    `pararPedido Boolean @default(false)`, `iniciadaEm`, `ultimoEventoEm`, com `onDelete: Cascade` na ideia.

- [ ] **Step 1:** escrever `tests/integration/estudio-sessao-ao-vivo.spec.ts` com o teste
  `'a resposta ao vivo é única por ideia'`: criar duas `respostaAoVivo` para a mesma ideia → a segunda rejeita (P2002).
- [ ] **Step 2:** rodar `set -a && source .env && set +a && pnpm exec vitest run -c vitest.integration.config.ts tests/integration/estudio-sessao-ao-vivo.spec.ts` → FAIL (modelo não existe).
- [ ] **Step 3:** editar o schema, escrever a migração (ALTER TABLE `Ideia` e `MensagemDaIdeia`, CREATE TABLE `RespostaAoVivo` com o índice único e a FK em cascata) e rodar `pnpm db:generate`.
- [ ] **Step 4:** rodar o teste → PASS; `pnpm typecheck`.
- [ ] **Step 5:** commit `feat(estudio): banco da sessão ao vivo`.

### Task 2: Regras e entrega das mensagens ao atendente

**Files:**
- Modify: `src/modules/estudio/model.ts` (regras puras)
- Create: `src/modules/estudio/atendente-service.ts`
- Create: `src/app/api/estudio/atendente/proximas/route.ts`
- Modify: `src/modules/estudio/turno.ts` (exportar o pacote e a rota da conta; reserva)
- Test: `src/modules/estudio/model.spec.ts`, `tests/integration/estudio-sessao-ao-vivo.spec.ts`

**Interfaces:**
- Produces (puras, `model.ts`):
  - `NOME_DO_ATENDENTE = 'oficina-estudio'`
  - `ATENDENTE_FORA_DEPOIS_MS = 60_000`
  - `SEM_SINAL_DEPOIS_MS = 120_000`
  - `atendenteNoAr(ultimoSinalEm: Date | null, agora: Date): boolean`
  - `ideiaNaSessao(i: { sessaoAoVivo: boolean; parceiro: string }, atendenteVivo: boolean): boolean`: verdadeiro só para
    executor `claude` (o prefixo de `parceiro`), interruptor ligado e atendente no ar.
- Produces (service):
  - `autenticarAtendente(authorization: string | null): Promise<{ id: string } | null>`: `autenticarWorker` e nome igual a
    `NOME_DO_ATENDENTE`. Grava `ultimoSinalEm = agora` a cada chamada.
  - `proximasDoAtendente(e: EntradaDaRecepcao, contas: string | null, agora: Date, esperaMs = 25_000): Promise<Saida<200|401|413|415|422|500>>`.
    O corpo é `{ abertas: string[] }`, as ideias com processo aberto. Responde
    `{ mensagens: MensagemParaSessao[]; fechar: string[]; parar: string[] }`.
  - `type MensagemParaSessao = { ideiaId; mensagemId; texto; abrir: AberturaDaSessao | null }`.
  - `type AberturaDaSessao = { sessaoClaude: string | null; conta; modelo; orcamentoUsd: number | null; chaveApi?: string; autonomia; web: boolean; pacote: PacoteDaConversa }`.
  - Consumes, de `turno.ts`:
    - `montarPacote`, exportado como `pacoteDaConversa(tx, ideiaId, agora): Promise<PacoteDaConversa>` (motivo `'mensagem'`).
    - O bloco de roteamento de conta de `pegarTurnoDaConversa`, extraído para
      `rotaDaConversa(tx, ideia, workerId, contas, agora): Promise<{ conta; modelo; executor; orcamentoUsd; chaveApi? } | { aviso: string }>`.
      Mesmo comportamento: fila de contas, teto e `AVISO_DO_TETO_DA_CHAVE`.
- **Comportamento:**
  - A resposta sai logo que houver mensagem do dono não entregue (`entregueAoAtendenteEm` nulo) em ideia com
    `ideiaNaSessao`; sem nada, sai vazia aos 25 s. As mensagens ficam marcadas como entregues na mesma transação.
  - `abrir` é preenchido quando a ideia não está em `abertas`.
  - `fechar` lista as ideias em `abertas` que saíram do atendente (interruptor desligado, arquivada ou consolidada).
  - `parar` lista as ideias com `RespostaAoVivo.pararPedido`, que é zerado na mesma transação.
- **Reserva:** `vezDoTurnoDoEstudio` (ou `candidatasAoTurno`) não oferece turno de conversa para ideia em que
  `ideiaNaSessao` é verdadeiro. A foto lê o `ultimoSinalEm` do worker `oficina-estudio`.

- [ ] **Step 1:** testes puros em `model.spec.ts`:
  - `atendenteNoAr(agora - 59_000) === true` e `atendenteNoAr(agora - 61_000) === false`; `null` → `false`.
  - `ideiaNaSessao({sessaoAoVivo:true, parceiro:'claude:opus'}, true) === true`.
  - `ideiaNaSessao({..., parceiro:'codex:gpt'}, true) === false`.
  - `ideiaNaSessao({sessaoAoVivo:false, ...}, true) === false` e `ideiaNaSessao(..., false) === false`.
- [ ] **Step 2:** testes de integração:
  - `'proximas entrega as duas mensagens do dono em ordem e marca entregues'`.
  - `'proximas com a ideia já aberta não manda abrir'`.
  - `'interruptor desligado põe a ideia em fechar'`.
  - `'pedido de parar sai uma vez em parar'`.
  - `'worker que não é oficina-estudio recebe 401'`.
  - `'ideia ao vivo com atendente no ar não vira turno da fila; com o atendente calado há 61 s vira'` (usa `pedirTarefa`).
  - `'espera vazia responde com listas vazias'`: chamar com `esperaMs: 50`.
- [ ] **Step 3:** rodar → FAIL.
- [ ] **Step 4:** implementar as regras, o service (padrão de `recepcao.ts`: `autenticar` → `lerCorpo` → domínio →
  `falhaInterna`), a rota (padrão de `tarefas/route.ts`, `moduloAtivo('estudio')`, header `x-fabrica-contas`,
  `export const dynamic = 'force-dynamic'`, `Cache-Control: no-store`) e a reserva.
- [ ] **Step 5:** rodar os testes de `src/modules/estudio` e de integração → PASS; commit `feat(estudio): atendente recebe as mensagens da sessão`.

### Task 3: Eventos, ferramentas e fechamento da resposta no Flow

**Files:**
- Modify: `src/modules/estudio/atendente-service.ts`
- Create: `src/modules/estudio/ferramentas-da-sessao.ts` (schemas Zod por ferramenta e aplicação de cada uma)
- Create: rotas `src/app/api/estudio/atendente/{eventos,ferramentas,fechar}/route.ts`
- Test: `src/modules/estudio/ferramentas-da-sessao.spec.ts`, `tests/integration/estudio-sessao-ao-vivo.spec.ts`

**Interfaces:**
- Produces:
  - `eventosDoAtendente(e, agora)`: o corpo é
    `{ ideiaId, eventos: ({tipo:'estado', rotulo} | {tipo:'texto', trecho} | {tipo:'passo', rotulo, estado:'feito'|'erro'|'em_curso'})[] }`.
    Cria ou atualiza a `RespostaAoVivo` (o texto vai sendo somado), faz `versao += 1`, grava `ultimoEventoEm` e responde
    `{ parar: boolean }`.
  - `ferramentaDaSessao(e, agora)`: o corpo é `{ ideiaId, nome, entrada }` e a resposta é
    `{ resultado } | { erro: string }` (sempre 200 com erro de dado; 409 com a ideia fechada).
  - `fecharRespostaDoAtendente(e, agora)`: o corpo é
    `{ ideiaId, texto, sessaoClaude, conta, modelo, custoUsd?, tokens?, erro?: string }`. Ele:
    - grava a `MensagemDaIdeia` (`autor:'parceiro'`, texto mascarado, `passos` da resposta ao vivo, `pergunta`);
    - cria a pendência da pergunta como `aplicarDaConversa` faz;
    - liga a mensagem ao turno de gasto (`MensagemDaIdeia.turnoId`), para a tela mostrar o custo ao lado do horário;
    - grava `Ideia.sessaoClaude` e `Ideia.sessaoConta`;
    - cria o `TurnoDePlanejamento` de gasto (`finalidade:'conversar'`, `motivo:'mensagem'`,
      `resultado:{tipo:'turno', modelo, via:'sessao', continuar:false}`, `iniciadoEm` da resposta, `encerradoEm`,
      `custoUsd`, `tokens`, `conta`, `workerId`);
    - apaga a `RespostaAoVivo` e responde `{ mensagemId, continuar: boolean }`.
  - Com `erro`, o texto ganha a linha final `\n\n_Parei aqui por um erro: <erro>._`.
  - `continuar` é verdadeiro quando a autonomia é `autonomo`, não houve pergunta bloqueante, o gasto está abaixo de 90 %
    do teto e há menos de 8 respostas desde a última mensagem do dono.
  - Pura em `model.ts`: `podeContinuarNaSessao(e: { autonomia; perguntaBloqueia: boolean; gastoUsd: number; tetoUsd: number | null; respostasSemODono: number }): boolean`.
  - `ferramentas-da-sessao.ts`:
    - `FERRAMENTAS_DA_SESSAO`: os nomes da tabela da spec.
    - `aplicarFerramentaDaSessao(tx, ideia, nome, entrada, agora): Promise<{ resultado: unknown; passo: string } | { erro: string }>`.
    - Cada ferramenta valida com o seu schema, onde os textos usam `cortado(n)`, e:
      - `propor_decisao`, `abrir_pendencia`, `registrar_material` criam o `RegistroDaIdeia` ou o material, como em
        `aplicarDaConversa`;
      - `perguntar` guarda em `RespostaAoVivo.pergunta`;
      - `gravar_tela` recebe `html` (o atendente lê o arquivo) e chama `abrirCanvasNaTx`/`criarTelaNoCanvas` ou
        `novaVersaoDaTela`;
      - `gravar_diagrama` cria o material `diagrama` com o `html`;
      - `chamar_especialista` usa `pedirEspecialistaPeloParceiro`;
      - as quatro de leitura chamam `executarFerramenta(tx, {id, escopo: lerEscopo(ideia.escopo)}, pedido, agora)`.
    - `passo` é o rótulo do passo: "Leu X", "Propôs a decisão "…"", "Publicou no Canvas: Y".
- **Ideia fechada:** com a ideia fora de `explorando`, `ferramentas` e `fechar` respondem 409 `{ erro: 'ideia_fechada' }`
  e nada é gravado.
- **Resposta órfã:** ao abrir uma resposta nova numa ideia que tem `RespostaAoVivo` sem evento há mais de 2 min, o Flow
  primeiro fecha a antiga como mensagem com a nota de erro "o parceiro parou de responder".

- [ ] **Step 1:** testes puros:
  - `podeContinuarNaSessao`: assistido → false; autônomo com 7 respostas → true; com 8 → false; gasto 9 de teto 10 → false;
    teto null → depende só das outras condições; pergunta bloqueante → false.
  - Schemas em `ferramentas-da-sessao.spec.ts`: decisão de 900 caracteres sai com 500; tela com resumo de 300 sai com 120;
    pergunta com 5 opções → erro; nome desconhecido → erro.
- [ ] **Step 2:** testes de integração:
  - `'eventos somam o texto e sobem a versão'`.
  - `'propor_decisao cria proposta no painel na hora'`.
  - `'gravar_tela publica a v1 e a segunda chamada vira v2'`.
  - `'ler_material devolve o arquivo do pacote'`.
  - `'dado inválido volta erro e não grava'`.
  - `'fechar grava a mensagem com passos e pergunta, o turno de gasto e a sessão na ideia, e apaga a resposta ao vivo'`.
  - `'fechar com erro guarda o texto parcial com a nota'`.
  - `'resposta órfã vira mensagem com a nota de erro'`.
  - `'ideia arquivada: ferramenta e fechar respondem 409 e não gravam'`.
  - `'texto da resposta é mascarado'`, usando o segredo de teste de `especialistas.spec.ts`.
- [ ] **Step 3:** rodar → FAIL. **Step 4:** implementar. **Step 5:** rodar → PASS; commit `feat(estudio): ferramentas e fechamento da sessão ao vivo`.

### Task 4: Parar, interruptor e SSE

**Files:**
- Modify: `src/modules/estudio/service.ts` (`definirSessaoAoVivo`, `pedirParada`)
- Modify: `src/modules/estudio/queries.ts` (`respostaAoVivoDaIdeia`; `TelaDaConversa` ganha `aoVivo`)
- Create: `src/app/api/estudio/ideias/[id]/ao-vivo/route.ts`, `src/app/api/estudio/ideias/[id]/parar/route.ts`
- Modify: `src/app/(app)/estudio/[ideiaId]/actions.ts` (`sessaoAoVivoAction`, `retomarAoVivoAction`)
- Test: `tests/integration/estudio-sessao-ao-vivo.spec.ts`

**Interfaces:**
- Produces:
  - `definirSessaoAoVivo(s: Sujeito, ideiaId: string, ligada: boolean): Promise<void>`: `exigirPermissao` igual ao de
    configurar a ideia; ao desligar, apaga a `RespostaAoVivo`.
  - `pedirParada(s, ideiaId): Promise<void>`: liga `pararPedido`.
  - `retomarAoVivo(s, ideiaId)`: fecha a resposta órfã (regra da Task 3) e devolve a última mensagem do dono para
    `entregueAoAtendenteEm = null`.
  - `type AoVivoNaTela = { ligada: boolean; atendenteNoAr: boolean; resposta: { estado; texto; passos; iniciadaEm: string; semSinal: boolean } | null; versao: number }`.
  - `respostaAoVivoDaIdeia(s, ideiaId, agora): Promise<AoVivoNaTela | null>`: `semSinal` quando `agora - ultimoEventoEm > SEM_SINAL_DEPOIS_MS`.
  - `TelaDaConversa.aoVivo: AoVivoNaTela`. Com `aoVivo.ligada && atendenteNoAr`, o campo `espera` passa a `null`.
  - **SSE (GET):**
    - Autoriza com a sessão do usuário, como as páginas; sem sessão, responde 401.
    - Headers `Content-Type: text/event-stream`, `Cache-Control: no-store`.
    - A cada 1 s chama `respostaAoVivoDaIdeia` e manda `event: ao-vivo\ndata: <json>\n\n` quando `versao`, `semSinal` ou
      `atendenteNoAr` mudam, além de um comentário `: ping` a cada 15 s.
    - Fecha em 5 min; o cliente reconecta.
  - **`POST /parar`:** chama `pedirParada` e responde 204.
- **Desconexão:** o SSE para de consultar quando o `request.signal` aborta.

- [ ] **Step 1:** testes de integração:
  - `'definirSessaoAoVivo exige permissão e liga o interruptor'`.
  - `'parar liga o pedido e proximas o entrega uma vez'`.
  - `'respostaAoVivoDaIdeia marca semSinal depois de 2 min'`.
  - `'com a sessão ligada e o atendente no ar, a tela não mostra a espera da fila'`.
  - `'retomar devolve a última mensagem para entrega'`.
  - `'SSE manda o estado inicial e a mudança de versão'`: chamar o handler, ler o primeiro chunk do `ReadableStream`,
    gravar um evento e ler o chunk seguinte.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS; commit `feat(estudio): interruptor, parar e andamento ao vivo por SSE`.

### Task 5: Tela — balão ao vivo, passos, Parar e interruptor

**Files:**
- Create: `src/app/(app)/estudio/[ideiaId]/_componentes/balao-ao-vivo.tsx`, `passos.tsx`, `use-ao-vivo.ts`
- Modify: `src/app/(app)/estudio/[ideiaId]/_componentes/conversa.tsx`, `compositor.tsx`
- Modify: `src/modules/estudio/queries.ts` (`MensagemNaConversa.passos`)
- Modify: `src/app/(app)/estudio/nova/_componentes/…` (o interruptor "Sessão ao vivo (em teste)" na configuração da ideia, ao lado da autonomia)
- Test: `balao-ao-vivo.test.tsx`, `passos.test.tsx`, `conversa.test.tsx`, `compositor.test.tsx`

**Interfaces:**
- Consumes: `AoVivoNaTela` (Task 4), `MensagemFormatada` (já usada na conversa), os tokens do kit.
- Produces:
  - `useAoVivo(ideiaId: string, inicial: AoVivoNaTela): AoVivoNaTela`: um `EventSource` no SSE que reconecta sozinho e
    chama `router.refresh()` quando a resposta some (virou mensagem).
  - `<BalaoAoVivo resposta atendenteNoAr ideiaId />`:
    - mostra o estado com o pulso (que respeita `prefers-reduced-motion`) e o tempo decorrido;
    - mostra `<Passos>` aberto e o texto em `MensagemFormatada`;
    - com `semSinal`, mostra o aviso "Sem sinal do parceiro há N min. O que ele já escreveu está guardado." e o botão
      **Retomar** (`retomarAoVivoAction`);
    - sem atendente, mostra "Parceiro fora do ar".
  - `<Passos passos aberto? />`: lista recolhível. O resumo é "Passos (n)" e, na mensagem gravada, inclui
    "· leu X arquivos, desenhou Y telas, propôs Z decisões", contados pelo prefixo do rótulo.
  - `compositor.tsx`: com `aoVivo.resposta`, mostra o botão **Parar** (`POST /parar`) ao lado do Enviar. O placeholder vira
    "Escreva — ele recebe mesmo enquanto trabalha…" e a dica abaixo diz "Ele está trabalhando. O que você escrever entra na
    conversa agora, sem esperar ele terminar." O compositor não bloqueia o envio.
  - Cabeçalho: chip "Sessão ao vivo" (`--context`) com a sessão ligada.
  - Mensagem gravada da sessão: o custo do turno ligado aparece ao lado do horário ("16:06 · US$ 0,41").
- **Visual:** igual ao desenho aprovado. As cores vêm dos tokens (`text-contexto`, `text-atencao`, `text-erro`,
  `border-border`…), nunca de hex.

- [ ] **Step 1:** testes de componente:
  - O balão mostra o estado, os passos e o texto em markdown.
  - Com `semSinal`, mostra o aviso e o Retomar.
  - Com `atendenteNoAr:false`, mostra "Parceiro fora do ar".
  - Passos: o resumo conta leituras, telas e decisões.
  - O compositor com resposta ao vivo mostra o Parar e envia mesmo assim.
  - A conversa com a sessão ligada não mostra a linha "Na fila".
  - A mensagem gravada com `passos` mostra o "Passos (n)" recolhido.
- [ ] **Step 2:** rodar `pnpm exec vitest run --project componentes "src/app/(app)/estudio"` → FAIL. **Step 3:** implementar.
- [ ] **Step 4:** rodar → PASS. Conferir no navegador com `pnpm dev`, usando uma `RespostaAoVivo` gravada à mão na ideia
  de dev: os três estados do desenho, tema escuro e celular 375 px. Anexar a captura ao relatório.
- [ ] **Step 5:** commit `feat(estudio): conversa ao vivo na tela`.

### Task 6: Caixa — montagem extra, HOME por ideia e modo sessão

**Files:**
- Modify: `fabrica/worker/workspace.py` (`AgenteEmCaixa._prefixo`, novo `comando_da_sessao`)
- Modify: `fabrica/worker/fabrica_agente.py` (subcomando `sessao`)
- Test: `fabrica/worker/testes_workspace.py`, `fabrica/worker/testes_fabrica_agente.py`

**Interfaces:**
- Produces:
  - `AgenteEmCaixa._prefixo(executor=False, montagens: tuple[tuple[str, str, str], ...] = ())`: cada montagem
    `(origem, destino, modo)`, com `modo` em `"ro"` ou `"rw"`, vira `-v origem:destino:modo`. As montagens são recusadas
    (`ValueError`) se `destino` não começar por `/run/estudio/`.
  - `AgenteEmCaixa.comando_da_sessao(ideia_id: str, comando: list[str], montagens) -> tuple[list[str], str]`:
    `[*prefixo, "sessao", ideia_id, *comando]`.
  - **`fabrica-agente sessao <ideia_id> <cmd…>`:**
    - usa HOME `casa-sessao-<ideia_id>` no volume, criada uma vez com a credencial copiada como `_preparar_casa` faz e
      **não apagada** ao sair (a credencial é recopiada a cada abertura);
    - usa a pasta de trabalho `sessao-<ideia_id>` (com `_ESTUDIO_TURNO.json` e `saida/`), também persistente;
    - passa a entrada e a saída padrão direto ao processo, para a conversa contínua;
    - recusa `ideia_id` que não seja UUID.
- **Segurança:** só `/run/estudio/` pode ser montado; o ambiente continua a lista fixa; o modo de leitura continua o do
  Estúdio.

- [ ] **Step 1:** testes:
  - `test_montagem_extra_vira_v_com_modo`.
  - `test_montagem_fora_de_run_estudio_e_recusada`.
  - `test_comando_da_sessao_usa_o_subcomando_sessao`.
  - `test_sessao_reaproveita_a_casa_da_ideia` (duas aberturas, a mesma pasta, o arquivo de sessão continua).
  - `test_sessao_recusa_id_que_nao_e_uuid`.
- [ ] **Step 2:** `cd fabrica/worker && python3 -m unittest testes_workspace testes_fabrica_agente` → FAIL. **Step 3:** implementar.
- [ ] **Step 4:** rodar → PASS. Conferir se a imagem precisa de rebuild (`fabrica/aparelho/Dockerfile` copia
  `fabrica_agente.py`?); se precisar, anotar no relatório para a Task 11.
- [ ] **Step 5:** commit `feat(fabrica): caixa com sessão persistente por ideia`.

### Task 7: Servidor MCP `flow-estudio` dentro da caixa

**Files:**
- Create: `fabrica/worker/mcp_estudio.py`
- Test: `fabrica/worker/testes_mcp_estudio.py`

**Interfaces:**
- Produces:
  - Um servidor MCP por stdio (JSON-RPC 2.0, uma mensagem por linha), só com a biblioteca padrão. Responde
    `initialize`, `tools/list` e `tools/call`, e ignora `notifications/*`.
  - `tools/list` devolve as ferramentas da tabela da spec, com `inputSchema` JSON Schema. Os limites de texto aparecem
    como `maxLength` só como dica, porque o Flow corta.
  - `tools/call` manda `{"nome", "entrada"}` como uma linha JSON ao socket Unix de `FLOW_ESTUDIO_SOCKET` (padrão
    `/run/estudio/ferramentas.sock`), lê uma linha de resposta e devolve:
    - `{content:[{type:'text', text: json}]}` com o resultado;
    - `isError:true` com `{erro}`.
  - Para `gravar_tela` e `gravar_diagrama`, a entrada leva `arquivo` (caminho em `saida/`); o MCP só repassa, e quem lê o
    arquivo é o atendente.
- Sem rede: o servidor não abre nenhuma conexão além do socket.

- [ ] **Step 1:** testes com um socket Unix falso em thread:
  - `test_initialize_e_lista_as_ferramentas`.
  - `test_call_repassa_ao_socket_e_devolve_o_resultado`.
  - `test_erro_do_flow_vira_isError`.
  - `test_ferramenta_desconhecida_vira_erro_sem_ir_ao_socket`.
  - `test_socket_fora_vira_erro_legivel`.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS; commit `feat(fabrica): MCP flow-estudio`.

### Task 8: Cliente do Flow e configuração do atendente

**Files:**
- Modify: `fabrica/worker/flow.py`, `fabrica/worker/config.py`
- Test: `fabrica/worker/testes_flow.py`

**Interfaces:**
- Produces:
  - **`ClienteFlow`:**
    - `proximas_da_sessao(abertas: list[str], contas: str | None) -> dict`: POST `/api/estudio/atendente/proximas`, com
      timeout de 35 s nessa chamada.
    - `eventos_da_sessao(ideia_id, eventos: list[dict]) -> bool`: devolve `parar`.
    - `ferramenta_da_sessao(ideia_id, nome, entrada) -> dict`.
    - `fechar_resposta(ideia_id, envio: dict) -> dict`.
    - Um 409 vira a exceção nova `IdeiaFechada`.
  - **`Config`:** `atendente_sessoes: int = 3` (`FABRICA_ATENDENTE_SESSOES`) e `atendente_ociosidade_s: int = 1200`
    (`FABRICA_ATENDENTE_OCIOSIDADE_S`).

- [ ] **Step 1:** testes com o `TransporteFalso` de `testes_flow.py`:
  - Caminhos e corpos de cada método.
  - O timeout de 35 s em `proximas_da_sessao`.
  - Um 409 vira `IdeiaFechada`.
  - O `Config` lê as duas variáveis.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5:** commit `feat(fabrica): cliente do Flow para o atendente`.

### Task 9: O atendente

**Files:**
- Create: `fabrica/worker/atendente.py`, `fabrica/worker/prompts/parceiro-sessao.md`
- Modify: `fabrica/worker/claude_falso.py` (modo `stream-json` de entrada, para os testes)
- Test: `fabrica/worker/testes_atendente.py`

**Interfaces:**
- Consumes:
  - De `adaptador_claude.montar_comando`: as opções de modo, de isolamento, de bloqueio e de MCP.
  - `estudio.opcoes_do_agente`.
  - `AgenteEmCaixa.comando_da_sessao` (Task 6).
  - Os métodos novos do `ClienteFlow` (Task 8).
  - `mcp_estudio.py` (Task 7).
- Produces:
  - **`class SessaoDaIdeia`:**
    - abre o processo:
      `claude --input-format stream-json --output-format stream-json --verbose --include-partial-messages --model <modelo> [--resume <sessao>] --mcp-config <json com flow-estudio e, com web, o navegador> --append-system-prompt <parceiro-sessao.md>`
      mais as opções de leitura e desenho do Estúdio (escrita só em `./saida/**`);
    - `enviar(texto)` escreve `{"type":"user","message":{"role":"user","content":texto}}`;
    - `interromper()` manda `{"type":"control_request","request_id":…,"request":{"subtype":"interrupt"}}`;
    - uma thread lê a saída e traduz em eventos:
      - delta de texto → `texto`;
      - `tool_use` → `passo em_curso` com rótulo legível ("Lendo X", "Desenhando a tela Y");
      - `tool_result` → `passo feito` ou `erro`;
      - mudança → `estado`;
    - os eventos são enviados em lote a cada 500 ms;
    - o evento `result` fecha a resposta com `fechar_resposta`, levando `session_id`, `total_cost_usd` e os tokens de
      `usage`.
  - **`class Atendente`:**
    - laço de `proximas_da_sessao`;
    - abre no máximo `atendente_sessoes` processos; a ideia excedente espera e só entra quando outro fechar;
    - mensagem para uma ideia aberta → `enviar`; abertura → grava `_ESTUDIO_TURNO.json` com o pacote e abre;
    - `fechar` → encerra o processo; `parar` → `interromper`;
    - fecha por ociosidade em `atendente_ociosidade_s`;
    - com `continuar` em `fechar_resposta`, manda `continue` (texto fixo
      `"Continue de onde parou, seguindo a autonomia da ideia."`).
  - **Servidor do socket:**
    - um por sessão, em `<raiz>/estudio/<ideia_id>/ferramentas.sock`, montado na caixa como `/run/estudio/ferramentas.sock`;
    - em cada linha, para `gravar_tela` e `gravar_diagrama`, lê o `html` do arquivo em `saida/` da pasta da sessão, com os
      limites de `estudio.ler_tela` e `LIMITE_DO_DESENHO`, e chama `ferramenta_da_sessao`.
  - **Falhas:**
    - o processo cai durante uma resposta → reabre com `--resume` uma vez e manda `continue de onde parou`;
    - se cair de novo, `fechar_resposta` com `erro`;
    - `IdeiaFechada` → encerra a sessão sem gravar;
    - login vencido (texto "Failed to authenticate" na saída) → `fechar_resposta` com
      `erro: 'o login da conta <conta> venceu'`.
  - `main()` lê `config.do_ambiente()` e roda até SIGTERM, que fecha as sessões com o texto parcial.
  - O prompt `parceiro-sessao.md` é o `parceiro.md` sem as seções "Resposta" e "Ferramentas" do formato JSON, mais
    "Como usar as ferramentas do Flow": cada ferramenta numa linha; a mensagem para o dono é o texto, curto e direto,
    como a seção "Como escrever a mensagem" já diz.

- [ ] **Step 1:** testes com `claude_falso.py` (o modo novo lê a entrada linha a linha, ecoa um texto, chama uma
  ferramenta quando o texto tem `ferramenta:`, emite `result` com `session_id` fixo e trava quando o texto tem `trava`):
  - `test_primeira_mensagem_abre_e_fecha_a_resposta_com_a_sessao`
  - `test_segunda_mensagem_usa_o_mesmo_processo`
  - `test_mensagem_no_meio_entra_na_mesma_sessao`
  - `test_parar_interrompe`
  - `test_fechar_encerra_o_processo`
  - `test_quarta_ideia_espera_vaga`
  - `test_ociosidade_fecha_e_a_proxima_reabre_com_resume`
  - `test_queda_reabre_uma_vez_e_depois_fecha_com_erro`
  - `test_continuar_manda_o_continue`
  - `test_gravar_tela_le_o_arquivo_e_manda_o_html`
  - `test_login_vencido_vira_erro_da_conta`
  - `test_ideia_fechada_encerra_sem_gravar`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar.
- [ ] **Step 4:** rodar `python3 -m unittest testes_atendente` → PASS, e a suíte do worker sem falhas novas. As 9 de
  `testes_gates_do_pr` já falham no main.
- [ ] **Step 5:** verificar com o Claude CLI real, em `claude --version` 2.1.x numa pasta vazia, que `--input-format
  stream-json` aceita uma segunda mensagem sem fechar e que o `control_request interrupt` para o passo. Se o CLI não
  aceitar, anotar no relatório e trocar `interromper()` por encerrar e reabrir com `--resume`, que dá o mesmo efeito para
  o dono.
- [ ] **Step 6:** commit `feat(fabrica): atendente do Estúdio`.

### Task 10: Unit, instalação e documentação

**Files:**
- Create: `fabrica/servico/fabrica-atendente.service` (`EnvironmentFile=%h/fabrica-2/atendente.env`, `ExecStart=/usr/bin/python3 -I -B %h/fabrica-2/kit/fabrica/worker/atendente.py`, `KillMode=mixed`, `Restart=on-failure`, `RestartSec=5`)
- Modify: `fabrica/worker/README.md` (seção "Atendente do Estúdio")

- [ ] **Step 1:** escrever a unit e a seção do README:
  - criar o worker `oficina-estudio` na tela da Fábrica e gravar o token em arquivo 0600;
  - montar o `atendente.env` (`FABRICA_ISOLAMENTO=caixa`, `FABRICA_VAGA=11`, `FABRICA_ATENDENTE_SESSOES=3`, token, Flow);
  - fazer o login da conta com `fabrica/aparelho/entrar fabrica claude`;
  - `systemctl --user enable --now fabrica-atendente`.
- [ ] **Step 2:** `systemd-analyze --user verify fabrica/servico/fabrica-atendente.service`, se houver `systemd-analyze`
  disponível; senão, conferir o arquivo contra `fabrica-worker@.service`.
- [ ] **Step 3:** commit `docs(fabrica): instalação do atendente do Estúdio`.

### Task 11: Prova ponta a ponta e entrega

**Files:** nenhum novo além do relatório no PR.

- [ ] **Step 1:** rodar `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`, a integração das specs
  `estudio-*` e `python3 -m unittest` no worker.
- [ ] **Step 2:** abrir o PR com o rótulo `fila`. Como ele toca `fabrica/`, o dono aprova no Decidir ou faz o merge
  direto, já que o bypass de admin está liberado.
- [ ] **Step 3, depois do deploy, com o dono:** na oficina,
  - criar o worker, montar o env e fazer o login (`entrar fabrica claude`, passo do dono);
  - subir a unit;
  - ligar "Sessão ao vivo" no AgroFlow;
  - pedir "Desenhe a tela do Núcleo para eu ver melhor."
- [ ] **Step 4:** conferir e registrar:
  - a resposta começa em menos de 10 s e os passos aparecem;
  - a tela é publicada no Canvas;
  - a mensagem seguinte ("e a de Conferência de compra?") começa sem `ler_material` do README, porque a sessão lembra;
  - o Parar interrompe;
  - desligar o atendente (`systemctl --user stop fabrica-atendente`) mostra "Parceiro fora do ar" em até 60 s, e a
    mensagem seguinte vai para a fila (reserva).
