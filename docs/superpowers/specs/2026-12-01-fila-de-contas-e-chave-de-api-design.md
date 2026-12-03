# Fila de contas e chave de API na Fábrica — desenho

Data: 01/12/2026 · Estado: aprovado na conversa, aguardando revisão da spec escrita.

## Objetivo

O dono escolhe, numa demanda ou numa sessão do Estúdio, **com qual executor e modelo começar** e **em quais contas, em
que ordem**, o trabalho roda. Uma **chave de API da Anthropic** pode entrar nessa fila como reserva, só com autorização
explícita na própria demanda e com teto de gasto em dólares.

Caso que serve de aceite: "uma feat grande usa a Claude reserva; se a cota da reserva acabar, usa a chave de API até a
cota voltar, e então volta para a reserva".

## Como é hoje (main em 01/12/2026)

- Demanda e Estúdio guardam só `modeloEscolhido` = `executor:modelo` (`src/modules/fabrica-operacao/contas.ts`).
- A conta é escolhida pelo roteador (`decidir`, `decidirNoEstudio`, `paraOWorker` em
  `src/modules/fabrica-operacao/roteamento.ts`): primeira conta ligada e livre pela `ordem`; as contas do mesmo executor
  trabalham juntas (D6). Sem conta livre, a tarefa espera.
- A escolha do dono vale só para implementação, leitura e desenho (D2); planejar, revisar e criticar seguem a `MATRIZ`.
- Não existe chave de API. Toda conta é assinatura com login = usuário Unix na oficina (`ContaDeExecucao`).

## Decisões do dono (01/12/2026)

| # | Decisão |
|---|---------|
| F1 | A chave de API é autorizada **na demanda**, marcando-a na fila, com **teto em US$ obrigatório**. Sem a chave na fila, ela nunca é usada. |
| F2 | Só a chave da **Anthropic** agora. O desenho não impede OpenAI/Google depois, mas nada deles é construído. |
| F3 | A **fila de contas é montada pelo dono**, por demanda. A demanda só usa contas da fila e sempre volta para a primeira com cota. |
| F4 | A fila vale para **todas as tarefas da demanda, menos verificar** (amplia D2 quanto à conta). |
| F5 | **Um executor por demanda**: a fila só tem contas do executor do modelo escolhido. |
| F6 | Abordagem A: a chave é uma **conta do tipo `api`** em `ContaDeExecucao`, rodando num usuário Unix próprio (`fabrica-api`). |

Abordagens descartadas: injetar a chave em qualquer conta pelo auxiliar (a chave circula entre usuários e o auxiliar
ganha um caminho sensível); gateway intermediário tipo LiteLLM (peça nova para manter, exagero para uma chave).

## Desenho

### 1. Dados

- `ContaDeExecucao.tipo`: `assinatura` (padrão, todas as atuais) ou `api`.
- Na demanda e na sessão do Estúdio, ao lado de `modeloEscolhido`:
  - `filaDeContas String[]` (vazia = comportamento atual);
  - `tetoApiUsd Decimal?` (obrigatório quando a fila contém uma conta `api`);
  - o gasto na chave é a soma do custo das execuções da demanda (ou sessão) que rodaram em conta `api`. Cada execução
    nessa conta grava `custoUsd`; o plano decide se é campo novo na execução ou reaproveita um existente.
- Demanda criada a partir de uma sessão do Estúdio herda fila e teto da sessão.
- Uma migration só, com timestamp posterior à última do main.

### 2. Validação da fila (regra pura, `model.ts` do módulo)

- Toda conta da fila existe, está ligada e é do executor do `modeloEscolhido` (F5).
- Contas de assinatura da fila precisam ter o modelo escolhido na lista `modelos`; a conta `api` aceita os modelos do
  executor que o dono liberou nela.
- Sem repetição.
- Conta `api` na fila ⇒ `tetoApiUsd > 0`. Sem conta `api`, `tetoApiUsd` é ignorado.
- Fila exige `modeloEscolhido`.

### 3. Roteamento

Função pura nova `decidirPelaFila` em `roteamento.ts`, chamada por `decidir` e `decidirNoEstudio` quando a fila não está
vazia:

- Para qualquer tarefa menos `verificar` (F4), percorre a fila em ordem e escolhe a **primeira conta livre**:
  - assinatura: livre = declarada por algum worker e sem `semCotaAte` futuro;
  - `api`: livre = declarada, sem erro de crédito/limite recente e **gasto da demanda < teto**.
- O modelo segue a regra atual: implementação, leitura e desenho usam o `modeloEscolhido`; planejar, revisar e criticar
  usam o modelo da `MATRIZ`, mas na conta da fila. Se a conta da fila não tiver o modelo da `MATRIZ`, usa o
  `modeloEscolhido` (o plano confirma com teste).
- A decisão é refeita a cada tarefa; por isso, quando a reserva volta da cota, a próxima tarefa já sai nela.
- Escolher uma conta que não é a primeira da fila é **troca registrada** (`trocou`, motivo `sem_cota`, `desligada` ou
  novo `teto`).
- Nenhuma conta livre na fila ⇒ **espera** (com `voltaEm` = a primeira volta de cota conhecida, ou null). Nunca sai da
  fila nem de executor.
- Fila vazia ⇒ comportamento atual, sem mudança alguma (D6 intacta), com teste que prova isso.
- `paraOWorker`: com fila, o worker só pega a tarefa se tiver a conta escolhida; não vale a regra "outra conta do mesmo
  executor serve", que vale só sem fila.
- A conta `api` **nunca** é escolhida pelo roteamento comum (sem fila), nem como reserva de D1.

### 4. A chave na oficina

- Usuário Unix `fabrica-api` na oficina-1, no auxiliar (`sudoers`) e no `FABRICA_CONTAS` do worker dessa máquina.
- A chave fica em `/etc/fabrica/chaves/<usuário>.env` (aqui `fabrica-api.env`), com dono `root`, grupo do usuário
  (`root:fabrica-api`) e modo `0640`: o usuário lê, mas não reescreve. **O dono cria o arquivo e coloca a chave.** O
  auxiliar só aceita o arquivo do próprio usuário (o caminho nunca vem de argumento), aberto sem seguir atalho e
  conferido no descritor (arquivo comum, um nome só, dono, grupo e modo exatos); fora disso recusa a execução. Pasta
  das chaves fechada ou ausente conta como "sem chave" e não afeta as contas de assinatura.
- Do arquivo passa ao processo só `ANTHROPIC_API_KEY`, e só quando o executor é o `claude`. Os outros usuários
  continuam recusando chave paga (P3). O `conferir` mostra só `"api": true/false`; o worker declara a conta `api` só
  com `"api": true` (o login de assinatura não conta para ela).
- O processo do Claude na conta `api` tem a chave no ambiente (inevitável para a CLI usá-la); o isolamento continua
  sendo o usuário Unix sem token e a casa descartável. "O agente não lê nem escreve a chave" refere-se a quem
  implementa e orquestra (os agentes que constroem o Flow), que nunca abre nem cria esse arquivo.
- O Flow guarda só a linha `ContaDeExecucao` (`chave = 'fabrica-api'`, `tipo = 'api'`). A chave nunca entra no banco,
  em log, registro de execução, tela ou repositório.
- Custo: o worker lê o custo devolvido pelo `claude -p` em JSON e o envia junto do resultado da execução.
- Se a CLI aceitar um limite de gasto por execução, o worker passa o que resta do teto. Se não aceitar, uma tarefa já
  iniciada pode ultrapassar o teto; a próxima não começa. O plano confere isso na CLI instalada.
- Erro de crédito/limite da Anthropic na chave marca a conta como sem cota pelo mesmo caminho das assinaturas.

### 5. Avisos (Telegram)

Por demanda, uma mensagem em cada evento:

- passou a usar a chave de API;
- chegou a 80% do teto;
- bateu no teto (a demanda espera);
- voltou para uma conta de assinatura.

### 6. Telas

- Campo "Quem faz o trabalho" (demanda e Estúdio): modelo inicial (como hoje), fila de contas do executor em ordem
  (adicionar, remover, reordenar) e, se a chave entrar, o teto em US$.
- Tela da demanda: "Rodando agora: Claude reserva" ou "Chave de API · US$ 12,40 de 50"; o histórico de trocas que já
  existe. Só o dono muda fila e teto (subir o teto destrava a demanda que esperava).
- O desenho das telas é aprovado antes do código e conferido no navegador (D74).

### 7. Autorização

Server Actions validam sessão (`redirect('/entrar')`) e delegam ao serviço, que chama `exigirPermissao(...)` e revalida
o estado atual (a conta existe e está ligada, o teto é válido) antes de gravar fila e teto (A16).

## Testes

- **Unitários (escritos antes):** `decidirPelaFila` — primeira livre, volta para a primeira quando a cota volta, teto
  atingido, erro da chave, fila toda sem cota (espera com `voltaEm`), planejar/revisar com modelo da `MATRIZ`, `verificar`
  ignora a fila; fila vazia igual a hoje; conta `api` nunca escolhida sem fila; `paraOWorker` com fila; validação da
  fila (F5, teto obrigatório, repetição, modelo ausente).
- **Integração:** salvar fila e teto pelo serviço com permissão e sem permissão; gasto somado por demanda; herança da
  sessão do Estúdio para a demanda.
- **Navegador:** o campo de fila e a linha "Rodando agora" na demanda.

## Aceite

O caso do dono, na oficina: uma demanda com fila `fabrica-reserva → fabrica-api` e teto baixo; a reserva é forçada a
ficar sem cota; confere-se a troca registrada, os avisos, o gasto subindo, a parada no teto e a volta para a reserva
quando a cota volta.

## Fora do escopo

- Chaves da OpenAI e do Google.
- Teto global ou mensal da chave (só por demanda).
- Fila com mais de um executor.
- Pedir autorização na hora pelo Telegram.
- A tela de cotas do P3f.
