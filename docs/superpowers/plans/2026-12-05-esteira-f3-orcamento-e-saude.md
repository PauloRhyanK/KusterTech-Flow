# Esteira F3 — Orçamento por etapa, Saúde da Fábrica e Decidir só com negócio — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Uma etapa tem um teto de execuções e horas. Ao estourar, a Fábrica refaz ou divide a etapa sozinha,
uma vez. Se estourar de novo, o dono recebe uma pergunta de negócio: dividir, adiar ou descartar. Falhas
de máquina e de configuração saem do Decidir e vão para a seção Saúde da aba Operação.

**Architecture:**
- **Orçamento:** regra pura em `etapas.ts`. Um passo novo do ciclo do worker do Flow
  (`aplicarOrcamentos`, junto do avaliador) bloqueia a etapa que estourou, com um motivo de prefixo
  conhecido.
- **Replanejar:** o planejamento ganha o motivo de turno `orcamento`, que usa o mesmo caminho da "mudança
  no meio do caminho". O pacote leva o histórico da etapa. A versão nova segue a política de hoje.
  `materializar` cancela a etapa estourada, e o F2a fecha o PR dela. As etapas novas nascem com
  `replanejadaPorOrcamento`.
- **Decidir:** uma categoria nova de trava, `parte_que_nao_sai`, com três ações:
  - Dividir mais (mensagem ao planejador);
  - Adiar (deixar para amanhã);
  - Descartar (cancela a etapa).
  
  As categorias `ambiente` e `configuracao` saem do Decidir.
- **Painel:** a seção Saúde, como no desenho aprovado.

**Spec:** `docs/superpowers/specs/2026-12-05-esteira-da-fabrica-design.md` (4.11, 4.12).

**Desenho aprovado (05/12):** `docs/superpowers/specs/2026-12-05-esteira-f3-desenho.html`. A linha "Merge
por fora da fila" do desenho fica para a F2b, que traz o selo.

## Global Constraints

- **Orçamento padrão:** `{ execucoes: 8, horas: 6 }`, opcional por repositório em `.fabrica/config.json`
  `orcamento`.
  - Os valores do config valem quando são inteiros: execuções de 2 a 50, horas de 1 a 48.
  - O Flow lê o config pelo catálogo do repositório, no mesmo lugar onde já lê `qa`. Se não houver leitor
    pronto, vale o padrão (registre uma Ruling).
- **Conta como execução:**
  - finalidades `executar` e `verificar`, já encerradas;
  - fora as de resultado `limite_de_uso`, `cancelada`, `incerto` e as de falha de ambiente
    (`ehFalhaDeAmbiente`).
  
  As horas somam `encerradaEm - iniciadaEm` dessas mesmas execuções.
- **Motivos, com prefixo exato:**
  - primeiro estouro: `orçamento estourado: {n} execuções em {h} h; a Fábrica vai refazer o plano desta parte`;
  - segundo estouro: `parte que não sai: {n} execuções em {h} h depois de refazer o plano`.
  
  O `{h}` tem uma casa decimal.
- `LIMITES_PADRAO` passa a `{ maxCorrecoes: 50, maxFalhasTecnicas: 50 }`. Eles viram contadores, e o
  orçamento é o teto real.
  - Continuam bloqueando na hora: `humano` (arquivo protegido), `erro_de_configuracao`, desenho recusado 3
    vezes, `MAX_GERACOES`, `MAX_FALHAS_DE_AMBIENTE` e `MAX_FALHAS_DE_GATE`.
  - Essas duas últimas são de máquina e vão para a Saúde.
- **Textos do cartão** (desenho aprovado):
  - pergunta: "Esta parte não sai. Como seguimos?";
  - recomendação: "Recomendo: dividir em partes menores.";
  - botões: "Dividir mais", "Adiar", "Descartar".
- **Mensagem automática do "Dividir mais":** `Divida a parte "{chave}" em partes menores, cada uma com o seu PR.`,
  mais o texto do dono quando houver.
- **Saúde — esperando a máquina há mais de 1 h:**
  - etapa `pendente` com `falhasDeAmbiente > 0`;
  - o tempo conta desde a primeira falha de ambiente seguida. Use o `atualizadaEm` da etapa, se não houver
    campo melhor (Ruling).

## Review Focus

1. **Etapa que estoura enquanto está `aguardando_gates` com o PR na fila.** Ela sai da fila e o PR é fechado
   quando a versão nova a cancela. Teste na Task 3.
2. **Replanejamento que a política não aprova sozinha.** A versão vai ao dono como `planejamento` e a etapa
   velha fica bloqueada até a aprovação. Teste na Task 3.
3. **"Descartar" numa demanda cuja única etapa era essa.** A demanda é encerrada como descartada, não fica
   parada. Teste na Task 4.
4. **Trava de categoria `codigo` que não é de orçamento** (por exemplo `humano`, arquivo protegido). Ela
   continua no Decidir. Teste na Task 5.
5. **Etapa de desenho.** O orçamento não vale para ela (o dono é quem aprova). Teste na Task 1.

---

### Task 1: Regra pura do orçamento

**Files:** `src/modules/fabrica-operacao/etapas.ts`, `etapas.spec.ts`

**Interfaces:**
- Produces:
  - `ORCAMENTO_PADRAO = { execucoes: 8, horas: 6 }`;
  - `type Orcamento`;
  - `orcamentoDaConfig(texto: string | null): Orcamento`;
  - `medirExecucoes(execs: {finalidade: string; iniciadaEm: Date; encerradaEm: Date | null; resultado: unknown}[]): { execucoes: number; horas: number }`;
  - `decidirOrcamento(e: { tipo: TipoDaEtapa; estado: EstadoDaEtapa; replanejadaPorOrcamento: boolean; motivo: string | null }, medida, orcamento): null | { estado: 'bloqueada'; motivo: string }`:
    - `null` para desenho, leitura, estados terminais e etapas já bloqueadas por orçamento ou por "parte
      que não sai";
    - caso contrário, o motivo do 1º ou do 2º estouro.
  - `MOTIVO_ORCAMENTO = 'orçamento estourado:'` e `MOTIVO_PARTE_QUE_NAO_SAI = 'parte que não sai:'`;
  - `LIMITES_PADRAO` com 50/50.
- [ ] **Testes:**
  - medir: ignora revisão, limite de uso e ambiente; soma as horas;
  - estoura por execução e por hora;
  - devolve o 1º e o 2º motivo;
  - ignora desenho e leitura;
  - ignora quem já está bloqueado por orçamento;
  - config válida, inválida e fora da faixa;
  - os testes que dependiam do teto 2/3 passam a passar `limites` explícitos (só ajuste de teste).
- [ ] RED → implementar → GREEN → commit `feat(fabrica): orçamento por etapa (regra)`.

### Task 2: Coluna e passo do ciclo

**Files:**
- migration `prisma/migrations/20261212000000_orcamento_da_etapa` (`EtapaOperacional.replanejadaPorOrcamento BOOLEAN NOT NULL DEFAULT false`);
- `schema.prisma`;
- `src/modules/fabrica-operacao/orcamento-service.ts` (novo);
- `src/worker/tarefas.ts` (chamar no mesmo tique do avaliador);
- `tests/integration/fabrica-operacao-orcamento.spec.ts`.

**Interfaces:**
- Produces: `aplicarOrcamentos(agora: Date): Promise<number>`, que devolve quantas etapas bloqueou.
  - Pega as etapas em `pendente`, `executando` e `aguardando_gates`.
  - Mede, decide e grava `estado`/`motivo`, só se o estado não mudou desde a leitura (`updateMany` com
    `where estado`).
  - Tira a etapa da fila (cancela o `ItemDaFila` aberto).
- [ ] **Testes de integração:**
  - 8 execuções bloqueiam com o 1º motivo;
  - 7 não bloqueiam;
  - etapa `replanejadaPorOrcamento` recebe o 2º motivo;
  - item aberto da fila vira cancelado;
  - execução de ambiente não conta.
- [ ] RED → GREEN → commit `feat(fabrica): o ciclo bloqueia a etapa que estoura o orçamento`.

### Task 3: Replanejar a etapa estourada

**Files:** `turnos.ts` (`proximoTurno`, `DecisaoDoTurno`), `planejamento.ts` (pacote do turno com o histórico), `service.ts` (`materializar`), `fabrica/worker/prompts/planejar.md` (parágrafo do motivo `orcamento`), testes em `turnos.spec.ts` e `tests/integration/fabrica-operacao-planejamento.spec.ts`.

**Interfaces:**
- `DecisaoDoTurno` ganha o motivo `'orcamento'`. `proximoTurno` devolve `planejar('orcamento')` quando:
  - a revisão aprovada tem uma etapa bloqueada com `MOTIVO_ORCAMENTO`;
  - não há turno aberto;
  - não há revisão pendente.
- **Pacote do turno:** `etapaEstourada: { chave, instrucoes, arquivos, motivos: string[] }`. Os motivos
  são os últimos 6 `resultado.motivo`/`saida` e achados da revisão, cortados em 500 caracteres cada.
- **A versão produzida** segue `proporRevisaoNa` como mudança. Em `materializar`:
  - as etapas `bloqueada` com `MOTIVO_ORCAMENTO` da revisão anterior viram `cancelada`, com o motivo
    `refeita pela versão N do plano` (o F2a fecha o PR);
  - as etapas novas não reaproveitadas, nascidas de uma revisão cujo turno teve motivo `orcamento`, recebem
    `replanejadaPorOrcamento = true`.
  
  Guarde o motivo do turno na revisão. Se não houver campo, use a coluna `RevisaoDoPlano.motivo` nova na
  mesma migration da Task 2.
- [ ] **Testes:**
  - `proximoTurno` com etapa estourada devolve `planejar('orcamento')`;
  - integração ponta a ponta com planejador e crítico falsos: a política aprova; a etapa velha fica
    `cancelada`; a nova nasce com a marca;
  - a política não aprova: a versão espera o dono e a etapa velha segue `bloqueada`.
- [ ] RED → GREEN → commit `feat(fabrica): a Fábrica refaz sozinha a parte que estourou o orçamento`.

### Task 4: Cartão "Esta parte não sai" e as três ações

**Files:**
- `trava.ts` (`categoriaDaTrava`: `parte_que_nao_sai` quando o motivo tem o prefixo);
- `src/modules/decidir/trava.ts` (`cartaoDaTrava`: pergunta, recomendação, ações);
- `src/modules/decidir/cartao.ts` e `confirmacao.ts` (efeitos `dividir`, `adiar`, `descartar`);
- `fabrica-operacao/service.ts` (nova `descartarEtapa(tx, etapaId, agora)`);
- componentes do cartão, se os rótulos dos botões vierem de lá;
- testes em `src/modules/decidir/*.spec.ts` e na integração.

**Interfaces:**
- `descartarEtapa(tx, etapaId: string, agora: Date): Promise<void>`:
  - `cancelada`, com o motivo `descartada pelo dono`;
  - cancela o `ItemDaFila` aberto;
  - a demanda: se todas as etapas da revisão aprovada ficaram `mergeada`/`concluida`/`cancelada` e nenhuma
    mergeou, `encerrarDemanda` como descartada; senão segue o fluxo normal.
- **Efeitos:**
  - `dividir`: `responderNoPlanejamento` com a mensagem das Global Constraints e o texto opcional do dono;
  - `adiar`: `deixarParaAmanha` do item;
  - `descartar`: `descartarEtapa`.
- [ ] **Testes:**
  - categoria pelo prefixo;
  - cartão com a pergunta, a recomendação e os 3 botões nos textos exatos;
  - cada efeito, em integração:
    - dividir grava a mensagem;
    - descartar cancela e encerra a demanda de uma etapa só;
    - adiar some do Decidir até amanhã.
- [ ] RED → GREEN → commit `feat(decidir): cartão "Esta parte não sai" com dividir, adiar e descartar`.

### Task 5: Decidir só com negócio e a seção Saúde

**Files:**
- `src/modules/decidir/model.ts` (a trava de categoria `ambiente`/`configuracao` não vira item);
- `src/modules/fabrica-operacao/painel.ts` e `queries.ts` (`saude: LinhaDaSaude[]`, travadas só de negócio);
- `src/app/(app)/fabrica/operacao/_componentes/painel-de-operacao.tsx`, seção "Saúde da Fábrica" igual ao desenho;
- testes em `painel.spec.ts`, no Decidir e no componente (`*.test.tsx`).

**Interfaces:**
- `type LinhaDaSaude = { nivel: 'ok' | 'atencao' | 'erro'; titulo: string; detalhe: string; quem: 'tudo certo' | 'a manutenção cuida' | 'só aviso' }`.
- **Linhas:**
  - **Máquinas:** com `problemaDaMaquina`, nível `erro`; sem problema, nível `ok` ("· N workers ativos").
  - **"Esperando a máquina há X":** etapas com falha de ambiente há mais de 1 h; nível `atencao`.
  - **"Configuração inválida":** etapas bloqueadas por `erro_de_configuracao` ou categoria `configuracao`;
    nível `erro`.
  - Com algum problema, a linha "Máquinas · tudo certo" some.
- **O topo** ("Uma coisa travou"…) conta só as travas de negócio: categorias `decisao`, `codigo` e
  `parte_que_nao_sai`.
- [ ] **Testes:**
  - painel com cada tipo de linha;
  - Decidir esconde ambiente e configuração e mantém `humano`;
  - o componente mostra o título e o "quem cuida" de cada linha.
- [ ] RED → GREEN → commit `feat(fabrica): Saúde da Fábrica e Decidir só com negócio`.
- [ ] Conferir no navegador (D74): a página `/fabrica/operacao` igual ao desenho, no desktop e no celular.

### Task 6: Docs, revisão e entrega

- [ ] `docs/infra/oficina.md`: um parágrafo em linguagem simples sobre o orçamento e a Saúde.
- [ ] Revisão independente (Opus) e uma rodada de correções.
- [ ] PR, merge e o Flow no ar. O worker não muda, a não ser pelo prompt do planejador (`git pull` do kit e
  restart).
