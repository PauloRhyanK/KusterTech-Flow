# Knowledge K2 — Reuniões (parte sem tela nova): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a reunião enviada ao Flow (áudio, vídeo ou texto) vira transcrição minuto a minuto e itens
`proposta` com o trecho que os comprova, sem tela nova, sem API paga e sem duplicar ao reprocessar (AC21).

**Architecture:** o Flow guarda uma fila `TarefaDeConhecimento` (`transcrever`, `extrair`) por revisão da
fonte. O worker da Fábrica (Python stdlib) pega uma tarefa por vez numa linha própria: transcreve com
faster-whisper num venv separado (`nice 19`, só na janela noturna) e extrai com `claude -p` da assinatura,
rodando como o agente isolado sob a `trava_do_agente`. O Flow valida e grava os fragmentos (com início e fim
em segundos) e os itens (com evidência no fragmento). O worker do Flow apaga o áudio original depois de 90 dias,
ou antes se o disco passar do limite; a transcrição e os itens ficam.

**Tech Stack:** Next.js 16, Prisma 7, PostgreSQL 16, Vitest; Python 3 stdlib (worker), faster-whisper
`large-v3-turbo` int8 (venv só para a transcrição).

**Spec:** `docs/superpowers/plans/2026-11-29-knowledge-f2-11-plano.md` (K2) e o K1
(`docs/superpowers/plans/2026-11-29-knowledge-k1-fundacao.md`).

## Decisões do dono que valem aqui (30/11/2026)

- O Claude pode ler reuniões de **todos** os clientes para extrair regras e decisões (decisão 2 do F2-11).
- Áudio original: 90 dias, ou menos se faltar espaço; transcrição e itens ficam (decisão 4).

## Global Constraints

- Repositório público: nenhum segredo, dado ou áudio de cliente em código, teste, log ou commit. Testes com textos fictícios.
- Nenhuma API paga; nenhuma tela nova (D74). Curadoria no Decidir e "anexar reunião no Planejar comigo" ficam fora.
- Texto da fonte é dado, nunca instrução: prompt de sistema diz isso; a saída passa por esquema JSON e por validação no worker e no Flow; o resultado só cria itens `proposta`; nenhuma demanda é criada.
- Escrita do worker só pelas rotas com token `fw_` (`autenticarWorker`), no padrão de `pegarConsertoDoWorker`; rotas atrás de `moduloAtivo('conhecimento')`.
- O usuário do worker não tem login no Claude: a extração roda como o agente isolado (`workspace.agente`), numa pasta vazia, com a `trava_do_agente` (como `buscador.py`).
- Transcrição: uma por vez, `nice -n 19`, só na janela noturna configurável (padrão 22h–6h, hora local da oficina).
- Não mexer em `fabrica/worker/qa.py` nem em `oferecerTeste` (outra sessão).
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` e `python3 -m unittest` verdes antes de cada commit.

## Review Focus

1. Resultado repetido (o worker reenvia depois de uma queda) ou de uma tentativa antiga → `repetido`/`obsoleto`, sem gravar duas vezes. Teste na Task 2.
2. Reprocessar a extração → nenhuma duplicata; item já curado (confirmado, rejeitado…) fica intacto e não volta como proposta (AC21). Teste na Task 2.
3. Saída do modelo com fragmento inexistente, tipo fora da lista ou texto gigante → item descartado/cortado, nunca erro que trave a fila. Testes nas Tasks 2 e 4.
4. Tarefa presa (worker caiu no meio) → volta para a fila depois do prazo; na terceira tentativa vira `falhou` com motivo. Teste na Task 2.
5. Disco cheio → apaga primeiro os áudios mais antigos **já transcritos**; nunca um que ainda espera transcrição antes dos 90 dias. Teste na Task 3.

---

### Task 1: Schema da fila e criação das tarefas

**Files:** Modify `prisma/schema.prisma`, `src/modules/conhecimento/fontes.ts`; Create `prisma/migrations/<ts>_conhecimento_k2/migration.sql`; Test `tests/integration/conhecimento-processamento.spec.ts`.

**Interfaces — Produces (Prisma):**
- `TarefaDeConhecimento { id, revisaoId, tipo ('transcrever'|'extrair'), estado ('aberta'|'em_curso'|'feita'|'falhou'), tentativas Int @default(0), pegaEm DateTime?, concluidaEm DateTime?, motivo String?, criadaEm }`, `@@unique([revisaoId, tipo])`, `@@index([estado, tipo, criadaEm])`; relação com `RevisaoDaFonte` (cascade).
- `RevisaoDaFonte.originalApagadoEm DateTime?` (retenção; `caminho` vira null).
- `adicionarFonte`: áudio/vídeo novos → `retencaoAte = agora + 90 dias` e tarefa `transcrever`; texto/documento novo → tarefa `extrair`. PDF continua `aguardando_processamento` sem tarefa (fica para depois).

- [ ] Test: áudio fictício (bytes qualquer com mime `audio/ogg`) → tarefa `transcrever` aberta e `retencaoAte` = +90 dias; texto → tarefa `extrair`; reenviar o mesmo conteúdo → nenhuma tarefa nova.
- [ ] Implement, `pnpm db:generate`, run, commit `feat(conhecimento): fila de processamento das fontes (K2)`.

### Task 2: Serviço e rotas do worker

**Files:** Create `src/modules/conhecimento/processamento.ts` (regras puras + serviço), `processamento.spec.ts`, `src/app/api/conhecimento/worker/tarefas/route.ts`, `.../tarefas/[id]/original/route.ts`, `.../tarefas/[id]/resultado/route.ts`; Test `tests/integration/conhecimento-processamento.spec.ts`.

**Interfaces — Produces:**
- `PRAZO_DA_TAREFA = { transcrever: 8h, extrair: 30 min }`, `MAX_TENTATIVAS = 3`.
- `pegarTarefaDeConhecimento(tipos: TipoDaTarefa[], agora): Promise<TarefaParaOWorker | null>` — `UPDATE … FOR UPDATE SKIP LOCKED` na mais antiga `aberta`, ou `em_curso` com prazo vencido; `tentativas + 1`; passou de 3 → `falhou` ("passou de 3 tentativas"). `TarefaParaOWorker = { id, tipo, tentativa, fonte: { titulo, tipo, dataDoDocumento }, original?: { mime, tamanho } (transcrever), fragmentos?: { ordem, inicioSeg, fimSeg, texto }[] (extrair) }`.
- `caminhoDoOriginalDaTarefa(id): Promise<{ caminho; mime; tamanho } | null>` — só tarefa `transcrever` `em_curso` com original.
- `receberResultadoDeConhecimento(id, corpo, agora): Promise<'aplicado'|'repetido'|'obsoleto'|'nao_encontrada'>`, corpo validado por zod:
  - `{ tentativa, falha: string≤300 }` → `aberta` de novo (ou `falhou` na 3ª), motivo guardado.
  - transcrever: `{ tentativa, fragmentos: { ordem, inicioSeg, fimSeg, texto≤4000 }[] (1..5000, ordem 0..n-1 consecutiva, 0≤inicio≤fim) }` → troca os fragmentos da revisão, fonte `disponivel`, tarefa `feita`, abre (ou reabre) a `extrair`.
  - extrair: `{ tentativa, itens: { tipo ∈ regra|decisao|requisito|processo|problema|ideia|hipotese, dimensao ∈ DIMENSOES, titulo≤200, resumo≤4000, fragmentos: int[1..5] }[] (≤40), modelo≤80, custoUsd≥0 }`.
  - tentativa diferente da atual → `obsoleto`; tarefa já `feita` com a mesma tentativa → `repetido`.
- `aplicarExtracao` (AC21): `chave = fonte-<fonteId>-<sha256(tipo|título normalizado sem acento/caixa/espaços)[0..12]>`; chave existente em `proposta` → atualiza resumo/dimensão e troca evidências; em outra situação → não mexe; propostas antigas desta fonte (prefixo da chave) que não vieram de novo e seguem `proposta` → apagadas. Item novo: camada pelo escopo da fonte (como `criarItem`), `sensibilidade` = classificação da fonte, `versao` = data, `situacao: 'proposta'`, evidência `{ revisaoId, fragmentoId }` por fragmento citado; fragmento citado que não existe é ignorado; item sem fragmento válido é descartado.
- `reprocessarFonte(s, fonteId, etapa: 'transcrever'|'extrair', agora)` — exige `conhecimento.curar` no escopo; reabre a tarefa (`tentativas: 0`); transcrever exige original ainda guardado.
- Rotas: `POST /api/conhecimento/worker/tarefas` (corpo `{ tipos }`) → `{ tarefa }`; `GET …/[id]/original` → stream do arquivo; `POST …/[id]/resultado` (limite 2 MB) → `{ resultado }` (200, 404, 409 obsoleto, 422). Todas com `autenticarWorker`, 401 sem token.

- [ ] Tests puros (`processamento.spec.ts`): `chaveDaProposta` igual para "Decisão de Preço" e "decisao  de preço"; validação dos fragmentos (ordem quebrada, fim < início → erro).
- [ ] Tests de integração: pegar/receber transcrição → fragmentos com início/fim e tarefa `extrair` aberta; resultado repetido → `repetido`; tentativa antiga → `obsoleto`; prazo vencido → retomada com tentativa 2; 3ª vez → `falhou`; extração com fragmento inexistente → item sem ele; reprocessar com os mesmos itens → mesma contagem, curado intacto, proposta sumida quando não volta (AC21); rota sem token → 401.
- [ ] Implement, run, commit.

### Task 3: Retenção do original

**Files:** Create `src/modules/conhecimento/retencao.ts` (+ `retencao.spec.ts` da escolha pura); Modify `src/worker/tarefas.ts` (tarefa `reter-originais-do-conhecimento`, módulo `conhecimento`, de hora em hora); Test `tests/integration/conhecimento-retencao.spec.ts`.

**Interfaces — Produces:**
- `escolherParaApagar(revisoes: { id; retencaoAte: Date|null; transcrita: boolean; criadaEm: Date; tamanho: number }[], agora, livre: { bytes; total }, limiteLivre = 0.15): string[]` — vencidas (`retencaoAte ≤ agora`) sempre; se o livre está abaixo de 15% do disco, mais as transcritas mais antigas até voltar acima do limite.
- `reterOriginais(agora, lerLivre = statfs(diretorioDosArquivos())): Promise<{ apagados: number }>` — só áudio/vídeo; apaga o arquivo, grava `caminho: null` e `originalApagadoEm`; transcrição e itens ficam.

- [ ] Tests puros: vencido sai; não vencido fica com disco folgado; com disco cheio sai o transcrito mais antigo e nunca o que espera transcrição.
- [ ] Test integração: original vencido some do disco, fragmentos continuam.
- [ ] Implement, run, commit.

### Task 4: Worker — linha do conhecimento

**Files:** Create `fabrica/worker/conhecimento.py`, `fabrica/worker/transcrever.py`, `fabrica/worker/testes_conhecimento.py`; Modify `flow.py` (rotas), `config.py`, `buscador.py` (`rodar_claude` aceita `sistema`), `worker.py` (linha em thread, como a busca), `README.md`.

**Interfaces — Produces:**
- `config`: `whisper_python` (`FABRICA_WHISPER_PYTHON`; vazio = não transcreve), `janela_da_transcricao` (`FABRICA_JANELA_DA_TRANSCRICAO`, padrão `"22-6"`), `extracao_max_usd` (`FABRICA_EXTRACAO_MAX_USD`, padrão 2.0), modelo `extrator` (padrão `sonnet`).
- `ClienteFlow.pegar_tarefa_de_conhecimento(tipos)`, `baixar_original(id, destino)`, `enviar_resultado_de_conhecimento(id, corpo) -> 'aplicado'|'repetido'|'obsoleto'|'encerrada'`.
- `na_janela(hora: int, janela: str) -> bool` (atravessa a meia-noite).
- `agrupar_segmentos(segmentos, alvo=1000) -> [{ordem, inicioSeg, fimSeg, texto}]` — junta segmentos do Whisper até ~1000 caracteres (≈1 min), início do primeiro e fim do último, segundos inteiros (floor/ceil).
- `transcrever.py <arquivo>`: imprime JSON `[{inicio, fim, texto}]` (faster-whisper `large-v3-turbo`, `int8`, `cpu_threads=3`, `language="pt"`, `vad_filter=True`); roda como `nice -n 19 <whisper_python> transcrever.py`.
- `prompt_da_extracao(tarefa) -> str` e `SCHEMA_DA_EXTRACAO`; `itens_validos(saida, ordens) -> list` (tipos e dimensões da lista, fragmentos existentes, cortes de tamanho, ≤40).
- `LinhaDoConhecimento(cliente, config, agente, trava).passo() -> str` — fora da janela pede só `extrair`; extração com a trava (`acquire(blocking=False)`, ocupado → espera); o resultado fica guardado até o Flow receber; a pasta temporária do áudio sai sempre.

- [ ] Tests: `na_janela(23,"22-6")`, `na_janela(5,"22-6")` verdadeiros e `na_janela(12,"22-6")` falso; `agrupar_segmentos` com tempos fracionados; `itens_validos` descarta fragmento inexistente e tipo inválido; `passo` fora da janela pede só `["extrair"]`; transcrição chama `nice -n 19` e envia os fragmentos; extração roda pelo `agente.comando` e envia os itens; falha vira `{falha}`; Flow fora mantém o resultado pendente e reenvia.
- [ ] Implement, `cd fabrica/worker && python3 -m unittest`, commit.

### Task 5: Instalação e ponta a ponta na oficina

- [ ] Conferir memória e disco; criar o venv `~/fabrica-2/whisper-venv` com `faster-whisper`; baixar o modelo uma vez.
- [ ] Atualizar o kit (`~/fabrica-2/kit`) e a unit `fabrica-worker` (`FABRICA_WHISPER_PYTHON`, janela) depois do merge; Flow atualiza sozinho.
- [ ] Áudio **falso** gerado localmente (`say`/`espeak`, texto fictício com uma decisão e uma regra) num projeto de teste: transcrição com minutos, itens `proposta` com trecho, reprocessar sem duplicar. Apagar os dados de teste.
- [ ] Registrar o resultado aqui e na memória.

## Para o dono aprovar depois

- Tela de curadoria no Decidir (uma pergunta por vez) e "anexar reunião no Planejar comigo" — desenho antes (D74).
- Botão "reprocessar" na tela da fonte (hoje só pelo serviço).
- PDF ainda não é lido (fica `aguardando_processamento`).
- Limite de disco para apagar antes dos 90 dias: 15% livre (ajustável).
- Janela noturna: 22h–6h.
- Reprocessar e enviar fonte sem tela: `fabrica-operacao conhecimento-reprocessar <fonteId> --etapa transcrever|extrair`
  e `conhecimento-enviar <arquivo> --projeto <nome> --titulo <t> --consentimento <c>`.
- Proposta editada à mão mas ainda `proposta` é sobrescrita (ou apagada, se não voltar) ao reprocessar a extração;
  só item que mudou de situação fica intacto.

## Revisão independente (30/11/2026)

Sem bloqueio. Corrigido: resultado com erro 500 repetido travava a linha do worker (agora vira falha e depois
desiste); fontes enviadas antes do K2 entram na fila pela migração e ganham o prazo de 90 dias; o contador de
tentativas não volta mais a zero ao reabrir (campo `teto`), então resultado antigo continua obsoleto; aplicar
resultado e remover fonte travam a fonte; o worker corta títulos contando UTF-16 como o Flow. Aceito: o ponto
da proposta editada (acima).

## Aceite na oficina (30/11/2026, Flow de produção, áudio sintético)

| Critério | Resultado |
|---|---|
| Instalação | `python3-venv` + venv `~/fabrica-2/whisper-venv` (faster-whisper 1.2.1, `av==16.1.0`; o av 19 quebra); modelo `large-v3-turbo` 1,6 GB em `~/.cache/huggingface`; worker com `FABRICA_WHISPER_PYTHON` e janela 22–6 (`worker.env.antes-k2` guardado) |
| Recursos | 7,7 GB de RAM (5,8 GB disponíveis), 36 GB livres; 23 s de áudio transcritos em 24 s com o carregamento do modelo |
| Transcrição | áudio falso (voz do macOS, texto fictício) enviado pelo CLI: 1 fragmento 0–23 s com o texto certo, fonte disponível |
| Extração | esperou o agente terminar a tarefa da Fábrica; 3 itens `proposta` (decisão, regra, hipótese) com evidência no fragmento; custo informado US$ 0,01 |
| AC21 | reprocessar a extração: continuam 3 itens; o título que mudou ("18 horas" → "18h") substituiu a proposta antiga, sem duplicar; tentativa 2 com teto 4 |
| Limpeza | projeto, fonte, itens, arquivo e temporários de teste apagados |
