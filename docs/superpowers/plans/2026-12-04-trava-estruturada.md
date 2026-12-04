# Trava estruturada e cartão no Decidir — plano da fase 2

> Execução nativa (Claude), com revisão independente no fim. Passos em checkbox.

**Objetivo:** cada trava do motor v2 chega ao Decidir com os fatos (etapa, categoria, motivo inteiro, tentativas, PR) e vira um cartão por regra: pergunta, recomendação, botões com a recomendada primeiro, três fatos e detalhes técnicos recolhidos. Mais o contador "resolvidos sozinhos hoje".

**Spec:** [`docs/superpowers/specs/2026-12-03-decidir-travas-claras-design.md`](../specs/2026-12-03-decidir-travas-claras-design.md) (D3, D4, D5 sem modelo forte, D9). Desenho aprovado: [`2026-12-03-decidir-travas-claras-desenho.html`](../specs/2026-12-03-decidir-travas-claras-desenho.html).

## Restrições

- `motivo` do `travada` continua com 300 (legado); `detalhe` é opcional e todo campo é limitado (motivo 4000 guardando o fim, tentativas ≤ 6, cada resumo ≤ 300).
- Botões do cartão só usam ações que já existem (`retomar`, `encerrar`, as da trava de publicação); passam pelo mesmo cartão de fecho de hoje ("Confirmar e ir para a próxima"). "Modelo mais forte" e "instrução" são da fase 3.
- Sem `detalhe` (travas antigas, legado), o Decidir mostra o que mostra hoje.
- Tokens semânticos só (`text-erro`, `bg-tonal-atencao`…), sem hex. Tela conferida no navegador em desktop e celular (D74).

## Foco da revisão

1. Trava antiga sem `detalhe` ou com `detalhe` torto: a tela não quebra e cai no texto de hoje.
2. Motivo enorme (log de teste): cortado guardando o fim; nada passa do contrato.
3. Trava de publicação, conferir telas e desfecho (duplicada) continuam com os botões próprios.
4. Os botões do cartão não aparecem duas vezes (cartão e conversa).
5. Contador conta cada etapa uma vez e só o que já saiu da espera.

---

### Tarefa 1: contrato do `detalhe`

**Arquivos:** `src/modules/demandas/contrato.ts`, `contrato.spec.ts`.

- Exporta `detalheDaTravaSchema` (strict): `etapa` (≤120), `tipoDaEtapa` (≤40), `categoria` (`ambiente|configuracao|codigo|decisao`), `objetivo` (≤300, opcional: o que a etapa faz), `motivo` (≤4000), `tentativas` (≤6 de `{ em: instante, acao: executar|verificar|revisar|testar, resultado: ≤300 }`), `prUrl` (`urlGithub` nula), `falhasTecnicas`, `correcoes` (int ≥0).
- `travada.dados.detalhe` opcional. Tipo `DetalheDaTrava` exportado.
- Teste: aceita completo; aceita sem `detalhe`; recusa motivo 4001, 7 tentativas, categoria desconhecida.

### Tarefa 2: regras puras da trava na Fábrica

**Arquivos:** criar `src/modules/fabrica-operacao/trava.ts` e `trava.spec.ts`.

- `categoriaDaTrava(motivo: string | null, ultimo: unknown): CategoriaDaFalha` — `configuracao` quando `classificarFalha(ultimo)` é configuração ou o motivo casa a lista de configuração; `decisao` para os motivos de dono (sem CI, CI desconhecido, protegidos, "precisa do dono", PR fechado/não encontrado/de outro repositório, versão do plano tirou a etapa, desenho recusado); `ambiente` para "a máquina falhou N vezes seguidas"; o resto `codigo`. Exporta de `falhas.ts` o teste de configuração por texto (`ehMotivoDeConfiguracao`).
- `recortarMotivo(texto, max = 4000)` guarda o fim com `…` na frente.
- `resumoDaTentativa(finalidade, resultado)` em português curto: PR aberto, sem PR, falha (motivo da primeira linha), verificação passou/falhou (código), revisão aprovou/pediu correções, saída inválida, desenho entregue.
- `detalheDaEtapa(e)` → `DetalheDaTrava` com as 6 execuções encerradas mais novas (na ordem do tempo); `detalheDoTeste(falhas)` para o teste no navegador esgotado (categoria por `classificarFalha` da última; tentativas `testar`).

### Tarefa 3: a trava leva o detalhe

**Arquivos:** `demandas-v2.ts` (+spec), `sincronizacao.ts`, integração `tests/integration/fabrica-operacao.spec.ts`.

- `FotoDaDemandaV2.travaDaEtapa?: { chave, tipo, instrucoes, motivo, prUrl, falhasTecnicas, correcoes, execucoes: {finalidade, encerradaEm, resultado}[] } | null` (a primeira bloqueada) e `teste.falhas?: { em, resultado }[]`.
- `problemaDaDemanda` devolve `{ motivo, detalhe? }`; `travar` grava `detalhe` quando há.
- Integração: etapa com 3 falhas de código trava a demanda com `detalhe` (categoria `codigo`, 3 tentativas, motivo inteiro).

### Tarefa 4: cartão por regra

**Arquivos:** criar `src/modules/decidir/trava.ts` e `trava.spec.ts`.

- `cartaoDaTrava(d: DetalheDaTrava): CartaoDaTrava` com `{ pergunta, recomendacao: string | null, acoes: { chave, rotulo }[] (recomendada primeiro), prUrl, fatos: { oQueE, oQueAconteceu, oQueJaTentei[] }, tecnico }`.
- `codigo`/`ambiente`: Tentar de novo (recomendada), Encerrar. `configuracao`: Já ajustei, tentar de novo (recomendada, com onde ajustar). `decisao`: Retomar, Encerrar, sem recomendação.

### Tarefa 5: o cartão na tela

**Arquivos:** `decidir/queries.ts`, `decidir/model.ts` (+spec), `_componentes/cabecalho-do-item.tsx` (+test), `_componentes/tela-decidir.tsx` (+test).

- Lê `detalhe` do último `travada` (safeParse); `DemandaEsperando.detalheDaTrava`; `ItemDaPilha.trava?: CartaoDaTrava` só na espera `travada` sem desfecho, publicação ou conferir telas; a `pergunta` do item é a do cartão.
- Cabeçalho: com `item.trava`, a seção "O que preciso de você" ganha recomendação e botões (`onAcao`); embaixo, três fatos e "Detalhes técnicos" num `<details>`. A conversa não repete os botões.

### Tarefa 6: resolvidos sozinhos hoje (D9)

**Arquivos:** `decidir/queries.ts`, `page.tsx`, `_componentes/pilha.tsx` (+test), integração.

- `resolvidosSozinhosHoje(db, agora)`: etapas com execução encerrada hoje com falha de ambiente e que hoje não esperam a máquina (`falhasDeAmbiente = 0`). Pilha mostra "N resolvidos sozinhos hoje" quando N > 0.

### Tarefa 7: conferir, revisar e abrir o PR

- `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`; integração da Fábrica e do Decidir; navegador desktop e celular com uma trava de código e uma de configuração; revisão independente; PR.
