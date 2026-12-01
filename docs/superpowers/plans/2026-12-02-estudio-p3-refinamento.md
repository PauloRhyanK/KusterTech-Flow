# Estúdio P3 (refinamento: celular, avisos no Telegram, comparação visual, métricas, Codex e Antigravity): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** fechar o Estúdio para o uso do dia a dia. **E18:** o celular vira lugar de trabalho de verdade: abas de
baixo do protótipo, tocar num elemento de uma tela do Canvas com precisão, aprovar tela e plano pelo celular, gravar
áudio sem perder a gravação quando a tela apaga, e retomar no computador de onde parou no celular (e vice-versa).
**E19:** o Flow avisa o dono pelo **Telegram, no mesmo bot e conversa dos alertas das VPS (D84)** quando o crítico
termina, quando o parceiro precisa dele, quando uma demanda do plano é liberada e quando uma filha fica segura; a
pergunta "preciso de você" também vira cartão no Decidir. Textos curtos, sem dado de cliente além do título da
ideia, com deduplicação, limite por hora e silêncio por tipo. **E20:** o teste no navegador passa a capturar também
a tela **aprovada** no mesmo tamanho e marca a diferença pixel a pixel (local, sem API paga), anexada à demanda.
**E21:** tempo e tokens por ideia, por ferramenta e por modelo no painel de Desempenho. **E22:** Codex e Antigravity
como parceiro, especialista ou crítico, com as contas do P3, sem troca silenciosa.

**Architecture:** tudo no módulo `estudio` (D71), sobre o que já está em `main`: fila de turnos
(`TurnoDePlanejamento`), `decidir`/`lerModeloEscolhido`/`contaPrevista` do P3, adaptadores do worker
(`fabrica/worker/adaptador_{claude,codex,agy}.py`, `executores.ADAPTADORES`), teste no navegador
(`qa.py`/`qa_navegador.mjs`, capturas em `ArquivoDaDemanda`), painel de Desempenho
(`queries-do-desempenho.ts`/`desempenho.ts`) e Decidir (`src/modules/decidir`). Avisos usam uma **caixa de saída
no banco** (`AvisoDoEstudio`), gravada na mesma transação do fato (crítico aplicado, pergunta gravada, filha
liberada) e enviada por uma tarefa do worker do Flow (Node), a única que conhece o token do bot. A diferença visual
roda **dentro do Chromium do Playwright que o teste já abre** (canvas, sem dependência nova). Métricas são leitura
pura sobre turnos e execuções que já existem, mais o tempo de cada ferramenta do Flow.

**Tech Stack:** Next.js 16 (App Router, Server Actions), Prisma/Postgres, zod, Vitest + Testing Library,
Playwright (e2e `mobile` e imagem do teste no navegador), Python 3.11 (biblioteca padrão) no worker da Fábrica,
API HTTPS do Telegram (`sendMessage`, só saída), CLIs de assinatura (Claude Code, Codex, Antigravity).

**Spec:** [`2026-11-30-estudio-de-planejamento-plano.md`](2026-11-30-estudio-de-planejamento-plano.md) (aprovado;
a **seção 9 manda**: avisos pelo Telegram com o mesmo bot das VPS = **D84**; áudio até 3 min na hora; celular faz
parte da experiência; seção 6, P3 = E18–E22; seção 8, aceite do P3), o protótipo
[`../specs/2026-11-30-estudio-de-planejamento-prototipo/index.html`](../specs/2026-11-30-estudio-de-planejamento-prototipo/index.html)
(no celular: barra superior, **abas embaixo "Estúdio · Conversa · Canvas · Plano"** (`nav.abas`), painel e pedido de
mudança como folhas, Canvas uma tela por deslize), D84 e D85 em [`../../decisoes-aprovadas.md`](../../decisoes-aprovadas.md),
os planos detalhados [`2026-11-30-estudio-p0-fundacao.md`](2026-11-30-estudio-p0-fundacao.md),
[`2026-11-30-estudio-p1-canvas.md`](2026-11-30-estudio-p1-canvas.md) e
[`2026-12-01-estudio-p2-planejamento-avancado.md`](2026-12-01-estudio-p2-planejamento-avancado.md) (formato,
convenções, ordem das travas e as resoluções do orquestrador de 01/12). Ler também `CLAUDE.md`, o código em
`src/modules/estudio/*`, `src/lib/ui/{quadro-da-tela,gravador-de-audio}.tsx`,
`src/modules/fabrica-operacao/{contas,roteamento,desempenho,queries-do-desempenho,plano,planejamento,recepcao}.ts`,
`src/modules/decidir/{model,queries,cartao}.ts`, `src/worker/tarefas.ts`,
`fabrica/worker/{estudio,worker,qa,executores,adaptador_codex,adaptador_agy}.py` e `fabrica/worker/qa_navegador.mjs`.

---

## Para o dono (em português simples)

- **Celular:** abas embaixo como no protótipo; no Canvas, "Selecionar" abre a tela em tamanho real para você tocar
  no botão certo; aprovar tela e plano funciona com o polegar; se a tela do celular apagar no meio de um áudio, o
  Flow guarda o que foi gravado e pergunta se envia; e o Flow lembra onde você parou (aba, tela e o texto que você
  estava escrevendo) para continuar no computador.
- **Telegram:** quatro avisos curtos: "o crítico terminou", "o parceiro precisa de você", "a demanda N começou" e
  "a demanda N está esperando você". Só o título da ideia aparece, nunca nome de cliente. No máximo 6 por hora;
  você desliga cada tipo numa tela nova. **Antes de ligar, você cria o bot** (o bot das VPS ainda não existe: o Kuma
  está sem notificação e o Beszel sem Telegram) e põe o token e a conversa no `.env` da oficina; o passo a passo
  fica em `docs/infra/oficina.md`.
- **Comparação visual:** depois do teste no navegador, a demanda mostra a tela aprovada, a implementada e as
  diferenças pintadas, com a porcentagem. É informação para você conferir; não aprova nem reprova sozinha.
- **Métricas:** quanto tempo e quantos tokens cada ideia gastou, por modelo e por ferramenta.
- **Codex e Antigravity:** aparecem como parceiro, especialista e crítico quando as contas estão ligadas em Contas e
  cotas. Sem cota, o Flow espera e avisa; nunca troca de fornecedor sozinho.
- **Custo:** nada novo. O Telegram é gratuito; a comparação roda na oficina, no navegador que o teste já abre.

---

## O que o código de `main` já tem e o que falta (levantado em 01/12, `ae36291`)

**E18, celular (a base responsiva já existe desde o P0):**

| Já existe | Lacuna concreta |
|---|---|
| Painel da conversa (`conversa.tsx`) e "Pedir mudança" (`canvas.tsx`) como `Sheet` de baixo; quadro com deslize (`quadro.tsx`, `snap-x`); chips só no computador (`hidden lg:inline-flex`) | **Abas de baixo do protótipo** (`nav.abas`: Estúdio, Conversa, Canvas, Plano) não existem; no celular a troca entre conversa, Canvas e plano é por links no topo |
| `QuadroDaTela` (`src/lib/ui/quadro-da-tela.tsx`) escala a tela desenhada para caber (`transform: scale(w/largura)`) | Em 390 px, uma tela de 1440 fica em **~0,25**: um botão de 44 px vira ~11 px e o toque real erra o elemento. O próprio código registra que recorte com `overflow-hidden` impede o Chromium de levar o clique ao iframe isolado. A conferência do E8 em 390×844 foi feita com o worker simulado; não há e2e com **toque real** no quadro escalado |
| Comparar e aprovar (tela 5, `comparar.tsx`) empilha os lados em 390 | O botão "Aprovar" fica no fim da página (rolar duas telas cheias); telas 6, 7 e 8 (plano, crítico, aprovar) ainda **não existem** (esperam o desenho do PR #375; E13b, E15b, E14b) |
| `GravadorDeAudio` (MediaRecorder, limite 180 s, Safari grava `audio/mp4`, aceito em `audio.ts`) | Sem `visibilitychange` nem Wake Lock: tela apagada ou troca de app no meio perde a gravação; envio sem nova tentativa (rede do celular) e sem chave de idempotência |
| Ideias e conversa no servidor ("fecho no computador e abro no celular": aceite do P0) | **Nada** guarda onde o dono parou nem o rascunho do compositor (nem `localStorage`): trocar de aparelho volta sempre para a conversa e perde o texto não enviado |

**E19:** não há nada de Telegram no repositório nem nos `.env` da oficina. Na oficina, o Uptime Kuma tem **0
notificações** e o banco do Beszel não cita Telegram (conferido sem ler segredos): o "bot dos alertas das VPS" da
D84 ainda precisa ser criado pelo dono. O Decidir não tem item para pergunta do Estúdio (só
`filhasSegurasEsperandoODono`, como item `planejamento`).

**E20:** o teste no navegador já captura cada rota do plano em 1280×800 e iPhone 13 (390×844), `fullPage`, e guarda
como `ArquivoDaDemanda { tipo: CAPTURA, tela: desktop|celular }`; a página da demanda já tem "Entrega lado a lado"
(desenho × captura). Falta: ligar rota ↔ tela aprovada (`rotaDeQaSchema` só tem `rota` e `conferir`), capturar a
tela aprovada no mesmo tamanho e calcular a diferença.

**E21:** `TurnoDePlanejamento` e `ExecucaoOperacional` já guardam `modelo`, `conta`, `tokens`, `iniciadoEm`,
`encerradoEm`; `turno.ferramentas.chamadas` guarda `{ nome, em, refs }` sem duração. O painel de Desempenho
**exclui** os turnos do Estúdio (`demandaId: { not: null }`).

**E22:** `lerParceiro` (`estudio/model.ts`) ainda é o "seam do P3" e só aceita `claude:opus|sonnet` com a conta
`fabrica`; `OPCOES_DE_PARCEIRO` tem valores que **não passam** em `MODELO_ESCOLHIDO` (`codex:gpt`,
`antigravity:gemini`; o executor certo é `agy`); `lerModeloDoEspecialista` recusa tudo fora de `claude:`; o worker
recusa executor que não seja `claude` em qualquer finalidade fora de `executar` (`worker.py`, "Codex e
Antigravity só fazem a etapa (D1)"); `estudio.turno`/`desenhar` chamam `adaptador_claude` direto.

---

## Global Constraints

- Tudo no módulo `estudio` (D71): páginas, rotas, APIs, Server Actions e as tarefas novas do worker consultam
  `moduloAtivo('estudio')`. E20 e a seção do Estúdio no Desempenho exigem também `moduloAtivo('fabrica-operacao')`.
  A tarefa do Telegram só existe com `telegramConfigurado(env)` (como `doopConfigurado`).
- Leituras: sessão nula → `redirect('/entrar')` (rotas: 401); `desenvolvimento.ler`; **`podeVerIdeia(ideia,
  leitor)`** em toda leitura de posição, rascunho, aviso, comparação e métrica por ideia (sem acesso: 404, sem dizer
  que existe; métricas agregadas só contam ideias que o leitor vê). Escritas: Server Action valida a sessão e delega
  ao service em `src/modules/estudio/`, que chama `exigirPermissao(...)` (preferências de aviso:
  `configuracoes.gerenciar`; posição e rascunho: `desenvolvimento.ler` + `podeVerIdeia`, e só do próprio usuário) e
  revalida o estado atual na transação (A16, invariante 8).
- **Sem API paga, sem segredo no repositório.** `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` só no `.env` da oficina
  (`~devops/flow/.env`, 600) e no `docker-compose.yml` como `${VAR:-}`; o token nunca entra em log, erro gravado,
  tela, pacote de turno nem teste (os testes usam `fetch` falso e `token-de-teste`). A URL com o token nunca é
  logada; erro do Telegram é gravado só como código HTTP e `description` cortada a 200 caracteres, sem a URL.
- **Agentes nunca recebem credenciais** (Flow, GitHub, Doop, Telegram). O Telegram é só saída (sem webhook, sem
  comando vindo do Telegram). O HTML aprovado renderizado no E20 roda com JavaScript desligado e rede bloqueada.
- **Texto do aviso:** só o título da ideia (cortado em 60 caracteres), o número da demanda no plano e contagens;
  nunca nome de cliente, projeto, repositório, título de demanda, trecho de conversa nem conteúdo da pergunta.
  Sem `parse_mode` (texto puro: o título não vira marcação).
- **Sem troca silenciosa de modelo ou conta:** parceiro, especialista e crítico usam o `executor:modelo` escolhido,
  validado por `lerModeloEscolhido` contra as contas ligadas; a conta segue o `decidir` do P3 e grava
  `contaPrevista ≠ conta` quando troca **dentro do mesmo executor e modelo**; sem conta que sirva, o turno **espera e
  avisa** (`avisarCota`), nunca muda de executor. Turnos da Fábrica (`planejar`, `criticar`, `revisar`) continuam
  só Claude (D1 do P3).
- **Invariante 4:** avisos enviados/descartados, comparações e posições guardam quem/quando/origem; nada apaga
  histórico (a comparação nova não substitui a antiga). **Invariante 8:** aprovar pelo celular confere o mesmo hash
  e a mesma versão que o computador. **Invariante 9:** comparação ausente ou que falhou mostra "Sem comparação"
  (nunca "0% diferente"); Telegram não configurado mostra "Avisos desligados: falta configurar", nunca "enviado".
- **Oficina (4 núcleos, 7,8 GB):** nada novo fica rodando. A diferença visual roda no Chromium que o teste já abre,
  no máximo 6 telas por teste, imagem limitada a 1280×6000 px (acima disso, corta e diz "comparado até 6000 px").
  O envio do Telegram é uma requisição curta a cada 20 s quando há pendente. Codex e Antigravity seguem a fila
  sequencial (um agente por vez).
- Migrações só aditivas. Nomes (ordenam depois de `20261204050000_estudio_liberacao`, a última em `main`; se outra
  entrar antes, renomeie para depois dela): `20261205000000_estudio_posicao` (E18),
  `20261205010000_estudio_avisos` (E19), `20261205020000_estudio_comparacao_visual` (E20). E21 e E22 não precisam de
  migração (se o E21 precisar de índice, `20261205030000_estudio_metricas`).
- **Ordem das travas** (a do P2, sem mudar): nenhuma tarefa nova pega trava. A caixa de saída é gravada **dentro**
  da transação que já existe (aplicar do crítico, aplicar da conversa, liberação), depois das travas dela, só com
  `INSERT ... ON CONFLICT (chave) DO NOTHING`. O envio pega linhas de `AvisoDoEstudio` com `FOR UPDATE SKIP LOCKED`
  e não toca em ideia nem demanda.
- Cores só por tokens; primitivos shadcn sem edição; base nova em `src/lib/ui/`; telas em
  `src/app/(app)/estudio/**`. Textos do protótipo, em português do Brasil.
- Testes: `*.spec.ts` (unit), `*.test.tsx` (componentes), integração em `tests/integration/estudio-*.spec.ts`,
  e2e celular em `e2e/estudio-celular.spec.ts` (projeto `mobile`), worker em `fabrica/worker/testes_*.py`.
- Portão de cada commit: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`; com banco também
  `set -a && source .env && set +a && pnpm test:integration`; com worker também
  `python3 -m unittest discover -s fabrica/worker -p 'testes_*.py'`; com e2e `pnpm build && pnpm e2e --project=mobile e2e/estudio-celular.spec.ts`.
- Cada tela: teste de componente, depois conferência no navegador em 1280×800 e 390×844 contra o protótipo (D74);
  capturas na descrição do PR, nunca no repositório. Elemento que não está no protótipo está marcado
  **"desenho antes"**: o orquestrador junta todos num complemento do protótipo e pede o ok do dono **numa vez só**,
  antes da primeira task com tela de cada incremento (Step 0).
- Nunca `git add -A`; caminho por caminho. Um PR por incremento (E18, E19, E20, E21, E22; se um passar de ~1500
  linhas, dividir em a/b como no P2 e dizer no PR). Revisão independente e testes verdes antes do merge (merge
  autônomo; o dono confere no fim da fase P3).

## Review Focus

1. **Vazamento pelo Telegram.** Texto com nome de cliente, projeto, demanda, trecho da conversa ou da pergunta;
   token em log/erro/tela; aviso de ideia que o dono não veria. Esperado: `textoDoAviso` puro com teste para cada
   tipo e um teste de "título com nome do cliente da ideia não muda nada além do título"; `enviarAoTelegram` com
   teste de que o erro gravado não contém o token. Tasks 9 e 11.
2. **Aviso repetido ou em rajada.** Mesmo fato duas vezes (turno reaplicado, liberação repetida, worker reiniciado
   no meio do envio). Esperado: `chave` única por fato, `ON CONFLICT DO NOTHING`, envio "no máximo uma vez" (marca
   `enviando` antes, `incerto` se cair entre o envio e a gravação: não reenvia), limite 6/h e 20/dia com resumo.
   Tasks 9, 10 e 12.
3. **Troca silenciosa de executor no Estúdio (E22).** Parceiro Codex sem cota caindo para Claude; crítico igual ao
   planejador; chip sem o executor real. Esperado: `decidir` sem troca de executor nas finalidades do Estúdio,
   `contaPrevista` gravada, mensagem com `rotuloDaFala` do executor real. Tasks 26 a 28.
4. **Isolamento do agente em Codex e Antigravity.** O parceiro Claude roda sem shell, sem escrita e sem web até o
   dono liberar. Esperado: Codex `--sandbox read-only` sem rede no `conversar`; `desenhar` com escrita só na pasta e
   **sem rede**; Antigravity `--mode plan`; web/navegador **não** liberados para Codex/Antigravity no P3 (o chip diz
   "Pesquisa só com Claude"); nenhum `.env`/token no `cwd`. Tasks 28 e 29.
5. **Comparação que engana (invariante 9).** Tela aprovada errada para a rota, versão antiga, falha mostrada como
   0%, HTML aprovado com script rodando ou buscando a rede. Esperado: rota ↔ tela validada contra `telasAprovadas`
   da demanda no `validarPlano`; versão lida no momento do teste; JS desligado e rede abortada; falha = "Sem
   comparação". Tasks 16 a 20.
6. **Retomar no outro aparelho sem `podeVerIdeia`** ou com o rascunho de outro usuário; rascunho velho por cima do
   novo. Tasks 1, 2 e 4.
7. **Aprovar pelo celular o que não está na tela.** A barra fixa de aprovar manda a versão/hash exibidos; o service
   confere de novo. Task 6.
8. **Métricas por ideia contando o que o leitor não vê**, ou somando o mesmo turno duas vezes (turno da filha e
   execução). Tasks 23 e 24.

---

## Decisões de desenho do P3 (registradas aqui)

1. **Posição por usuário e ideia (E18).** `PosicaoNaIdeia { usuarioId, ideiaId, aba, telaId?, rascunho?,
   atualizadaEm }` (uma linha por par). `aba ∈ conversa | canvas | versoes | plano | critica | aprovar`. Grava ao
   abrir uma aba do Estúdio (Server Action leve, no máximo uma vez a cada 10 s por aba) e o rascunho do compositor
   com atraso de 2 s depois da última tecla (no máximo 20 mil caracteres). Enviar a mensagem limpa o rascunho na
   mesma transação de `responderNaIdeia`. Conflito: vence o `atualizadaEm` mais novo; o compositor só troca o texto
   local pelo do servidor ao abrir a página, e só se o local estiver vazio ou mais velho (nunca no meio da
   digitação). "Continuar" na Central abre a aba e a tela onde o dono parou.
2. **Selecionar no celular (E18).** Abaixo de `lg`, "Selecionar" abre a tela numa folha de tela cheia
   (`QuadroEmTamanhoReal`) em **escala 1** (largura real da tela desenhada, rolagem horizontal e vertical); tocar
   num elemento devolve o seletor como hoje e abre "Pedir mudança". O quadro escalado continua para ver e navegar.
   Sem `overflow-hidden` com cantos arredondados no ancestral do iframe (o motivo já registrado no código).
3. **Gravação no celular (E18).** Tela apagada, troca de app ou ligação (`visibilitychange` → `hidden`) param a
   gravação e guardam o que foi gravado; ao voltar: "Gravação interrompida em 0:42. Enviar?" (Enviar | Descartar).
   Wake Lock enquanto grava, quando o navegador tiver. Envio com `chaveDoEnvio` (uuid do cliente): até 3 tentativas;
   o servidor devolve a mesma mensagem para a mesma chave (sem duplicar).
4. **Avisos (E19): caixa de saída.** `AvisoDoEstudio { chave @unique, tipo, ideiaId, demandaId?, texto, estado,
   enviarDepoisDe, tentativas, enviadoEm, erro }`. Tipos e chaves:
   - `critico_terminou` — chave `critico:<revisaoId>` (plano mestre) ou `critico:<mensagemId>` (crítico da
     conversa). Texto: `Estúdio · <título>: o crítico terminou. 1 bloqueador, 2 importantes, 3 sugestões.`
   - `pergunta_para_voce` — chave `pergunta:<mensagemId>`, `enviarDepoisDe = criadaEm + 3 min`; descartado se o dono
     respondeu antes (mensagem do dono depois dela). Texto: `Estúdio · <título>: o parceiro precisa de você.`
   - `demanda_liberada` — chave `liberada:<demandaId>`. Texto: `Estúdio · <título>: a demanda 2 do plano começou.`
   - `filha_segura` — chave `segura:<demandaId>:<desde ISO>` (a mesma de `chaveDoPlanejamento`). Texto:
     `Estúdio · <título>: a demanda 3 do plano está esperando você.`
   - Com `FLOW_URL_PUBLICA` no `.env`, uma segunda linha com o link da ideia (`/estudio/<id>`, só o id); sem ela,
     sem link.
5. **Limite e silêncio.** No máximo 6 envios por hora e 20 por dia (janela móvel). Acima disso os pendentes viram
   um único resumo quando a janela abrir (`Estúdio: 4 avisos novos no Flow.`), e os originais ficam `agrupado`.
   Cada tipo pode ser desligado (`PreferenciaDeAviso { tipo @id, ligado }`); desligado → o aviso nasce `silenciado`
   (registrado, nunca enviado). Sem horário de silêncio no P3 (Pergunta 3).
6. **Envio "no máximo uma vez".** A tarefa marca `enviando` (com `tentativas + 1`) e faz commit **antes** de chamar o
   Telegram; resposta 200 → `enviado`; 429 → volta a `pendente` com `enviarDepoisDe = agora + retry_after`; 5xx ou
   rede → `pendente` com recuo (1, 5, 15 min; depois de 4 tentativas, `falhou`); 400/401/403/404 → `falhou` e um
   aviso único na tela de avisos ("O Telegram recusou: confira o token e a conversa"). Linha em `enviando` há mais
   de 2 min (worker caiu no meio) vira `incerto`, sem reenviar.
7. **Pergunta no Decidir.** Item novo `estudio_pergunta` na pilha quando a última mensagem da ideia é do parceiro
   com `pergunta` e tem mais de 3 min; some quando o dono responde. Ações: "Abrir no Estúdio" (link) e as de sempre
   (pular, amanhã, guardar). A resposta continua sendo no Estúdio (o Decidir não responde pela ideia).
8. **Comparação visual (E20).** O plano da demanda com telas aprovadas liga cada rota à tela (`qa[].tela =
   <TelaDoCanvas.id>`); o `validarPlano` exige que a tela esteja entre as telas das `telasAprovadas` da demanda e
   avisa (não reprova) tela aprovada sem rota. A tarefa `testar` leva, para cada rota com tela, a versão aprovada
   **lida na hora** (`versaoId`, `html` até 200 KB, `largura`). O `qa_navegador.mjs`, só no **computador** (1280 de
   largura; Pergunta 5), depois de capturar a rota abre uma página nova com JavaScript desligado e toda requisição
   abortada, põe o HTML aprovado (`setContent`), captura `fullPage`, e calcula a diferença no próprio navegador
   (canvas + `compararPixels` de `diferenca_visual.mjs`): percentual de pixels diferentes (limiar de cor 0,1 em YIQ,
   como o `pixelmatch`), até 20 regiões (caixas de 16 px agrupadas) e a imagem com as diferenças em vermelho sobre a
   implementada esmaecida. Altura comparada = a menor das duas (até 6000 px); a diferença de altura é informada.
   Resultado: `ComparacaoVisual` + 3 arquivos `ArquivoDaDemanda { tipo: COMPARACAO }` (aprovada, implementada,
   diferenca), com a mesma retenção de 90 dias das capturas. **Não é portão**: não reprova o teste nem segura a
   demanda (D77: quem confere é o dono; Pergunta 6).
9. **Métricas (E21).** Por ideia = turnos com `ideiaId` + turnos e execuções das demandas com `Demanda.ideiaId`.
   Tempo = soma de `encerrado − iniciado`; tokens = soma de `tokens` (nulo não conta como zero: a tela diz "sem
   medida" quando falta). Por modelo = `executor:modelo` (executor vindo da `ContaDeExecucao` da `conta`). Por
   ferramenta = chamadas, tempo e turnos que usaram: as do Flow com `ms` medido no servidor; as do CLI (pesquisa na
   web, navegador) só contadas quando o adaptador as lê da saída; tokens **não** são atribuídos a ferramenta (o
   turno é a unidade de tokens; a tela diz isso).
10. **Codex e Antigravity no Estúdio (E22).** Parceiro, especialista e crítico aceitam qualquer `executor:modelo`
    ligado. Consolidar e desenhar seguem o parceiro. Crítico padrão: modelo **de outro executor ou outro modelo** do
    planejador (`modeloDoCritico` passa a considerar executor: parceiro Codex → `claude:sonnet`; parceiro Claude →
    o outro Claude, como hoje). Continuação do turno com pedido de ferramenta: Claude retoma a sessão (`--resume`),
    Antigravity usa `--conversation`, Codex não tem sessão e recebe de novo o pacote com os resultados anteriores
    (limite de 3 rodadas de ferramenta por turno, igual). Web e navegador ficam só para Claude no P3.
11. **Risco aceito: segredo lido pelo agente (revisão do #384).** O parceiro, o especialista, o consolidar, o
    crítico e o desenhar leem a cópia só leitura do projeto e as reuniões; um segredo versionado ou dito numa reunião
    pode aparecer na resposta. O agente não tem credencial nem rede para usá-lo fora; o Flow aplica a mesma máscara
    do E17 (`mascararTextos`: `[segredo omitido]`) em todo texto livre de toda resposta do Estúdio antes de gravar. O
    HTML das telas e os arquivos de `saida/` ficam de fora (imagem `data:` em base64 tem cara de token): é um risco
    aceito, mitigado pelos nomes de arquivo de segredo que o worker nunca lê (`NOMES_DE_SEGREDO`). A máscara é
    heurística (prefixos conhecidos, PEM e sequências longas com letra e número); segredo curto ou sem esse formato
    passa.

---

## Mapa de arquivos

| Arquivo | Responsabilidade | Task |
|---|---|---|
| `src/modules/estudio/posicao.ts` (+ `.spec.ts`) | abas, posição mais nova, rótulo "Você parou em…" | 1 |
| `prisma/schema.prisma`, `prisma/migrations/20261205000000_estudio_posicao` | `PosicaoNaIdeia`, `MensagemDaIdeia.chaveDoEnvio` | 2, 7 |
| `src/modules/estudio/posicao-service.ts` | registrar posição e rascunho | 2 |
| `src/app/(app)/estudio/[ideiaId]/layout.tsx`, `_componentes/abas-do-estudio.tsx` (+ test) | abas de baixo no celular | 3 |
| `src/app/(app)/estudio/[ideiaId]/_componentes/compositor.tsx`, `src/app/(app)/estudio/_componentes/central.tsx` | rascunho no servidor, "Continuar" de onde parou | 4 |
| `src/lib/ui/quadro-em-tamanho-real.tsx` (+ test), `canvas/_componentes/canvas.tsx` | selecionar no celular em escala 1 | 5 |
| `canvas/[telaId]/_componentes/comparar.tsx` | barra de aprovar no celular | 6 |
| `src/lib/ui/gravador-de-audio.tsx` (+ test), `src/lib/ui/estado-da-gravacao.ts` (+ spec), `src/modules/estudio/audio.ts` | gravação interrompida, Wake Lock, reenvio idempotente | 7 |
| `e2e/estudio-celular.spec.ts` | toque real no quadro, abas, retomar, aprovar | 5, 6, 8 |
| `src/modules/estudio/avisos.ts` (+ `.spec.ts`) | tipos, textos, chaves, limite, descarte | 9 |
| `prisma/migrations/20261205010000_estudio_avisos` | `AvisoDoEstudio`, `PreferenciaDeAviso` | 10 |
| `src/modules/estudio/telegram.ts` (+ `.spec.ts`) | config e envio (fetch injetável) | 11 |
| `src/modules/estudio/avisos-service.ts` | enfileirar (na transação), enviar, preferências, teste | 10, 12, 15 |
| `src/worker/tarefas.ts` (+ `.spec.ts`) | tarefa `enviar-avisos-do-estudio` | 12 |
| `src/modules/estudio/{turno-plano-mestre,turno-especialista,turno,liberacao}.ts` | gatilhos dos avisos | 13 |
| `src/modules/decidir/{model,queries,cartao}.ts`, `src/app/(app)/decidir/_componentes/*` | item `estudio_pergunta` | 14 |
| `src/app/(app)/configuracoes/avisos/**` | tela "Avisos no Telegram" | 15 |
| `docker-compose.yml`, `.env.example`, `docs/infra/oficina.md` | variáveis do Telegram e passo do dono | 15 |
| `src/modules/fabrica-operacao/plano.ts` (+ spec), `fabrica/worker/prompts/planejar.md` | `qa[].tela` | 16 |
| `prisma/migrations/20261205020000_estudio_comparacao_visual` | `ComparacaoVisual`, `COMPARACAO` | 17 |
| `src/modules/fabrica-operacao/planejamento.ts`, `contrato-do-planejamento.ts` | telas aprovadas na tarefa `testar` | 17 |
| `fabrica/worker/diferenca_visual.mjs` (+ `diferenca_visual.test.mjs`), `vitest.config.ts` | `compararPixels` puro | 18 |
| `fabrica/worker/{qa_navegador.mjs,qa.py,flow.py}`, `testes_qa.py` | render da aprovada, diferença, envio | 19 |
| `src/modules/fabrica-operacao/recepcao.ts`, `src/app/api/fabrica/operacao/turnos/[id]/capturas/route.ts` | receber comparação | 20 |
| `src/modules/estudio/comparacao-visual.ts` (+ spec), `src/app/(app)/demandas/_componentes/comparacao-visual.tsx` (+ test) | tela da comparação | 21 |
| `src/modules/estudio/recepcao-do-worker.ts`, `fabrica/worker/{adaptador_claude,estudio}.py` | `ms` por chamada; ferramentas do CLI | 22 |
| `src/modules/estudio/metricas.ts` (+ spec), `metricas-queries.ts` | métricas puras e leitura | 23, 24 |
| `src/app/(app)/fabrica/desempenho/{page,secao-do-estudio}.tsx` | seção Estúdio | 25 |
| `src/modules/estudio/{model,especialistas}.ts` (+ specs), `turno*.ts`, `nova/_componentes/como-trabalhar.tsx` | parceiro/especialista/crítico de qualquer executor | 26, 27 |
| `fabrica/worker/{worker,estudio,adaptador_codex,adaptador_agy}.py`, testes | executar o Estúdio em Codex e Antigravity | 28, 29 |

---

## E18 (PR `feat(estudio): celular especializado: abas, selecionar, aprovar, gravar e retomar (E18)`)

> Depende de: P0–P1 (em `main`). As partes das telas 6, 7 e 8 dependem do E13b, E15b e E14b (telas da P2, que
> esperam o desenho do PR #375). Se elas ainda não estiverem em `main`, a aba "Plano" mostra "Ainda sem plano" e o
> Step de conferência delas fica para a Task 30.

### Task 1: regras puras da posição

**Files:**
- Create: `src/modules/estudio/posicao.ts`, `src/modules/estudio/posicao.spec.ts`

**Interfaces — Produces:**
```ts
export const ABAS_DO_ESTUDIO = ['conversa', 'canvas', 'versoes', 'plano', 'critica', 'aprovar'] as const
export type AbaDoEstudio = (typeof ABAS_DO_ESTUDIO)[number]
/** Aba de baixo do protótipo onde cada aba cai: Conversa | Canvas (canvas, versoes) | Plano (plano, critica, aprovar). */
export function abaDeBaixo(a: AbaDoEstudio): 'conversa' | 'canvas' | 'plano'
export function rotaDaPosicao(ideiaId: string, p: { aba: AbaDoEstudio; telaId: string | null }): string
// '/estudio/<id>' | '/estudio/<id>/canvas' | '/estudio/<id>/canvas/<telaId>' | '/estudio/<id>/plano' ...
export function lerPosicao(v: { aba: string; telaId: string | null }): { aba: AbaDoEstudio; telaId: string | null }
// aba desconhecida → 'conversa'; telaId só vale com canvas/versoes
export function rascunhoQueVale(
  local: { texto: string; em: number } | null,
  servidor: { texto: string; em: Date } | null,
): 'local' | 'servidor' | 'nenhum'
export function rotuloDaPosicao(p: { aba: AbaDoEstudio; nomeDaTela: string | null }): string
// "Você parou na conversa" | "Você parou no Canvas · Tela 2" | "Você parou no plano mestre" ...
export const MAX_RASCUNHO = 20_000
export const INTERVALO_DA_POSICAO_MS = 10_000
```

- [ ] **Step 1: testes que falham** (`posicao.spec.ts`): `abaDeBaixo agrupa canvas e versoes em Canvas`; `abaDeBaixo agrupa plano, critica e aprovar em Plano`; `rotaDaPosicao com tela vai para a comparação`; `lerPosicao com aba desconhecida volta para a conversa`; `lerPosicao descarta telaId fora do Canvas`; `rascunho do servidor vence quando o local está vazio`; `rascunho local mais novo vence`; `rascunho do servidor mais novo vence o local mais velho`; `rotuloDaPosicao no Canvas cita a tela`.
- [ ] **Step 2:** `pnpm vitest run src/modules/estudio/posicao.spec.ts` → FAIL.
- [ ] **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** `git add src/modules/estudio/posicao.ts src/modules/estudio/posicao.spec.ts && git commit -m "feat(estudio): regras da posição para retomar em outro aparelho (E18)"`

### Task 2: dados e service da posição e do rascunho

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261205000000_estudio_posicao/migration.sql`, `src/modules/estudio/posicao-service.ts`, `tests/integration/estudio-posicao.spec.ts`
- Modify: `src/modules/estudio/service.ts` (`responderNaIdeia` limpa o rascunho), `src/modules/estudio/queries.ts` (`listarIdeias` e `obterConversa` devolvem a posição do leitor)

**Prisma:**
```prisma
model PosicaoNaIdeia {
  usuarioId    String
  ideiaId      String
  /// conversa | canvas | versoes | plano | critica | aprovar (CHECK na migração)
  aba          String
  telaId       String?
  rascunho     String?
  rascunhoEm   DateTime?
  atualizadaEm DateTime @default(now())
  usuario      Usuario  @relation(fields: [usuarioId], references: [id], onDelete: Cascade)
  ideia        Ideia    @relation(fields: [ideiaId], references: [id], onDelete: Cascade)
  @@id([usuarioId, ideiaId])
  @@index([usuarioId, atualizadaEm])
}
// MensagemDaIdeia ganha (usado na Task 7, mesma migração):
//   chaveDoEnvio String? @unique   // reenvio do celular devolve a mesma mensagem
```

**Interfaces — Produces:**
```ts
export async function registrarPosicao(s: Sujeito, e: { ideiaId: string; aba: AbaDoEstudio; telaId: string | null }, agora: Date): Promise<void>
export async function guardarRascunho(s: Sujeito, e: { ideiaId: string; texto: string; em: Date }, agora: Date): Promise<void>
// ambos: exigirPermissao('desenvolvimento.ler'); ideia lida e podeVerIdeia (senão ErroDeDominio 'Ideia não encontrada.');
// telaId tem de ser de um Canvas da ideia; rascunho cortado em MAX_RASCUNHO; upsert pelo par (usuario, ideia);
// rascunho mais velho que o gravado é ignorado (não volta texto antigo)
```

- [ ] **Step 1: testes que falham** (integração): `registrar posição cria e depois atualiza a mesma linha`; `tela de outra ideia é recusada`; `leitor sem podeVerIdeia recebe Ideia não encontrada.`; `rascunho mais velho que o gravado não sobrescreve`; `enviar a mensagem limpa o rascunho na mesma transação`; `cada usuário vê só a própria posição`; `listarIdeias devolve "Você parou no Canvas · Tela 2" do leitor`; `ideia arquivada recusa rascunho`.
- [ ] **Step 2:** → FAIL. **Step 3:** `pnpm prisma migrate dev --create-only --name estudio_posicao`, renomear a pasta para `20261205000000_estudio_posicao`, acrescentar o CHECK de `aba`; `pnpm db:generate`; implementar.
- [ ] **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add prisma/schema.prisma prisma/migrations/20261205000000_estudio_posicao src/modules/estudio/posicao-service.ts src/modules/estudio/service.ts src/modules/estudio/queries.ts tests/integration/estudio-posicao.spec.ts && git commit -m "feat(estudio): posição e rascunho por usuário no servidor (E18)"`

### Task 3: abas de baixo no celular

**Files:**
- Create: `src/app/(app)/estudio/[ideiaId]/layout.tsx`, `src/app/(app)/estudio/[ideiaId]/_componentes/abas-do-estudio.tsx` (+ `.test.tsx`), `src/app/(app)/estudio/[ideiaId]/posicao-actions.ts`
- Modify: `src/app/(app)/estudio/[ideiaId]/_componentes/conversa.tsx` (espaço para a barra; o compositor fixo sobe acima dela)

**O que muda (protótipo, `nav.abas`, já aprovado):** abaixo de `lg`, barra fixa embaixo com "Estúdio" (`/estudio`),
"Conversa", "Canvas" e "Plano" (ícones do protótipo: lâmpada, balão, quadro, plano), a aba atual marcada
(`aria-current="page"`), com `env(safe-area-inset-bottom)`. "Plano" sem plano mestre fica desligada com o título
"Ainda sem plano". O layout chama `registrarPosicaoAction` ao trocar de rota (no máximo a cada
`INTERVALO_DA_POSICAO_MS`). No computador nada muda.

- [ ] **Step 1: testes que falham:** `no celular mostra as quatro abas com a atual marcada`; `Canvas fica marcado na comparação de versões`; `Plano sem plano mestre fica desligado com "Ainda sem plano"`; `no computador a barra não aparece` (`lg:hidden`); `trocar de aba registra a posição uma vez`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar (Action valida a sessão, zod `ideiaId: z.uuid()`, `aba: z.enum(ABAS_DO_ESTUDIO)`, `telaId: z.uuid().nullable()`). **Step 4:** → PASS; portão.
- [ ] **Step 5:** conferir no navegador em 390×844 (a barra não cobre o compositor nem a folha do painel) e 1280×800.
- [ ] **Step 6:** `git add "src/app/(app)/estudio/[ideiaId]/layout.tsx" "src/app/(app)/estudio/[ideiaId]/_componentes/abas-do-estudio.tsx" "src/app/(app)/estudio/[ideiaId]/_componentes/abas-do-estudio.test.tsx" "src/app/(app)/estudio/[ideiaId]/posicao-actions.ts" "src/app/(app)/estudio/[ideiaId]/_componentes/conversa.tsx" && git commit -m "feat(estudio): abas de baixo no celular (E18)"`

### Task 4: rascunho e "Continuar de onde parou"

**Files:**
- Modify: `src/app/(app)/estudio/[ideiaId]/_componentes/compositor.tsx` (+ test), `src/app/(app)/estudio/[ideiaId]/page.tsx`, `src/app/(app)/estudio/_componentes/central.tsx` (+ test), `src/app/(app)/estudio/[ideiaId]/posicao-actions.ts`

**O que muda:** o compositor guarda o rascunho 2 s depois da última tecla (`guardarRascunhoAction`) e, ao abrir,
usa `rascunhoQueVale`. Na Central, cada ideia em "Continuar" leva à `rotaDaPosicao` e mostra a linha
`rotuloDaPosicao` — **desenho antes** (a linha "Você parou no Canvas · Tela 2" e o selo "rascunho" não estão no
protótipo).

- [ ] **Step 0:** desenho da linha de posição e do selo "rascunho" na Central mostrado ao dono (junto com os das Tasks 5, 6 e 7).
- [ ] **Step 1: testes que falham:** `digitar guarda o rascunho depois de 2 s, uma vez`; `abrir com rascunho do servidor preenche o compositor vazio`; `não troca o texto no meio da digitação`; `enviar limpa o rascunho`; `Continuar leva à aba onde parou`; `ideia com rascunho mostra o selo`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** conferir no navegador: escrever no 390×844, abrir no 1280×800 e ver o texto e a aba.
- [ ] **Step 6:** `git add "src/app/(app)/estudio/[ideiaId]/_componentes/compositor.tsx" "src/app/(app)/estudio/[ideiaId]/_componentes/compositor.test.tsx" "src/app/(app)/estudio/[ideiaId]/page.tsx" "src/app/(app)/estudio/_componentes/central.tsx" "src/app/(app)/estudio/_componentes/central.test.tsx" "src/app/(app)/estudio/[ideiaId]/posicao-actions.ts" && git commit -m "feat(estudio): rascunho e continuar de onde parou em outro aparelho (E18)"`

### Task 5: selecionar no celular em tamanho real

**Files:**
- Create: `src/lib/ui/quadro-em-tamanho-real.tsx` (+ `.test.tsx`), `e2e/estudio-celular.spec.ts`
- Modify: `src/app/(app)/estudio/[ideiaId]/canvas/_componentes/canvas.tsx` (+ test), `src/lib/ui/quadro-da-tela.tsx` (prop `escala?: 'caber' | 1`)

**O que muda — desenho antes** (a folha em tela cheia com a tela em tamanho real não está no protótipo; o protótipo
só mostra o toque abrindo "Pedir mudança"): abaixo de `lg`, "Selecionar" abre uma folha de tela cheia com o
`QuadroDaTela` em `escala={1}` dentro de uma caixa com rolagem nos dois sentidos, a dica "Arraste para achar o
elemento e toque nele" e "Fechar". O toque devolve a seleção como hoje e troca a folha por "Pedir mudança" com o
elemento escolhido. O quadro escalado continua no deslize para ver e navegar.

**e2e (projeto `mobile`, dados fictícios do `globalSetup`, Canvas sem Doop):** `toque real num botão da tela seleciona o elemento` (usa `tap` no iframe em escala 1, sem `dispatchEvent`); `a folha Pedir mudança abre com o elemento escolhido`.

- [ ] **Step 0:** desenho da folha "tamanho real" mostrado ao dono (lote do Step 0 da Task 4).
- [ ] **Step 1: testes que falham:** componente: `no celular Selecionar abre a folha em escala 1`; `seleção na folha abre Pedir mudança`; `no computador Selecionar continua no quadro`; e2e acima.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + `pnpm build && pnpm e2e --project=mobile e2e/estudio-celular.spec.ts`.
- [ ] **Step 5:** conferir no navegador em 390×844 com toque real (não simulado) e em 1280×800.
- [ ] **Step 6:** `git add src/lib/ui/quadro-em-tamanho-real.tsx src/lib/ui/quadro-em-tamanho-real.test.tsx src/lib/ui/quadro-da-tela.tsx "src/app/(app)/estudio/[ideiaId]/canvas/_componentes/canvas.tsx" "src/app/(app)/estudio/[ideiaId]/canvas/_componentes/canvas.test.tsx" e2e/estudio-celular.spec.ts && git commit -m "feat(estudio): selecionar elemento no celular em tamanho real (E18)"`

### Task 6: aprovar pelo celular

**Files:**
- Modify: `src/app/(app)/estudio/[ideiaId]/canvas/[telaId]/_componentes/comparar.tsx` (+ test), `e2e/estudio-celular.spec.ts`
- Modify (se já em `main`): `src/app/(app)/estudio/[ideiaId]/{plano,critica,aprovar}/**` (só a barra fixa)

**O que muda — desenho antes** (barra fixa de baixo com a ação principal; no protótipo os botões ficam no fluxo da
página): abaixo de `lg`, a tela 5 ganha uma barra fixa acima das abas com "Aprovar vN" (ou "Aprovar todas" no modo
conjunto) e "Manter vM"; o botão manda o `versaoId` exibido, e o service de hoje (`aprovarVersaoDaTela`) confere de
novo (invariante 8). Nas telas 6–8, quando existirem, a mesma barra com "Aprovar plano" mandando o hash exibido.
Recusa do servidor ("a versão mudou") aparece na barra.

- [ ] **Step 0:** desenho da barra fixa (lote do Step 0 da Task 4).
- [ ] **Step 1: testes que falham:** `no celular a barra mostra Aprovar v3 e manda o versaoId exibido`; `versão mudou no servidor mostra o aviso na barra`; `no computador a barra não aparece`; e2e `aprovar a tela pelo celular com toque real`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + e2e.
- [ ] **Step 5:** conferir no navegador (390×844 e 1280×800).
- [ ] **Step 6:** `git add "src/app/(app)/estudio/[ideiaId]/canvas/[telaId]/_componentes/comparar.tsx" "src/app/(app)/estudio/[ideiaId]/canvas/[telaId]/_componentes/comparar.test.tsx" e2e/estudio-celular.spec.ts && git commit -m "feat(estudio): aprovar tela pelo celular com a barra fixa (E18)"` (mais os caminhos das telas 6–8, um a um, se mudaram)

### Task 7: gravar áudio no celular sem perder

**Files:**
- Create: `src/lib/ui/estado-da-gravacao.ts` (+ `.spec.ts`)
- Modify: `src/lib/ui/gravador-de-audio.tsx` (+ test), `src/app/(app)/estudio/_componentes/anexo.tsx`, `src/modules/estudio/audio.ts`, `src/app/api/estudio/ideias/[id]/audio/route.ts`, `tests/integration/estudio-audio.spec.ts`

**Interfaces — Produces:**
```ts
export type EstadoDaGravacao =
  | { fase: 'parado' } | { fase: 'gravando'; desde: number }
  | { fase: 'interrompida'; duracaoSeg: number } | { fase: 'pronta'; duracaoSeg: number }
export type EventoDaGravacao = 'iniciar' | 'parar' | 'oculta' | 'limite' | 'enviar' | 'descartar'
export function proximoEstado(e: EstadoDaGravacao, ev: EventoDaGravacao, agora: number): EstadoDaGravacao
export const TENTATIVAS_DO_ENVIO = 3
```
Rota de áudio: aceita `chaveDoEnvio` (uuid) no formulário; mesma chave → `200` com a mesma mensagem (sem duplicar
material nem fonte).

**O que muda — desenho antes** (o aviso "Gravação interrompida em 0:42. Enviar?" com Enviar | Descartar e o estado
"Enviando… nova tentativa" não estão no protótipo).

- [ ] **Step 0:** desenho do aviso de gravação interrompida (lote do Step 0 da Task 4).
- [ ] **Step 1: testes que falham:** `proximoEstado`: `ocultar a página no meio vira interrompida com a duração`; `limite de 180 s vira pronta`; `descartar volta a parado`. Componente: `visibilitychange para a gravação e mostra Enviar ou Descartar`; `pede Wake Lock ao gravar e solta ao parar` (com `navigator.wakeLock` falso); `sem Wake Lock grava igual`; `falha de rede tenta de novo com a mesma chave até 3 vezes`. Integração: `mesma chaveDoEnvio devolve a mesma mensagem e não duplica o material`; `áudio audio/mp4 de 2:59 do Safari é transcrito na hora`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar (a migração da Task 2 já tem `chaveDoEnvio`). **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** conferir no 390×844 com a aba trocada no meio; o celular de verdade fica para a homologação do dono.
- [ ] **Step 6:** `git add src/lib/ui/estado-da-gravacao.ts src/lib/ui/estado-da-gravacao.spec.ts src/lib/ui/gravador-de-audio.tsx src/lib/ui/gravador-de-audio.test.tsx "src/app/(app)/estudio/_componentes/anexo.tsx" src/modules/estudio/audio.ts "src/app/api/estudio/ideias/[id]/audio/route.ts" tests/integration/estudio-audio.spec.ts && git commit -m "feat(estudio): gravação no celular sobrevive à tela apagada e à rede ruim (E18)"`

### Task 8: aceite do E18

- [ ] e2e `e2e/estudio-celular.spec.ts` completo: `abas levam à conversa, ao Canvas e ao plano`; `escrever no celular e continuar no computador` (dois contextos, mesmo usuário); `selecionar com toque real`; `aprovar a tela pelo celular`.
- [ ] Revisão independente (focos 6 e 7); PR `feat(estudio): celular especializado: abas, selecionar, aprovar, gravar e retomar (E18)`; merge com testes verdes.

---

## E19 (PR `feat(estudio): avisos pelo Telegram e pergunta no Decidir (E19)`)

> Depende de: E15a e E14a (em `main`). Exceção à D70 já aprovada (D84).

### Task 9: regras puras dos avisos

**Files:**
- Create: `src/modules/estudio/avisos.ts`, `src/modules/estudio/avisos.spec.ts`

**Interfaces — Produces:**
```ts
export const TIPOS_DE_AVISO = ['critico_terminou', 'pergunta_para_voce', 'demanda_liberada', 'filha_segura'] as const
export type TipoDeAviso = (typeof TIPOS_DE_AVISO)[number]
export const ROTULO_DO_AVISO: Record<TipoDeAviso, string>
// 'O crítico terminou' | 'O parceiro precisa de você' | 'Uma demanda do plano começou' | 'Uma demanda espera você'
export type FatoDoAviso =
  | { tipo: 'critico_terminou'; ref: string; bloqueadores: number; importantes: number; sugestoes: number }
  | { tipo: 'pergunta_para_voce'; mensagemId: string }
  | { tipo: 'demanda_liberada'; demandaId: string; ordem: number }
  | { tipo: 'filha_segura'; demandaId: string; ordem: number; desde: Date }
export function chaveDoAviso(f: FatoDoAviso): string
export function textoDoAviso(tituloDaIdeia: string, f: FatoDoAviso, link: string | null): string
// "Estúdio · <título até 60>: …" + "\n<link>" quando houver; nunca passa de 400 caracteres
export const ATRASO_DA_PERGUNTA_MS = 3 * 60_000
export const LIMITE_POR_HORA = 6
export const LIMITE_POR_DIA = 20
export function cabeNoLimite(enviados: readonly Date[], agora: Date): boolean
export function textoDoResumo(n: number): string // "Estúdio: 4 avisos novos no Flow."
export type Descarte = 'respondida' | 'ideia_arquivada' | 'silenciado' | null
export function motivoDoDescarte(e: {
  tipo: TipoDeAviso; ligado: boolean; ideiaArquivada: boolean; respondidaDepois: boolean
}): Descarte
export const RECUO_DO_ENVIO_MS = [60_000, 5 * 60_000, 15 * 60_000] as const
export const MAX_TENTATIVAS_DO_ENVIO = 4
```

- [ ] **Step 1: testes que falham:** `cada tipo tem chave estável e única por fato`; `texto do crítico conta bloqueadores, importantes e sugestões`; `texto corta o título em 60 caracteres`; `texto nunca leva o conteúdo da pergunta`; `texto da liberação leva só o número da demanda`; `com link acrescenta a segunda linha; sem link, não`; `título com quebra de linha vira uma linha`; `cabeNoLimite recusa o 7º na mesma hora e o 21º no dia`; `pergunta respondida é descartada`; `tipo desligado é silenciado`; `ideia arquivada descarta`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** `git add src/modules/estudio/avisos.ts src/modules/estudio/avisos.spec.ts && git commit -m "feat(estudio): regras dos avisos do Estúdio (E19)"`

### Task 10: caixa de saída e preferências

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261205010000_estudio_avisos/migration.sql`, `src/modules/estudio/avisos-service.ts`, `tests/integration/estudio-avisos.spec.ts`

**Prisma:**
```prisma
model AvisoDoEstudio {
  id             String    @id @default(uuid())
  chave          String    @unique
  /// critico_terminou | pergunta_para_voce | demanda_liberada | filha_segura | resumo | teste (CHECK)
  tipo           String
  ideiaId        String?
  demandaId      String?
  texto          String
  /// pendente | enviando | enviado | silenciado | descartado | agrupado | falhou | incerto (CHECK)
  estado         String    @default("pendente")
  motivo         String?
  enviarDepoisDe DateTime  @default(now())
  tentativas     Int       @default(0)
  enviadoEm      DateTime?
  /// código HTTP e descrição curta do Telegram; nunca a URL nem o token
  erro           String?
  criadoEm       DateTime  @default(now())
  ideia          Ideia?    @relation(fields: [ideiaId], references: [id], onDelete: SetNull)
  @@index([estado, enviarDepoisDe])
  @@index([enviadoEm])
}

model PreferenciaDeAviso {
  tipo          String   @id
  ligado        Boolean  @default(true)
  alteradaPorId String?
  alteradaEm    DateTime @default(now())
}
```

**Interfaces — Produces:**
```ts
/** Dentro da transação do fato, depois das travas dela; ON CONFLICT (chave) DO NOTHING. */
export async function enfileirarAviso(tx: Tx, e: { ideiaId: string; fato: FatoDoAviso }, agora: Date): Promise<void>
export async function preferenciasDeAviso(s: Sujeito): Promise<Record<TipoDeAviso, boolean>>
export async function mudarPreferenciaDeAviso(s: Sujeito, tipo: TipoDeAviso, ligado: boolean, agora: Date): Promise<void>
// exigirPermissao('configuracoes.gerenciar'); grava quem e quando (invariante 4)
```

- [ ] **Step 1: testes que falham:** `enfileirar o mesmo fato duas vezes guarda um aviso só`; `pergunta nasce com enviarDepoisDe 3 min depois`; `tipo desligado nasce silenciado`; `texto gravado não contém o nome do cliente nem do projeto da ideia`; `mudar preferência exige configuracoes.gerenciar e registra quem`; `apagar a ideia mantém o aviso enviado (ideiaId nulo)`.
- [ ] **Step 2:** → FAIL. **Step 3:** migração `--create-only --name estudio_avisos`, renomear, CHECKs; `pnpm db:generate`; implementar.
- [ ] **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add prisma/schema.prisma prisma/migrations/20261205010000_estudio_avisos src/modules/estudio/avisos-service.ts tests/integration/estudio-avisos.spec.ts && git commit -m "feat(estudio): caixa de saída e preferências dos avisos (E19)"`

### Task 11: cliente do Telegram

**Files:**
- Create: `src/modules/estudio/telegram.ts`, `src/modules/estudio/telegram.spec.ts`

**Interfaces — Produces:**
```ts
export interface ConfigDoTelegram { token: string; chatId: string; linkBase: string | null }
/** TELEGRAM_BOT_TOKEN (formato `\d+:[\w-]{30,}`), TELEGRAM_CHAT_ID (`-?\d+`), FLOW_URL_PUBLICA opcional (https). */
export function lerConfigDoTelegram(env: NodeJS.ProcessEnv): ConfigDoTelegram | null
export function telegramConfigurado(env?: NodeJS.ProcessEnv): boolean
export type RespostaDoEnvio =
  | { ok: true } | { ok: false; tipo: 'esperar'; segundos: number }
  | { ok: false; tipo: 'tentar_de_novo'; erro: string } | { ok: false; tipo: 'recusado'; erro: string }
/** POST https://api.telegram.org/bot<token>/sendMessage { chat_id, text, disable_web_page_preview: true }; 10 s. */
export async function enviarAoTelegram(cfg: ConfigDoTelegram, texto: string, f?: typeof fetch): Promise<RespostaDoEnvio>
```

- [ ] **Step 1: testes que falham:** `sem token ou com token malformado, não configurado`; `envia texto puro sem parse_mode`; `429 devolve esperar com retry_after`; `401 é recusado`; `500 e erro de rede tentam de novo`; `o erro devolvido nunca contém o token` (o token de teste é procurado no erro e no que o `log` recebeu); `tempo esgotado em 10 s tenta de novo`; `FLOW_URL_PUBLICA sem https é ignorada`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** `git add src/modules/estudio/telegram.ts src/modules/estudio/telegram.spec.ts && git commit -m "feat(estudio): cliente do Telegram só de saída (E19, D84)"`

### Task 12: tarefa de envio no worker do Flow

**Files:**
- Modify: `src/modules/estudio/avisos-service.ts`, `src/worker/tarefas.ts`, `src/worker/tarefas.spec.ts`, `tests/integration/estudio-avisos.spec.ts`

**Interfaces — Produces:**
```ts
export const INTERVALO_DOS_AVISOS_MS = 20_000
export async function enviarAvisosPendentes(
  agora: Date, cfg: ConfigDoTelegram, enviar?: typeof enviarAoTelegram,
): Promise<{ enviados: number; descartados: number; agrupados: number; falhas: number }>
// 1) `enviando` há mais de 2 min → `incerto`; 2) pega até 10 `pendente` com enviarDepoisDe <= agora
//    (FOR UPDATE SKIP LOCKED); 3) aplica motivoDoDescarte (lê preferência, ideia e se o dono respondeu);
// 4) respeita cabeNoLimite: o que não cabe vira `agrupado` e um `resumo` (chave `resumo:<hora>`) é enfileirado
//    para quando a janela abrir; 5) marca `enviando` e commita antes de chamar o Telegram; 6) grava o resultado.
```
Tarefa `enviar-avisos-do-estudio` (`modulo: 'estudio'`), só com `telegramConfigurado(env)`, a cada
`INTERVALO_DOS_AVISOS_MS`; loga só contagens.

- [ ] **Step 1: testes que falham:** `tarefas.spec.ts`: `sem Telegram configurado a tarefa não existe`; `com Telegram e estudio ligado ela entra`. Integração (Telegram falso): `pendente vira enviado`; `pergunta respondida antes de 3 min é descartada e não envia`; `sétimo aviso da hora vira agrupado e sai um resumo depois`; `429 reagenda pelo retry_after`; `401 marca falhou e não tenta mais`; `enviando parado há 3 min vira incerto e não reenvia`; `dois workers ao mesmo tempo não enviam o mesmo aviso`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add src/modules/estudio/avisos-service.ts src/worker/tarefas.ts src/worker/tarefas.spec.ts tests/integration/estudio-avisos.spec.ts && git commit -m "feat(estudio): envio dos avisos com limite e no máximo uma vez (E19)"`

### Task 13: gatilhos dos avisos

**Files:**
- Modify: `src/modules/estudio/turno-plano-mestre.ts` (aplicar do `criticar_plano`), `src/modules/estudio/turno-especialista.ts` (crítico da conversa), `src/modules/estudio/turno.ts` (`aplicarDaConversa` com `pergunta`), `src/modules/estudio/liberacao.ts` (liberação e filhas seguras), `tests/integration/estudio-avisos-gatilhos.spec.ts`

**O que muda:** cada ponto chama `enfileirarAviso` na transação que já existe, depois das travas dela:
crítico aplicado (com o placar de `placar(...)`), mensagem do parceiro com `pergunta`, cada filha que
`liberarDemandasDosPlanos` libera, e cada `filhasSegurasEsperandoODono` nova (no mesmo ciclo da liberação, chave
com `desde`). Turno que falha ou é descartado não avisa.

- [ ] **Step 1: testes que falham:** `crítico do plano mestre aplicado enfileira um aviso com o placar`; `crítico da conversa enfileira um aviso`; `turno do crítico com saída inválida não avisa`; `pergunta do parceiro enfileira com atraso de 3 min`; `mensagem sem pergunta não avisa`; `filha liberada avisa uma vez mesmo com dois ciclos`; `filha segura avisa uma vez por espera`; `reaplicar o mesmo turno (idempotência) não duplica`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add src/modules/estudio/turno-plano-mestre.ts src/modules/estudio/turno-especialista.ts src/modules/estudio/turno.ts src/modules/estudio/liberacao.ts tests/integration/estudio-avisos-gatilhos.spec.ts && git commit -m "feat(estudio): crítico, pergunta, liberação e espera viram avisos (E19)"`

### Task 14: pergunta do Estúdio no Decidir

**Files:**
- Modify: `src/modules/decidir/model.ts` (+ spec: `TipoDeItem` ganha `estudio_pergunta`, `ORDEM_DOS_ITENS` logo depois de `planejamento`, `PERGUNTAS`, `RESPOSTAS_DO_FLOW` vazio, `chaveDaPerguntaDoEstudio(mensagemId)`), `src/modules/decidir/cartao.ts` (+ spec: `ACOES_POR_TIPO.estudio_pergunta = []`), `src/modules/decidir/queries.ts`, `src/app/(app)/decidir/_componentes/cabecalho-do-item.tsx` (+ test), `tests/integration/decidir-estudio.spec.ts`

**O que muda — desenho antes** (o cartão do Decidir para a pergunta do Estúdio não está no protótipo): item com o
título da ideia, a pergunta do parceiro (no Flow ela pode aparecer; só o Telegram não a leva) e o botão "Abrir no
Estúdio"; pular/amanhã/guardar como os outros. Entra quando a pergunta tem mais de 3 min sem resposta; sai quando o
dono responde. `podeVerIdeia` na leitura.

- [ ] **Step 0:** desenho do cartão (lote do Step 0 da Task 15).
- [ ] **Step 1: testes que falham:** `pergunta com 4 min aparece na pilha depois do planejamento`; `com 2 min não aparece`; `respondida sai da pilha`; `leitor sem podeVerIdeia não vê`; `cartão mostra Abrir no Estúdio e nenhuma resposta rápida`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** conferir no navegador (1280×800 e 390×844).
- [ ] **Step 6:** `git add src/modules/decidir/model.ts src/modules/decidir/model.spec.ts src/modules/decidir/cartao.ts src/modules/decidir/cartao.spec.ts src/modules/decidir/queries.ts "src/app/(app)/decidir/_componentes/cabecalho-do-item.tsx" "src/app/(app)/decidir/_componentes/cabecalho-do-item.test.tsx" tests/integration/decidir-estudio.spec.ts && git commit -m "feat(decidir): pergunta do Estúdio vira cartão (E19)"`

### Task 15: tela "Avisos no Telegram" e instalação

**Files:**
- Create: `src/app/(app)/configuracoes/avisos/page.tsx`, `src/app/(app)/configuracoes/avisos/actions.ts`, `src/app/(app)/configuracoes/avisos/avisos-do-telegram.tsx` (+ `.test.tsx`)
- Modify: `src/app/(app)/configuracoes/page.tsx` (link), `src/modules/estudio/avisos-service.ts` (`enviarAvisoDeTeste`, `situacaoDosAvisos`), `docker-compose.yml` (serviço `worker`: `TELEGRAM_BOT_TOKEN: ${TELEGRAM_BOT_TOKEN:-}`, `TELEGRAM_CHAT_ID: ${TELEGRAM_CHAT_ID:-}`, `FLOW_URL_PUBLICA: ${FLOW_URL_PUBLICA:-}`; `web` só `FLOW_URL_PUBLICA`), `.env.example` (as três comentadas, com `placeholder`), `docs/infra/oficina.md` (seção "Avisos do Estúdio no Telegram (D84)")

**O que muda — desenho antes** (tela nova): situação ("Ligado", "Avisos desligados: falta configurar" ou "O
Telegram recusou em 02/12 14:10"), uma chave por tipo (`ROTULO_DO_AVISO`), "Enviar aviso de teste" (enfileira
`teste:<agora>`, só com Telegram configurado) e a lista dos últimos 20 avisos (tipo, estado, quando; sem o texto
quando `silenciado`). Só `configuracoes.gerenciar` muda; `desenvolvimento.ler` vê.

**Passo do dono em `docs/infra/oficina.md`** (o orquestrador não faz, porque envolve a conta do Telegram do dono e
o token): criar o bot no @BotFather; mandar uma mensagem ao bot (ou pô-lo no grupo); descobrir o `chat_id`; pôr
`TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` em `~devops/flow/.env` (600) e, se quiser, o mesmo bot no Kuma e no
Beszel; copiar o `docker-compose.yml` novo para `~devops/flow` (o timer não copia o compose) e recriar o `worker`;
"Enviar aviso de teste" na tela. Conferir sem mostrar o token: `grep -c '^TELEGRAM_BOT_TOKEN=' ~devops/flow/.env`.

- [ ] **Step 0:** desenho da tela "Avisos no Telegram" e do cartão da Task 14 mostrados ao dono numa vez.
- [ ] **Step 1: testes que falham:** `sem configuração mostra "Avisos desligados: falta configurar" e o teste desligado`; `desligar um tipo chama a action e mostra desligado`; `leitor sem configuracoes.gerenciar vê sem as chaves`; `aviso silenciado aparece sem o texto`; integração `enviarAvisoDeTeste sem Telegram recusa`; `situação mostra a última recusa`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** conferir no navegador (1280×800 e 390×844) com o Telegram falso; depois de o dono configurar, um aviso de teste real.
- [ ] **Step 6:** `git add "src/app/(app)/configuracoes/avisos/page.tsx" "src/app/(app)/configuracoes/avisos/actions.ts" "src/app/(app)/configuracoes/avisos/avisos-do-telegram.tsx" "src/app/(app)/configuracoes/avisos/avisos-do-telegram.test.tsx" "src/app/(app)/configuracoes/page.tsx" src/modules/estudio/avisos-service.ts docker-compose.yml .env.example docs/infra/oficina.md && git commit -m "feat(estudio): tela dos avisos no Telegram e instalação (E19)"`
- [ ] **Step 7:** revisão independente (focos 1 e 2); PR `feat(estudio): avisos pelo Telegram e pergunta no Decidir (E19)`; merge com testes verdes.

---

## E20 (PR `feat(estudio): comparação visual entre a tela aprovada e a implementada (E20)`)

> Depende de: E10 (telas aprovadas na demanda) e teste no navegador (M5b), em `main`.

### Task 16: a rota do teste aponta a tela aprovada

**Files:**
- Modify: `src/modules/fabrica-operacao/plano.ts` (+ spec), `src/modules/fabrica-operacao/planejamento.ts` (contexto do `validarPlano` com as telas da demanda), `fabrica/worker/prompts/planejar.md`, `src/modules/estudio/telas-da-demanda.ts`

**Interfaces — Produces:**
```ts
export const rotaDeQaSchema = z.object({
  rota: /* igual */, conferir: /* igual */,
  /** Tela do Canvas (TelaDoCanvas.id) que esta rota implementa; só entre as telas aprovadas da demanda. */
  tela: z.uuid().optional(),
})
// validarPlano(ctx.telasDaDemanda: { telaId: string; nome: string }[]):
//   'A rota /agenda aponta uma tela que não está entre as aprovadas da demanda.' (problema)
// avisosDoPlano: 'A tela "Confirmar horário" não tem rota no teste no navegador.' (aviso, não reprova)
```
Prompt `planejar.md`: "Quando a demanda tem telas aprovadas, ligue cada rota do `qa` à tela que ela implementa
(`tela`, o id da lista de telas aprovadas)."

- [ ] **Step 1: testes que falham:** `qa com tela aprovada passa`; `qa com tela de fora reprova com a mensagem`; `tela aprovada sem rota só avisa`; `plano sem telas aprovadas ignora tela`; `telasDaDemanda devolve telaId e nome`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração `fabrica-operacao-planejamento`.
- [ ] **Step 5:** `git add src/modules/fabrica-operacao/plano.ts src/modules/fabrica-operacao/plano.spec.ts src/modules/fabrica-operacao/planejamento.ts src/modules/estudio/telas-da-demanda.ts fabrica/worker/prompts/planejar.md && git commit -m "feat(fabrica): rota do teste no navegador ligada à tela aprovada (E20)"`

### Task 17: dados da comparação e telas aprovadas na tarefa de teste

**Files:**
- Modify: `prisma/schema.prisma`, `src/modules/fabrica-operacao/planejamento.ts` (tarefa `testar`), `src/modules/fabrica-operacao/contrato-do-planejamento.ts` (+ spec), `src/worker/tarefas.ts` (`limpar-arquivos-de-demandas` inclui `COMPARACAO`)
- Create: `prisma/migrations/20261205020000_estudio_comparacao_visual/migration.sql`, `tests/integration/estudio-comparacao-visual.spec.ts`

**Prisma:**
```prisma
enum TipoDeArquivoDaDemanda { ANEXO DESENHO CAPTURA COMPARACAO }

model ComparacaoVisual {
  id                 String   @id @default(uuid())
  demandaId          String
  turnoId            String
  telaId             String
  versaoId           String
  rota               String
  dispositivo        String   // desktop (celular reservado; CHECK)
  /// pronta | falhou (CHECK)
  estado             String
  percentual         Float?
  regioes            Json     @default("[]")   // [{ x, y, largura, altura }] até 20
  alturaAprovada     Int?
  alturaImplementada Int?
  motivo             String?
  aprovadaId         String?  // ArquivoDaDemanda (COMPARACAO)
  implementadaId     String?  // ArquivoDaDemanda (CAPTURA)
  diferencaId        String?  // ArquivoDaDemanda (COMPARACAO)
  criadaEm           DateTime @default(now())
  demanda            Demanda  @relation(fields: [demandaId], references: [id], onDelete: Cascade)
  @@index([demandaId, telaId, criadaEm])
}
```
Tarefa `testar` ganha `qa.aprovadas: [{ indice, telaId, versaoId, largura, html }]` — para cada rota com `tela`, a
versão **aprovada vigente** da tela lida na hora (`VersaoDaTela.estado = 'aprovada'`); HTML maior que 200 KB ou
mais de 6 telas → fica de fora com `motivo` (vira `falhou` "tela grande demais para comparar").

- [ ] **Step 1: testes que falham:** `tarefa testar leva a versão aprovada vigente de cada rota com tela`; `versão aprovada depois do plano é a que vai`; `HTML acima de 200 KB fica de fora com motivo`; `no máximo 6 telas`; `rota sem tela não leva nada`; `limpeza de 90 dias apaga os arquivos COMPARACAO e mantém a linha da comparação`.
- [ ] **Step 2:** → FAIL. **Step 3:** migração `--create-only --name estudio_comparacao_visual` (o `ALTER TYPE ... ADD VALUE` segue o padrão de enum já usado nas migrações do repositório), renomear; `pnpm db:generate`; implementar.
- [ ] **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add prisma/schema.prisma prisma/migrations/20261205020000_estudio_comparacao_visual src/modules/fabrica-operacao/planejamento.ts src/modules/fabrica-operacao/contrato-do-planejamento.ts src/modules/fabrica-operacao/contrato-do-planejamento.spec.ts src/worker/tarefas.ts tests/integration/estudio-comparacao-visual.spec.ts && git commit -m "feat(estudio): dados da comparação visual e telas aprovadas no teste (E20)"`

### Task 18: diferença de pixels, pura

**Files:**
- Create: `fabrica/worker/diferenca_visual.mjs`, `fabrica/worker/diferenca_visual.test.mjs`
- Modify: `vitest.config.ts` (projeto `unit` inclui `fabrica/worker/**/*.test.mjs`)

**Interfaces — Produces:**
```js
/** a, b: RGBA (Uint8ClampedArray) do mesmo tamanho. Sem DOM: roda no Node (teste) e no navegador (qa). */
export function compararPixels(a, b, largura, altura, { limiar = 0.1, bloco = 16, maxRegioes = 20 } = {})
// → { diferentes: number, total: number, percentual: number,   // 0–100, duas casas
//     regioes: { x, y, largura, altura }[],                    // blocos com diferença, unidos se vizinhos
//     mascara: Uint8ClampedArray }                             // RGBA: implementada esmaecida + vermelho
export function deltaYiq(r1, g1, b1, r2, g2, b2) // 0–1, mesma ideia do pixelmatch (escrito aqui, sem copiar código)
```

- [ ] **Step 1: testes que falham:** `imagens iguais dão 0% e nenhuma região`; `um quadrado de 10×10 diferente dá a região dele`; `diferença abaixo do limiar não conta`; `regiões vizinhas se unem e param em 20`; `tamanhos diferentes lançam erro`; `máscara pinta de vermelho só os pixels diferentes`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** `git add fabrica/worker/diferenca_visual.mjs fabrica/worker/diferenca_visual.test.mjs vitest.config.ts && git commit -m "feat(fabrica): diferença de pixels local para a comparação visual (E20)"`

### Task 19: o teste no navegador captura a aprovada e compara

**Files:**
- Modify: `fabrica/worker/qa_navegador.mjs`, `fabrica/worker/qa.py`, `fabrica/worker/flow.py` (`enviar_captura` ganha `papel`, `indice`), `fabrica/worker/testes_qa.py`

**O que muda:** para cada rota com aprovada, **só na tela `desktop`**, depois da captura da rota:
1. contexto próprio com `javaScriptEnabled: false`, `route('**/*', abort)` exceto `data:`; `setContent(html, { waitUntil: 'load' })`;
   `screenshot({ fullPage: true })` → `/qa/saida/desktop-<i>-aprovada.png`;
2. numa página `about:blank`, carregar as duas PNG em `<canvas>` (cortadas na menor altura, até 6000 px),
   `getImageData`, `compararPixels` (o módulo é injetado por `addScriptTag({ content })`) e salvar a máscara como
   PNG (`canvas.toDataURL`) → `/qa/saida/desktop-<i>-diferenca.png`;
3. `resultado.comparacoes.push({ indice, telaId, versaoId, percentual, regioes, alturaAprovada, alturaImplementada })`
   ou `{ indice, telaId, versaoId, erro }`.
`qa.py` manda as três imagens (`papel=implementada|aprovada|diferenca`) e devolve `saida.comparacoes`. Falha na
comparação **não** reprova o teste.

- [ ] **Step 1: testes que falham** (`testes_qa.py`, com `rodar` falso devolvendo o JSON do navegador): `comparação pronta manda as três imagens e o resultado`; `erro na comparação não reprova o teste`; `sem aprovadas nada muda`; `imagem acima do limite não é enviada e a comparação fica com motivo`; `a entrada do navegador leva o html só das aprovadas`. Conferência manual do `.mjs` com a imagem oficial do Playwright na oficina numa demanda fictícia.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + worker.
- [ ] **Step 5:** `git add fabrica/worker/qa_navegador.mjs fabrica/worker/qa.py fabrica/worker/flow.py fabrica/worker/testes_qa.py && git commit -m "feat(fabrica): teste no navegador captura a tela aprovada e marca a diferença (E20)"`

### Task 20: o Flow recebe a comparação

**Files:**
- Modify: `src/modules/fabrica-operacao/recepcao.ts` (`receberCapturaDoTeste` aceita `papel` e `indice`; resultado do `testar` com `comparacoes`), `src/app/api/fabrica/operacao/turnos/[id]/capturas/route.ts`, `src/modules/fabrica-operacao/contrato-do-planejamento.ts` (+ spec), `tests/integration/estudio-comparacao-visual.spec.ts`

**Interfaces:** `papel=implementada` grava como hoje (`CAPTURA`); `aprovada`/`diferenca` gravam `COMPARACAO` com
`nome: desktop-<indice>-<papel>.png`. `comparacoes` do resultado: zod estrito (`indice` ∈ rotas enviadas,
`telaId`/`versaoId` iguais aos que a tarefa mandou, `percentual` 0–100, até 20 regiões); cria uma
`ComparacaoVisual` por item, ligando os arquivos pelo `indice`; item que não bate com a tarefa é descartado e logado.

- [ ] **Step 1: testes que falham:** `captura aprovada e diferença viram COMPARACAO`; `resultado com comparação cria a linha ligada aos três arquivos`; `telaId diferente do que a tarefa mandou é descartado`; `comparação com erro vira falhou com o motivo`; `turno obsoleto recusa a captura (409)`; `teste aprovado continua aprovado com comparação falha`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add src/modules/fabrica-operacao/recepcao.ts "src/app/api/fabrica/operacao/turnos/[id]/capturas/route.ts" src/modules/fabrica-operacao/contrato-do-planejamento.ts src/modules/fabrica-operacao/contrato-do-planejamento.spec.ts tests/integration/estudio-comparacao-visual.spec.ts && git commit -m "feat(fabrica): o Flow guarda a comparação visual do teste (E20)"`

### Task 21: a comparação na demanda

**Files:**
- Create: `src/modules/estudio/comparacao-visual.ts` (+ `.spec.ts`: `resumoDaComparacao`), `src/app/(app)/demandas/_componentes/comparacao-visual.tsx` (+ `.test.tsx`)
- Modify: `src/modules/demandas/queries.ts` (última comparação por tela, com `podeVerIdeia` quando a demanda é de ideia), `src/app/(app)/demandas/[id]/page.tsx`, `src/app/(app)/demandas/_componentes/entrega-lado-a-lado.tsx`

**O que muda — desenho antes** (a comparação não está no protótipo; a "Entrega lado a lado" de hoje é a base): por
tela aprovada, "Aprovada · Implementada · Diferenças" (alternância no celular, lado a lado no computador), a linha
"3,2% diferente · 4 regiões · comparado até 6000 px", as regiões contornadas sobre a implementada, a versão
("Tela 2 · v3 aprovada") e o histórico das anteriores (invariante 4). Falha → "Sem comparação: <motivo>"
(invariante 9). Nada de selo verde/vermelho: é informação.

```ts
export function resumoDaComparacao(c: { estado: string; percentual: number | null; regioes: unknown[]; alturaAprovada: number | null; alturaImplementada: number | null; motivo: string | null }): string
// "3,2% diferente · 4 regiões" | "Sem diferença visível" (0 regiões) | "Sem comparação: tela grande demais para comparar"
// acrescenta " · alturas diferentes (900 × 1400 px)" quando diferem mais de 10%
```

- [ ] **Step 0:** desenho da comparação na demanda mostrado ao dono.
- [ ] **Step 1: testes que falham:** `resumoDaComparacao` (os quatro casos); componente: `mostra as três imagens e o resumo`; `falha mostra Sem comparação, nunca 0%`; `no celular alterna entre as três`; `histórico lista as comparações anteriores`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração `demandas-*`.
- [ ] **Step 5:** conferir no navegador (1280×800 e 390×844) com uma demanda fictícia comparada.
- [ ] **Step 6:** `git add src/modules/estudio/comparacao-visual.ts src/modules/estudio/comparacao-visual.spec.ts "src/app/(app)/demandas/_componentes/comparacao-visual.tsx" "src/app/(app)/demandas/_componentes/comparacao-visual.test.tsx" src/modules/demandas/queries.ts "src/app/(app)/demandas/[id]/page.tsx" "src/app/(app)/demandas/_componentes/entrega-lado-a-lado.tsx" && git commit -m "feat(demandas): comparação visual na entrega (E20)"`
- [ ] **Step 7:** revisão independente (foco 5); PR `feat(estudio): comparação visual entre a tela aprovada e a implementada (E20)`; merge com testes verdes.

---

## E21 (PR `feat(estudio): tempo e tokens por ideia, ferramenta e modelo (E21)`)

> Depende de: E4 (em `main`).

### Task 22: medir as ferramentas

**Files:**
- Modify: `src/modules/estudio/recepcao-do-worker.ts` (cada chamada grava `ms` medido em volta de `executarFerramenta`; grava `ferramentas.doCli` só com nomes conhecidos e contagem ≤ 50), `src/modules/estudio/turno.ts` (`lerFerramentasDoTurno` lê `ms` e `doCli`), `fabrica/worker/adaptador_claude.py` (`ferramentas_usadas(saida) -> dict[str, int]` lido do `stream-json`: `tool_use` com nome em `FERRAMENTAS_DA_WEB` ou `mcp__*`), `fabrica/worker/estudio.py` (resultado do turno leva `ferramentasDoCli`), `fabrica/worker/testes_adaptador_claude.py`, `fabrica/worker/testes_estudio.py`, `tests/integration/estudio-ferramentas.spec.ts`

- [ ] **Step 1: testes que falham:** `chamada da base de conhecimento grava ms`; `ferramentasDoCli com nome desconhecido é descartado`; `adaptador conta WebSearch e o navegador no stream`; `turno conversar grava tokens` (garante que o Estúdio já mede tokens; se não medir, corrigir aqui).
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração + worker.
- [ ] **Step 5:** `git add src/modules/estudio/recepcao-do-worker.ts src/modules/estudio/turno.ts fabrica/worker/adaptador_claude.py fabrica/worker/estudio.py fabrica/worker/testes_adaptador_claude.py fabrica/worker/testes_estudio.py tests/integration/estudio-ferramentas.spec.ts && git commit -m "feat(estudio): tempo de cada ferramenta e uso das ferramentas do CLI (E21)"`

### Task 23: métricas puras

**Files:**
- Create: `src/modules/estudio/metricas.ts`, `src/modules/estudio/metricas.spec.ts`

**Interfaces — Produces:**
```ts
export interface TurnoMedido {
  ideiaId: string | null; demandaId: string | null; finalidade: string
  executor: 'claude' | 'codex' | 'agy' | 'conteiner' | null; modelo: string | null
  tokens: number | null; iniciadoEm: Date; encerradoEm: Date
  ferramentas: { nome: string; ms: number | null }[]; doCli: Record<string, number>
}
export interface ExecucaoMedida { demandaId: string; executor: string | null; modelo: string | null; tokens: number | null; iniciadaEm: Date; encerradaEm: Date }
export interface MetricasDoEstudio {
  dias: 7 | 30
  porIdeia: { ideiaId: string; titulo: string; tempoMs: number; tokens: number | null; semMedida: number; planejamentoMs: number; execucaoMs: number }[] // top 10 por tokens
  porModelo: { modelo: string; turnos: number; tempoMs: number; tokens: number | null }[] // 'codex:gpt-6.2-sol'
  porFerramenta: { nome: string; chamadas: number; tempoMs: number | null; turnos: number; origem: 'flow' | 'cli' }[]
  porFinalidade: { finalidade: string; turnos: number; tempoMs: number; tokens: number | null }[]
}
export function montarMetricasDoEstudio(
  e: { turnos: TurnoMedido[]; execucoes: ExecucaoMedida[]; ideiaDaDemanda: Map<string, string>; titulos: Map<string, string> },
  dias: 7 | 30,
): MetricasDoEstudio
```
Regras: o turno de uma filha (`demandaId` com ideia) conta para a ideia **e** para a finalidade dele, uma vez;
execução conta só para a ideia (tempo de execução) e o modelo; `tokens` nulo soma em `semMedida`, nunca como zero.

- [ ] **Step 1: testes que falham:** `soma tempo e tokens da conversa e das filhas na ideia`; `turno da filha não conta duas vezes`; `tokens nulos ficam em semMedida`; `modelo vem como executor:modelo`; `ferramenta do Flow soma ms; a do CLI tem tempo nulo`; `top 10 por tokens`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** `git add src/modules/estudio/metricas.ts src/modules/estudio/metricas.spec.ts && git commit -m "feat(estudio): métricas por ideia, modelo e ferramenta (E21)"`

### Task 24: leitura das métricas

**Files:**
- Create: `src/modules/estudio/metricas-queries.ts`, `tests/integration/estudio-metricas.spec.ts`

```ts
export async function obterMetricasDoEstudio(s: Sujeito, dias: 7 | 30, agora: Date): Promise<MetricasDoEstudio>
// exigirPermissao('desenvolvimento.ler'); leitor sem escopo global: só ideias com podeVerIdeia;
// executor de cada turno/execução pela ContaDeExecucao da `conta` (sem conta: o executor gravado, ou null)
export async function metricasDaIdeia(s: Sujeito, ideiaId: string): Promise<{ tempoMs: number; tokens: number | null; semMedida: number } | null>
```

- [ ] **Step 1: testes que falham:** `leitor sem acesso à ideia não a vê nas métricas nem no total`; `ideia sem acesso → metricasDaIdeia null`; `execução Codex aparece como codex:<modelo>`; `janela de 7 dias exclui o que encerrou antes`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar (sem índice novo se o `EXPLAIN ANALYZE` com 30 dias de dados fictícios ficar abaixo de 200 ms; senão, migração `20261205030000_estudio_metricas` com o índice). **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add src/modules/estudio/metricas-queries.ts tests/integration/estudio-metricas.spec.ts && git commit -m "feat(estudio): leitura das métricas com o escopo do leitor (E21)"`

### Task 25: seção Estúdio no Desempenho e custo da ideia

**Files:**
- Create: `src/app/(app)/fabrica/desempenho/secao-do-estudio.tsx` (+ `.test.tsx`)
- Modify: `src/app/(app)/fabrica/desempenho/page.tsx`, `src/app/(app)/estudio/[ideiaId]/_componentes/painel.tsx` (+ test), `src/modules/estudio/queries.ts` (`obterConversa` leva `custo`)

**O que muda — desenho antes** (o painel de Desempenho aprovado em 29/11 não tem o Estúdio; o painel da ideia não
tem custo): no `/fabrica/desempenho`, com `moduloAtivo('estudio')`, a seção "Estúdio" com três tabelas (Ideias,
Modelos, Ferramentas) na mesma janela 7/30 dias e a nota "Tokens são por turno; ferramenta mostra chamadas e
tempo."; no painel da ideia, a linha "Gasto até agora: 1,2 M tokens · 48 min" (`formatarTokens` de `cotas.ts`),
"sem medida" quando falta.

- [ ] **Step 0:** desenho da seção e da linha mostrado ao dono.
- [ ] **Step 1: testes que falham:** `seção aparece só com o módulo estudio`; `tabelas usam a mesma janela`; `ferramenta do CLI mostra tempo "—"`; `linha de custo no painel com sem medida`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão.
- [ ] **Step 5:** conferir no navegador (1280×800 e 390×844: tabelas rolam dentro da caixa).
- [ ] **Step 6:** `git add "src/app/(app)/fabrica/desempenho/secao-do-estudio.tsx" "src/app/(app)/fabrica/desempenho/secao-do-estudio.test.tsx" "src/app/(app)/fabrica/desempenho/page.tsx" "src/app/(app)/estudio/[ideiaId]/_componentes/painel.tsx" "src/app/(app)/estudio/[ideiaId]/_componentes/painel.test.tsx" src/modules/estudio/queries.ts && git commit -m "feat(estudio): métricas no Desempenho e custo da ideia (E21)"`
- [ ] **Step 7:** revisão independente (foco 8); PR `feat(estudio): tempo e tokens por ideia, ferramenta e modelo (E21)`; merge com testes verdes.

---

## E22 (PR `feat(estudio): Codex e Antigravity como parceiro, especialista e crítico (E22)`)

> Depende de: P3a–P3e (contas e adaptadores, em `main`). Contas `fabrica-codex` e `fabrica-agy` ligadas no
> worker `oficina-1`. Nenhum login novo.

### Task 26: escolhas de qualquer executor no Flow

**Files:**
- Modify: `src/modules/estudio/model.ts` (+ spec), `src/modules/estudio/especialistas.ts` (+ spec), `src/modules/estudio/service.ts` (`configurarIdeia` valida com as contas ligadas), `src/app/(app)/estudio/nova/_componentes/como-trabalhar.tsx` (+ test), `src/app/(app)/estudio/nova/page.tsx`, a folha do especialista (E12/E15b) se já em `main`

**Interfaces — Produces:**
```ts
// model.ts: o seam vira a regra do P3
export function lerParceiro(valor: string, contas: readonly ContaLigada[]): Escolha | null // = lerModeloEscolhido
export function parceirosDaTela(contas: readonly ContaLigada[]): { valor: string; rotulo: string; ajuda: string; ligado: boolean }[]
// grupos de opcoesDeModelo(contas); executor sem conta ligada aparece desligado com AJUDA_DO_PARCEIRO_DESLIGADO;
// saem de OPCOES_DE_PARCEIRO os valores 'codex:gpt' e 'antigravity:gemini' (inválidos para MODELO_ESCOLHIDO)
// especialistas.ts
export function lerModeloDoEspecialista(valor: string, contas: readonly ContaLigada[]): Escolha | null // sem o filtro claude:
export function modeloDoCritico(parceiro: string): string
// claude:opus → claude:sonnet; claude:sonnet → claude:opus; codex:* ou agy:* → claude:sonnet (outro executor)
export function rotuloDaFala(e: { papel: Papel; modelo: string | null; contaTrocada: boolean }): string
// modelo curto sem ':' continua Claude; 'codex:gpt-6.2-sol' → 'Codex GPT-6.2 Sol'
```
Ideias já gravadas com `claude:opus|sonnet` continuam válidas (mesmo formato).

- [ ] **Step 1: testes que falham:** `lerParceiro aceita codex:gpt-6.2-sol com a conta ligada`; `lerParceiro recusa agy sem conta ligada`; `parceirosDaTela não tem mais codex:gpt nem antigravity:gemini`; `crítico de parceiro Codex é Claude Sonnet`; `especialista agy:gemini-4-neon-high aceito com a conta ligada`; `rotuloDaFala do Codex`; `configurarIdeia recusa parceiro de conta desligada`; componente `Como vamos trabalhar mostra Codex e Antigravity ligados quando as contas estão ligadas` (tela 2, já aprovada no protótipo).
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração `estudio-configuracao`.
- [ ] **Step 5:** conferir no navegador (tela 2, 1280×800 e 390×844).
- [ ] **Step 6:** `git add src/modules/estudio/model.ts src/modules/estudio/model.spec.ts src/modules/estudio/especialistas.ts src/modules/estudio/especialistas.spec.ts src/modules/estudio/service.ts "src/app/(app)/estudio/nova/_componentes/como-trabalhar.tsx" "src/app/(app)/estudio/nova/_componentes/como-trabalhar.test.tsx" "src/app/(app)/estudio/nova/page.tsx" && git commit -m "feat(estudio): parceiro, especialista e crítico de qualquer conta ligada (E22)"`

### Task 27: turnos do Estúdio sem troca de executor

**Files:**
- Modify: `src/modules/estudio/turno.ts` (`pegarTurnoDaConversa`), `src/modules/estudio/turno-especialista.ts`, `src/modules/estudio/turno-plano-mestre.ts`, `src/modules/fabrica-operacao/roteamento.ts` (+ spec: `decidirNoEstudio`), `tests/integration/estudio-executores.spec.ts`

**Interfaces — Produces:**
```ts
/** Conta para um turno do Estúdio: só contas do mesmo executor e modelo (troca de conta registrada); nunca outro executor. */
export function decidirNoEstudio(
  escolha: Escolha, contas: readonly ContaLigada[], declaradas: ReadonlySet<string>, semCotaAte: ReadonlyMap<string, Date>, agora: Date,
): { conta: string; trocou: { de: string; motivo: 'sem_cota' | 'desligada' } | null } | { espera: Date | null }
```
A tarefa mandada ao worker leva `executor` e `conta`; `contaPrevista` gravada quando troca; sem conta → `avisarCota`
("A conta do Codex volta às 19h; o turno espera.") e nada roda. Web liberada com parceiro não-Claude: o turno roda
sem web e a conversa recebe uma vez "Pesquisa e navegador só funcionam com o Claude por enquanto."; no lugar dos
chips, o texto "Pesquisa só com Claude" (o mesmo espaço do "Pesquisa liberada" do E17).

- [ ] **Step 1: testes que falham:** `decidirNoEstudio troca de conta só dentro do executor e registra`; `sem conta do Codex espera e avisa, sem Claude`; `parceiro agy pega conta fabrica-agy`; `crítico do plano de parceiro Codex roda em Claude Sonnet`; `especialista Codex sem cota espera, o parceiro segue`; `web liberada com parceiro Codex avisa uma vez e roda sem web`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração.
- [ ] **Step 5:** `git add src/modules/estudio/turno.ts src/modules/estudio/turno-especialista.ts src/modules/estudio/turno-plano-mestre.ts src/modules/fabrica-operacao/roteamento.ts src/modules/fabrica-operacao/roteamento.spec.ts tests/integration/estudio-executores.spec.ts && git commit -m "feat(estudio): turnos do Estúdio sem troca de executor (E22)"`

### Task 28: o worker roda o Estúdio em Codex e Antigravity

**Files:**
- Modify: `fabrica/worker/worker.py` (a recusa de executor fora de `executar` passa a liberar só as finalidades do Estúdio: `conversar`, `especialista`, `consolidar`, `criticar_plano`, `desenhar`; `planejar`, `criticar` e `revisar` continuam só Claude), `fabrica/worker/estudio.py` (usa `executores.ADAPTADORES[conta.executor]`; `opcoes_do_agente` por executor), `fabrica/worker/adaptador_codex.py` (`montar_comando(..., rede: bool = True)`: `False` tira `network_access`), `fabrica/worker/codex_falso.py`, `fabrica/worker/agy_falso.py`, `fabrica/worker/testes_estudio.py`, `fabrica/worker/testes_worker.py`, `fabrica/worker/testes_adaptador_codex.py`

**Isolamento por executor (foco 4):**

| Finalidade | Claude (hoje) | Codex | Antigravity |
|---|---|---|---|
| `conversar`, `especialista`, `consolidar`, `criticar_plano` | `leitura`, `isolar`, sem shell, web só liberada | `--sandbox read-only` (sem rede), sem `--search` | `--mode plan` |
| `desenhar` | escrita só na pasta, sem shell | `--sandbox workspace-write`, **sem rede** | `--mode accept-edits` com a lista de negação do auxiliar |
| continuação com ferramenta | `--resume` | pacote de novo + resultados anteriores (sem sessão) | `--conversation` |

O `cwd` de todos é a pasta descartável do turno (sem `.env`, sem token; a cópia só leitura do projeto entra só pelo
pedido de ferramenta, como hoje).

- [ ] **Step 1: testes que falham:** `worker aceita codex no conversar e recusa no planejar`; `conversar com Codex monta read-only sem rede`; `desenhar com Codex monta workspace-write sem network_access`; `conversar com agy monta --mode plan`; `continuação no Codex reenvia o pacote com os resultados`; `continuação no agy usa --conversation`; `cota do Codex na saída vira limite_de_uso com o retorno`; `tokens do Codex e do agy voltam no resultado do turno`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + worker.
- [ ] **Step 5:** `git add fabrica/worker/worker.py fabrica/worker/estudio.py fabrica/worker/adaptador_codex.py fabrica/worker/codex_falso.py fabrica/worker/agy_falso.py fabrica/worker/testes_estudio.py fabrica/worker/testes_worker.py fabrica/worker/testes_adaptador_codex.py && git commit -m "feat(fabrica): worker roda o Estúdio no Codex e no Antigravity (E22)"`

### Task 29: resposta estruturada nos três executores

**Files:**
- Modify: `fabrica/worker/estudio.py` (`extrair_resposta` lê o texto final de cada adaptador: Claude `result`, Codex `agent_message`, agy `response`), `fabrica/worker/prompts/{parceiro,especialista,consolidar,criticar-plano-mestre,desenhar}.md` (uma linha: "Responda só com o JSON pedido, sem cercas de código"), `fabrica/worker/testes_estudio.py`, `tests/integration/estudio-executores.spec.ts`

- [ ] **Step 1: testes que falham:** `JSON do Codex dentro de cerca de código é aceito`; `texto sem JSON conta falha (saída inválida) e não muda o painel`; `três falhas seguidas no Codex param a vez com o aviso de sempre`; integração com worker falso: `ideia com parceiro Codex conversa, pede a base de conhecimento e grava a mensagem com "Codex GPT-6.2 Sol"`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementar. **Step 4:** → PASS; portão + integração + worker.
- [ ] **Step 5:** conferir na oficina com as contas reais (dados fictícios): uma conversa curta com Codex e outra com Antigravity; o chip mostra o executor real e o Desempenho (E21) mostra os tokens deles.
- [ ] **Step 6:** `git add fabrica/worker/estudio.py fabrica/worker/prompts/parceiro.md fabrica/worker/prompts/especialista.md fabrica/worker/prompts/consolidar.md fabrica/worker/prompts/criticar-plano-mestre.md fabrica/worker/prompts/desenhar.md fabrica/worker/testes_estudio.py tests/integration/estudio-executores.spec.ts && git commit -m "feat(estudio): resposta estruturada no Codex e no Antigravity (E22)"`
- [ ] **Step 7:** revisão independente (focos 3 e 4); PR `feat(estudio): Codex e Antigravity como parceiro, especialista e crítico (E22)`; merge com testes verdes.

---

## Task 30: aceite da fase P3 (orquestrador, depois do E22)

- [ ] Cenário de integração `tests/integration/estudio-p3-cenario.spec.ts` (worker e Telegram falsos): ideia com parceiro Codex → pergunta "preciso de você" → aviso enfileirado e enviado depois de 3 min, cartão no Decidir → dono responde → plano mestre → crítico em Claude Sonnet termina → aviso → aprovar → filha 1 liberada → aviso → teste no navegador com a tela aprovada → comparação pronta → métricas da ideia com Codex e Claude.
- [ ] e2e `e2e/estudio-celular.spec.ts` verde no projeto `mobile`.
- [ ] Conferência no navegador (1280×800 e 390×844) das telas mexidas e homologação do dono contra o aceite do P3 (seção 8 do plano aprovado): gravar áudio, aprovar tela e plano pelo celular; aviso do crítico e da pergunta no Telegram de verdade; comparação visual numa demanda real; custo por ideia; Codex ou Antigravity como parceiro.
- [ ] Registrar em `docs/decisoes-aprovadas.md`, por PR, só se o dono mudar algum padrão das perguntas abaixo.

**Ordem sugerida:** E19 (maior valor, não depende das telas da P2) → E18 (as partes das telas 6–8 depois do
E13b/E15b/E14b) → E21 → E22 (usa as métricas para conferir os tokens) → E20 (precisa de uma demanda real com tela
aprovada e teste no navegador). Os `Step 0` com "desenho antes" de E18 (Tasks 4–7), E19 (Tasks 14–15), E20 (Task 21)
e E21 (Task 25) vão ao dono num lote só, antes do primeiro código com tela.

---

## Perguntas abertas (paro aqui; não escolho em silêncio)

Cada uma tem um **padrão**, que o plano segue se o dono disser só "segue"; mudar qualquer uma muda as tasks citadas.

1. **Bot do Telegram.** O bot das VPS ainda não existe (Kuma sem notificação, Beszel sem Telegram). *Padrão:* você
   cria um bot só (BotFather), usa a mesma conversa para VPS e Estúdio, e põe token e `chat_id` no `.env` da
   oficina; o código fica pronto e desligado até lá. Alternativa: um bot separado para o Estúdio (muda só o `.env`).
   Task 15.
2. **Limite de avisos.** *Padrão:* 6 por hora, 20 por dia, excesso vira um resumo. Task 9.
3. **Horário de silêncio.** *Padrão:* nenhum no P3 (você silencia por tipo). Alternativa: 22h–7h guardando para
   um resumo às 7h, exceto "preciso de você" (desenho novo na tela de avisos). Tasks 9, 12, 15.
4. **Atraso da pergunta.** *Padrão:* 3 min (se você responder antes, nada chega). Alternativa: imediato. Tasks 9, 14.
5. **Comparação no celular.** *Padrão:* só no computador (1280), porque as telas do Canvas são desenhadas em 1440 e
   a do celular sairia toda vermelha. Alternativa: comparar também em 390 quando a tela do Canvas for de celular
   (`largura ≤ 430`). Tasks 17, 19.
6. **A comparação segura a demanda?** *Padrão:* não; é informação para você conferir (D77). Alternativa: acima de
   X% vira item no Decidir (desenho novo). Tasks 20, 21.
7. **Ferramentas sem tokens.** *Padrão:* tokens só por turno; ferramenta mostra chamadas e tempo. Alternativa:
   ratear os tokens do turno entre as ferramentas usadas (estimativa, marcada como tal). Task 23.
8. **Pesquisa na web com Codex e Antigravity.** *Padrão:* só com Claude no P3 (o isolamento da web foi provado só
   no Claude). Alternativa: ligar `--search` do Codex depois de uma prova na oficina. Tasks 27, 28.
9. **Consolidar e desenhar com Codex/Antigravity.** *Padrão:* seguem o parceiro da ideia. Alternativa: sempre Claude
   (o parceiro só conversa). Tasks 27, 28.
10. **Rascunho no servidor.** *Padrão:* sim, por usuário e ideia, até 20 mil caracteres (fica no banco do Flow, não
    no repositório). Alternativa: só a aba e a tela, sem o texto. Tasks 2, 4.
11. **Elementos fora do protótipo (D74).** Linha "Você parou…" e selo de rascunho (Task 4), folha em tamanho real
    (Task 5), barra fixa de aprovar (Task 6), aviso de gravação interrompida (Task 7), cartão do Decidir (Task 14),
    tela "Avisos no Telegram" (Task 15), comparação na demanda (Task 21), seção Estúdio no Desempenho e custo da
    ideia (Task 25). *Padrão:* desenho mostrado ao dono num lote só, antes do primeiro código com tela.
