# Oficina: máquina interna da KusterTech

A oficina é a máquina interna onde rodam a Fábrica de agentes, os runners do GitHub Actions e, quando a spec de publicação estiver aprovada, o KusterTech Flow. No futuro, roda também um banco de grafos. Ela não atende cliente ao vivo.

| Item       | Valor                                                                         |
| ---------- | ----------------------------------------------------------------------------- |
| Sistema    | Debian 13 (trixie), fuso America/Sao_Paulo, NTP ativo                         |
| CPU        | Intel i5-4440 (4 núcleos)                                                     |
| RAM        | 8 GB DDR3 (3 slots livres, máximo 32 GB)                                      |
| Disco      | SSD Kingston A400 120 GB (104 GB úteis em `/`)                                |
| Swap       | partição `/dev/sda5` de 5,7 GB, `vm.swappiness=10`                            |
| Docker     | `/var/lib/docker` no mesmo SSD, logs `json-file` com `max-size=10m` × 3       |
| journald   | `SystemMaxUse=200M` (`/etc/systemd/journald.conf.d/oficina.conf`)             |

## Como acessar

Só pela Tailscale. A porta 22 não abre na internet e nada é encaminhado no roteador.

```bash
ssh -i ~/.ssh/id_ed25519_dev_agents -o IdentitiesOnly=yes <usuario>@<ip-da-tailscale>
```

- SSH só por chave: `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`.
- ufw nega toda entrada por padrão e libera a porta 22 só na interface `tailscale0` e na rede local `<rede-local>` (acesso de emergência no próprio local).
- `unattended-upgrades` aplica as atualizações de segurança todos os dias.
- **Portas publicadas pelo Docker passam por cima do ufw.** Todo serviço da oficina publica só em `127.0.0.1` e chega à rede pela Tailscale (`tailscale serve`).

## O que roda

| O quê                       | Como                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Fábrica de agentes          | units de usuário do `devops`: `fabrica-fila` e um `fabrica-plano@<id>` por plano; estado em `~/fabrica`        |
| Warren                      | `warren.service` (usuário `agentops`); workspaces dos runs em `/home/agentops/.warren/data/local/workspaces`   |
| Runners do GitHub Actions   | 4 serviços `actions.runner.PauloRhyanK-CAIS.vps-runner*` em `~/actions-runner`, `-2`, `-3`, `-4`               |
| Builder buildx `cais`       | contêiner `buildx_buildkit_cais0`, com cache no volume `buildx_buildkit_cais0_state`                           |
| Limpeza diária              | `oficina-limpeza.timer`, às 04:00                                                                              |
| Métricas de desempenho      | `oficina-metricas.timer`, a cada minuto (ver [Medir o desempenho](#medir-o-desempenho))                       |
| Disco por dono              | `oficina-disco.timer`, a cada hora (ver [Arquivos de `/var/lib/oficina`](#arquivos-de-varliboficina))         |
| Backup externo              | `oficina-backup.timer`, às 03:30, ativo desde 18/11/2026 (ver [Backup](#backup-externo))       |
| KusterTech Flow             | preparado, ainda não publicado (ver [KusterTech Flow](#kustertech-flow))                                       |
| Doop (editor do Canvas, D85) | projeto compose `doop` em `~devops/doop`, rede sem saída, Tailscale Serve na 8445 (ver [Doop](#doop-editor-do-canvas)) |
| Paperclip (fila de entregas, opcional) | projeto compose `kustertech-paperclip` em `/opt/kustertech/paperclip` (unidade systemd `kustertech-paperclip`), API só em `127.0.0.1:13100` e Tailscale Serve na 8446; só a `web` do Flow entra na rede `kustertech-paperclip_default` e chama `http://paperclip:3100`, e só quando o `docker-compose.paperclip.yml` é copiado para `~devops/flow` e somado com `-f` (o atualizador faz isso sozinho se o arquivo existir). Sem ele o `docker-compose.oficina.yml` sobe normalmente, sem Paperclip e sem a rede; com ele, instale o projeto antes, senão o `up` falha por falta da rede (ver [guia do Paperclip](../guias/paperclip.md)) |

## Status da Fábrica

```bash
python3 -I ~/fabrica/kit/fabrica/scripts/coordenador.py status   # fila, vagas, reservas, travas e avisos
systemctl --user status fabrica-fila 'fabrica-plano@*'
journalctl --user -u 'fabrica-plano@<id>' -n 100
```

O retrato também aparece no Flow, em `/fabrica`, quando `FABRICA_CENTRAL_URL` está configurada. A operação completa está em [`fabrica/README.md`](../../fabrica/README.md).

> Em 19/11/2026 os dois planos pausados desde 04/11 e um plano já feito por fora saíram da fila com `coordenador.py remover --manter-arquivo`, e o plano do conector de portal ficou segurado (`coordenador.py soltar <id>` libera). Ver [`fabrica/README.md`](../../fabrica/README.md).

### Capacidade

Cada raia ocupa uma vaga de `~/fabrica/capacidade.json`. Revisor, fixer e orquestrador não ocupam vaga. Uma raia nova só é despachada com pelo menos `ramMinimaMb` (2048) de RAM livre. Com 8 GB, o alvo é **no máximo 2 raias simultâneas**:

```bash
python3 -I ~/fabrica/kit/fabrica/scripts/coordenador.py vagas 2
```

Nunca edite o `capacidade.json` à mão. Planos pausados continuam segurando as vagas das raias que estavam `executando`.

**Decisão em 18/11/2026: ficam as 5 vagas, sob monitoramento.** Só baixe se as métricas abaixo mostrarem pressão.

### Medir o desempenho

O `oficina-metricas.timer` grava uma amostra por minuto em `/var/lib/oficina/metricas.jsonl`, com RAM disponível, swap, PSI de memória/CPU/IO (avg60), carga, OOM kills do kernel, uso de disco, jobs de CI ativos, vagas e raias ocupadas. A limpeza diária mantém 30 dias, cerca de 15 MB. O script é [`scripts/infra/metricas_oficina.py`](../../scripts/infra/metricas_oficina.py).

```bash
sudo python3 -I /opt/oficina/metricas_oficina.py relatorio            # últimos 7 dias, por raias ocupadas
sudo python3 -I /opt/oficina/metricas_oficina.py relatorio --dias 30 --json
```

O relatório agrupa as amostras pela quantidade de raias ocupadas. Para cada grupo, mostra RAM disponível (p5 e média), swap máxima, PSI de memória (média do some e máximo do full), PSI de CPU e de IO, e jobs de CI. **Com N raias, as vagas estão altas demais se aparecer qualquer um destes sinais:**

- RAM p5 abaixo de cerca de 1000 MB;
- PSI de memória acima de cerca de 10%;
- `mem full` acima de 0 com frequência;
- qualquer OOM kill.

Nesse caso, rode `coordenador.py vagas <N-1>`.

Cada OOM kill novo também vira uma linha `tipo: "oom"` em `/var/lib/oficina/alertas.jsonl`, com as raias e vagas do momento.

### Arquivos de `/var/lib/oficina`

O KusterTech Flow lê estes arquivos na página da máquina (formatos em `src/modules/oficina/contrato.ts`; exemplos em `src/modules/oficina/exemplos/`). Quem grava cada um:

| Arquivo               | Quem grava                                        | Conteúdo                                                                                             |
| --------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `metricas.jsonl`      | `metricas_oficina.py coletar`, por minuto         | uma amostra por linha; inclui `cpuUsoPct`, `discoLivreBytes` e `discoTotalBytes`                     |
| `cpu.estado`          | `coletar`                                         | contadores de CPU da amostra anterior (a primeira amostra depois de um boot tem `cpuUsoPct: null`)   |
| `retrato.json`        | `metricas_oficina.py retrato`, por minuto         | contêineres (estado, memória, CPU, código de saída), Fábrica `ativa`/`parada` e runners              |
| `disco-por-dono.json` | `metricas_oficina.py disco`, por hora             | bytes de `docker`, `fabrica`, `runners`, `backups` e `outros` (o que sobra do disco usado)           |
| `alertas.jsonl`       | métricas (OOM), limpeza (disco) e backup          | uma ocorrência por linha                                                                             |
| `limpezas.jsonl`      | `limpar-oficina.sh`, por rodada fora de `--simular` | `em`, `ok`, `livreAntesBytes`, `livreDepoisBytes`, `liberadoBytes`; `ok:false` se o script abortar |
| `limpeza-ultima.json` | `limpar-oficina.sh`                               | resumo da última rodada                                                                              |

Notas de coleta: o retrato e o disco gravam em `<arquivo>.tmp` e renomeiam. A Fábrica é a unit `fabrica-fila` do `devops`, consultada com `systemctl --user --machine=devops@ is-active`; se a consulta falhar, o retrato diz `parada` e uma linha vai para o stderr (journal). Se `docker` ou `du` falharem (ou passarem de 20 s, 300 s no `du`), o campo fica vazio e os outros coletores seguem; um dono do disco que não foi medido cai em `outros`. Instalação dos timers: copie `scripts/infra/systemd/oficina-disco.*` junto com os demais e rode `systemctl enable --now oficina-disco.timer`; o `oficina-metricas.service` roda `coletar` e depois `retrato`, e a falha de um não impede o outro (`ExecStart=-`).

## Fábrica 2.0 (worker)

O worker da Fábrica 2.0 pega tarefas no Flow, roda o Claude Code numa cópia isolada, entrega o PR e devolve o resultado. Ele também roda os gates: `verificar`, em contêiner limpo, e `revisar`, em modo leitura. Quem mergeia é o Flow. Ele é separado da Fábrica descrita acima: usa outro clone do kit, e o de `~/fabrica/kit` fica intocado. A instalação e os detalhes estão em [`fabrica/worker/README.md`](../../fabrica/worker/README.md).

### O que roda e com qual usuário

| Quem   | Usuário   | Tem acesso a                                                                                    |
| ------ | --------- | ----------------------------------------------------------------------------------------------- |
| Worker | `devops`  | arquivos de token do Flow e do GitHub (0600), Docker (verificação), espelhos Git, cópias limpas |
| Agente | `fabrica` | só a pasta da execução em `/srv/fabrica-agente` (sem `.git`) e o próprio login do Claude        |

O agente roda como `fabrica` **só pelo auxiliar `/usr/local/sbin/fabrica-agente`** (dono root), que o worker chama com `sudo -n -u fabrica`. A regra em `/etc/sudoers.d/fabrica-worker` permite ao `devops` rodar apenas esse auxiliar como `fabrica`. O worker nunca percorre a pasta do agente: recebe o resultado num pacote, confere e copia para uma cópia limpa, de onde faz o commit e o push.

### Onde fica cada coisa

| Caminho                          | Conteúdo                                                                  |
| -------------------------------- | ------------------------------------------------------------------------- |
| `~devops/fabrica-2`              | pasta de trabalho do worker                                               |
| `~devops/fabrica-2/kit`          | clone do kit usado pelo worker                                            |
| `~devops/fabrica-2/worker.env`   | configuração do worker, com permissão 0600                                |
| `~devops/.fabrica-worker-token`  | arquivo do token do worker no Flow, com permissão 0600                    |
| `/usr/local/sbin/fabrica-agente` | auxiliar que roda como o agente                                           |
| `/srv/fabrica-agente`            | pasta só do agente (dono `fabrica`, 0700), uma subpasta por execução      |
| `fabrica-worker`                 | unit de usuário do `devops`, em `~devops/.config/systemd/user/`           |

### Ver o estado

Como `devops`:

```bash
systemctl --user status fabrica-worker
journalctl --user -u fabrica-worker -n 100
```

No Flow, a aba **Fábrica → Operação** mostra o andamento. Ela depende do módulo `fabrica-operacao` (abaixo).

A Fábrica mergeia um PR por vez em cada repositório, sempre verificado sobre o main atual. A Fábrica não abre PR com a checagem rápida vermelha nem com arquivo protegido ou da publicação. Se a checagem estoura o tempo, o PR sai sem ela, com um comentário avisando e uma linha na Saúde da Fábrica. Quando não passa, o agente corrige na hora, até 2 vezes. Se ainda assim não der, nada vai para o GitHub e a execução registra o motivo (ver `fabrica/worker/README.md`, seção "Checagem rápida e escopo").

Quando uma demanda do motor novo trava porque uma etapa bloqueou, o botão "Tentar de novo" na página da demanda manda a etapa de volta. No próximo ciclo, o worker do Flow (não o fabrica-worker da oficina) volta a etapa para a fila e zera as falhas técnicas dela; as correções continuam contando. Se a etapa bloquear de novo, a demanda trava outra vez.

### Ligar o módulo no Flow

O módulo `fabrica-operacao` vem desligado. Para ligá-lo, acrescente-o a `FLOW_MODULOS_EXTRAS` no `.env` do Flow (`~devops/flow/.env`; se já houver outros módulos, separe por vírgula):

```bash
FLOW_MODULOS_EXTRAS=fabrica-operacao
```

Depois suba a stack de novo, com o comando de subida manual de [KusterTech Flow](#kustertech-flow), para `web` e `worker` lerem a variável.

### Ligar, desligar e desfazer

Resumo; siga o [README do worker](../../fabrica/worker/README.md).

- **Antes de ligar pela primeira vez:** faça a instalação (precisa do OK do dono, porque mexe em usuários, sudoers e no sistema) e os exercícios do README, num repositório de teste.
- **Ligar:** `systemctl --user enable --now fabrica-worker`.
- **Desligar:** `systemctl --user disable --now fabrica-worker`. Uma execução em andamento é cancelada.
- **Desfazer:** desligue, revogue o token no Flow (`worker-revogar oficina-1`), apague `/etc/sudoers.d/fabrica-worker`, `/usr/local/sbin/fabrica-agente`, `/srv/fabrica-agente` e `~devops/fabrica-2`, e tire `fabrica` de `/etc/cron.deny` e `/etc/at.deny`.

### PR de sessão pela fila (F2b)

Sessões do Claude não mergeiam: abrem o PR e põem o rótulo `fila`. A cada 30 s o Flow lê esses PRs (repositórios do catálogo com motor v2, base no branch padrão, sem fork), cria uma demanda de sessão e põe o PR nos gates e na fila do main, como os da Fábrica; o merge é da App, com o selo `fabrica/fila`. Reprovado, o PR recebe o comentário com os motivos e perde o rótulo; a sessão corrige, dá push e põe o rótulo de novo. Ao reiniciar, cada worker apaga só as verificações que ele deixou órfãs (rótulo `fabrica.dono`), sem tocar nas dos outros workers da máquina.

### Triagem do pedido de usuário (F4)

No motor v2, a demanda que chega de um relato de usuário nasce em `triagem` e não planeja sozinha. Um worker pega o turno `analisar_pedido` (Sonnet, só leitura do repositório) e devolve a classe: o defeito claro segue direto para o planejamento; o resto vira um item no Decidir ("Um usuário pediu isto. Seguimos?") com a análise e três botões, a recomendada primeiro: **Aceitar**, **Ajustar e aceitar** (o texto do dono vira a descrição) e **Recusar** (encerra a demanda e manda a resposta, editável, ao relato pelo andamento). Se a análise falhar três vezes, o item aparece sem recomendação, com o aviso. Demandas do dono, de sessão e do GlitchTip seguem direto, e o motor legado não muda. Os workers só pegam o turno depois do `git pull` do kit e do restart dos três. A limpeza única das demandas de teste paradas em "recebida" roda na imagem, como os [comandos na imagem](#comandos-na-imagem): `web node scripts/encerrar-demandas-de-teste.mjs` só lista; mostre a lista ao dono e só então rode de novo com `--confirmar`.

## Problemas comuns e soluções

Esta seção trata da verificação e do teste no navegador da Fábrica 2.0 (worker). Os problemas da Fábrica antiga (Warren, despachante) estão em [`fabrica/README.md`](../../fabrica/README.md).

**Como destravar uma etapa.** O `.fabrica/config.json` é arquivo protegido (`.fabrica/**` em [`gates-da-etapa.ts`](../../src/modules/fabrica-operacao/gates-da-etapa.ts)). Um agente não muda esse arquivo; uma pessoa o corrige num PR na `main`. O gate lê a config do head da branch `fabrica/<8 primeiros caracteres do id da etapa>`. O worker reaproveita essa branch sem trazer a `main`. Por isso, a pessoa leva a correção à branch com um commit novo, por exemplo mergeando a `main` nela. Só então use "Tentar de novo" (ver [Ver o estado](#ver-o-estado)). Atenção: sem commit novo (mesmo SHA), as falhas de gate daquele SHA continuam contando. Com qualquer código de verificação diferente de zero, a evidência antiga é reaproveitada, e a etapa pode ficar parada em `aguardando_gates`.

### Problemas da verificação

1. **Código 127**
   - Sintoma: `verificação falhou (código 127)`, mensagem de `gates-da-etapa.ts`; a etapa volta para correção e, no limite de correções, trava com `escalar: ...`.
   - Causa: `pnpm` fora do PATH. O contêiner recebe o commit sem `node_modules` e roda sem root.
   - O que fazer: ponha em `verificacao.preparo` o preparo do exemplo de [`fabrica/README.md`](../../fabrica/README.md) (`corepack enable` em `$HOME/bin`, `export` do PATH, `pnpm install --frozen-lockfile`, `pnpm db:generate`) e destrave como acima. A "decisão da raia", citada nesse README, é comportamento da Fábrica antiga e não vale na 2.0.
2. **Sem preparo**
   - Sintoma: código 127, ou a etapa só passa com um comando que instala antes.
   - Causa: o preparo é opcional. Sem ele, o comando teria de ser `corepack pnpm install --frozen-lockfile && corepack pnpm test`.
   - O que fazer: não use esse comando, pois ele não passa na política e leva o plano ao dono. Ponha o preparo completo.
3. **Preparo que falha**
   - Sintoma: aparece só como `verificação falhou (código N)`, porque o worker devolve ao Flow só o código.
   - Causa: o código do preparo vira o resultado e o comando da etapa não roda (ligue os passos com `&&`, pois com `;` ou várias linhas uma falha no meio pode passar).
   - O que fazer: para separar de um teste que falha, rode o preparo sozinho na mesma imagem, sem root, e corrija o passo que falha.
4. **Sem `verificacao`**
   - Sintoma: o gate devolve `erro_de_configuracao` ("o repositório não tem `verificacao` em .fabrica/config.json").
   - Causa: falta a chave `verificacao` na config.
   - O que fazer: uma pessoa acrescenta a chave, sabendo que na terceira falha de gate do mesmo SHA a etapa trava.
5. **Banco de teste**
   - Sintoma: (a) teste que falha, com código diferente de zero, e a etapa vai para correção; ou (b) falha do próprio verificador, com mensagem que começa com `verificador:`, e a etapa trava na terceira falha.
   - Causa: (a) inclui um Postgres que ainda não aceita conexão ou que cai depois de subir, porque o serviço sobe com `docker run -d` e o verificador não espera ele ficar pronto. Inclui também o `docker run` principal recusado: o código dele (ex.: 125) volta como resultado. (b) Exemplos: config de contêiner inválida (chave desconhecida, ou `TOKEN`, `SECRET` ou `PASSWORD` em `verificacao.env`), export inválido do commit, `git` ou `docker` que não executa, imagem que não baixa, serviço que o Docker recusa subir.
   - O que fazer: confira o Postgres em `servicos`, com nome `postgres`, e `DATABASE_URL` e `DATABASE_URL_TEST` em `verificacao.env`, apontando para `postgres:5432/flow_teste`. No caso (b), leia o texto depois de `verificador:` e corrija a causa: a config num PR, como em "Como destravar uma etapa", ou o Docker e a imagem na oficina.

### Problemas do teste no navegador

Os itens abaixo valem para o teste no site no ar (`FABRICA_QA_SITES`). Repositório com `qa` na `.fabrica/config.json` é testado num ambiente temporário, que só pede o Playwright no worker.

Na página da demanda, o botão se chama "Tentar de novo". O cartão da tela Decidir fala em "Retomar".

**Reprovação (`falhou`)**

- A demanda fica na etapa `testada`, esperando o dono (`teste_falhou`), com o resumo do teste. Vale desde a primeira reprovação.
- "Tentar de novo" roda o teste outra vez no mesmo código: serve quando a falha foi passageira. Ele não conserta nada.
- "Entregar o que funciona" segue para a entrega como está e abre uma demanda com o que faltou. "Encerrar" fecha como está.
- A Fábrica ainda não cria sozinha a etapa de conserto depois de uma reprovação: quando o defeito é real, entregue o que funciona ou abra a demanda do conserto.

**Falhas técnicas**

- `erro_de_configuracao` espera 15 min. As outras esperam com recuo.
- Elas somam no mesmo commit. A terceira trava a demanda com "O teste no navegador falhou 3 vezes por problema técnico".
- Depois da terceira, a nova tentativa não vem sozinha. "Tentar de novo" recomeça só essa contagem.

**Reiniciar o worker**

- Mudança no `~devops/fabrica-2/worker.env` (`FABRICA_QA_SITES`, `FABRICA_QA_CREDENCIAIS_ARQUIVO`) só vale depois de reiniciar. A unit lê o arquivo por `EnvironmentFile`.
- Trocar só o conteúdo do arquivo de credenciais não pede reinício. Ele é relido a cada teste.
- Se a demanda travou, use "Tentar de novo" depois do conserto.

Atenção: o reinício cancela a execução em andamento. Rode como `devops`:

```bash
systemctl --user restart fabrica-worker
```

**Ver o motivo de uma falha técnica**

O motivo não aparece em tela nem no journal do worker. Ele fica no campo `resultado` da tabela `TurnoDePlanejamento`. Atenção: é o banco de produção. Só leia, não altere nada.

```bash
cd ~devops/flow
docker compose -f docker-compose.yml -f docker-compose.oficina.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
select "demandaId", motivo, resultado from "TurnoDePlanejamento" where finalidade = 'testar' order by "iniciadoEm" desc limit 10;
SQL
```

**Demanda parada em `testada`, sem mensagem**

- O commit da demanda ainda não está no ar: a versão no ar não é a dele. Espere a publicação.
- Nenhum worker tem a capacidade `teste`: falta `FABRICA_QA_SITES`, o arquivo de credenciais ou o Playwright 1.64.1.
- O repositório da demanda não está em `FABRICA_QA_SITES` de nenhum worker. O worker só declara `teste=` com os repositórios da lista, e `oferecerTeste` pula os outros.

Nos dois últimos casos, corrija a causa. Se mudou o `worker.env`, reinicie o worker. O arquivo de credenciais e o Playwright são conferidos de novo a cada ciclo.

**Três problemas comuns**

1. **Login do usuário de QA**
   - Sintoma: `o usuário de QA não conseguiu entrar no site`, `credenciais do QA: ...`, `<rota> (<tela>): o usuário só de leitura não pode abrir` ou `<rota> (<tela>): a tela pediu login de novo`. Todas são `erro_de_configuracao`.
   - Causa: `credenciais do QA` vem de arquivo ilegível ou inválido. O certo é e-mail na linha 1, senha na linha 2 e permissão 0600. Arquivo ausente não gera mensagem, só a parada em `testada` descrita acima. Também pode ser senha errada ou rota que o usuário só de leitura não abre.
   - O que fazer: corrija o arquivo seguindo [Teste no navegador (M5b)](../../fabrica/worker/README.md#teste-no-navegador-m5b). Se mudou o caminho no `worker.env`, reinicie o worker. Com a senha perdida, crie outro usuário de QA com outro e-mail (`qa-usuario-criar` não aceita e-mail que já existe) e aponte o arquivo para ele. Depois, espere a nova tentativa (15 min) ou, se a demanda travou, use "Tentar de novo". Rota fora do alcance do leitor não se troca na mesma demanda, porque demanda entregue não aceita mensagem nem revisão do plano. Use "Encerrar demanda" e abra outra, com `qa` citando só rotas que o leitor abre.
2. **Site fora do ar**
   - Sintoma: `o navegador falhou: ...`.
   - Causa: o site não responde no login, ou o script do navegador deu erro.
   - O que fazer: confira o site pela seção [KusterTech Flow](#kustertech-flow) e o endereço pelo [README do worker](../../fabrica/worker/README.md#teste-no-navegador-m5b). Se mudar o endereço em `FABRICA_QA_SITES`, reinicie o worker. A nova tentativa vem sozinha até a terceira falha técnica. Depois dela, use "Tentar de novo".
   - Atenção: se o site cai depois do login, as rotas dão `não carregou` ou `HTTP 5xx`. Isso é reprovação, não falha técnica, e a demanda fica parada em `desenvolvida`. O teste faz um segundo login, para o celular. Se o site ainda está fora nesse login, o resultado é `o navegador falhou: ...`, uma falha técnica.
3. **Captura que falha**
   - Sintoma: `não deu para capturar a tela`, `faltaram capturas` ou `a resposta do agente não está no formato pedido`.
   - Causa: a captura não sai. Uma captura acima de 4 MB é descartada em silêncio. Um `passou` sem captura de computador e de celular é recusado pelo Flow e vira `saida_invalida`.
   - O que fazer: veja qual dos dois caminhos é.
     - Falha técnica (`saida_invalida`, `a resposta do agente não está no formato pedido`): a nova tentativa é automática e conta para o limite de três.
     - Reprovação (`falhou`, com a lista de problemas, como `não deu para capturar a tela` ou `faltaram capturas`): a demanda espera o dono na etapa `testada`, como descrito acima.

## Limpeza diária

O script está em [`scripts/infra/limpar-oficina.sh`](../../scripts/infra/limpar-oficina.sh) e usa a regra de workspaces de [`scripts/infra/workspaces_fabrica.py`](../../scripts/infra/workspaces_fabrica.py). Na máquina, os dois ficam em `/opt/oficina/` e rodam como root pelo `oficina-limpeza.timer` às 04:00.

```bash
sudo /opt/oficina/limpar-oficina.sh --simular     # só lista o que apagaria
sudo systemctl start oficina-limpeza.service       # roda agora
systemctl list-timers oficina-limpeza.timer
sudo tail -n 80 /var/log/oficina/limpeza.log       # espaço antes/depois e o que saiu
```

### O que ela apaga

- **Runners:** o conteúdo de `_work` (checkouts, `_actions`, `_tool`, `_temp`), só de runner sem processo `Runner.Worker` ativo, conferido de novo logo antes de apagar. Também apaga logs de `_diag` com mais de 7 dias.
- **Docker:**
  - build cache com mais de 24 h, do builder padrão e de cada builder buildx do `devops`;
  - imagens sem contêiner e sem uso há mais de 72 h. O Docker não registra último uso, então vale o mais recente entre o pull/tag e a última vez que a limpeza viu um contêiner usando a imagem (`/var/lib/oficina/imagens-em-uso.tsv`);
  - camadas órfãs;
  - contêineres parados há mais de 24 h;
  - volumes **anônimos** (nome de 64 hexadecimais) sem contêiner.
- **pnpm e caches:**
  - `pnpm store prune`, só quando nenhum job de CI está rodando;
  - arquivos de cache do npm (`~/.npm/_cacache`) e do Next (`.next/cache`) sem acesso há 7 dias;
  - navegadores do Playwright sem nenhum arquivo acessado há 7 dias. O próximo `playwright install` repõe.
- **Workspaces da Fábrica:** `local-run_<id>` cujo run pertence a uma seed com PR mergeado ou fechado (`mergeada` ou `obsoleta` no `estado.json` do plano).

### O que ela nunca apaga

- Runner (nunca para, remove ou desregistra), `_PipelineMapping` e os arquivos de auto-update.
- **Volume Docker com nome**: Postgres da KusterTech e de qualquer projeto (`numbertwo-dev_*`, `churchmanager-dev_*`, `kustertech-flow_postgres_data`), além do estado do buildx.
- Imagem usada por qualquer contêiner, mesmo parado.
- Workspace de plano pausado (`OFICINA_PAUSADOS`, padrão `telas-crm-cais`), workspace sem seed conhecida, workspace de seed ainda ativa e qualquer workspace quando algum `estado.json` está ilegível.
- Os clones `~/fabrica/planos/*/repo`, `~/fabrica/kit`, `~/setup-pnpm` e o próprio `~/fabrica`.

### Alerta de disco

Ao fim de cada rodada, a limpeza grava `/var/lib/oficina/limpeza-ultima.json` (`liberadoBytes`, `usoPct`). Se o disco passar de 80% (`OFICINA_LIMITE_USO`), ela grava `ALERTA` no log, manda um aviso ao syslog (`logger -t oficina-limpeza`) e acrescenta uma linha JSON em `/var/lib/oficina/alertas.jsonl` (`origem`, `tipo`, `severidade`, `usoPct`, `mensagem`). O Flow pode ler esse arquivo quando o inventário de infraestrutura existir. O backup grava ali as falhas dele no mesmo formato.

## KusterTech Flow

O [`docker-compose.oficina.yml`](../../docker-compose.oficina.yml) sobrepõe o compose do repositório:

- usa a imagem publicada `ghcr.io/paulorhyank/kustertech-flow` (`web`, `worker` e `migrate`, sem `build`); a variável `FLOW_IMAGEM` escolhe a referência, e o padrão é `:main`;
- publica o web e o Postgres só em `127.0.0.1`;
- monta `/var/lib/oficina` somente leitura em `/oficina` no web (`OFICINA_DIR=/oficina`, `FLOW_MAQUINA_LOCAL`), de onde ele lê o retrato da máquina;
- limita a memória: postgres 512 MB, web 768 MB, worker 384 MB e migrate 384 MB, com o heap do Node abaixo do limite.

**Tamanho e consumo medidos na oficina** (imagem amd64, 19/11/2026):

- Imagem: 193 MB comprimida (o que trafega ao puxar) e **874 MB no disco** depois de desempacotada. Desses, 382 MB são as dependências de execução, na maior parte a ferramenta de migrations do Prisma. Antes de empacotar o worker, a imagem comprimida tinha 419,7 MB.
- Memória com o cadastro carregado, alguns minutos depois de subir: web 144 MiB, worker 154 MiB, Postgres 29 MiB. Cerca de 330 MiB no total, contra o teto de 1,66 GB dos limites acima.

Cada atualização deixa a imagem anterior no disco até a limpeza diária removê-la (72 h sem uso), então conte com cerca de 1,7 GB de imagens do Flow.

Os arquivos ficam em `~devops/flow`: `docker-compose.yml`, `docker-compose.oficina.yml` e o `.env` (só na máquina). Subida manual, fixando a imagem acompanhada pelo atualizador: `test -s .imagem-atual && FLOW_IMAGEM=ghcr.io/paulorhyank/kustertech-flow@$(cat .imagem-atual) docker compose -f docker-compose.yml -f docker-compose.oficina.yml up -d` (o `test -s` evita montar `repo@` vazio quando o arquivo não existe). O HTTPS dentro da tailnet vem de `sudo tailscale serve --bg --https=443 http://127.0.0.1:<WEB_PORT>`. O recurso Serve precisa estar habilitado na tailnet; na primeira vez o comando mostra o link para habilitar.

**Erros do GlitchTip (D81, 26/11/2026):** o worker lê a API do GlitchTip e a aba Fábrica → Erros mostra o quadro. No `.env` da oficina: `GLITCHTIP_URL` (https), `GLITCHTIP_ORG`, `GLITCHTIP_TOKEN` (token de API criado na tela do GlitchTip, com leitura de projetos e issues; nunca no repositório) e `GLITCHTIP_PROJETOS` (`slug:dono/repositório`, separados por vírgula). Opcionais, com padrão: `GLITCHTIP_AMBIENTES`, `GLITCHTIP_LIMIAR_EVENTOS`, `GLITCHTIP_LIMIAR_HORAS`, `GLITCHTIP_DEMANDAS_POR_DIA` (spec 2026-11-26-erros-triagem) e `GLITCHTIP_HORAS_SEM_ERRO` (padrão 24; spec 2026-11-26-erros-ate-corrigido). O atualizador troca só a imagem: quando o `docker-compose.yml` do repositório muda (como na entrada destas variáveis), copie-o de novo para `~devops/flow` e suba com o comando acima.

**Métricas do Beszel (D82, 26/11/2026):** a web lê o hub do Beszel que roda na própria oficina (`~devops/monitoramento`) e mostra as máquinas no Início, em Máquinas e na página de cada uma. Passos na oficina: (1) no `compose.yaml` do monitoramento, o hub escuta em `--http 0.0.0.0:18090` (a Tailscale Serve continua em `127.0.0.1:18090`); (2) confirme com `sudo ufw status verbose` que a entrada padrão é `deny` e libere só a rede do Flow (não as redes `fabrica-verif-*`, onde roda código dos agentes): `sudo ufw allow from $(docker network inspect kustertech-flow_default -f '{{(index .IPAM.Config 0).Subnet}}') to any port 18090 proto tcp`. Se a rede do Flow for recriada (`docker compose down`), confira a sub-rede e refaça a regra; (3) no hub, `SHARE_ALL_SYSTEMS=true`, para o usuário de leitura ver todas as máquinas; (4) na tela do Beszel, crie um usuário com papel `readonly` e ponha no `.env` do Flow `BESZEL_URL=http://host.docker.internal:18090`, `BESZEL_USUARIO`, `BESZEL_SENHA` e, se quiser o link "Abrir no Beszel", `BESZEL_LINK` (endereço da Tailscale Serve). O `docker-compose.oficina.yml` dá ao contêiner `web` o `host.docker.internal`; copie-o de novo para `~devops/flow` e suba com o comando acima. Cada máquina do cadastro aparece com métricas quando o identificador externo dela é o nome do sistema no Beszel.

**Como está instalado (19/11/2026):** `WEB_PORT=13000` no `.env`. É a porta para a qual a Fábrica já enviava o retrato (`FABRICA_CENTRAL_URL=http://127.0.0.1:13000/api/fabrica/estado`, antes um túnel até outra máquina), então nada mudou do lado da Fábrica: nem a URL, nem o token, nem os serviços. A fonte da Fábrica foi registrada no banco com o hash do token que já estava em `~devops/.fabrica-central-token`. `FLOW_MAQUINA_LOCAL=oficina`, e o cadastro real fica em `~devops/flow/cadastro.json`, fora do repositório.

**Verificado ao vivo em 19/11/2026:** uma imagem quebrada publicada num registro local de teste foi recusada, a stack voltou para a imagem anterior, `/api/saude` seguiu respondendo e o aviso "Atualização do Flow falhou e foi revertida" apareceu no Início. O teste foi desfeito em seguida.

### Religar em modo restrito

O Flow volta só para receber relatos e triar tickets (D101). Sem as duas variáveis abaixo, ele se comporta como antes.

- `FLOW_MODO_CONSULTA=1` (web e worker): só gravam a sessão, os sistemas conectados e a triagem. Toda outra ação da tela e rota por token responde "O Flow está em modo consulta".
- `FLOW_WORKER_TAREFAS` (worker): a lista das tarefas que rodam, separadas por vírgula. Um nome que não existe, ou de módulo desligado, impede o worker de subir. Com o modo consulta ligado, a lista é obrigatória: vazia, o worker para na subida com uma mensagem que diz o que falta.

No `.env`, deixe vazias `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, as `GLITCHTIP_*` e as `FLOW_TELEGRAM_*`: a importação de relatos não usa nenhuma. Não use o `docker-compose.paperclip.yml`.

Para a triagem dos tickets (D102), preencha também:

- `FLOW_TOKEN_DOS_TICKETS` (web): token da API `/api/tickets`, com 32 caracteres ou mais. Sem ele, a API responde 401 a tudo. Trocar o token também invalida os endereços de anexo já entregues.
- `FLOW_PAINEL_URL`, `FLOW_PAINEL_EMPRESA` e `FLOW_PAINEL_CHAVE` (worker): endereço HTTPS, empresa e chave do painel. A chave só precisa criar tarefa e ler; não reaproveite outra.
- `FLOW_URL_PUBLICA` (web e worker): vai no link do ticket e no endereço dos anexos.
- `FLOW_TRIAGEM_BUG_CLARO` (worker): vazia, uma pessoa confirma cada bug.

A lista do worker fica assim: `buscar-relatos,recuperar-anexos-de-relatos,enviar-andamento,criar-tarefas-de-bug,ler-status-das-tarefas,limpar-arquivos-de-demandas`. A última não usa credencial: só apaga as mídias de demandas que já passaram dos 90 dias de guarda e as cópias interrompidas com mais de um dia; os anexos dos tickets ficam. Depois de subir, ligue cada sistema ao projeto do painel em Configurações → Sistemas conectados. Para parar só a criação de tarefas, tire `criar-tarefas-de-bug` da lista e suba o worker de novo: os tickets esperam sem se perder.

Para trocar o token de um sistema, edite-o e salve o novo. **Não revogue para isso:** revogar não tem volta, e conectar o mesmo sistema de novo traz os relatos outra vez e duplica os tickets e as tarefas.

#### Voltar atrás

A migration desta versão só acrescenta tabelas e colunas, então a imagem anterior roda sobre o banco novo. O cuidado é com a lista do worker:

- **Imagem do modo restrito, sem a triagem (só D101):** tire da lista `buscar-relatos`, `criar-tarefas-de-bug` e `ler-status-das-tarefas` antes de subir. A primeira voltaria a abrir uma demanda para cada relato; as outras duas não existem nela, e um nome desconhecido impede o worker de subir.
- **Imagem de antes do modo restrito:** não suba o worker. Ela não conhece as duas variáveis e rodaria tudo, inclusive publicações. A `web` também volta a aceitar todas as escritas.

#### Subir

Suba por partes, com `up`: primeiro `postgres`, depois a cópia de segurança do banco, `web` e, por último, `worker`.

```bash
docker compose -p kustertech-flow -f docker-compose.yml -f docker-compose.oficina.yml up -d postgres
```

O log do worker mostra "worker restrito a estas tarefas" com a lista. O atualizador automático fica desligado, e a regra "Fila da Fábrica" dos repositórios não é reativada.

### Comandos na imagem

Os scripts rodam dentro da imagem, em `~devops/flow`, com o banco já migrado (`--no-deps` não sobe o `migrate` de novo):

```bash
docker compose -f docker-compose.yml -f docker-compose.oficina.yml run --rm --no-deps \
  web node scripts/criar-admin.mjs --email <admin> --nome "Administrador"

docker compose -f docker-compose.yml -f docker-compose.oficina.yml run --rm --no-deps \
  -v "$PWD/cadastro.json:/tmp/cadastro.json:ro" \
  web node scripts/importar-cadastro.mjs /tmp/cadastro.json --email <admin> [--simular]
```

O arquivo do cadastro fica no host e é montado só leitura. O contêiner roda com o uid 1000, então o arquivo precisa ser legível por ele (por exemplo, `chmod 644 cadastro.json`).

### Atualização por puxada

O timer `oficina-flow-atualizar.timer` roda a cada 5 minutos (`*:0/5`, com até 30 s de atraso aleatório) e chama [`atualizar-flow.sh`](../../scripts/infra/atualizar-flow.sh):

1. No início da rodada, depois da trava e do marcador descrito no passo 3, confere a saúde da stack. Se há `.imagem-atual` válido e a stack está doente, sobe de novo essa imagem (`up -d --no-deps web worker`) e confere a saúde outra vez. Se continuar doente, acrescenta **um** aviso `tipo: "flow"` dizendo que o Flow está fora do ar e grava `.aviso-fora-do-ar`; enquanto esse arquivo existe, as rodadas seguintes tentam de novo sem repetir o aviso. Ele sai quando a saúde volta, e uma nova queda gera um novo aviso. A reversão que falha (passo 5) também grava esse arquivo, para a mesma queda não ser avisada duas vezes. Para parar o Flow de propósito, pare antes o timer (`systemctl stop oficina-flow-atualizar.timer`); senão a rodada seguinte sobe a stack de novo.
2. Pega o digest de `:main` no registro. Sem rede, ou com o digest igual ao em uso (`~devops/flow/.imagem-atual`), sai sem mudar nada. Uma trava (`flock`) impede duas rodadas ao mesmo tempo. Se o registro não responde (rede, `docker buildx` ausente) por 12 rodadas seguidas, cerca de 1 hora, acrescenta um aviso único: "não foi possível consultar o registro de imagens há 1 hora". O contador fica em `.falhas-do-registro` e zera na primeira consulta que funciona.
3. Puxa `repo@digest`, guarda a imagem em uso em `.imagem-anterior` e sobe a stack com `FLOW_IMAGEM=repo@digest`. O `migrate` roda antes do web. Um marcador `.imagem-em-teste` guarda o digest durante o teste. Se a rodada for interrompida (reinício, queda de energia), a rodada seguinte promove a imagem quando a stack está saudável e roda com ela; senão faz a mesma reversão da falha, grava `.imagem-recusada` e avisa uma vez, dizendo se a reversão deu certo ou se o Flow pode estar fora do ar.
4. Confere `http://127.0.0.1:<WEB_PORT>/api/saude` (a porta vem do `.env` do Flow; padrão 3000) com `"status":"ok"`, até 12 vezes, de 5 em 5 s. Se passar, grava `.imagem-atual` e marca a imagem localmente como `:main` (`docker tag repo@digest repo:main`), para que um `docker compose up` manual sem `FLOW_IMAGEM` use a mesma imagem. Promover um marcador interrompido também marca. Se a tag falhar, só o log registra; a atualização vale.
5. Se não passar (inclusive migration que falha), sobe de novo a imagem anterior só com `web` e `worker` (`up -d --no-deps`, para o `migrate` antigo não rodar contra o banco já migrado), puxando-a por digest caso a limpeza diária a tenha removido, e confere a saúde de novo. Se não há `.imagem-atual` válido, a anterior é a imagem do web em execução. Mantém `.imagem-atual`, grava o digest em **`.imagem-recusada`** (a mesma imagem não é tentada outra vez; uma imagem nova volta a ser tentada) e acrescenta um aviso `tipo: "flow"`, severidade alta, em `/var/lib/oficina/alertas.jsonl`. O aviso diz "foi revertida" só quando a reversão ficou saudável; senão diz que a reversão também falhou e que o Flow pode estar fora do ar.

Uma migration já aplicada **não é desfeita**: a imagem anterior roda sobre o banco novo. Quando o `migrate` tinha terminado antes da falha, o aviso diz isso. Para tentar de novo a imagem recusada, apague `.imagem-recusada`. Sem imagem anterior (nem registrada, nem em execução), a falha só gera o aviso.

A unit roda como root (sem `User=`): só root escreve em `/var/lib/oficina` e usa o Docker sem `sudo`. O `devops` está no grupo `docker` e tem `sudo` sem senha nesta máquina, então ele já é equivalente a root: rodar a unit como root é só simplicidade, sem fronteira de privilégio a proteger. Os arquivos de estado em `~devops/flow` ficam com dono `devops` (`FLOW_DONO`). A limpeza diária remove imagens sem uso há 72 h; a reversão não depende disso porque puxa a anterior por digest.

**Instalação (uma vez, na máquina):**

```bash
sudo install -m 0755 scripts/infra/atualizar-flow.sh /opt/oficina/atualizar-flow.sh
sudo install -m 0644 scripts/infra/systemd/oficina-flow-atualizar.{service,timer} /etc/systemd/system/
sudo -u devops mkdir -p ~devops/flow   # copie os dois compose e o .env para lá; sem .imagem-atual, a primeira rodada puxa e sobe a imagem
sudo systemctl daemon-reload && sudo systemctl enable --now oficina-flow-atualizar.timer
```

Se a imagem for privada, faça `docker login ghcr.io` como root (o timer roda como root). Testes do script: `bash scripts/infra/testes_atualizar_flow.sh`.

## Doop (editor do Canvas)

O Doop é o editor visual das telas do Canvas do Estúdio (D85). O Flow guarda as telas, as versões e as aprovações; o Doop só edita. Ele roda isolado, num projeto compose próprio (`doop`), com os arquivos de [`scripts/infra/doop/`](../../scripts/infra/doop/). Medições e endpoints: [relatório P1a](../superpowers/specs/2026-11-30-estudio-p1a-doop.md); desenho: [plano P1](../superpowers/plans/2026-11-30-estudio-p1-canvas.md), decisões 2 a 6.

**Rede:**

```text
navegador (tailnet) --https :8445--> Tailscale Serve --> 127.0.0.1:4420 --> borda (Caddy) --> doop:4400 --> db:5432
                                                                              |                  ^
                                                       rede doop_borda (saída) |                  | rede doop_interno
                                                                                                  |  (internal: sem saída)
                                                                  worker do Flow (DOOP_CHAVE) ----+
```

- `doop` e `db` ficam só na rede `doop_interno` (`internal: true`): sem saída para a internet. Isso corta o Chromium que gera as imagens falando com o Google e garante que o Doop não chama nenhum serviço de fora.
- A `borda` (Caddy) é o único caminho da tailnet até o editor. Publica só `127.0.0.1:4420`, responde **404** em `/api/v1/*`, `/mcp*` e `/cli/*` (a chave de agente só funciona de dentro da rede interna) e põe `Content-Security-Policy: frame-ancestors <origem do Flow>`, para só o Flow embutir o editor.
- O endereço é o mesmo host HTTPS da Tailscale do Flow, em outra porta: **8445** (a 8443 é do Beszel e a 8444 do Uptime Kuma). Mesmo host quer dizer mesmo site, então o cookie de login do Doop (`SameSite=Lax`) vai dentro do iframe do Flow.
- Só o contêiner `worker` do Flow entra em `doop_interno` (pelo `docker-compose.oficina.yml`) e chama `http://doop:4400` com a `DOOP_CHAVE`. A `web` não entra na rede e não conhece a chave; ela só conhece `DOOP_URL_PUBLICA`, o endereço do iframe.
- Banco próprio (`postgres:16-alpine`, cerca de 45 MiB), fora da rede do Postgres do Flow.
- Imagem: o `Dockerfile` oficial do commit fixado `0c34510e6e158e68104e6a5173613e43ecbe2991`, construído **sem modificação** e sem `--build-arg` (licença AGPL-3.0: uso interno sem mudar o código). O compose só tem `image:`, nunca `build:`; atualizar o Doop é um runbook novo com outro commit. O código usado fica em `~devops/doop/fonte`.
- Limites: `doop` 900 MiB (swap até 1200 MiB) e `RENDER_CONCURRENCY=1`; `db` 256 MiB; `borda` 64 MiB. Medido no Mac: cerca de 200 MiB parado e 540 MiB depois da primeira imagem gerada.
- Sem IA paga, sem telemetria e sem e-mail: nada de `ANTHROPIC_API_KEY`, `POSTHOG_*`, `SMTP_*` ou `STRIPE_*`.

**Onde fica cada coisa (na oficina):** `~devops/doop`: `compose.yml`, `Caddyfile`, `gerar-env.sh`, `gravar-chave.sh`, `criar-chave.sh`, o `.env` (0600, gerado na máquina, nunca no repositório) e `fonte/` (o código do commit fixado). A chave do worker fica no `.env` do Flow (`~devops/flow/.env`, `DOOP_CHAVE`).

### Instalar (runbook)

Executado pelo orquestrador, como `devops`, depois do merge. Segredos nunca no chat, em argumento de comando nem em log. Nos comandos, `<host>` é o nome da oficina na tailnet (o mesmo do Flow) e `<dominio-do-dono>` é o domínio do e-mail do dono (sem `@`).

1. **Folga e portas livres.** Parar e avisar o dono se faltar algo.
   ```bash
   free -m                                   # disponível >= 2500 MiB
   df -h /                                   # livre >= 6 GB
   systemctl --user list-units 'fabrica-worker*'   # e a fila no Flow: nenhuma execução no meio
   tailscale serve status                    # 443 -> 13000, 8443 Beszel, 8444 Kuma; a 8445 precisa estar livre
   ss -ltn 'sport = :4420' | tail -n +2      # vazio
   ```
2. **Código do commit fixado e imagem** (sem modificar nada, sem `--build-arg`):
   ```bash
   mkdir -p ~devops/doop && cd ~devops/doop
   COMMIT=0c34510e6e158e68104e6a5173613e43ecbe2991
   git clone https://github.com/doop-design/doop fonte && git -C fonte checkout --detach "$COMMIT"
   test "$(git -C fonte rev-parse HEAD)" = "$COMMIT" && test -z "$(git -C fonte status --porcelain)"
   docker build -t doop-local:0c34510 --label org.opencontainers.image.revision="$COMMIT" fonte
   docker image inspect doop-local:0c34510 --format '{{.Size}}'   # ~2,1 GB
   ```
3. **Fixar as outras imagens por digest:**
   ```bash
   docker pull postgres:16-alpine && docker pull caddy:2-alpine
   docker image inspect -f '{{index .RepoDigests 0}}' postgres:16-alpine   # postgres@sha256:…
   docker image inspect -f '{{index .RepoDigests 0}}' caddy:2-alpine       # caddy@sha256:…
   ```
4. **Arquivos e `.env`** (copiados do `main`; `<repo>` é um clone atualizado do Flow):
   ```bash
   cp <repo>/scripts/infra/doop/{compose.yml,Caddyfile,gerar-env.sh,gravar-chave.sh,criar-chave.sh} ~devops/doop/
   cd ~devops/doop
   bash gerar-env.sh https://<host> https://<host>:8445 <dominio-do-dono>
   sed -i -e 's|^DOOP_IMAGEM=.*|DOOP_IMAGEM=doop-local:0c34510|' \
     -e 's|^POSTGRES_IMAGEM=.*|POSTGRES_IMAGEM=postgres@sha256:<digest>|' \
     -e 's|^CADDY_IMAGEM=.*|CADDY_IMAGEM=caddy@sha256:<digest>|' .env
   stat -c %a .env                           # 600
   grep -c troque-me .env                    # 0
   docker compose -p doop config -q          # sem erro
   ```
5. **Subir e conferir:**
   ```bash
   docker compose -p doop up -d
   docker compose -p doop ps                                                # doop e db "(healthy)", borda "Up"; esperar até 1 min
   curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4420/          # 200
   curl -sI http://127.0.0.1:4420/ | grep -i 'frame-ancestors https://<host>'
   for r in /api/v1/frames/x/html /mcp /cli/doop.mjs; do
     curl -s -o /dev/null -w "$r %{http_code}\n" "http://127.0.0.1:4420$r"  # 404 nos três
   done
   docker exec doop-doop-1 node -e "fetch('https://www.google.com').then(()=>process.exit(1),()=>process.exit(0))" \
     && echo 'sem saída: ok'
   docker stats --no-stream doop-doop-1 doop-db-1 doop-borda-1             # anotar
   ```
6. **Tailscale:**
   ```bash
   sudo tailscale serve --bg --https=8445 http://127.0.0.1:4420
   tailscale serve status                    # 443 -> 13000, 8443, 8444 e 8445 -> 127.0.0.1:4420
   ```
   Do Mac: `curl -sI https://<host>:8445/` responde 200 com o `frame-ancestors`.
7. **Conta do dono (uma só) e cadastro fechado.** O `.env` gerado só aceita cadastro com e-mail do domínio do dono. O dono abre `https://<host>:8445`, cria a conta dele e avisa. **Feche o cadastro logo em seguida**, sem deixar a janela aberta: enquanto ela está aberta, qualquer e-mail do mesmo domínio pode criar conta (se o domínio for público, como gmail.com, qualquer pessoa na tailnet). Antes de fechar, confira que existe exatamente uma conta (`count = 1`):
   ```bash
   docker exec doop-db-1 psql -U doop -d doop -tAc 'select count(*) from "user"'   # 1 (só a do dono)
   sed -i 's|^SIGNUP_EMAIL_DOMAINS=.*|SIGNUP_EMAIL_DOMAINS=fechado.invalid|' .env
   docker compose -p doop up -d doop
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' \
     -H 'Origin: https://<host>:8445' \
     -d '{"email":"teste@exemplo.invalid","password":"nao-e-segredo-123","name":"Teste"}' \
     http://127.0.0.1:4420/api/auth/sign-up/email                              # 400 ou 403: recusado (nunca 200)
   docker exec doop-db-1 psql -U doop -d doop -tAc 'select count(*) from "user"'   # continua 1
   ```
   Se o count der mais de 1 antes de fechar, pare e avise o dono antes de seguir.
8. **Chave do worker (o dono não faz nada aqui).** O orquestrador cria a chave `flow-worker` do lado do servidor, em nome da única conta (a do dono), e a grava só no `.env` do Flow:
   ```bash
   bash ~devops/doop/criar-chave.sh ~devops/flow/.env
   grep -c '^DOOP_CHAVE=dpk_' ~devops/flow/.env      # 1 (sem mostrar a chave)
   stat -c %a ~devops/flow/.env                      # 600
   docker exec doop-db-1 psql -U doop -d doop -tAc "select id, name from agent_keys"   # uma flow-worker
   ```
   Como funciona, sem modificar o Doop: o Doop guarda cada chave de agente na tabela `agent_keys` só como sha256 do segredo, ligada a uma conta (`server/agentKeys.ts` e a migração `0021_agent_keys` no commit fixado). O script faz o mesmo que a tela **Settings → Agent keys**: gera o segredo na oficina (`dpk_` + 32 caracteres), grava no banco do Doop só o hash, passa o segredo por pipe ao `gravar-chave.sh` (que mantém o `.env` 0600) e confere de dentro do contêiner que o Doop aceita a chave. O segredo nunca aparece na tela, em argumento de comando nem em log. Ele recusa se o Doop tiver zero ou mais de uma conta, se a tabela não for a do commit fixado ou se já houver uma `flow-worker` (para trocar: `--trocar`, que revoga a anterior na mesma transação). A chave aparece na lista do dono no Doop como `flow-worker`, e ele pode revogá-la por lá. Se o script recusar, o caminho manual é o dono criar a chave na tela e rodar pelo SSH `sudo bash ~devops/doop/gravar-chave.sh ~devops/flow/.env` (cola sem eco; o `.env` continua do `devops`, 0600).
9. **Flow:** acrescentar em `~devops/flow/.env` `DOOP_URL_INTERNA=http://doop:4400` e `DOOP_URL_PUBLICA=https://<host>:8445`; copiar `docker-compose.yml` e `docker-compose.oficina.yml` do `main` para `~devops/flow` (guardar antes a cópia antiga do oficina como `docker-compose.oficina.yml.antes-doop`); subir:
   ```bash
   cd ~devops/flow
   C="docker compose -f docker-compose.yml -f docker-compose.oficina.yml"
   test -s .imagem-atual && FLOW_IMAGEM=ghcr.io/paulorhyank/kustertech-flow@$(cat .imagem-atual) $C up -d web worker
   $C exec -T worker node -e "fetch(process.env.DOOP_URL_INTERNA+'/healthz').then(r=>console.log(r.status))"   # 200
   $C exec -T web node -e "fetch('http://doop:4400/healthz').then(()=>console.log('ALCANÇOU'),()=>console.log('fora da rede: ok'))"
   $C exec -T web printenv DOOP_CHAVE DOOP_URL_INTERNA; echo "rc=$?"   # nada impresso, rc=1
   curl -s http://127.0.0.1:13000/api/saude                            # "status":"ok"
   ```
10. **Backup:**
    ```bash
    sudo install -m 0755 <repo>/scripts/infra/backup-oficina.sh /opt/oficina/backup-oficina.sh
    sudo /opt/oficina/backup-oficina.sh --simular | grep 'tag doop'
    ```
    Depois da rodada da noite: `sudo bash -c 'set -a; . /etc/oficina/backup.env; restic snapshots --tag doop --host oficina'` mostra um snapshot.
11. **Medir de novo depois de 24 h** (`docker stats --no-stream`, `free -m`) e registrar nesta seção por PR.

Testes dos arquivos: `bash scripts/infra/testes_doop.sh`. Com a imagem do Caddy na máquina (`CADDY_TESTE_IMAGEM`), confere a borda ao vivo; com `DOOP_TESTE_PROJETO=<projeto>` apontando para um Doop de teste com uma conta só, confere o `criar-chave.sh` ao vivo e apaga a `flow-worker` no fim.

### Reverter

Primeiro o Flow sai da rede do Doop; só depois o Doop cai:

```bash
# 1. Flow sem o Doop: apagar no ~devops/flow/.env as linhas DOOP_URL_INTERNA, DOOP_URL_PUBLICA e DOOP_CHAVE
cd ~devops/flow && cp docker-compose.oficina.yml.antes-doop docker-compose.oficina.yml
test -s .imagem-atual && FLOW_IMAGEM=ghcr.io/paulorhyank/kustertech-flow@$(cat .imagem-atual) \
  docker compose -f docker-compose.yml -f docker-compose.oficina.yml up -d web worker
curl -s http://127.0.0.1:13000/api/saude                  # "status":"ok"
# 2. Doop e endereço
sudo tailscale serve --https=8445 off
cd ~devops/doop && docker compose -p doop down            # mantém volume, imagem e .env
```

O Canvas continua com o visualizador próprio do Flow: todas as versões estão no Flow. A ordem importa: enquanto o worker do Flow está ligado à rede `doop_interno`, o `down` do Doop não consegue removê-la (a rede ainda tem um contêiner ligado), e um `up` do Flow com o compose novo depois que a rede sumiu falha. Por isso o Flow volta ao compose antigo e é recriado fora da rede antes do `down`. Apagar o volume (`down -v`), a imagem e `fonte/` só com o ok do dono.

### Backup e restauração do Doop

O [`backup-oficina.sh`](../../scripts/infra/backup-oficina.sh) faz `pg_dump -Fc` do banco do Doop (contêiner `db` do projeto `doop`) direto para o restic, com a tag `doop`. Doop parado não é falha: o log diz "Doop não está rodando; sem backup dele". Restaurar:

```bash
sudo -s
set -a; . /etc/oficina/backup.env; set +a
restic dump latest --tag doop /doop.dump | docker exec -i doop-db-1 pg_restore -U doop -d doop --clean --if-exists
```

O `.env` do Doop não vai para o backup. Sem a `SECRETS_ENCRYPTION_KEYS` dele, só as credenciais guardadas no Doop se perdem (o Doop não guarda nenhuma nesta instalação); a senha do banco pode ser gerada de novo.

## Backup externo

O script é [`scripts/infra/backup-oficina.sh`](../../scripts/infra/backup-oficina.sh) e usa restic, com criptografia no cliente, retenção de 7 diários, 4 semanais e 6 mensais, e `restic check` de 5% dos dados aos domingos. O backup leva:

- o Postgres da KusterTech: `pg_dump -Fc` direto para o restic, quando o contêiner do projeto `kustertech-flow` está rodando;
- os arquivos das demandas: o volume `flow_arquivos` (`kustertech-flow_flow_arquivos`), lido pelo ponto de montagem do Docker, sem os `.parcial`, com a tag `flow-arquivos`; os desenhos aprovados ficam para sempre e só existem ali;
- o banco do Doop (editor do Canvas): `pg_dump -Fc` com a tag `doop`, quando o projeto `doop` está rodando (ver [Doop](#doop-editor-do-canvas));
- a configuração da Fábrica: `~/fabrica` sem os clones de repositório, sem travas e sem arquivos de token, mais as units da Fábrica e da oficina e as configurações de Docker, journald e sysctl.

Um arquivo que some ou não pode ser lido no meio do backup (a limpeza do worker apagando uma captura, por exemplo) faz o restic terminar com o código 3. Nos arquivos das demandas e na configuração da Fábrica isso é só um aviso no log e no syslog (`user.warning`): o snapshot foi gravado, o resto da noite segue, e o `backup-ultimo.json` conta os avisos em `avisos`. No dump do Postgres, o código 3 continua sendo falha.

Hoje isso dá menos de 1 MB por snapshot, mais o dump do banco e os arquivos das demandas (até 100 MB por demanda; o restic deduplica entre snapshots).

**Destino: Backblaze B2**, bucket privado `kustertech-oficina-backup` (us-east-005), configurado e testado com restauração em 18/11/2026. Os primeiros 10 GB são grátis, depois cerca de US$ 7/TB/mês. Este volume deve custar **US$ 0**. O DigitalOcean Spaces cobra no mínimo US$ 5/mês.

### Configurar (uma vez, na máquina; as credenciais nunca entram no chat nem no repositório)

1. No B2, crie um bucket **privado** e uma application key restrita a ele, com leitura e escrita.
2. Na oficina, crie a senha do restic e o arquivo do destino, ambos `root:root 0600`:
   ```bash
   sudo sh -c 'umask 077; head -c 48 /dev/urandom | base64 > /etc/oficina/restic.senha'
   sudoedit /etc/oficina/backup.env   # variáveis no cabeçalho do backup-oficina.sh
   ```
3. **Guarde a senha do restic também fora da oficina** (gerenciador de senhas). Sem ela, o backup não se recupera.
4. Inicialize, teste e ligue o timer:
   ```bash
   sudo bash -c 'set -a; . /etc/oficina/backup.env; restic init'
   sudo /opt/oficina/backup-oficina.sh --simular && sudo /opt/oficina/backup-oficina.sh
   sudo systemctl enable --now oficina-backup.timer
   ```

### Restaurar

```bash
sudo -s
set -a; . /etc/oficina/backup.env; set +a
restic snapshots --host oficina

# Postgres da KusterTech
restic dump latest --tag postgres /kustertech-flow.dump > /tmp/flow.dump
docker compose -f docker-compose.yml -f docker-compose.oficina.yml up -d postgres
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < /tmp/flow.dump
rm /tmp/flow.dump

# Configuração da Fábrica: restaure num diretório à parte e copie com a Fábrica parada
restic restore latest --tag fabrica --target /tmp/restaura
```

Na restauração da Fábrica, pare só o `fabrica-fila` (`systemctl --user stop fabrica-fila`), copie os arquivos de `/tmp/restaura/home/devops/fabrica` e reclone os repositórios (`kit` e `planos/*/repo`) a partir do GitHub. Não religue o despachante de plano pausado.

## Upgrades de hardware recomendados

1. **Mais 8 GB de DDR3**, chegando a 16 GB: um módulo de 8 GB DDR3 UDIMM sem ECC, na mesma velocidade do atual (o i5-4440 aceita até DDR3-1600 e 32 GB). É o upgrade de maior efeito. Com ele, dá para subir as vagas da Fábrica para 3 sem risco de OOM enquanto o Flow e o CI rodam.
2. **SSD maior quando o espaço apertar**, por exemplo se o uso passar de 70% depois da limpeza ou se aparecerem alertas de 80%: um SATA de 500 GB a 1 TB com cache DRAM (como Samsung 870 EVO ou Crucial MX500). O A400 não tem DRAM e aguenta menos escrita, e CI, Docker e Postgres escrevem muito. Clone a partição com a máquina parada e mantenha a swap em partição.
