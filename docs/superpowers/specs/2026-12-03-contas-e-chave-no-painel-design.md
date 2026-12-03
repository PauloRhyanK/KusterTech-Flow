# Contas e chave de API no painel — desenho

Data: 03/12/2026 · Estado: desenho de tela aprovado (`2026-12-03-contas-e-chave-no-painel-desenho.html`); spec
aguardando revisão do dono.

## Objetivo

O dono configura pelo painel do Flow, sem SSH, tudo o que muda no dia a dia das contas da Fábrica:

- colocar, trocar e apagar a **chave de API da Anthropic**;
- **editar cada conta**: nome, modelos liberados, modelo padrão e posição na ordem (ligar e desligar já existe).

Continua com a fila de contas e a chave de API (spec `2026-12-01-fila-de-contas-e-chave-de-api-design.md`, PR #390, no
ar desde 03/12/2026). Esta spec substitui o §4 daquela ("A chave na oficina") no que diz onde a chave mora.

## Decisões do dono (03/12/2026)

| # | Decisão |
|---|---------|
| C1 | A chave de API mora **cifrada no banco do Flow**, como os tokens dos Sistemas conectados (D83), com `FLOW_CHAVE_DOS_SEGREDOS`. O arquivo `/etc/fabrica/chaves/<usuário>.env` deixa de existir. |
| C2 | Escopo desta entrega: a chave + editar contas. Ficam de fora: qual worker usa qual conta, criar conta nova pelo painel e a linha de saúde da conta. |
| C3 | Preparação única na oficina (usuário `fabrica-api`, sudoers, worker) é feita pelo agente por SSH, uma vez; não é configuração do dia a dia e não vai para o painel. |

## Desenho

### 1. Dados

Em `ContaDeExecucao`, uma migration só (timestamp depois da última do main):

- `chaveApiCifrada String?`: saída de `cifrarSegredo(chave, 'conta-de-execucao:<chave da conta>', ...)`
  (`src/lib/segredos.ts`). O contexto amarra a cifra à conta: copiar o valor para outra linha não decifra.
- `chaveApiFinal String?`: os 4 últimos caracteres, para a tela.
- `chaveApiTrocadaEm DateTime?` e `chaveApiTrocadaPorId String?`.

Só contas `tipo = 'api'` podem ter esses campos preenchidos (o serviço recusa nas outras).

### 2. Serviço (A16)

Em `src/modules/fabrica-operacao/service.ts`, todas com `exigirPermissao(sujeito, 'configuracoes.gerenciar')` e
relendo a conta atual antes de gravar:

- `salvarChaveDaApi(sujeito, conta, chave)`: a conta existe e é `api`; a chave, sem espaços nas pontas, casa com
  `^sk-ant-[A-Za-z0-9_-]{20,}$`. Cifra e grava os quatro campos. Sem `FLOW_CHAVE_DOS_SEGREDOS`, recusa com a mensagem
  que já existe (`MENSAGEM_SEM_CHAVE`).
- `apagarChaveDaApi(sujeito, conta)`: limpa os quatro campos e **desliga** a conta na mesma transação.
- `alternarConta` (já existe): passa a recusar **ligar** uma conta `api` sem chave ("Salve a chave antes de ligar").
- `editarConta(sujeito, conta, { rotulo, modelos, modeloPadrao })`:
  - `rotulo` com 1 a 40 caracteres;
  - `modelos` não vazia, sem repetição, só modelos do catálogo do executor (`MODELOS` em `contas.ts`, filtrados pelo
    executor);
  - `modeloPadrao` ∈ `modelos`.
- `moverConta(sujeito, conta, 'acima' | 'abaixo')`: troca a `ordem` com a vizinha, numa transação. Na ponta, não faz
  nada.

Cada gravação registra um `EventoOperacional` (`entidade = 'conta'`, tipos `chave_api_salva`, `chave_api_apagada`,
`conta_editada`, `conta_movida`), com quem fez e, para a chave, só o final. **O valor nunca entra em evento, log,
retorno de função usada por tela ou mensagem de erro.**

### 3. Roteamento

Uma conta `api` só conta como livre se estiver ligada, **tiver chave** e estiver abaixo do teto da demanda (o resto
de `decidirPelaFila` não muda). Sem chave, o motivo é `desligada`, e o cartão "Contas" da demanda mostra "Chave de API
sem chave configurada".

Uma conta de assinatura que perdeu o modelo escolhido da demanda conta como não livre para essa demanda (a próxima
da fila é usada, ou a demanda espera).

### 4. A chave até o Claude

- A API do worker manda a chave **aberta** só na resposta que entrega uma tarefa ou turno atribuído a uma conta `api`,
  num campo `chaveApi` ao lado de `orcamentoUsd`. Nenhuma outra resposta a contém. A conversa é local na oficina
  (worker → `127.0.0.1:13000`).
- O worker nunca grava a chave: ela fica só na memória da tarefa e é repassada ao auxiliar pela **entrada padrão, por
  um pipe** (primeira linha = a chave; o resto = a entrada que já existe, quando há). Nunca por argumento, variável de
  ambiente do `sudo` ou arquivo temporário. O worker mascara a chave em tudo o que guarda ou envia de volta (saída,
  resumo, erro).
- O auxiliar (`fabrica_agente.py`):
  - sabe quais usuários são de chave por **`/etc/fabrica/contas-api`** (dono `root:root`, modo `0644`, um usuário por
    linha), aberto sem seguir atalho e conferido no descritor como hoje;
  - para um usuário dessa lista e executor `claude`, `rodar` lê a primeira linha da entrada como a chave, confere o
    mesmo formato e a põe só em `ANTHROPIC_API_KEY` do processo; sem chave válida, recusa;
  - para qualquer outro usuário, continua recusando chave paga (P3);
  - `conferir` devolve `"api": true` para usuário da lista com executor `claude`, sem ler chave nenhuma;
  - o mascaramento da saída e a recusa de `entregar` com a chave dentro continuam iguais.
- Sai o código que lê `/etc/fabrica/chaves/` (auxiliar, README e testes).

### 5. Telas (desenho aprovado)

- **Fábrica → Cotas:**
  - cada cartão ganha "Editar";
  - o cartão da conta `api` mostra "Sem chave configurada" (estado de atenção) ou "chave …4f2a" e o gasto em US$ de
    7 dias (soma de `custoUsd` das execuções e turnos na conta) no lugar dos tokens;
  - sem chave, a chave liga/desliga fica travada.
- **Folha "Editar conta":**
  - campos nome, modelos liberados (opções do catálogo do executor), modelo padrão (só os liberados) e posição
    (↑ ↓, "2ª de 6");
  - na conta `api`, mais o bloco da chave: "Chave configurada · termina em …4f2a · trocada em 03/12 por Paulo" com
    "Trocar" e "Apagar"; sem chave (ou em "Trocar"), um campo de senha e "Salvar chave";
  - "Apagar" pede confirmação ("As demandas com a chave na fila vão esperar outra conta.").
- Quem não tem `configuracoes.gerenciar` vê os cartões sem "Editar".
- No celular, a folha ocupa a tela.
- Conferência no navegador antes da entrega (D74).

### 6. Preparação única na oficina (C3)

Feita pelo agente, por SSH, depois do merge e da atualização do kit:

- criar o usuário `fabrica-api` (sem login, como os outros) e a pasta `/srv/fabrica-agente-fabrica-api`;
- liberar no sudoers do `fabrica-worker`;
- criar `/etc/fabrica/contas-api` com `fabrica-api`;
- pôr `{"chave":"fabrica-api","tipo":"api"}` no `FABRICA_CONTAS` do worker da oficina-1 e reiniciá-lo;
- conferir: `fabrica-agente conferir claude` como `fabrica-api` devolve `"api": true`.

Depois disso, o único passo do dono é colar a chave no painel e ligar a conta.

## Testes

- **Unitários (antes do código):** validação da edição (rótulo, modelos do catálogo, padrão entre os liberados);
  formato da chave; conta `api` sem chave não é livre na fila; conta sem o modelo escolhido não é livre.
- **Integração:**
  - salvar, trocar e apagar a chave com e sem permissão;
  - a chave gravada não é o texto aberto, e decifra só com o contexto da própria conta;
  - apagar desliga a conta;
  - ligar sem chave é recusado;
  - editar e mover com e sem permissão;
  - a resposta do worker traz `chaveApi` só para a conta `api`;
  - os eventos não contêm a chave.
- **Componentes:** a folha de edição (campos, bloco da chave nos dois estados, confirmação de apagar) e o cartão `api`.
- **Worker e auxiliar (Python):**
  - a chave vai por pipe, nunca em argumento, ambiente ou arquivo;
  - a chave é mascarada na saída;
  - um usuário fora de `contas-api` recusa a chave;
  - um `contas-api` com atalho, dono ou modo errado é recusado;
  - `conferir` devolve `api` só para quem está na lista.
- **Navegador:** a aba Cotas e a folha no desktop e no celular.

## Aceite

Na oficina, depois da preparação:

1. o dono cola a chave no painel e liga a conta;
2. uma demanda com fila `Claude reserva → Chave de API` e teto baixo, com a reserva forçada a ficar sem cota, roda
   na chave;
3. confere-se o gasto subindo, a parada no teto e a volta para a reserva;
4. por fim, apagar a chave desliga a conta, e a demanda espera.

## Fora do escopo

- Escolher pelo painel qual worker usa qual conta (`FABRICA_CONTAS`).
- Criar conta nova pelo painel e fazer login de assinatura pelo painel.
- A linha de saúde da conta na oficina.
- Chaves da OpenAI e do Google.
