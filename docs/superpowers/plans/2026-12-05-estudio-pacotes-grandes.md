# Estúdio — pacotes grandes e roteiro de etapas — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o Estúdio recebe um pacote grande (zip ou vários arquivos), lê o que precisa por índice e
`ler_material`, organiza o trabalho num roteiro de etapas aprovado uma vez e detalha/abre cada etapa sozinho.

**Architecture:** pacote = N `FonteDeConhecimento` ligadas a um `PacoteDaIdeia`, com índice em todo turno e leitura
dirigida executada no Flow. O `consolidar` ganha a resposta `roteiro`; `Roteiro`/`EtapaDoRoteiro` guardam as etapas;
um turno novo `detalhar_etapa` produz o plano mestre de cada etapa, que reaproveita crítico e `aprovarPlanoMestre`.

**Tech Stack:** Next.js (App Router, Server Actions), Prisma/PostgreSQL, Zod, Vitest (+ Testing Library), Playwright,
worker Python (`fabrica/worker`, pytest), `fflate` (novo, descompactar zip em memória).

**Spec:** `docs/superpowers/specs/2026-12-05-estudio-pacotes-grandes-design.md`

## Global Constraints

- Tipos aceitos no pacote: `.md`, `.txt`, `.csv`, `.pdf` (conferindo os primeiros bytes como `audio.ts:89-93`).
- Pacote: até **200 arquivos**, **50 MB descompactados**, **10 MiB por arquivo**; acima de 200/50 MB recusa o envio inteiro.
- Ignorados em silêncio: `__MACOSX/`, `.DS_Store`, arquivos/pastas ocultos (nome começando com `.`).
- Recusados (o arquivo): caminho com `..`, absoluto, link simbólico, bytes de controle no nome. Motivos:
  `tipo_nao_aceito`, `caminho_invalido`, `grande_demais`.
- Índice por turno: teto de **12 000 caracteres**; acima, agrupar por pasta e registrar corte. README da raiz
  (`README.md` ou `00-README.md`) vai inteiro até **20 KB**.
- `ler_material`: até **5 caminhos** por pedido, **20 KB** por arquivo/seção; teto de 30 000 caracteres por
  continuação e 3 rodadas de 3 pedidos (já existentes).
- Roteiro: **2–12** etapas, chaves `e1…e12`; `materiais` até 40; `telas` até 12; `dependeDe` até 11;
  `criteriosDeSaida` 1–8; `aguarda` até 5; `foraDoEscopo` até 10. `dividir`: 2–3 etapas, **até 2 vezes** por etapa de origem.
- Crítico: `MAX_RODADAS_DO_CRITICO = 3` (já existe). Prazo do turno: `prazo_da_conversa_s` (600 s, já existe).
- Regras do repo: toda escrita via `service` com `exigirPermissao(...)`; Server Actions redirecionam sessão nula
  para `/entrar`; nada de cor literal fora de `tokens.ts`/`globals.css`; tela nova com desenho aprovado antes (D74);
  `git add` caminho por caminho; `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` verde antes de cada commit.
- Migrações só aditivas; ideias e planos mestre existentes não mudam de comportamento.

## Review Focus

- **Zip com o mesmo caminho duas vezes ou maiúsculas diferentes** (`M2.md` e `m2.md`): esperado manter o primeiro e
  listar o outro como `caminho_invalido`, nunca quebrar no `@@unique([pacoteId, caminho])` → teste na Task 1.
- **Pacote enviado de novo (mesmo zip)**: esperado criar um pacote novo, sem colidir com fontes antigas → teste na Task 2.
- **`ler_material` de pacote removido ou de outra ideia**: esperado `{ erro: 'nao_existe' }`, nunca vazar texto → teste na Task 5.
- **Seção `##` repetida ou ausente**: esperado devolver a primeira ocorrência; ausente devolve `{ erro: 'secao_nao_existe' }`
  com a lista dos títulos `##` do arquivo → teste na Task 5.
- **Etapa cujas demandas foram canceladas antes de ir ao ar**: esperado parar a etapa seguinte (caso 5 da spec 3.5),
  não detalhar sobre base inexistente → teste na Task 12.

---

### Task 1: `lerZip` e regras do pacote (puro)

**Files:**
- Modify: `package.json` (dependência `fflate`)
- Create: `src/modules/estudio/pacote.ts`
- Test: `src/modules/estudio/pacote.spec.ts`

**Interfaces:**
- Produces:
  - `type ArquivoDoPacote = { caminho: string; mime: 'text/markdown' | 'text/plain' | 'text/csv' | 'application/pdf'; bytes: Uint8Array }`
  - `type NaoEntrou = { caminho: string; motivo: 'tipo_nao_aceito' | 'caminho_invalido' | 'grande_demais' }`
  - `type LeituraDoPacote = { ok: true; arquivos: ArquivoDoPacote[]; naoEntraram: NaoEntrou[] } | { ok: false; motivo: 'arquivos_demais' | 'grande_demais' | 'zip_invalido' | 'vazio' }`
  - `lerZip(zip: Uint8Array): LeituraDoPacote`
  - `lerArquivosSoltos(arquivos: { nome: string; bytes: Uint8Array }[]): LeituraDoPacote` (mesmas regras, caminho = nome)
  - `LIMITES_DO_PACOTE = { arquivos: 200, bytesTotais: 50 * 1024 * 1024, bytesPorArquivo: 10 * 1024 * 1024 }`

- [ ] **Step 1: Write the failing tests** (montar zips com `zipSync` do `fflate` no próprio teste)
  - `aceita md, txt, csv e pdf com bytes corretos` → `arquivos.map(a => a.caminho)` igual aos caminhos de entrada.
  - `pdf com extensão mas bytes de texto` → `naoEntraram` contém `{ motivo: 'tipo_nao_aceito' }`.
  - `ignora __MACOSX, .DS_Store e ocultos` → nem em `arquivos` nem em `naoEntraram`.
  - `recusa ../x.md, /abs.md e nome com \u0001` → `caminho_invalido` para cada.
  - `caminho repetido ignorando maiúsculas` → primeiro entra, segundo `caminho_invalido` (Review Focus).
  - `arquivo acima de 10 MiB` → `grande_demais` só para ele.
  - `201 arquivos` → `{ ok: false, motivo: 'arquivos_demais' }`; `soma acima de 50 MB` → `{ ok: false, motivo: 'grande_demais' }`.
  - `zip corrompido` → `zip_invalido`; `zip só com ignorados` → `vazio`.
- [ ] **Step 2:** `pnpm vitest run src/modules/estudio/pacote.spec.ts` → FAIL (módulo não existe).
- [ ] **Step 3:** `pnpm add fflate`; implementar com `unzipSync` usando o filtro de entradas para checar
  `originalSize` **antes** de descompactar (evita zip-bomba); reaproveitar a checagem de bytes iniciais de `audio.ts`
  extraindo-a para uma função exportada se ainda não for.
- [ ] **Step 4:** rodar o spec → PASS.
- [ ] **Step 5:** `git add package.json pnpm-lock.yaml src/modules/estudio/pacote.ts src/modules/estudio/pacote.spec.ts` e
  commit `feat(estudio): ler zip e arquivos soltos do pacote`.

### Task 2: Modelo, serviço e rota do pacote

**Files:**
- Modify: `prisma/schema.prisma` (+ migração `prisma/migrations/<ts>_pacote_da_ideia/`)
- Modify: `src/modules/conhecimento/fontes.ts` (criar fonte de texto com `pacoteId`/`caminho`)
- Create: `src/modules/estudio/pacote-service.ts`
- Create: `src/app/api/estudio/ideias/[id]/pacote/route.ts`
- Test: `tests/integration/estudio-pacote.spec.ts`

**Interfaces:**
- Consumes: `lerZip`, `lerArquivosSoltos`, `LeituraDoPacote` (Task 1).
- Produces:
  - Prisma `PacoteDaIdeia { id, ideiaId, titulo, criadoPorId, criadoEm, naoEntraram Json, estado String @default("ativo") }`;
    `FonteDeConhecimento.pacoteId String?`, `caminho String?`, `@@unique([pacoteId, caminho])`.
  - `anexarPacote(usuarioId: string, ideiaId: string, entrada: { titulo: string; leitura: LeituraDoPacote & { ok: true } }): Promise<{ pacoteId: string; fontes: number; naoEntraram: NaoEntrou[] }>`
  - `removerPacote(usuarioId: string, pacoteId: string): Promise<void>` (fontes → `removida`, pacote → `removido`)
  - Rota `POST` aceita `multipart/form-data` com um `.zip` **ou** vários arquivos; responde `201 { pacoteId, fontes, naoEntraram }`,
    `415` para tipo do zip errado, `413`/`422` com o `motivo` de `LeituraDoPacote` quando `ok: false`.

- [ ] **Step 1: Write the failing tests**
  - `zip com 3 md cria 1 pacote, 3 fontes com caminho e fragmentos, e 1 MensagemDaIdeia "Anexei o pacote <titulo> (3 arquivos)"`.
  - `pdf do pacote fica aguardando K2` (fonte criada, sem fragmentos, tarefa K2 enfileirada como hoje).
  - `mesmo zip enviado duas vezes cria dois pacotes` (Review Focus).
  - `sem permissão de editar a ideia → recusado` (usa `exigirPermissao` como `anexarAudio`).
  - `removerPacote marca as fontes removidas e reunioesDaIdeia/ler_material não as veem`.
- [ ] **Step 2:** `set -a && source .env && set +a && pnpm test:integration tests/integration/estudio-pacote.spec.ts` → FAIL.
- [ ] **Step 3:** migração aditiva; `anexarPacote` numa transação com `travarIdeia`; fragmentação de texto pelo mesmo
  caminho de `fontes.ts:262`; mensagem com `materiais` apontando o pacote. Rota segue o padrão de
  `src/app/api/estudio/ideias/[id]/audio/route.ts` (sessão, tamanho, `Content-Type`).
- [ ] **Step 4:** rodar → PASS; `pnpm typecheck`.
- [ ] **Step 5:** commit `feat(estudio): pacote da ideia com uma fonte por arquivo`.

### Task 3: Anexar pacote na tela

**Files:**
- Modify: `src/app/(app)/estudio/_componentes/anexo.tsx`, `src/app/(app)/estudio/[ideiaId]/_componentes/compositor.tsx:377-383`
- Modify: `src/app/(app)/estudio/[ideiaId]/_componentes/conversa.tsx` (mensagem do pacote)
- Test: `src/app/(app)/estudio/_componentes/anexo.test.tsx`

**Interfaces:**
- Consumes: rota `POST /api/estudio/ideias/[id]/pacote` (Task 2).

- [ ] **Step 1: Write the failing tests**
  - `input aceita .zip e tem multiple`.
  - `um arquivo de áudio continua indo para a rota de áudio`; `zip ou 2+ arquivos vão para /pacote`.
  - `resposta com naoEntraram mostra a lista com o motivo legível` ("tipo não aceito", "caminho inválido", "grande demais").
  - `mensagem do pacote mostra "N arquivos" e abre a lista de caminhos`.
- [ ] **Step 2:** `pnpm vitest run src/app/(app)/estudio/_componentes/anexo.test.tsx` → FAIL.
- [ ] **Step 3:** implementar com os componentes base existentes (sem cor literal).
- [ ] **Step 4:** PASS; conferir no navegador (`pnpm dev`) com um zip de 6 arquivos, no desktop e em 375 px.
- [ ] **Step 5:** commit `feat(estudio): anexar zip ou vários arquivos`.

### Task 4: Índice do pacote no turno

**Files:**
- Create: `src/modules/estudio/indice-do-pacote.ts` (puro) + `indice-do-pacote.spec.ts`
- Modify: `src/modules/estudio/reunioes-da-ideia.ts:250-270` (excluir fontes com `pacoteId` das candidatas)
- Modify: `src/modules/estudio/turno.ts` (`fotografar`/pacote da conversa, ~l.535-582), `turno-plano-mestre.ts` (pacote do consolidar), `turno-especialista.ts`
- Test: `tests/integration/estudio-turno.spec.ts` (casos novos)

**Interfaces:**
- Produces:
  - `type EntradaDoIndice = { caminho: string; titulo: string; tamanho: number; estado: 'pronto' | 'processando' }`
  - `type PacoteNoTurno = { pacoteId: string; titulo: string; indice: EntradaDoIndice[] | null; pastas: { pasta: string; arquivos: number }[] | null; readme: string | null }`
  - `montarIndice(pacote: { id: string; titulo: string; arquivos: { caminho: string; texto: string | null }[] }, teto = 12_000): { pacote: PacoteNoTurno; agrupado: boolean }`
  - `tituloDoArquivo(caminho: string, texto: string | null): string` (primeiro `# `, senão o nome do arquivo)
  - Campo novo `pacotes: PacoteNoTurno[]` nos pacotes de conversa, especialista e consolidar.

- [ ] **Step 1: Write the failing tests** (unit)
  - `título vem do primeiro "# "`; `sem título usa o nome`; `pdf sem texto fica processando`.
  - `README.md e 00-README.md da raiz vão inteiros até 20 KB; acima disso, cortados em 20 KB`.
  - `índice acima de 12 000 caracteres vira pastas e agrupado = true`.
  - integração: `fonte de pacote não ocupa vaga de reunioesDaIdeia` e `turno da conversa leva pacotes[] com 37 entradas` (fixture de 37 arquivos pequenos).
- [ ] **Step 2:** rodar unit e integração → FAIL.
- [ ] **Step 3:** implementar; `turno.ts` lê os pacotes ativos da ideia e o texto pelos fragmentos da revisão mais recente.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** commit `feat(estudio): índice do pacote em todo turno`.

### Task 5: Ferramenta `ler_material`

**Files:**
- Modify: `src/modules/estudio/contrato.ts:22-31` (variante no `pedidoDeFerramentaSchema`)
- Modify: `src/modules/estudio/ferramentas.ts` (entrada em `FERRAMENTAS_DO_PARCEIRO`; ativa só com pacote)
- Modify: `src/modules/estudio/ferramentas-do-flow.ts:243-250` (novo `case`)
- Create: `src/modules/estudio/secao.ts` (puro) + `secao.spec.ts`
- Modify: `fabrica/worker/estudio.py:183` (`FERRAMENTAS`), `fabrica/worker/prompts/parceiro.md`, `consolidar.md` (como usar)
- Test: `tests/integration/estudio-ferramentas.spec.ts`, `fabrica/worker/testes_estudio.py`

**Interfaces:**
- Consumes: `PacoteNoTurno` (Task 4), `PacoteDaIdeia`/`FonteDeConhecimento.caminho` (Task 2).
- Produces:
  - Pedido `{ ferramenta: 'ler_material', caminhos: { pacoteId: uuid; caminho: texto(1, 300); secao?: texto(1, 200) }[] (1..5) }`
  - Resultado `{ ferramenta: 'ler_material', arquivos: ({ caminho; secao?; texto; cortado: boolean; ref: string } | { caminho; erro: 'nao_existe' } | { caminho; erro: 'secao_nao_existe'; secoes: string[] })[] }`, `ref = fonte:<fonteId>#<caminho>`
  - `lerSecao(texto: string, secao: string): { texto: string } | { erro: 'secao_nao_existe'; secoes: string[] }`
  - `LIMITE_DO_MATERIAL = 20 * 1024`

- [ ] **Step 1: Write the failing tests**
  - unit `lerSecao`: devolve do `## X` até o próximo `## ` ou fim; título repetido → primeira; ausente → lista de `##` (Review Focus).
  - integração: `lê arquivo inteiro`; `corta em 20 KB com cortado: true`; `pacote de outra ideia → nao_existe`;
    `pacote removido → nao_existe` (Review Focus); `ref devolvida é aceita como fonte de decisão no aplicar`.
  - `ferramentas.spec.ts`: `ler_material só aparece em ferramentasDoTurno quando a ideia tem pacote ativo`.
  - pytest: `ler_material` passa pelo `executar_pedidos` como as ferramentas do Flow e respeita os 30 000 caracteres.
- [ ] **Step 2:** rodar → FAIL.
- [ ] **Step 3:** implementar; o worker só repassa o pedido ao Flow, como `conhecimento`.
- [ ] **Step 4:** PASS (`pnpm test`, integração, `python -m pytest fabrica/worker/testes_estudio.py`).
- [ ] **Step 5:** commit `feat(estudio): ferramenta ler_material`.

### Task 6: Cobertura do turno e avisos

**Files:**
- Modify: `prisma/schema.prisma` (`TurnoDePlanejamento.cobertura Json?`) + migração
- Create: `src/modules/estudio/cobertura.ts` (puro) + `cobertura.spec.ts`
- Modify: `src/modules/estudio/turno.ts`, `turno-plano-mestre.ts` (gravar ao montar e ao receber resultados de ferramenta)
- Modify: `src/app/(app)/estudio/[ideiaId]/_componentes/conversa.tsx` (linha do turno)
- Test: `src/app/(app)/estudio/[ideiaId]/_componentes/conversa.test.tsx`

**Interfaces:**
- Consumes: `PacoteNoTurno` (Task 4), resultado de `ler_material` (Task 5), `ReuniaoDeFora`.
- Produces:
  - `type Cobertura = { completos: string[]; peloIndice: number; lidos: string[]; cortados: string[]; naoLidos: string[]; deFora: ReuniaoDeFora[]; indiceAgrupado: boolean; telasSemHtml: number; mensagensForaDaJanela: number }`
  - `resumoDaCobertura(c: Cobertura): { texto: string; tom: 'neutro' | 'aviso' }` — `aviso` só se `deFora` sem pacote que cubra, `indiceAgrupado` ou `naoLidos.length > 0`.

- [ ] **Step 1: Write the failing tests**
  - `4 completos e 33 pelo índice` → `{ texto: 'Leu 4 arquivos; os outros 33 pelo índice', tom: 'neutro' }`.
  - `índice agrupado` → `aviso`; `arquivo pedido que não existe` → `aviso` citando o caminho.
  - componente: `linha aparece abaixo da resposta do turno`; `aviso usa o tom de aviso do kit`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** PASS; conferir no navegador.
- [ ] **Step 5:** commit `feat(estudio): o que o agente viu em cada turno`.

### Task 7: Desenho da faixa do roteiro e da aprovação (D74 — gate do dono)

**Files:**
- Modify: `docs/superpowers/specs/2026-11-30-estudio-de-planejamento-prototipo/index.html` (tela 11: faixa do roteiro na
  ideia; tela 12: aprovação do roteiro com arquivos fora em destaque e etapa parada com motivo)

- [ ] **Step 1:** desenhar as duas telas no protótipo seguindo `docs/identidade-visual.md`, desktop e 375 px, pouco texto.
- [ ] **Step 2:** publicar no Artifact do protótipo e **parar**: Tasks 11 e 14 só começam com o ok do dono.
- [ ] **Step 3:** commit `docs(estudio): desenho do roteiro de etapas`.

### Task 8: Contrato e regras puras do roteiro

**Files:**
- Modify: `src/modules/estudio/contrato.ts:440-475`
- Create: `src/modules/estudio/roteiro.ts` + `roteiro.spec.ts`

**Interfaces:**
- Produces:
  - `etapaDoRoteiroSchema` (campos e tetos das Global Constraints), `CHAVE_DA_ETAPA = /^e([1-9]|1[0-2])$/`
  - Variante `{ tipo: 'roteiro'; resumo: cortado(600); etapas: etapaDoRoteiroSchema[2..12]; arquivosFora: { caminho: texto(1,300); motivo: texto(1,300) }[] }` em `respostaDaConsolidacaoSchema`
  - `respostaDoDetalhamentoSchema` = união de `uma`, `plano_mestre` e `{ tipo: 'dividir'; motivo: texto(1, 500); etapas: etapaDoRoteiroSchema[2..3] }`
  - `validarRoteiro(r: RoteiroProposto, ctx: { indice: string[]; telasAprovadas: string[]; pendenciasBloqueantes: string[] }): string[]` (lista de problemas; vazia = ok)
  - `aplicarDivisao(etapas: EtapaGuardada[], chave: string, novas: EtapaDoRoteiro[]): EtapaGuardada[]` — substitui, renomeia novas para chaves livres, religa dependentes à última nova, marca original `substituida`
  - `type EtapaGuardada = EtapaDoRoteiro & { estado: EstadoDaEtapa; origem: string | null; divisoes: number }`
  - `ESTADOS_DA_ETAPA = ['aguardando','detalhando','em_execucao','no_ar','parada','substituida'] as const`, `MAX_DIVISOES = 2`

- [ ] **Step 1: Write the failing tests**
  - schema: aceita roteiro válido de 3 etapas; recusa 1 etapa, 13 etapas, chave `e13`, `criteriosDeSaida` vazio.
  - `validarRoteiro`: ciclo; nenhuma etapa livre; caminho fora do índice; **arquivo do índice sem etapa nem `arquivosFora`**;
    tela não aprovada; tela em duas etapas; pendência bloqueante sem `aguarda`; títulos repetidos.
  - `aplicarDivisao`: `e3` dividida em 2 → dependentes de `e3` passam a depender da última nova; `divisoes` da origem
    contado; terceira divisão da mesma origem lança `Error('divisoes_esgotadas')`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar (reaproveitar a detecção de ciclo de `ordemTopologica`, `plano-mestre.ts:218`).
- [ ] **Step 4:** PASS. **Step 5:** commit `feat(estudio): contrato e regras do roteiro`.

### Task 9: Dados do roteiro e plano mestre por etapa

**Files:**
- Modify: `prisma/schema.prisma` + migração `<ts>_roteiro_de_etapas` (SQL do índice parcial à mão)
- Modify: `src/modules/estudio/plano-mestre-queries.ts`, `plano-mestre-service.ts`, `turno-plano-mestre.ts` (todas as leituras de `ideia.planoMestre`)
- Test: `tests/integration/estudio-plano-mestre-queries.spec.ts`, `estudio-aprovar-plano-mestre.spec.ts` (regressão), `tests/integration/estudio-roteiro-schema.spec.ts`

**Interfaces:**
- Produces:
  - `Roteiro { id, ideiaId @unique, estado, aprovadoPorId?, aprovadoEm?, rodadasSemODono Int @default(0), criadoEm, atualizadoEm, revisoes RevisaoDoRoteiro[], etapas EtapaDoRoteiro[] }`
  - `RevisaoDoRoteiro { id, roteiroId, numero, conteudo Json, critica Json?, estado, criadaEm }` (espelha `RevisaoDoPlanoMestre`)
  - `EtapaDoRoteiro { id, roteiroId, chave, titulo, objetivo, materiais String[], telas String[], dependeDe String[], criteriosDeSaida Json, aguarda String[], foraDoEscopo Json, estado, origemId?, divisoes Int @default(0), motivoDaParada String?, planoMestre PlanoMestre? }`, `@@unique([roteiroId, chave])`
  - `PlanoMestre`: remove `@unique` de `ideiaId`; `etapaId String? @unique`; `aprovadoAutomaticamente Boolean @default(false)`;
    SQL: `CREATE UNIQUE INDEX "PlanoMestre_ideiaId_sem_etapa" ON "PlanoMestre"("ideiaId") WHERE "etapaId" IS NULL;`
  - `planoMestreDaIdeia(tx, ideiaId)` (o de hoje, `etapaId: null`) e `planoMestreDaEtapa(tx, etapaId)`.

- [ ] **Step 1: Write the failing tests**
  - `dois planos sem etapa na mesma ideia → violação do índice parcial`; `dois planos com etapas diferentes na mesma ideia → ok`.
  - regressão: suíte atual de plano mestre continua verde trocando `ideia.planoMestre` por `planoMestreDaIdeia`.
- [ ] **Step 2:** → FAIL. **Step 3:** migração e troca das leituras. **Step 4:** `pnpm test:integration` inteiro do Estúdio verde.
- [ ] **Step 5:** commit `feat(estudio): roteiro e plano mestre por etapa no banco`.

### Task 10: Consolidar devolve roteiro; crítico revisa roteiro

**Files:**
- Modify: `src/modules/estudio/turno-plano-mestre.ts:688-786` (`aplicarDaConsolidacao`, `aplicarDaCriticaDoPlano`)
- Create: `src/modules/estudio/roteiro-service.ts`
- Modify: `fabrica/worker/prompts/consolidar.md` (regra do roteiro), `criticar-plano-mestre.md` (seção do roteiro)
- Test: `tests/integration/estudio-roteiro.spec.ts`

**Interfaces:**
- Consumes: `validarRoteiro`, schemas (Task 8); modelos (Task 9); `pacotes[]` (Task 4).
- Produces:
  - `aplicarRoteiro(tx, turnoId, r: RoteiroProposto): Promise<void>` — grava revisão, valida com o índice, segue ao crítico (`criticando`) ou volta ao consolidar com `problemas`; 3 inválidas seguidas avisam o dono (mesmo aviso de `plano-mestre.ts:575`).
  - Pacote do crítico ganha `roteiro` + `indice`; veredito `aprovado` leva o roteiro a `aguardando_dono`.

- [ ] **Step 1: Write the failing tests**
  - `consolidar com resposta roteiro cria Roteiro + revisão 1 em criticando`.
  - `roteiro que deixa arquivo sem etapa volta ao consolidar com o problema "arquivo sem etapa: <caminho>"`.
  - `crítico aprova → aguardando_dono`; `3 rodadas sem aprovar → aguardando_dono com os achados`.
  - `resposta plano_mestre e uma seguem como hoje` (regressão).
- [ ] **Step 2:** → FAIL. **Step 3:** implementar + prompts. **Step 4:** PASS.
- [ ] **Step 5:** commit `feat(estudio): consolidar em roteiro de etapas`.

### Task 11: Dono aprova o roteiro (tela)

*Depende do ok do dono na Task 7.*

**Files:**
- Modify: `src/app/(app)/estudio/[ideiaId]/aprovar/page.tsx`, `aprovar/actions.ts`, `aprovar/_componentes/aprovacao.tsx`
- Modify: `src/modules/estudio/roteiro-service.ts`
- Test: `tests/integration/estudio-roteiro.spec.ts`, `aprovacao.test.tsx`

**Interfaces:**
- Produces: `aprovarRoteiro(usuarioId: string, roteiroId: string, revisaoId: string): Promise<void>` — `exigirPermissao`, confere que a revisão é a última e está `aguardando_dono`, cria as `EtapaDoRoteiro` em `aguardando`, marca `aprovado` e chama `etapasParaDetalhar` (Task 12).

- [ ] **Step 1: Write the failing tests**
  - `aprovar cria as etapas e dispara o detalhamento das sem dependência`; `aprovar revisão antiga → recusado`.
  - componente: mostra etapas em ordem, critérios, telas por etapa e **arquivos fora em destaque**; sem etapa parada.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar conforme o desenho aprovado. **Step 4:** PASS; conferir no navegador desktop e 375 px.
- [ ] **Step 5:** commit `feat(estudio): aprovar o roteiro`.

### Task 12: Turno `detalhar_etapa`

**Files:**
- Modify: `src/modules/estudio/roteiro.ts` (puro: `etapasProntas`), `roteiro.spec.ts`
- Create: `src/modules/estudio/turno-da-etapa.ts`
- Modify: `src/modules/estudio/model.ts` (vez do turno), `fabrica/worker/estudio.py:87-92` (`FINALIDADES`, prompt), worker de turnos
- Create: `fabrica/worker/prompts/detalhar-etapa.md`
- Test: `tests/integration/estudio-detalhar-etapa.spec.ts`, `fabrica/worker/testes_estudio.py`

**Interfaces:**
- Consumes: `aplicarDivisao`, `respostaDoDetalhamentoSchema` (Task 8); `planoMestreDaEtapa` (Task 9); `pacotes[]`, `ler_material`.
- Produces:
  - `etapasProntas(etapas: EtapaGuardada[], demandas: { etapaChave: string; encerrada: string | null }[]): { prontas: string[]; paradas: { chave: string; motivo: 'base_nao_foi_ao_ar' }[] }`
  - `etapasParaDetalhar(tx, roteiroId): Promise<void>` — chamado ao aprovar o roteiro e quando uma demanda filha vira `encerrada = 'no_ar'` (ganchar onde `noArEm` é gravado).
  - Pacote `detalhar_etapa`: `{ roteiro, etapa, pacotes (com materiais da etapa marcados), feito: { etapa; demandas: { titulo; criterios; noArEm; ressalva? }[] }[], pendenciasAbertas, decisoes }`
  - `aplicarDetalhamento(tx, turnoId, resposta)` — `plano_mestre`/`uma` cria `PlanoMestre` com `etapaId` e segue ao crítico; `dividir` chama `aplicarDivisao`, avisa o dono (informativo) e detalha a primeira nova.

- [ ] **Step 1: Write the failing tests**
  - unit `etapasProntas`: livre fica pronta; dependente só quando **todas** as demandas da anterior estão `no_ar`;
    demanda anterior encerrada sem `no_ar` → `paradas` com `base_nao_foi_ao_ar` (Review Focus).
  - integração: `aprovar roteiro cria turno detalhar_etapa para e1`; `pacote leva feito das etapas anteriores`;
    `dividir substitui e2 por e2/e13… e religa`; `terceira divisão para a etapa`.
  - pytest: `detalhar_etapa` está em `FINALIDADES`, usa `detalhar-etapa.md` e aceita `ler_material`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** commit `feat(estudio): detalhar cada etapa do roteiro`.

### Task 13: Aprovação automática da etapa e paradas

**Files:**
- Modify: `src/modules/estudio/plano-mestre-service.ts:550-720` (extrair o núcleo de `aprovarPlanoMestre` para `abrirFilhasDoPlano(tx, planoId, aprovadoPorId: string | null)`)
- Modify: `src/modules/estudio/turno-plano-mestre.ts` (`aplicarDaCriticaDoPlano`: plano com `etapaId` aprovado pelo crítico → `abrirFilhasDoPlano(tx, id, null)` com `aprovadoAutomaticamente = true`)
- Modify: `src/modules/estudio/roteiro-service.ts` (`pararEtapa(tx, etapaId, motivo)` + cartão no Decidir pelo mesmo caminho dos avisos do plano mestre)
- Test: `tests/integration/estudio-etapa-automatica.spec.ts`

**Interfaces:**
- Produces: `MotivoDaParada = 'critico_esgotado' | 'pendencia_bloqueante' | 'tela_nova' | 'divisoes_esgotadas' | 'base_nao_foi_ao_ar'`; `pararEtapa(tx, etapaId: string, motivo: MotivoDaParada): Promise<void>`; `retomarEtapa(usuarioId, etapaId): Promise<void>`.

- [ ] **Step 1: Write the failing tests**
  - `crítico aprova plano da etapa → filhas abertas, aprovadoPor null, aprovadoAutomaticamente true, etapa em_execucao`.
  - `política das filhas continua parando demanda com migração/autorização/infra` (regressão do #381).
  - um teste por motivo de `MotivoDaParada` → etapa `parada`, cartão no Decidir, nada aberto.
  - `plano sem etapa continua exigindo o dono` (regressão).
  - `última demanda da etapa no_ar → etapa no_ar e próxima detalha`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5:** commit `feat(estudio): etapa aprovada pelo crítico abre sozinha`.

### Task 14: Faixa do roteiro na ideia

*Depende do ok do dono na Task 7.*

**Files:**
- Create: `src/app/(app)/estudio/[ideiaId]/_componentes/faixa-do-roteiro.tsx` + `faixa-do-roteiro.test.tsx`
- Modify: `src/app/(app)/estudio/[ideiaId]/page.tsx`, `src/modules/estudio/roteiro-queries.ts` (novo, leitura para a tela)

**Interfaces:**
- Produces: `faixaDoRoteiro(ideiaId: string): Promise<{ etapas: { chave; titulo; estado; demandas: { id; titulo; grupo }[]; motivoDaParada? }[] } | null>`

- [ ] **Step 1: Write the failing tests** — estados com rótulo e tom corretos; etapa parada mostra motivo e ação "Retomar"; sem roteiro não renderiza.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar conforme o desenho. **Step 4:** PASS; navegador desktop e 375 px.
- [ ] **Step 5:** commit `feat(estudio): faixa do roteiro na ideia`.

### Task 15: E2E e prova com o pacote real

**Files:**
- Create: `e2e/estudio-pacote.spec.ts`, `e2e/fixtures/pacote-tres-marcos.zip` (6 arquivos, 3 marcos, sem dado real)

- [ ] **Step 1:** E2E: enviar o zip, ver "Anexei o pacote … (6 arquivos)", simular resposta `roteiro` do worker
  (dublê de worker já usado nos E2E do Estúdio), aprovar e ver a faixa com 3 etapas. Rodar `pnpm build && pnpm e2e`.
- [ ] **Step 2:** na oficina, depois do deploy: criar ideia no projeto CAIS, anexar `CAIS-V2-Aquisicao-Performance.zip`,
  conversar até consolidar e conferir: (a) 37 arquivos no pacote, nada em "não entrou"; (b) roteiro com M0 como
  primeira etapa; (c) todo arquivo numa etapa ou em "fora". **Não aprovar** sem o dono.
- [ ] **Step 3:** commit `test(estudio): pacote grande de ponta a ponta`.

---

## Ordem e paralelismo

1–6 entregam a parte de pacote (já acaba com a perda de informação) e podem ir ao ar sozinhas.
7 é gate do dono. 8–10 podem andar enquanto o desenho é aprovado; 11 e 14 esperam o ok; 12–13 depois de 10.
