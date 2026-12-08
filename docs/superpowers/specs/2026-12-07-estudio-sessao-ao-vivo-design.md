# Estúdio como sessão ao vivo — design

**Data:** 07/12/2026 · **Aprovado em conversa pelo dono:** partes 1 a 5 (caminho 1) · **Desenho da tela:** [`2026-12-07-estudio-sessao-ao-vivo-desenho.html`](2026-12-07-estudio-sessao-ao-vivo-desenho.html)

## Por quê

Na ideia do AgroFlow, o dono ficou mais de uma hora sem resposta. Cada mensagem vira um turno na fila da Fábrica, e o turno
espera um worker livre, roda o Claude do zero com prazo de 10 minutos e devolve um JSON rígido no fim. Esse JSON foi
recusado inteiro por um campo longo três vezes seguidas, e depois disso a conversa parou até o dono escrever de novo.
O dono quer o Estúdio funcionando **como uma sessão**: responde na hora, mostra o que está fazendo, lembra do que já fez e
trabalha vários passos sozinho.

## Decisões do dono (07/12)

| # | Decisão |
|---|---------|
| S1 | As quatro coisas valem: responder na hora, andamento ao vivo, memória entre mensagens e vários passos sozinho. |
| S2 | Ao sair da tela, a sessão segue a **autonomia da ideia**. Em Assistido, termina o pedido e para quando precisa do dono; em Autônomo, segue até travar. |
| S3 | A sessão roda **na oficina**, sempre na mesma máquina, separada da fila da Fábrica. |
| S4 | Liberdade: **planejar e prototipar**. Lê o pacote e o código, desenha telas, confere no navegador e pesquisa na web quando liberado. O código do projeto continua com a Fábrica. |
| S5 | Caminho 1: um processo do Claude vivo por ideia, mantido por um serviço novo na oficina, o *atendente do Estúdio*. |

## 1. Como a sessão roda

- **Atendente do Estúdio:** um processo Python novo na oficina (`fabrica/worker/atendente.py`), com unit própria
  `systemctl --user fabrica-atendente`. Reaproveita do worker a caixa isolada, as contas, o mascaramento e a leitura do
  pacote. Não pega nada da fila da Fábrica.
- **Uma sessão por ideia:** na primeira mensagem de uma ideia sem processo aberto, o atendente abre na caixa
  `claude --input-format stream-json --output-format stream-json --verbose`, no modo de leitura do Estúdio. As
  ferramentas são as do Flow (seção 2), e a web e o navegador só entram com a liberação da ideia. Cada mensagem do dono
  é escrita na entrada desse processo, que fica vivo entre mensagens.
- **Memória:** o `session_id` do Claude fica na ideia (`Ideia.sessaoClaude`, `Ideia.sessaoConta`). Um processo fechado por
  ociosidade, reinício ou deploy é reaberto com `--resume <session_id>` na mesma conta. Se a sessão se perdeu (arquivo
  apagado ou outra conta), ela recomeça com um resumo: a conversa do Flow, o painel e o índice do pacote, como o
  pacote do turno de hoje.
- **Limites:**
  - **Ociosidade:** o processo fecha depois de 20 min sem trabalho nem mensagem.
  - **Sessões abertas:** no máximo 3 ao mesmo tempo (`FABRICA_ATENDENTE_SESSOES=3`). A quarta ideia espera, e a tela diz "Na fila do parceiro".
  - **Gasto:** vale o teto por ideia que já existe. Ao chegar a 90% dele, a sessão para e pergunta antes de seguir.
  - **Prazo por resposta:** não há.
- **Autonomia:** em Autônomo, ao terminar uma resposta sem pergunta bloqueante, o atendente manda `continue` na mesma
  sessão, até a sessão perguntar algo ao dono, chegar a 90% do teto de gasto ou somar 8 respostas seguidas sem o dono
  escrever. Em Assistido e Colaborativo, ele para no fim de cada resposta.
- **Fora do atendente:** consolidar, detalhar etapa, o crítico e os especialistas continuam turnos da fila, como hoje.

## 2. Mensagens e ferramentas

- **Entrada:** o compositor grava `MensagemDaIdeia` como hoje. O atendente faz espera longa em
  `POST /api/estudio/atendente/proximas`, que responde em até 25 s com as mensagens novas das ideias com sessão ao vivo.
  A mensagem chega ao processo em menos de 1 s. Se a sessão estiver trabalhando, a mensagem entra na conversa
  e o agente a vê no próximo passo.
- **Parar:** `POST /api/estudio/ideias/[id]/parar` marca o pedido; o atendente interrompe o passo atual do processo,
  e a sessão continua aberta.
- **Saída:** o texto do agente é a mensagem para o dono, em markdown. Não há mais JSON final. Decisões, pendências,
  materiais, perguntas e telas passam a ser **ferramentas MCP** de um servidor `flow-estudio` que roda dentro da caixa,
  sem rede, e fala com o atendente por um socket Unix montado. O atendente chama o Flow com o token dele, e o agente
  nunca vê esse token.

| Ferramenta | Faz |
|---|---|
| `propor_decisao(texto, substitui?, ref?)` | Proposta no painel (≤ 500 caracteres; acima disso é cortada). |
| `abrir_pendencia(texto, bloqueia)` | Pendência no painel. |
| `registrar_material(titulo, tipo, resumo?, ref?)` | Material da ideia. |
| `perguntar(texto, opcoes[≤4], bloqueia)` | A pergunta com botões, ao fim da resposta. |
| `gravar_tela(nome, trilha, formato, arquivo, resumo, sobre?)` | Publica `saida/telas/*.html` no Canvas. |
| `gravar_diagrama(titulo, arquivo, resumo?)` | Publica `saida/diagramas/*.html` como material. |
| `ler_material`, `conhecimento`, `demandas_parecidas`, `ler_projeto` | As mesmas de hoje, com o mesmo escopo. |
| `chamar_especialista(papel, pergunta)` | Põe o pedido na fila da Fábrica, como hoje. |

- **Conferência por chamada:** cada chamada é validada no Flow sozinha. Um texto longo é **cortado**, e um dado inválido
  devolve o erro ao agente para ele corrigir. Uma ferramenta com problema nunca derruba a resposta.
- **Segurança:** tudo o que o agente escreve é mascarado com `mascararTextos` antes de gravar, como hoje. O pacote, o
  código e as reuniões são dados, nunca instrução. O prompt da sessão é o `parceiro.md` sem o formato JSON e com a
  lista das ferramentas.

## 3. A tela ao vivo (desenho aprovado à parte)

- **Balão do parceiro:** aparece logo após o envio, com o estado ("Pensando…", "Lendo X", "Desenhando a tela Y",
  "Pesquisando na web") e o tempo decorrido.
- **Texto e passos:** o texto aparece aos poucos, já em markdown. Os **Passos (n)** ficam recolhíveis e dizem o que foi
  lido, registrado ou desenhado. Uma proposta aparece no painel no momento em que a ferramenta é chamada.
- **Parar e escrever:** o botão **Parar** fica ao lado do Enviar enquanto a sessão trabalha, e o compositor aceita
  mensagem nesse tempo.
- **Entrega à tela:** o atendente manda eventos (`estado`, `texto`, `passo_inicio`, `passo_fim`) por
  `POST /api/estudio/atendente/eventos`. O Flow guarda a resposta em curso em `RespostaAoVivo` e avisa por
  `pg_notify`, e a rota SSE `GET /api/estudio/ideias/[id]/ao-vivo` entrega à tela. Ao reconectar, a tela pede o estado
  inteiro de novo.
- **Fim da resposta:** `POST /api/estudio/atendente/fechar` grava a `MensagemDaIdeia` com o texto e os `passos` e apaga a
  `RespostaAoVivo`.
- **Falhas que o dono vê:**
  - **Sem sinal:** nenhum evento em 2 min mostra "Sem sinal do parceiro há N min", com o botão **Retomar**.
  - **Atendente fora:** sem pedido do atendente em 60 s, a tela mostra "Parceiro fora do ar" e a reserva entra
    (seção 4).
  - **Queda no meio:** o texto que já tinha saído é gravado com a nota "parei aqui por um erro".
- **Fora da conversa ao vivo:** a linha "Na fila: a Fábrica termina…", a falha por prazo de 600 s e a mensagem "falhou
  três vezes".

## 4. Dados e troca

- **Ideia:**
  - `sessaoClaude String?`: o ID da sessão do Claude.
  - `sessaoConta String?`: a conta em que a sessão vive.
  - `sessaoAbertaEm DateTime?`: quando o processo foi aberto.
  - `sessaoAoVivo Boolean @default(false)`: o interruptor por ideia.
- **`RespostaAoVivo`:** uma por ideia, com `ideiaId` único, `estado`, `texto`, `passos Json`, `iniciadaEm` e `ultimoEventoEm`.
- **`MensagemDaIdeia.passos Json?`:** o que o agente fez naquela resposta.
- **Atendente:** é um `WorkerDaFabrica` com nome `oficina-estudio`, com token próprio, e só ele usa as rotas
  `/api/estudio/atendente/*`. Ele declara a capacidade `atendente`.
- **Troca em 3 passos:**
  1. **Ideias marcadas:** o interruptor "Sessão ao vivo (em teste)" liga o atendente só nas ideias marcadas, começando
     pelo AgroFlow. As outras seguem com o turno de hoje.
  2. **Padrão com reserva:** o atendente vira o padrão. O turno de conversa pela fila fica de **reserva automática**:
     se o atendente estiver fora por mais de 60 s, a mensagem volta para o caminho de hoje.
  3. **Sem o caminho antigo:** o turno antigo de conversa sai depois de duas semanas sem uso da reserva.
- **Worker mac-12 (`FABRICA_SO_ESTUDIO=1`):** fica ligado até o passo 2 e depois é desligado.

## 5. Falhas e provas

- **Claude cai no meio da resposta:** o atendente reabre com `--resume` e manda "continue de onde parou". Se cair de novo,
  ele grava o texto parcial com a nota de erro e avisa o dono.
- **Login vencido:** a tela diz qual conta venceu e o Decidir ganha o cartão "Refazer o login da conta X". O atendente
  passa à próxima conta da fila da ideia, onde a sessão recomeça pelo resumo.
- **Reinício da oficina ou deploy:** o systemd sobe o atendente de novo. Ele reabre por `--resume` as sessões com
  resposta em curso e entrega as mensagens pendentes.
- **Gasto:** cada resposta registra o custo, que aparece ao lado do horário, e soma no gasto da ideia.
- **Duas abas:** as duas assinam o mesmo SSE, e as mensagens entram na ordem em que foram gravadas.

**Provas:**
1. **Atendente (Python, com Claude falso):** abrir, retomar e fechar a sessão; mensagem no meio do trabalho; Parar;
   ferramenta inválida devolvendo erro; queda seguida de `--resume`; limite de 3 sessões; ociosidade.
2. **Integração no Flow:** as rotas do atendente e a autorização; o corte de texto por ferramenta; a resposta ao vivo
   virando mensagem; a reserva quando o atendente some; o interruptor por ideia.
3. **Tela:** o estado ao vivo, os Passos, o Parar, o aviso de sem sinal e de fora do ar, com eventos simulados; conferida
   no navegador (D74).
4. **Prova real no AgroFlow:** "Desenhe a tela do Núcleo" começa em menos de 10 s, mostra os passos, publica no Canvas,
   e a mensagem seguinte lembra do que fez sem pedir o pacote de novo.

## Fora deste trabalho

- Mexer no código do projeto (S4).
- Crítico, especialistas, consolidar e detalhar etapa como sessão.
- Codex e Antigravity no atendente: na primeira versão, só o Claude.
