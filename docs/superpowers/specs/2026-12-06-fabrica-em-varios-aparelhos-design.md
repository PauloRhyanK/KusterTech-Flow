# Fábrica em vários aparelhos — desenho

Data: 06/12/2026. Desenho da tela: [`2026-12-06-fabrica-em-varios-aparelhos-desenho.html`](2026-12-06-fabrica-em-varios-aparelhos-desenho.html).

## O que o dono pediu

A Fábrica tem uma casa só (o Flow), mas os workers rodam em aparelhos diferentes: a oficina, o Mac do dono e,
depois, uma VPS. Cada aparelho tem o seu jeito (o Mac some quando a tampa fecha) e a Fábrica trata isso sem travar
demanda. O login das contas de IA é feito uma vez por aparelho e todos os workers dali usam as mesmas contas.

## Decisões do dono (06/12/2026)

| #   | Decisão                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | O Mac roda agentes **e** verificação.                                                                                                                                                                                    |
| A2  | No Mac o agente roda numa **caixa fechada** (contêiner): só enxerga a pasta da tarefa e o login da IA.                                                                                                                   |
| A3  | **Sem teto novo** de tarefas simultâneas por conta. Continua valendo o que já existe: a regra que manda certas tarefas para certas contas e a fila de contas (acabou a cota de uma, vem a próxima).                      |
| A4  | Tampa fechada com tarefa no meio: a Fábrica **espera o Mac 15 minutos**. Voltou nesse tempo, continua de onde parou. Não voltou, a parte vai para outro aparelho. Em nenhum caso conta como erro nem vai para o Decidir. |

## O que impede isso hoje

| Hoje                                                                                                                                                                                      | Onde                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Conta = usuário Unix (`fabrica`, `fabrica-reserva`, `fabrica-api-N`), com sudoers. O auxiliar mata todos os processos do usuário antes e depois de cada execução: uma conta, um worker só. | `fabrica_agente.py` (`matar`), `workspace.py` (`AgenteIsolado`)    |
| O Flow dá a conta declarada por dois workers ao mais antigo.                                                                                                                              | `service.ts` (`contextoDeContas`)                                  |
| Um token `fw_` por worker, criado por script dentro do contêiner do Flow.                                                                                                                 | `service.ts` (`criarWorker`, `autenticarWorker`)                   |
| O Flow não sabe o que é um aparelho: a tela lista workers soltos.                                                                                                                         | `WorkerDaFabrica`, `painel.ts`                                     |
| Reserva de 120 s, sinal a cada 30 s. Passou disso, o sinal volta `obsoleto` e a execução é cancelada, mesmo que ninguém a tenha pego.                                                     | `reserva.ts`, `service.ts` (`renovarReserva`)                      |
| Execução perdida vira `reconciliar`; sem nada entregue, volta como `falha_tecnica` e conta como falha. Na 5ª geração a etapa bloqueia e vai ao dono.                                      | `worker.py` (`_executar`), `service.ts` (`reatribuirVencida`)      |
| O auxiliar depende de `/proc`, `sudo`, `/srv`, `/opt` e do login em arquivo. No macOS o login do Claude fica no Chaveiro.                                                                 | `fabrica_agente.py`                                                |
| Instalação só por systemd.                                                                                                                                                                | `fabrica/servico/`                                                 |
| A vaga de verificação por máquina (`flock`) e o Docker já funcionam no macOS. Não mudam.                                                                                                   | `vaga.py`                                                          |

## Desenho

### 1. Aparelho

Tabela nova `AparelhoDaFabrica`: `nome` (único), `portatil` (boolean), `tokenHash` (opcional), `criadoPorId`,
`criadoEm`, `revogadoEm`. `WorkerDaFabrica` ganha `aparelhoId` (opcional).

- **Token do aparelho** (`fa_…`): um por aparelho. Cada worker manda `Bearer fa_<segredo>.<vaga>` (vaga de 1 a 8). O
  Flow acha o aparelho pelo segredo e usa (criando na primeira vez) o worker `<aparelho>-<vaga>`. Daí para a frente
  tudo segue igual: a reserva, a geração e a tela continuam por worker. Nenhuma rota muda.
- Os workers de hoje (`oficina-1..3`) mantêm os tokens `fw_`. A migration cria o aparelho `oficina` (fixo, sem
  token) e liga os três a ele. Nada é reiniciado na oficina.
- Script: `fabrica-operacao aparelho-criar <nome> [--portatil]` (mostra o token uma vez) e `aparelho-revogar`.
  Revogar o aparelho revoga os workers dele.

### 2. Agente na caixa

Classe nova `AgenteEmCaixa` em `workspace.py`, com a mesma interface de `AgenteIsolado` (`receber`, `entregar`,
`limpar`, `comando`, `conferir`, `matar`, `limpar_tudo`). Escolhida por `FABRICA_ISOLAMENTO=caixa`; o padrão
continua `usuario` (a oficina não muda).

- Imagem `fabrica-agente` (`fabrica/aparelho/Dockerfile`): Node, pnpm, Python, git e os executores em
  `/opt/{claude,codex,agy}` (do root, versões fixas), mais o `fabrica_agente.py` de sempre. Dentro da caixa ele roda
  como usuário comum e faz o que já faz: casa descartável, pacote tar, limites, binário só do root.
- Cada chamada é um `docker run --rm` sem privilégio, sem o socket do Docker e sem nada do Mac montado, a não ser
  dois volumes: o da execução e a pasta do login da conta.
- O `matar` do auxiliar só alcança os processos da própria caixa. Acaba o motivo de "uma conta, um worker".
- O worker roda fora da caixa, como o usuário do aparelho, com os tokens do Flow e do GitHub em arquivos 0600.
- A verificação continua nos contêineres de hoje, lançados pelo worker.

### 3. Login uma vez por aparelho

- As contas do aparelho ficam em `~/.fabrica/contas/<chave>/` (0700). A `<chave>` é a mesma do Flow (`fabrica`,
  `fabrica-reserva`, `fabrica-codex`, `fabrica-agy`). A pasta é a "casa real" do agente dentro da caixa.
- `fabrica/aparelho/entrar <chave> <executor>` abre a caixa com essa pasta e roda o login do executor (o dono cola o
  código no navegador). Feito uma vez, vale para todos os workers do aparelho.
- O worker declara `X-Fabrica-Isolamento: caixa` ao pedir tarefa. O Flow guarda isso junto das contas declaradas. Em
  `contextoDeContas`, conta declarada por worker de caixa vale para **todos** os workers de caixa que a declararam;
  entre os workers de usuário Unix continua a regra do mais antigo.
- O roteamento, as cotas e a fila de contas não mudam (A3).
- **Risco a provar primeiro (tarefa 1 do plano):** duas execuções ao mesmo tempo com o mesmo login, uma renova o
  acesso e a outra fica com o antigo. Prova: duas caixas com a mesma conta rodando até passar da renovação. Se
  quebrar, a renovação passa a ser feita por um só lugar do aparelho (o worker confere e renova o login antes de
  cada execução, sob trava de arquivo, e as caixas recebem a credencial só para leitura).
- Contas de chave de API (`fabrica-api-N`) ficam fora desta rodada: seguem só na oficina.

### 4. Aparelho que some (A4)

Constante `ESPERA_DO_PORTATIL_MS = 15 min`, contada do último sinal. Só vale para worker de aparelho `portatil`.

- **Sinal:** `renovarReserva` aceita o sinal de reserva vencida quando a geração é a mesma, a execução está aberta
  e o último sinal tem menos de 15 min. O Mac acorda, manda o sinal e segue: os processos da caixa ficaram
  congelados e continuam.
- **Reatribuição:** `reatribuirVencida` só pega execução de worker portátil depois dos 15 min. De aparelho fixo,
  continua em 2 min.
- **Depois da espera:** vale o que já existe. Outro worker recebe o `reconciliar`; sem nada entregue, o motivo
  "reconciliação: nada entregue" já é falha da máquina (`falhas.ts`): a etapa volta à fila sem contar falha de
  código, sem gastar orçamento e sem ir ao Decidir (teto de segurança de 10 seguidas, o de hoje).
- Os turnos de planejamento, crítica e teste têm reserva própria e seguem com 2 min: são curtos e repetir é seguro.
- **No Mac:** o worker roda sob `caffeinate -is` (ligado na tomada, não dorme sozinho; fechar a tampa dorme). Se,
  ao acordar, o executor falhar por rede, o resultado é falha da máquina (PR #419), nunca de código.
- **Não muda nesta rodada:** a reserva vencida continua sendo tratada quando algum worker pede tarefa. Com mais
  aparelhos pedindo a cada 30 s, isso melhora sozinho.

### 5. Tela Operação

A seção "Máquinas" vira "Aparelhos": um cartão por aparelho com os workers dentro (ver o desenho).

- Estados do worker: livre, ocupado, e os de hoje.
- Portátil sem sinal com tarefa, dentro dos 15 min: "Dormindo · espera até 14:32" (luz de atenção).
- Portátil sem sinal e sem tarefa, ou depois da espera: "Fora do ar" em cinza. **Não** entra nos problemas de saúde
  nem conta como máquina parada: é o normal dele.
- Fixo sem sinal: como hoje ("Sem sinal há …", problema de saúde).
- `painel.ts` continua sendo a regra pura; `queries.ts` passa o aparelho de cada worker.

### 6. Subir com um comando

`fabrica/aparelho/subir --nome mac --workers 2 --flow <endereço>`:

1. confere Python ≥ 3.13.4, Docker e o token em `~/.fabrica/token` (0600);
2. constrói a imagem `fabrica-agente` se faltar;
3. escreve `~/.fabrica/worker-<n>.env` (`FABRICA_ISOLAMENTO=caixa`, `FABRICA_VAGA=<n>`, raiz própria por worker,
   `FABRICA_VERIFICACOES_POR_MAQUINA=2` no Mac);
4. instala e liga um serviço por worker: `launchd` no macOS (`~/Library/LaunchAgents/tech.kuster.fabrica.worker-<n>.plist`), systemd de usuário no Linux;
5. mostra as contas com login e o que falta (`entrar`).

`fabrica/aparelho/parar` desliga e remove os serviços. O teste no navegador, a transcrição e o MCP do navegador
continuam só na oficina.

## Ordem de entrega

1. **PR do Flow** (`src/**`, `prisma/**`, `scripts/**`): aparelho e token, contas compartilhadas, espera do
   portátil, tela. Um worker antigo segue funcionando sem nenhuma mudança.
2. **PR do kit** (`fabrica/**`, sensível: vai ao dono no Decidir): caixa, cabeçalhos, `subir`/`entrar`/`parar`,
   README. Só depois do PR 1 no ar (o Flow antigo não aceita o token do aparelho).
3. **Aceite no Mac**, com o OK do dono para criar o aparelho em produção.

## Testes

- Regras puras com teste antes: espera do portátil (`reserva.ts`), contas compartilhadas, estados do aparelho
  (`painel.ts`), leitura do token do aparelho.
- Integração: token do aparelho com vaga, sinal depois de 10 min (aceito) e de 16 min (obsoleto), reatribuição
  antes e depois dos 15 min, dois workers de caixa com a mesma conta recebendo tarefa.
- Worker (unittest): `AgenteEmCaixa` monta o `docker run` certo; token com a vaga; cabeçalho do isolamento.
- Tela conferida no navegador (D74).

## Pronto quando

- `subir` no Mac liga os workers e eles aparecem na Operação dentro do cartão "mac".
- Um worker do Mac pega e conclui uma tarefa real.
- Fechar a tampa no meio por menos de 15 min: a tarefa continua. Por mais: outro aparelho refaz, sem falha contada
  e sem cartão no Decidir.
- Dois workers do Mac rodam ao mesmo tempo com a mesma conta e um login só.

## Fora desta rodada

VPS (o mesmo `subir` serve; falta escolher a máquina), contas de chave de API fora da oficina, migrar a oficina para
a caixa, tela para criar aparelho (fica no script), varredura de reserva vencida pelo próprio Flow.
