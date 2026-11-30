# Knowledge K1 — Fundação: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o módulo Conhecimento do Flow com fontes privadas, itens versionados, decisões rastreáveis, relações,
busca textual em português e a visão legível de cada projeto — útil sem grafo e sem IA.

**Architecture:** tudo no Postgres atual (autoridade). Busca textual por colunas `tsvector` geradas
(`portuguese` + `unaccent`) com índice GIN. Originais no volume `flow_arquivos` (pasta `conhecimento`), com
hash. Regras puras em `src/modules/conhecimento/*.ts` (model); escrita só pelo `service` com
`exigirPermissao`; o escopo (cliente/projeto) é aplicado no SQL antes da busca e conferido de novo item a item.

**Tech Stack:** Next.js 16, Prisma 7 (`$queryRaw` para a busca), PostgreSQL 16 (`unaccent`), Vitest.

**Spec:** `docs/superpowers/plans/2026-11-29-knowledge-f2-11-plano.md` (K1) e
`KusterTech-Knowledge-Especificacao-Complementar.md` §3–§4, §7, §9 (AC24, AC27).

## Global Constraints

- Repositório público: nenhum conteúdo de cliente em código, seed, teste ou log. Testes usam textos fictícios.
- Sem serviço novo, sem API externa, sem IA neste incremento (D70).
- Módulo `conhecimento` desligado por padrão; liga por `FLOW_MODULOS_EXTRAS` (D71).
- Tela nova só depois do desenho aprovado (`docs/superpowers/specs/2026-11-29-knowledge-k1-desenho.html`) e conferida no navegador (D74).
- Acesso negado não revela existência, título nem contagem de item de outro cliente.
- O catálogo atual (AC05/AC16 do M4) continua funcionando: `conferirReutilizacao` e o pacote do planejador não regridem.
- Decisão confirmada exige fonte e quem aprovou; proposta nunca aparece como regra vigente.
- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` verdes antes de cada commit.

## Review Focus

1. Usuário de um cliente busca um termo que só existe em item/fonte de outro cliente → zero resultados e nenhuma pista (nem contagem, nem título no trecho). Teste na Task 6.
2. Item de projeto sem cliente (o próprio Flow) visto por usuário restrito a um cliente → invisível. Teste na Task 3.
3. Mesmo arquivo enviado duas vezes → uma fonte, sem nova revisão; arquivo diferente com o mesmo título → nova revisão. Teste na Task 4.
4. Fonte removida → texto e original somem da busca e do disco, a trilha (quem, quando, motivo, hash) fica e os itens ligados viram "contestado". Teste na Task 4.
5. Busca com acento, maiúscula e plural ("decisões" acha "decisao") e consulta com caracteres especiais (`'`, `&`, `:`) não quebra. Teste na Task 6.

---

### Task 1: Permissões e módulo

**Files:** Modify `src/lib/auth/autorizar.ts`, `src/lib/modulos.ts`; Test `src/lib/auth/autorizar.spec.ts`, `src/lib/modulos.spec.ts`.

**Interfaces — Produces:** ações `'conhecimento.ler' | 'conhecimento.curar' | 'conhecimento.importar'`; módulo `'conhecimento'` (`dependeDe: []`, desligado).

- [ ] Test: ADMIN tem as três; APROVADOR e TESTADOR têm só `conhecimento.ler` e com `clienteId` restrito valem só para o cliente deles; LEITOR não tem nenhuma; `conhecimento.ler` sem escopo para usuário restrito é `true` (o filtro por cliente é do service).
- [ ] Test: catálogo tem `conhecimento` desligado; ligar por `FLOW_MODULOS_EXTRAS=conhecimento` funciona.
- [ ] Implement, run `pnpm test src/lib`, commit `feat(conhecimento): permissões e módulo`.

### Task 2: Schema e busca textual

**Files:** Modify `prisma/schema.prisma`; Create `prisma/migrations/<ts>_conhecimento_k1/migration.sql`; Test `tests/integration/conhecimento-schema.spec.ts`.

**Interfaces — Produces (Prisma):**
- `ItemDeConhecimento` + `tipo String @default("conceito")` (regra, decisao, requisito, processo, problema, hipotese, ideia, conceito, solucao), `dimensao String @default("engenharia")` (negocio, produto, engenharia, compartilhada), `sensibilidade String @default("interna")` (interna, confidencial, restrita), `vigenteDesde DateTime?`, `aprovadoPorId String?`, `aprovadoEm DateTime?`, coluna gerada `busca tsvector` (título peso A, resumo peso B).
- `VersaoDoItem { id, itemId, numero Int, titulo, resumo, situacao, versao, autorId String?, motivo String?, criadaEm }` (`@@unique([itemId, numero])`).
- `FonteDeConhecimento { id, titulo, tipo (texto|documento|audio|video|pdf), clienteId?, projetoId?, demandaId?, dataDoDocumento DateTime?, classificacao, consentimento String?, retencaoAte DateTime?, estado (disponivel|aguardando_processamento|removida), criadaPorId, criadaEm, removidaEm?, removidaPorId?, motivoRemocao? }`.
- `RevisaoDaFonte { id, fonteId, numero, hash String (sha256), tamanho Int, mime, caminho String? (null depois de removida), criadaEm }` (`@@unique([fonteId, hash])`).
- `Fragmento { id, revisaoId, ordem Int, texto String, pagina Int?, inicioSeg Int?, fimSeg Int?, busca tsvector gerada }`.
- `EvidenciaDoItem { itemId, revisaoId, fragmentoId? }` (PK composta).
- `RelacaoDeConhecimento { id, origemId, destinoId, tipo (afeta|depende_de|implementa|substitui|contradiz|evidencia|reutiliza), estado (proposta|confirmada|rejeitada), validoDesde DateTime?, validoAte DateTime?, fonteId?, criadaPorId, criadaEm }`.
- `ConsultaDeConhecimento { id, usuarioId?, demandaId?, finalidade String, termos Int, resultados String[] (ids), criadaEm }` — sem o texto da consulta.
- SQL: `CREATE EXTENSION IF NOT EXISTS unaccent`; função `conhecimento_unaccent(text) IMMUTABLE` (wrapper de `unaccent('unaccent', $1)`); colunas `GENERATED ALWAYS AS (setweight(to_tsvector('portuguese', conhecimento_unaccent(...)),'A') || ...) STORED`; índices GIN. Prisma: `Unsupported("tsvector")?` nas colunas `busca`.

- [ ] Test (integração): inserir item "Decisões de cobrança" e fragmento "A decisão foi adiada"; `to_tsquery('portuguese', conhecimento_unaccent('decisao'))` casa os dois; `pnpm db:generate` sem erro.
- [ ] Migration gerada por `prisma migrate diff --from-schema --to-schema` + SQL das colunas geradas à mão; run `pnpm test:integration tests/integration/conhecimento-schema.spec.ts`; commit.

### Task 3: Regras puras

**Files:** Create `src/modules/conhecimento/estados.ts`, `escopo.ts`, `fragmentos.ts` (+ `.spec.ts` de cada).

**Interfaces — Produces:**
- `SITUACOES` passa a `['proposta','em_revisao','confirmado','contestado','substituido','arquivado','rejeitado','hipotese','desatualizado']`; `SITUACOES_VIGENTES = ['confirmado']`; `podeMudar(de: Situacao, para: Situacao, e: { temFonte: boolean; podeCurar: boolean }): string | null` (motivo da recusa ou null).
- `escopoDoSujeito(s: Sujeito, clientesDosProjetos: Map<string, string[]>): EscopoDoLeitor` onde `EscopoDoLeitor = { global: true } | { global: false; clientes: string[]; projetos: string[] }`; `podeLer(item: EscopoDoItem, e: EscopoDoLeitor): boolean`.
- `fragmentar(texto: string, alvo = 1500): { ordem: number; texto: string }[]` — quebra em parágrafos, junta até ~alvo, nunca corta palavra, descarta vazios.

- [ ] Tests `estados.spec.ts`: confirmar sem fonte → recusa "precisa de fonte"; confirmar sem `podeCurar` → recusa; `proposta→confirmado` com fonte e curador → null; `rejeitado→confirmado` → recusa; `confirmado→substituido` → null.
- [ ] Tests `escopo.spec.ts`: ADMIN global; usuário do cliente A vê item da empresa (sem cliente/projeto), item do cliente A, item de projeto do cliente A; não vê item do cliente B, nem de projeto sem cliente (o Flow), nem de projeto do cliente B com `clienteId` nulo.
- [ ] Tests `fragmentos.spec.ts`: texto de 4000 caracteres em 6 parágrafos → 3 fragmentos ≤ 1500 em ordem; parágrafo único de 3500 → quebra em limite de frase/palavra; texto vazio → `[]`.
- [ ] Implement, `pnpm test src/modules/conhecimento`, commit. Ajustar `conferirReutilizacao` e `ondeUtil` para os novos estados (`confirmado` e `hipotese` continuam úteis) sem mudar o resultado dos specs atuais.

### Task 4: Fontes (adicionar, deduplicar, remover)

**Files:** Create `src/modules/conhecimento/fontes.ts`; Modify `src/modules/demandas/arquivos.ts` (pasta `'conhecimento'`); Test `tests/integration/conhecimento-fontes.spec.ts`.

**Interfaces — Consumes:** Task 2 tabelas, Task 3 `fragmentar`, `escopoDoSujeito`. **Produces:**
- `adicionarFonte(s: Sujeito, e: { titulo; tipo; clienteId?; projetoId?; demandaId?; dataDoDocumento?; classificacao; consentimento?; texto?: string; arquivo?: { nome; mime; stream } }, agora): Promise<{ fonteId; revisaoId; nova: boolean }>` — exige `conhecimento.importar` no cliente; texto ou `.txt/.md` viram fragmentos; áudio/vídeo/PDF ficam `aguardando_processamento` (K2); limite 200 MB; `TIPOS_DA_FONTE` (em `fontes.ts`) = `text/plain`, `text/markdown`, `application/pdf`, `audio/mpeg|mp4|webm|ogg|wav`, `video/mp4|webm|quicktime`. O arquivo chega por route handler com streaming (`src/app/api/conhecimento/fontes/route.ts`, o mesmo padrão `.parcial` de `arquivos.ts`), nunca por Server Action (limite de 31 MB).
- `removerFonte(s, fonteId, motivo: string, agora): Promise<{ itensAfetados: string[] }>` — exige `conhecimento.curar`; apaga arquivos e fragmentos, zera `caminho`, grava `removidaEm/Por/motivo`, itens com evidência nela → `contestado` com nova `VersaoDoItem` (motivo "fonte removida").

- [ ] Tests: texto → fonte `disponivel` com fragmentos; mesmo conteúdo de novo (mesmo título) → `nova: false`, sem revisão nova; conteúdo diferente → revisão 2; usuário do cliente A adicionando fonte no cliente B → `ErroDeAutorizacao`; remover → busca SQL direta nos fragmentos não acha o texto, arquivo some do disco, trilha fica, item ligado vira `contestado` com versão nova.
- [ ] Implement, run, commit.

### Task 5: Itens, versões e relações

**Files:** Create `src/modules/conhecimento/itens.ts`; Modify `service.ts` (`importarConhecimento` grava `VersaoDoItem` quando muda); Test `tests/integration/conhecimento-itens.spec.ts`.

**Interfaces — Produces:** `criarItem(s, dados, agora)`, `editarItem(s, itemId, dados, motivo, agora)`, `mudarSituacao(s, itemId, para: Situacao, e: { motivo; evidencias?: {revisaoId; fragmentoId?}[] }, agora)`, `proporRelacao(s, {origemId; destinoId; tipo; fonteId?}, agora)`, `decidirRelacao(s, relacaoId, 'confirmada'|'rejeitada', agora)`. Toda mudança cria `VersaoDoItem` (numero+1); `confirmado` grava `aprovadoPorId/aprovadoEm`; `substitui` confirmada marca o destino `substituido`.

- [ ] Tests: editar cria versão 2 e a 1 continua legível; confirmar sem evidência → recusa; confirmar com evidência → `aprovadoPorId`; relação `substitui` confirmada → destino `substituido`; relação entre item visível e item de outro cliente → recusa sem revelar o outro ("item não encontrado"); reimportar o JSON público sem mudança não cria versão, com mudança cria.
- [ ] Implement, run (inclui `tests/integration/fabrica-operacao*` para AC05/AC16), commit.

### Task 6: Busca

**Files:** Create `src/modules/conhecimento/busca.ts`; Test `tests/integration/conhecimento-busca.spec.ts`.

**Interfaces — Produces:** `buscarConhecimento(s: Sujeito, consulta: string, f: { projetoId?; tipos?; incluirPropostas?: boolean }, agora): Promise<{ itens: ResultadoItem[]; trechos: ResultadoTrecho[] }>` com `ResultadoItem = { id; titulo; tipo; situacao; vigente: boolean; versao; trecho: string }` e `ResultadoTrecho = { fonteId; fonteTitulo; revisao: number; pagina?; inicioSeg?; trecho: string }`. `websearch_to_tsquery('portuguese', conhecimento_unaccent($1))`, `ts_rank`, `ts_headline` (máx. 2 trechos de 30 palavras). Escopo no `WHERE` (SQL) e `podeLer` de novo em JS. Máx. 20 itens + 20 trechos. Grava `ConsultaDeConhecimento` sem o texto.

- [ ] Tests: "decisões" acha "decisão"; consulta `a' & b:` não quebra; proposta só aparece com `incluirPropostas` e marcada `vigente: false`; **AC24**: usuário do cliente A busca termo exclusivo do cliente B → `{ itens: [], trechos: [] }` e o registro de consulta guarda 0 resultados; fonte removida não aparece.
- [ ] Implement, run, commit.

### Task 7: Pacote do planejador e versões usadas no plano

**Files:** Modify `src/modules/conhecimento/service.ts` (`buscarParaDemanda` usa a busca textual + até 5 trechos com fonte), `src/modules/fabrica-operacao/planejamento.ts` (pacote), `prisma/schema.prisma` (`RevisaoDoPlano.conhecimentoConsultado Json?`), `fabrica/worker/prompts/planejar.md` e `criticar.md` (citar trecho e fonte); Test `tests/integration/fabrica-operacao-planejamento.spec.ts`.

**Interfaces — Produces:** `ItemParaOPlanejador` ganha `trechos?: { fonte: string; trecho: string }[]`; a revisão proposta grava `conhecimentoConsultado: { itemId; versao }[]` do pacote do turno.

- [ ] Tests: o pacote do planejador traz o item que casa por FTS e não traz item de outro cliente (AC16 continua); a revisão grava as versões consultadas; o crítico recebe o mesmo `conhecimentoConsultado`.
- [ ] Implement, run integração do planejamento e do catálogo, commit.

### Task 8: Visão do projeto

**Files:** Create `src/modules/conhecimento/queries.ts`; Test `tests/integration/conhecimento-visao.spec.ts`.

**Interfaces — Produces:** `obterVisaoDoProjeto(s, projetoId, agora): Promise<{ resumo: Item | null; regras: Item[]; decisoes: Item[]; lacunas: Item[]; contestados: Item[]; fontesRecentes: Fonte[] }>` — `resumo` é o item `tipo: 'conceito'` com chave `visao-do-projeto`; regras e decisões só `confirmado` e vigentes; lacunas = `proposta` + `em_revisao` + `hipotese`; projeto fora do escopo → `ErroDeAutorizacao`.

- [ ] Tests dos seis blocos e do escopo; implement; commit.

### Task 9: Telas (depois do desenho aprovado)

**Files:** Create `src/app/(app)/conhecimento/{page.tsx,layout.tsx,busca/page.tsx,fontes/page.tsx,fontes/nova/page.tsx,fontes/[id]/page.tsx,curadoria/page.tsx,actions.ts,_componentes/*}`; Test `*.test.tsx` dos componentes; navegação só com o módulo ligado.

- [ ] Server Actions: sessão nula → `redirect('/entrar')`; escrita só pelo service.
- [ ] Componentes testados: visão com blocos vazios ("Nenhuma regra confirmada ainda"); fonte removida mostra a trilha sem o conteúdo; busca mostra "proposta" com selo; curadoria lista contestados e propostas com Confirmar / Rejeitar.
- [ ] Conferir no navegador (computador e celular) com o módulo ligado no dev; captura para o dono; commit.

### Task 10: Ativação e aceite

- [ ] Conferir que o backup (restic) da oficina inclui o volume `flow_arquivos`; restaurar uma fonte de teste num diretório temporário e comparar o hash.
- [ ] Ligar o módulo na oficina; no Flow de produção, com fontes fictícias de dois clientes de teste: AC24 (usuário restrito não vê nada do outro, inclusive na busca) e AC27 (remover fonte); depois apagar os dados de teste.
- [ ] Registrar o resultado no plano F2-11 e na memória; PR com revisão independente.

## Ordem

Tasks 1–8 sem tela (podem ir num PR por task, com revisão independente); a Task 9 espera o desenho aprovado;
a Task 10 fecha o K1.

## Aprovação

- 29/11/2026: dono aprovou o plano e o desenho (`docs/superpowers/specs/2026-11-29-knowledge-k1-desenho.html`).

## Aceite (30/11/2026, Flow de produção)

| Critério | Resultado |
|---|---|
| Ativação | Módulo `conhecimento` ligado na oficina (`FLOW_MODULOS_EXTRAS`); `.env` anterior guardado para o retorno |
| Envio pelo proxy | Arquivo enviado pela rota em HTTPS (Tailscale) com a sessão do dono: aceito (a correção da origem pelo host público valeu) |
| AC24 | Usuário simulado do cliente A (sem conta criada) buscou termo exclusivo do cliente B: nenhum item, trecho, projeto ou fonte do B; o próprio A aparece |
| AC27 | Fonte do B removida pela tela: estado `removida`, motivo e quem removeu gravados, trechos apagados, arquivo fora do volume, hash mantido |
| Backup | O `oficina-backup` copia o volume `flow_arquivos` inteiro (inclui `conhecimento/`) toda noite |
| Limpeza | Clientes, projetos, fontes e arquivos de teste apagados |

Observação: uma página aberta antes de uma troca de versão do Flow falha ao enviar uma Server Action ("Failed to find Server Action"); recarregar resolve (comportamento do Next, não do módulo).
