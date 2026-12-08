# Esteira da Fábrica: travas automáticas da entrada ao main

Data: 05/12/2026 · Estado: rascunho para revisão do dono · Motor: Fábrica 2.0 (`fabrica-operacao` + `fabrica/worker/`)

## 1. Para que serve

A Fábrica recebe três tipos de entrada: demandas que o dono sobe e planeja, bugs, e outros pedidos de
desenvolvimento. Ela cuida do resto: analisa, planeja, desenvolve com teste, revisa, deixa funcionando e
põe na fila de produção. O dono só entra em **decisões de negócio**: uma escolha entre duas opções boas
que depende da visão do negócio, e pedidos de usuário, que são propostas e não ordens.

Esta spec cria o processo que falta para isso acontecer sem os travamentos bobos de hoje (PR vermelho,
PR desatualizado, conflito, versão, ambiente).

### 1.1 O que os dados mostraram (25/11 a 05/12/2026, banco de produção)

- **Etapas de implementação:** 50 no período.
  - 33 foram mergeadas e 10 travaram.
  - As etapas boas terminam em 3 execuções (executar, verificar e revisar), em menos de 1 h.
- **Etapas caras:** 6 etapas gastaram cerca de 40% de todas as execuções, com 15 a 28 execuções cada:
  - `corrigir-escrita-apos-fim-ao-vivo` (28);
  - `levar-ao-estudio` (21);
  - `motivos-da-aprovacao` (20);
  - `acompanhar-demanda` (18);
  - `pessoas-exportar` (18);
  - `visibilidade-causa` (15).
- **Verificação vermelha:** 21 vezes com código 1, por formatação, tipo ou teste. O agente abre o PR sem
  rodar a verificação, e começa o ciclo corrigir, verificar, reprovar.
- **Base andando:** cerca de 30 PRs de sessões do Claude entraram direto no main enquanto as etapas
  esperavam.
  - O "merge da base" falhou 9 vezes (código 128).
  - Três PRs da Fábrica estão abertos há 24 h ou mais: #391, #397 e #406.
- **Revisão:** pede correção por arquivo fora da etapa. O escopo só é conferido no fim, pelo revisor.
- **Versão:** no WhatsApp Door, a etapa brigou 28 vezes entre 1.7.1 e 1.8.0.
- **Ambiente:** a verificação estourou o prazo (código 124) com 3 workers numa máquina de 4 núcleos.
- **Sem motivo:** 28 execuções terminaram `sem_pr` sem motivo gravado, porque o contrato recusa o campo.
- **Escalada técnica:** depois de 2 correções, a etapa vai ao Decidir como problema técnico.
- **Entrada:** pedidos de usuário entraram direto no desenvolvimento, como "modo escuro" e "enviar
  mensagem para o Felipe". Testes do GlitchTip viraram demandas paradas em "recebida".

### 1.2 O que existe hoje no código (`origin/main`, 05/12)

- **Worker** (`worker.py:_executar`, `workspace.py`):
  - prepara a cópia, chama o agente e faz commit e push com `--no-verify`;
  - antes do push, só checa marcador de conflito e vazamento de chave;
  - o agente não recebe `verificacao` nem `arquivos`, embora venham na tarefa.
- **Escopo:** os globs `arquivos` só servem para colisão e admissão (`etapas.ts`). Nenhuma comparação com
  o diff. A lista `protegidos` do `.fabrica/config.json` não é lida; os protegidos são fixos em
  `gates-da-etapa.ts:PROTEGIDOS_DA_ETAPA`.
- **Gates:** a verificação roda sobre o head do PR, não sobre o resultado do merge com o main.
  - Prazo de 3600 s no Flow; o `preparo` roda dentro do prazo.
  - Não há limite de verificações simultâneas por máquina.
- **Merge** (`avaliador.ts:avaliarUma` → `mergearPullRequest`):
  - não confere se o PR está em dia com o main;
  - não há fila por repositório;
  - o main não tem proteção nem checks obrigatórios.
- **Limites:** `LIMITES_PADRAO = {maxCorrecoes: 2, maxFalhasTecnicas: 3}`. A etapa bloqueada vira item
  `trava` no Decidir (`trava.ts`).
- **Plano novo:** a etapa superada fica bloqueada e o PR antigo nunca é fechado.
- **Entrada:** não existe triagem no motor v2. `planejamento.ts:demandasEmPlanejamento` planeja toda
  demanda v2, de qualquer origem.
- **Versão:** nenhuma regra sobre versão, CHANGELOG ou `versoes/`.

## 2. Decisões do dono (05/12/2026)

- **E1 — Uma fila só para o main.** Todo PR entra pela mesma fila de merge, inclusive os das sessões do
  Claude. Ninguém mergeia direto.
- **E2 — Pedido de usuário vai ao Decidir.** A Fábrica analisa e recomenda aceitar, ajustar ou recusar, e
  espera o dono. Um bug claro, com erro comprovado, segue direto.
- **E3 — Desenho aprovado.** Os 7 itens abaixo estão aprovados, com a fila dentro do Flow (abordagem 1),
  na ordem F1 → F4.

## 3. Objetivo e como medir

O dono não precisa tocar numa demanda comum entre a aprovação e o "no ar".

Três medidas aparecem no painel de Desempenho (`/fabrica/desempenho`), comparando 14 dias antes e 14 dias
depois de cada fase:

| Medida | Hoje | Meta |
|---|---|---|
| Etapas terminadas (mergeadas ou travadas) que chegaram ao merge com até 3 execuções | 23 de 43 (53%) | ≥ 85% |
| Itens `trava` de categoria técnica no Decidir | vários por dia | 0 |
| Execuções `sem_pr` sem motivo | 28 | 0 |

**Fora do escopo:**
- um segundo worker ou uma máquina nova;
- religar o CI do GitHub;
- avisos no Telegram (E19 do Estúdio);
- mudar o planejador além do replanejamento por orçamento (F3).

## 4. Desenho

### F1 — PR só sai verde, dentro do escopo, com motivo

**4.1 O agente recebe o que vai ser cobrado.**
`montar_pedido` (worker) passa a incluir:
- o comando `verificacao` da etapa;
- a lista `arquivos` (globs);
- uma linha dizendo que versão, CHANGELOG e `versoes/` não são da etapa (ver F2).

**4.2 Checagem rápida antes do push.**
O `.fabrica/config.json` de cada repositório ganha um bloco opcional:

```json
"checagemRapida": {
  "comando": "pnpm format:check && pnpm lint && pnpm typecheck && pnpm vitest related --run $ARQUIVOS",
  "prazo": 600
}
```

- `$ARQUIVOS` é a lista de arquivos mudados, separada por espaço.
- Depois que o agente termina e há mudança, o worker roda a checagem no mesmo contêiner da verificação
  (`fabrica/scripts/verificacao.py`), sobre os arquivos da cópia.
- Para ficar rápida, a cópia usa um volume de cache do armazém de pacotes por repositório, de modo que o
  `preparo` não baixe tudo a cada vez.
- **Se der vermelho:** o fim da saída (as mesmas 4000 últimas letras já usadas no `pedidoDeCorrecao`)
  volta ao agente na mesma execução.
  - Quando o adaptador permite, retoma a mesma sessão (Claude: `--resume` com a `sessao` da execução).
  - Quando não permite, faz uma nova chamada com a saída.
  - São no máximo **2 voltas por execução**.
- **Se ainda estiver vermelho:** nada de push nem PR. O resultado é `sem_pr` com
  `motivo: "checagem_vermelha"`, e a execução conta como uma tentativa.
- **Sem `checagemRapida` no config:** o worker usa o `verificacao` da etapa com o prazo da checagem.
  Repositório sem nenhum dos dois segue como hoje.

**4.3 Escopo conferido pelo worker.**
Antes do push, o worker compara os arquivos mudados com uma regra pura,
`fora_do_escopo(mudados, arquivos, protegidos, versao)`, em `fabrica/worker/escopo.py`, com teste.

Um arquivo **pode** mudar quando:
- casa com os globs `arquivos` da etapa; ou
- é um acompanhante:
  - o arquivo de teste com o mesmo nome (`x.ts` → `x.spec.ts` ou `x.test.tsx` na mesma pasta);
  - o `pnpm-lock.yaml`, quando `package.json` está na lista.

Um arquivo **nunca** pode mudar quando:
- casa com os protegidos. Isso inclui os fixos de hoje e, agora, também a lista `protegidos` do
  `.fabrica/config.json`, lida pelo worker e pelo avaliador;
- casa com os arquivos de versão (F2).

Arquivo fora do escopo volta ao agente para desfazer (conta nas 2 voltas da 4.2). Se continuar, o
resultado é `sem_pr` com `motivo: "fora_do_escopo"` e a lista dos arquivos.

**4.4 Motivo sempre gravado.**
- O contrato `sem_pr` (`recepcao.ts`) passa a aceitar `{tipo, motivo, resumo?}`.
- `motivo` é obrigatório: `sem_mudancas` | `checagem_vermelha` | `fora_do_escopo` |
  `desenho_sem_arquivo` | `nao_implementacao`.
- `resumo` traz as últimas 1000 letras do texto final do agente.
- `etapas.ts:aplicarResultadoDaExecucao` grava os dois em `ExecucaoOperacional.resultado` e usa `motivo`
  no texto de `EtapaOperacional.motivo`.
- O worker antigo, que não manda motivo, cai em `sem_mudancas` com aviso no log. Isso dura só até
  atualizar o kit.

### F2 — Fila do main e versão na publicação

**4.5 Verificar o PR já juntado com o main.**
- Na tarefa `verificar`, o worker junta o main atual na cópia, só localmente e sem push, e verifica o
  resultado.
- O resultado passa a levar `shaBase` (o main usado).
- A revisão continua sobre o diff do PR.

**4.6 Uma verificação por vez em cada máquina.**
- Os workers da mesma máquina dividem uma trava de arquivo (`fcntl`) em `/var/lib/fabrica/verificacao.lock`.
- O prazo só começa a contar depois que a verificação pega a trava.
- O número de vagas vem de `FABRICA_VERIFICACOES_POR_MAQUINA` no `worker.env` (padrão 1).
- Isso vale para a checagem rápida, a verificação e o teste no navegador.

**4.7 A fila.**
Nova tabela `ItemDaFila`:
- `id`, `repositorioId`, `prNumero`, `prUrl`;
- `origem` (`etapa` | `sessao`), `etapaId?`;
- `estado`;
- `headSha`, `shaBase`, `motivo?`, `entrouEm`, `atualizadoEm`.

Os estados são: `aguardando` → `na_vez` → (`atualizando` → `verificando` →) `mergeando` → `mergeado`.
As saídas são `devolvido` (volta para correção) e `cancelado`.

Há **um item `na_vez` por repositório**, garantido por índice parcial escrito à mão na migration.

Para **entrar na fila**:
- **Etapa:** quando os gates aprovam o `headSha`, o `avaliador.ts` não mergeia mais; ele cria o item.
- **Sessão:** um PR aberto com o rótulo `fila`, num repositório do catálogo, vira item.
  - O ciclo do avaliador (30 s) lista esses PRs pela App.
  - Item de sessão passa por `verificar` antes de `na_vez`, porque a revisão independente é
    responsabilidade da sessão (CLAUDE.md).

**A vez** é uma regra pura, `proximaDaFila(itens)` em `fila-do-main.ts`, com teste: o mais antigo
`aguardando` de cada repositório sem item `na_vez`.

Na vez:
1. **Se o main não andou desde o `shaBase` verificado:** merge direto pela App, com o `sha`.
2. **Se andou:**
   - o worker recebe a tarefa `atualizar`, que faz merge do main na branch sem agente e dá push;
   - se houver conflito, sai `devolvido`:
     - item de etapa: volta ao agente com o `PEDIDO_DO_CONFLITO` de hoje;
     - item de sessão: recebe comentário no PR e sai da fila;
   - sem conflito: aplica a versão (4.9), verifica de novo sobre o novo head e faz o merge.
3. **Se a verificação da vez ficar vermelha:** sai `devolvido` com a saída.
   - A etapa volta como correção, contada em `correcoes`.
   - A sessão recebe comentário.

O merge é feito pela App com `merge_method: 'merge'` e `sha` (como hoje).

**4.8 O selo no GitHub.**
- Logo antes do merge, a App grava o status `fabrica/fila = success` no `sha`.
- Um ruleset no `main` de cada repositório exige esse status e não tem lista de exceção. Ninguém
  consegue mergear por fora.
- **Repositório privado em conta sem plano que permita ruleset:**
  - a fila vale pelo combinado;
  - o Flow detecta merge no main sem item `mergeado` correspondente e mostra na Saúde da Fábrica (F3).
- O CLAUDE.md muda a regra "Nunca faça push em `main` fora de PR" para: "abra o PR, ponha o rótulo
  `fila`, nunca mergeie".

**4.9 Versão só na publicação.**
O `.fabrica/config.json` ganha um bloco opcional:

```json
"versionamento": {
  "arquivos": ["CHANGELOG.md", "versoes/**"],
  "campoDoPackage": true,
  "comando": "node scripts/versionar.mjs"
}
```

- `arquivos` e o campo `version` do `package.json` (quando `campoDoPackage`) entram no "nunca" do
  escopo (4.3).
  - Para o `package.json`, a regra olha a linha `"version"` no diff, não o arquivo inteiro.
- Na vez da fila, antes da verificação final, o worker roda `comando` na branch atualizada e faz commit
  com a mensagem `versão: <nova>`.
  - O comando é do projeto e decide a versão, por exemplo o patch seguinte ao do main.
  - Repositório sem o bloco não tem versão automática.
- Como cada vez da fila parte do main atual, duas etapas nunca disputam o mesmo número.

**4.10 PR órfão.**
- Quando uma etapa vira `cancelada` ou é superada por revisão nova do plano, e tem `prUrl`, o Flow
  fecha o PR pela App com um comentário: "substituído pela versão N do plano".
- O item da fila dela é cancelado.

### F3 — Orçamento por etapa, Saúde da Fábrica e Decidir só com negócio

**4.11 Orçamento.**
Cada etapa tem um teto, configurável no `.fabrica/config.json`:

```json
"orcamento": { "execucoes": 8, "horas": 6 }
```

Os valores acima são os padrões.
- `execucoes` conta as finalidades `executar` e `verificar`. Revisão e falhas de ambiente não entram.
- `horas` soma a duração das execuções. Tempo esperando na fila ou por cota não conta.
- A regra é pura: `orcamentoEstourado(etapa, execucoes, limites)` em `etapas.ts`, com teste.

**Primeiro estouro:**
- O Flow abre um turno novo `replanejar_etapa` para o planejador, com as instruções da etapa, os
  motivos, os achados das revisões e os fins de saída das verificações.
- O planejador devolve a etapa refeita ou dividida, como uma revisão nova do plano. Usa o mecanismo de
  "mudança no meio do caminho" e `materializar`.
- A revisão nova segue a política de hoje (`aprovavelPelaPolitica`). Se a política não aprova sozinha,
  vai ao dono como item `planejamento`, que já é de negócio.
- A etapa guarda `replanejadaPorOrcamento = true`, e suas sucessoras herdam esse valor.

**Segundo estouro** (de uma etapa com `replanejadaPorOrcamento`):
- Item novo no Decidir, `parte_que_nao_sai`, com a pergunta: "Esta parte não sai: dividir mais, adiar
  ou descartar?".
- Vem com recomendação e um resumo em linguagem simples, sem saída de comando.
- **Dividir:** chama o planejador com a instrução do dono. **Adiar:** a demanda fica em espera.
  **Descartar:** a etapa é cancelada e o PR fechado.

Os limites de hoje (`maxCorrecoes: 2`, `maxFalhasTecnicas: 3`) deixam de bloquear. Viram só contadores
que o orçamento já cobre.

**4.12 Saúde da Fábrica.**
- Falhas de categoria `ambiente` ou `configuracao` (`falhas.ts:classificarFalha`) nunca viram item no
  Decidir.
- Elas aparecem numa seção "Saúde" da tela `/fabrica/operacao`:
  - máquina com problema (já existe);
  - repositório com config inválida;
  - merge por fora da fila (4.8);
  - etapas esperando por ambiente há mais de 1 h.
- O dono vê a seção, mas quem conserta é a manutenção (sessão do Claude ou a própria Fábrica). Nada ali
  pede decisão.
- O item `trava` do Decidir passa a nascer só da categoria `decisao`.
- **Tela nova:** desenho aprovado antes do código (D74).

### F4 — Triagem na entrada

**4.13 Espera `triagem`.**
- Toda demanda v2 nasce com `espera = 'triagem'`. `demandasEmPlanejamento` ignora demandas nessa espera.
- A regra é pura: `triar(demanda)` em `src/modules/demandas/model.ts`, com teste.

| Origem | Caminho |
|---|---|
| `FLOW`, `SESSAO` (dono) | segue: limpa a espera na hora |
| `GLITCHTIP` | segue (já agrupado e com limiar em `erros/model.ts:decidir`) |
| `USUARIO` | turno `analisar_pedido` |

**Turno `analisar_pedido`:**
- Roda no Sonnet e responde em JSON:
  - `classe`: `bug_claro` | `pedido`;
  - `analise`: até 800 letras;
  - `recomendacao`: `aceitar` | `ajustar` | `recusar`;
  - `textoAjustado?`;
  - `respostaAoUsuario?`.
- **`bug_claro`** = comportamento quebrado contra uma regra que já existe, com erro, print ou passos que
  mostram isso, e sem mudar regra nem tela. Segue direto. A análise fica na página da demanda.
- **`pedido`:** vira item `pedido` no Decidir. O tipo já existe e é de negócio. O item mostra a
  análise e três botões:
  - **Aceitar:** segue para o planejamento.
  - **Ajustar:** o dono edita o texto, que vira a descrição, e segue.
  - **Recusar:** encerra a demanda e manda `respostaAoUsuario` ao relato, pelo andamento de hoje.
- Demandas já em planejamento ou execução quando F4 entrar não voltam para a triagem.

**4.14 Limpeza única.**
As demandas de teste paradas em `recebida` (`ERELATO_TESTE`, `GlitchTipSmokeTest`, de 26 a 28/11) são
encerradas como descartadas. Isso é feito por script com a lista conferida pelo dono antes.

## 5. Erros e casos de borda

- **Worker antigo sem as novidades:** o Flow continua aceitando o resultado de hoje.
  - A fila (F2) só liga para um repositório quando todos os workers declaram a capacidade `fila` no
    cabeçalho `X-Fabrica-Capacidades`.
  - Enquanto isso, o merge segue como hoje.
- **Checagem rápida que estoura o prazo:** não deu veredito e não segura a entrega (revisto em 07/12). O PR
  sai com um comentário avisando e vai para a Saúde; quem confere é o revisor e a rodada da noite (D87).
- **PR de sessão sem rótulo:** não entra na fila. Com o ruleset, também não entra no main.
- **App sem permissão de status ou de ruleset no repositório:** a fila não liga naquele repositório e
  a Saúde mostra o motivo.
- **Main quebrado** (verificação do próprio main vermelha): a fila do repositório pausa e a Saúde mostra.
  - Só entra um item marcado como conserto: rótulo `fila` + `conserto`, ou etapa de demanda de origem
    `GLITCHTIP`/conserto.
- **Dono mergeia à mão pelo GitHub:** com ruleset, não consegue. Sem ruleset, aparece na Saúde, e os
  itens `aguardando` são reverificados na vez, como sempre.

## 6. Testes

- **Regras puras com teste antes** (TDD):
  - `fora_do_escopo` (pytest/unittest do worker);
  - `proximaDaFila`, `orcamentoEstourado` e `triar` (Vitest `unit`).
- **Worker** (`testes_worker.py`, `claude_falso.py`):
  - checagem vermelha volta ao agente e depois `sem_pr` com motivo;
  - arquivo fora do escopo;
  - trava de verificação entre dois workers;
  - `atualizar` com e sem conflito;
  - comando de versão.
- **Integração** (`pnpm test:integration`):
  - fila com dois PRs no mesmo repositório (o segundo é reverificado depois do merge do primeiro);
  - item de sessão por rótulo;
  - PR órfão fechado;
  - orçamento → turno `replanejar_etapa` → item `parte_que_nao_sai`;
  - triagem dos três caminhos.
- **Na oficina,** no repositório `PauloRhyanK/fabrica-teste`:
  - dois PRs concorrentes;
  - um PR com arquivo fora do escopo;
  - um PR com formatação quebrada;
  - um ruleset exigindo `fabrica/fila`.
- Telas novas (Saúde e `parte_que_nao_sai`) conferidas no navegador antes da entrega.

## 7. Ordem e entrega

| Fase | Itens | Muda o quê |
|---|---|---|
| F1 | 4.1–4.4 | worker, contrato `sem_pr`, config `checagemRapida` |
| F2 | 4.5–4.10 | tabela `ItemDaFila`, avaliador, worker (`atualizar`, trava), ruleset, CLAUDE.md |
| F3 | 4.11–4.12 | orçamento, turno `replanejar_etapa`, item `parte_que_nao_sai`, seção Saúde (desenho antes) |
| F4 | 4.13–4.14 | espera `triagem`, turno `analisar_pedido`, botões do item `pedido` |

- Cada fase tem plano próprio, PRs com revisão independente e checks locais verdes.
- Depois de cada fase vêm a atualização do kit na oficina e a medição da seção 3.
- O `.fabrica/config.json` de cada projeto ganha `checagemRapida` (F1), `versionamento` (F2, só quem
  versiona) e `orcamento` (F3, opcional) por PR naquele repositório, pela fila.

## 8. Pontos abertos

1. **Plano do GitHub:** confirmar se a conta permite ruleset com status obrigatório nos repositórios
   privados (Flow.ia, WhatsApp Door, CAISv2). O Flow é público e permite.
2. **Comando `versionar`:** precisa existir em cada projeto que versiona. No WhatsApp Door, a regra hoje
   confere que a etiqueta é igual ao `package.json`; o comando precisa gerar a nota em `versoes/` e a
   linha do CHANGELOG.
3. **PRs da Fábrica abertos hoje** (#391, #397, #406): seguem pelo caminho atual até F2 entrar. Na
   virada, entram na fila automaticamente.
