# Várias chaves de API, cada uma com o seu teto — desenho

Data: 03/12/2026 · Estado: desenho de tela aprovado (`2026-12-03-varias-chaves-de-api-desenho.html`); spec aguardando
revisão do dono.

## Objetivo

O dono cadastra **mais de uma chave de API da Anthropic** pelo painel. Cada chave é uma conta própria, que entra na fila
das demandas com **o seu próprio teto em US$**. Continua os PRs #390 (fila e teto) e #395 (chave e contas pelo painel).

## Como é hoje (main em 03/12/2026)

- Há uma conta de API só, `fabrica-api`, criada por migration. Contas novas só nascem por migration.
- Cada conta é um usuário Unix na oficina. O worker anuncia ao Flow as contas do seu `FABRICA_CONTAS`, e uma conta `api`
  só é anunciada se o usuário estiver em `/etc/fabrica/contas-api`.
- Demanda e ideia têm um teto só (`tetoApiUsd`), e o gasto somado é o de todas as execuções em conta `api`.
- A demanda roda uma execução por vez na chave (`chaveOcupada`).

## Decisões do dono (03/12/2026)

| # | Decisão |
|---|---------|
| V1 | Mais chaves pelo painel: botão "Adicionar chave de API" na aba Cotas, com nome e chave. |
| V2 | **Um teto por chave** em cada demanda (e ideia do Estúdio); assinatura não tem teto. |
| V3 | Abordagem A: cada chave ocupa uma **vaga** preparada na oficina (usuário Unix `fabrica-api-N`). O agente prepara as vagas uma vez por SSH; o dono nunca precisa de SSH. |

Abordagem descartada: várias chaves no mesmo usuário `fabrica-api`. Ela separaria "conta" de "usuário da oficina", o
que mexe no worker, no roteamento e na regra "uma conta pertence a um worker". Além disso, duas chaves nunca rodariam
juntas.

## Desenho

### 1. Vagas

- **Vaga** é um usuário Unix `fabrica-api-2`, `fabrica-api-3`… preparado na oficina como a `fabrica-api`:
  - pasta própria;
  - sudoers;
  - linha em `/etc/fabrica/contas-api`;
  - entrada `"tipo":"api"` no `FABRICA_CONTAS` de um worker.
- O worker anuncia a vaga como qualquer conta. Para o Flow, **vaga livre** é uma conta anunciada por algum worker que não
  tem linha em `ContaDeExecucao`.
- O Flow não guarda lista de vagas. O que manda é o que os workers anunciam.
- Regra pura, `vagasLivres(anunciadas, cadastradas)`: devolve as chaves anunciadas, sem linha, cujo nome casa com
  `^fabrica-api-\d+$`, em ordem numérica.

### 2. Adicionar e remover (serviço, A16)

Todas as funções abaixo exigem `exigirPermissao(sujeito, 'configuracoes.gerenciar')` e revalidam o estado atual antes
de gravar.

- `adicionarChaveDaApi(sujeito, { rotulo, chave })`:
  - pega a primeira vaga livre;
  - sem vaga, recusa com "Sem vaga na oficina. Peça mais vagas.";
  - cria a linha `ContaDeExecucao` com:
    - `chave` = a vaga, `tipo = 'api'`, `executor = 'claude'`;
    - `modelos` = os do catálogo do Claude, `modeloPadrao = 'sonnet'`;
    - `ordem` = maior + 1, `ligada = true`;
    - a chave cifrada como no #395 (mesmo formato, contexto `conta-de-execucao:<vaga>`).
  - A criação usa uma transação que trava a escolha da vaga, para que dois cliques não peguem a mesma.
  - Registra o evento `conta_criada` (sem a chave).
- `removerContaDaApi(sujeito, conta)`:
  - só para contas `api` diferentes de `fabrica-api`;
  - recusa se alguma demanda ou ideia **não encerrada** tiver a conta na fila, com a mensagem "Em uso na fila de:
    <títulos, até 3>.";
  - fora disso, apaga a linha, o que libera a vaga;
  - as execuções antigas guardam a conta como texto e não mudam;
  - registra o evento `conta_removida`.
- Editar, trocar e apagar a chave, ligar e desligar: tudo como no #395.

### 3. Teto por chave (dados)

- Demanda e ideia passam de `tetoApiUsd Decimal?` para `tetosApiUsd Json` no formato `{ "<conta api>": <US$> }`.
- Migration única:
  - converte `tetoApiUsd` em `{ "fabrica-api": valor }` onde a fila tem `fabrica-api`;
  - depois apaga `tetoApiUsd`.
- Validação da fila (regra pura):
  - toda conta `api` da fila tem teto ≥ `TETO_MINIMO_USD`;
  - teto de conta que não está na fila, ou que não é `api`, é recusado.
- Herança da ideia para a demanda: os tetos vão junto, filtrados pelas contas que ficaram na fila.

### 4. Roteamento e gasto

- O gasto é somado **por conta** (`gastoNaChave(tx, alvo) → Map<conta, US$>`), por demanda ou por ideia.
- Em `decidirPelaFila`, uma conta `api` é livre se:
  - está ligada e tem chave;
  - o gasto dela na demanda é menor que o teto dela;
  - não tem execução aberta **dela** na demanda (`ocupadas: Set<conta>`).
- Uma chave que bateu no teto é pulada com o motivo `teto`, e a fila segue para a próxima.
- O `orcamentoUsd` enviado ao worker é o que resta do teto **daquela** conta.
- Duas chaves diferentes podem rodar ao mesmo tempo na mesma demanda. A mesma chave, uma tarefa por vez.

### 5. Avisos

Os avisos `chave_80` e `teto` passam a ser por conta, com o campo `conta` no aviso, uma vez por conta. `passou_para_chave`
e `voltou_para_assinatura` continuam iguais e citam a conta.

### 6. Telas (desenho aprovado)

- **Cotas:**
  - os cartões das chaves novas aparecem com "Editar" e, na folha, "Remover conta" com confirmação;
  - o bloco "+ Adicionar chave de API" mostra "N vagas livres" quando há vaga, e "Sem vaga na oficina" quando não há;
  - a folha "Nova chave de API" pede nome (1 a 40 caracteres) e chave (`type="password"`).
- **Nova demanda, ideia do Estúdio e "Mudar":**
  - cada chave na fila tem o seu campo "até US$", obrigatório;
  - o bloco de teto único embaixo da fila sai.
- **Cartão "Contas" da demanda:** uma linha com barra por chave, no formato "Chave X · US$ 4,10 de 20", com o selo
  "teto" quando a chave chegou ao limite.
- Conferência no navegador antes da entrega (D74), no desktop e no celular.

### 7. Preparação na oficina (agente, por SSH)

- Criar as vagas `fabrica-api-2`, `fabrica-api-3` e `fabrica-api-4` na oficina-1, do mesmo jeito que a `fabrica-api`:
  - `useradd`;
  - pasta `/srv/fabrica-agente-<vaga>`;
  - regra de sudoers validada com `visudo -cf`;
  - linhas em `/etc/fabrica/contas-api`;
  - entradas no `FABRICA_CONTAS`, seguidas do reinício do worker.
- Conferir que o Flow vê "3 vagas livres".
- O README do worker ganha "Como criar mais vagas".

## Testes

- **Unitários (antes do código):**
  - `vagasLivres`: ordem numérica; ignora contas fora do padrão e contas já cadastradas.
  - Validação da fila com teto por conta: falta o teto de uma `api`; teto abaixo do mínimo; teto de conta fora da fila
    ou de assinatura.
  - `decidirPelaFila`:
    - pula só a chave que bateu no teto;
    - pula só a chave ocupada;
    - manda `orcamentoUsd` com o restante da conta escolhida;
    - fila vazia igual a hoje.
  - Avisos por conta, uma vez por conta.
- **Integração:**
  - adicionar com e sem permissão;
  - sem vaga;
  - dois "adicionar" em paralelo não pegam a mesma vaga;
  - remover recusado com fila em uso e permitido sem uso;
  - `fabrica-api` não remove;
  - a migration converte o teto antigo;
  - gasto por conta;
  - herança dos tetos da ideia para a demanda.
- **Componentes:**
  - bloco de adicionar, nos dois estados;
  - folha nova;
  - "Remover conta" com confirmação;
  - campo "até US$" por chave na fila;
  - cartão da demanda com uma barra por chave.

## Aceite

Na oficina, com as vagas criadas:

1. adicionar "Chave do cliente X" pelo painel;
2. criar uma demanda com a fila `Claude reserva → Chave de API (US$ baixo) → Chave do cliente X (US$ baixo)`;
3. conferir:
   - a primeira chave para no teto dela e a fila passa para a segunda;
   - as duas barras sobem separadas;
   - remover a chave do cliente X é recusado enquanto a demanda está em andamento.

## Fora do escopo

- Criar vagas pelo painel (a criação de usuário Unix continua com o agente, por SSH).
- Teto global ou mensal por chave, somando todas as demandas.
- Contas de assinatura novas pelo painel.
- Chaves da OpenAI e do Google.
