# Worker da Fábrica 2.0

Pega tarefas do Flow (`/api/fabrica/operacao/*`), roda o Claude Code numa cópia isolada, entrega o PR e devolve
o resultado; também roda os gates (`verificar` em contêiner limpo, `revisar` em modo leitura). Quem mergeia é o
Flow. Desenho e decisões: `docs/superpowers/plans/2026-11-28-fabrica-2-0-m2-*.md`.

## Isolamento

| Quem   | Usuário Unix                     | Tem acesso a                                                                                  |
| ------ | -------------------------------- | --------------------------------------------------------------------------------------------- |
| Worker | `devops`                         | tokens do Flow e do GitHub (arquivos 0600), Docker (verificação), espelhos Git, cópias limpas |
| Agente | `fabrica` (ou `fabrica-reserva`) | só `/srv/fabrica-agente/<execução>` (sem `.git`), dono e 0700, e o próprio login do Claude    |

**O worker nunca percorre a pasta do agente.** Tudo passa pelo auxiliar `/usr/local/sbin/fabrica-agente`
(`fabrica_agente.py`, dono root), que roda como o agente via `sudo -n -u fabrica`: ele cria a pasta e extrai o
pacote que o worker manda, roda o Claude dentro dela, devolve um pacote tar no fim e apaga a pasta. O worker
abre o pacote com o filtro `data` do Python (recusa atalho para fora, `..`, arquivos especiais e qualquer
`.git`) numa pasta dele e só então copia para a cópia limpa, de onde faz commit e push com `--git-dir` e
`--work-tree` explícitos. Cada execução tem uma casa (HOME) descartável com só a credencial do Claude, limite
de processos e de tamanho de arquivo. Antes e depois de cada execução, o auxiliar mata todos os processos do
agente (repetindo até não sobrar nenhum) e limpa o que ele deixou em `/tmp`, `/var/tmp` e `/dev/shm`.

## Instalação na oficina (uma vez)

Feita com o OK do dono, porque mexe em usuários, sudoers e no sistema:

```bash
# 1. auxiliar do agente (root) e pasta-mãe do agente (só ele entra)
sudo install -o root -g root -m 755 ~/fabrica-2/kit/fabrica/worker/fabrica_agente.py /usr/local/sbin/fabrica-agente
sudo install -d -o fabrica -g fabrica -m 700 /srv/fabrica-agente
sudo chown -R root:root /opt/claude && sudo chmod -R go-w /opt/claude

# 2. sudoers: o devops só pode rodar o auxiliar como fabrica
echo 'devops ALL=(fabrica) NOPASSWD: /usr/local/sbin/fabrica-agente' | sudo tee /etc/sudoers.d/fabrica-worker >/dev/null
sudo chmod 440 /etc/sudoers.d/fabrica-worker && sudo visudo -c

# 3. o agente não deixa nada rodando entre execuções (a configuração do Claude já é descartável:
#    cada execução tem uma casa nova com só a credencial)
echo fabrica | sudo tee -a /etc/cron.deny /etc/at.deny >/dev/null
sudo loginctl disable-linger fabrica
sysctl fs.protected_hardlinks fs.protected_symlinks   # os dois precisam estar em 1
python3 -c 'import sys; assert sys.version_info >= (3, 13, 4), sys.version'  # tarfile com as correções de 2025

# 4. clone separado do kit (o legado continua em ~/fabrica/kit, intocado)
git clone https://github.com/PauloRhyanK/KusterTech-Flow.git ~/fabrica-2/kit

# 5. token do worker (no Flow, com o módulo fabrica-operacao ligado)
cd ~/flow && docker compose -f docker-compose.yml -f docker-compose.oficina.yml run --rm --no-deps -T \
  web node scripts/fabrica-operacao.mjs worker-criar oficina-1 --email <admin> > ~/.fabrica-worker-token
chmod 600 ~/.fabrica-worker-token

# 6. configuração e unit
cat > ~/fabrica-2/worker.env <<'ENV'
FABRICA_FLOW_URL=http://127.0.0.1:13000
FABRICA_WORKER_TOKEN_ARQUIVO=/home/devops/.fabrica-worker-token
FABRICA_GITHUB_TOKEN_ARQUIVO=/home/devops/.warren-gh-token
FABRICA_RAIZ=/home/devops/fabrica-2
FABRICA_CLAUDE=/opt/claude/claude-2.1.332
FABRICA_USUARIO_DO_AGENTE=fabrica
ENV
chmod 600 ~/fabrica-2/worker.env
install -D -m 644 ~/fabrica-2/kit/fabrica/servico/fabrica-worker.service ~/.config/systemd/user/fabrica-worker.service
systemctl --user daemon-reload
# ligar só depois dos exercícios: systemctl --user enable --now fabrica-worker
```

### Contas de execução (P3)

Cada usuário de agente é uma **conta de execução** (`ContaDeExecucao` no Flow): `fabrica` (Claude principal),
`fabrica-reserva` (Claude reserva), `fabrica-codex`, `fabrica-agy`. O worker confere o login de cada conta sua com
`fabrica-agente conferir <executor>` (só "tem login", "é de assinatura" e "tem a chave de API", nunca o conteúdo;
chave de API paga fica de fora, menos na conta `fabrica-api`, abaixo), refaz isso a cada 10 min e declara as boas no cabeçalho `X-Fabrica-Contas`. O Flow só entrega a ele tarefa de
conta declarada e diz na tarefa qual conta usar. Sem `FABRICA_CONTAS`, a conta do worker é o
`FABRICA_USUARIO_DO_AGENTE` com o Claude de `FABRICA_CLAUDE`. Com ela (JSON), um worker pode ter várias:

```bash
FABRICA_CONTAS='{"fabrica":{"executor":"claude","binario":"/opt/claude/claude-2.1.332","modelos":["opus","sonnet","haiku"]}}'
```

A primeira conta do Claude é a padrão: dela são a busca com IA, a extração de reuniões e o conserto de
publicação. O auxiliar só roda binário de `/opt/{claude,codex,agy}` que seja todo do root (arquivo e pastas acima,
sem escrita de grupo ou de outros) e só se o login da conta for de assinatura. **Instale o auxiliar novo antes de
atualizar o worker** (o worker novo com o auxiliar antigo não declara contas e segue como antes).

**Cada conta é de um worker só** (o auxiliar mata todos os processos do usuário antes e depois de cada execução).
Se dois workers declararem a mesma, o Flow a dá ao mais antigo. Conta nova no worker precisa da linha no sudoers
(abaixo) e do login feito pelo dono como aquele usuário.

### Conta da chave de API (`fabrica-api`)

A chave de API da Anthropic (paga) vale só para um usuário próprio, `fabrica-api`, e só no Claude. **A chave não fica
em arquivo na oficina**: o dono a cola na aba Cotas do Flow, o Flow a guarda cifrada e o worker a manda ao auxiliar
como primeira linha da entrada padrão do `rodar`, só nas execuções da conta `api`. O auxiliar reconhece o usuário
de chave por `/etc/fabrica/contas-api` (um usuário por linha; só vale se for arquivo comum, sem atalho, root:root
e modo exatamente `644`; insegura, é ignorada com um aviso no stderr e ninguém vale como conta de API: a
`fabrica-api`, sem login de assinatura, fica recusada, e as contas de assinatura seguem), confere o formato, passa a chave só em `ANTHROPIC_API_KEY` do
Claude, troca o valor por `[chave]` na saída e deixa a barreira do pacote para o worker. O
`conferir claude` desse usuário mostra `"api": true`. Os outros usuários continuam recusando chave paga.

Preparação única, feita pelo dono no terminal da oficina (não há passo com a chave). **Esta versão troca o
auxiliar**: o instalado antes lê a chave de `/etc/fabrica/chaves` e não sabe ler a primeira linha da entrada.
Atualize o auxiliar antes do worker novo ou junto com ele (nunca o worker novo com o auxiliar antigo):

```bash
# 0. o auxiliar novo (depois de atualizar o kit em ~/fabrica-2)
sudo install -o root -g root -m 755 ~/fabrica-2/kit/fabrica/worker/fabrica_agente.py /usr/local/sbin/fabrica-agente

# 1. usuário e pasta-mãe dele
sudo useradd --create-home --shell /usr/sbin/nologin fabrica-api
sudo install -d -o fabrica-api -g fabrica-api -m 700 /srv/fabrica-agente-fabrica-api
echo fabrica-api | sudo tee -a /etc/cron.deny /etc/at.deny >/dev/null
sudo loginctl disable-linger fabrica-api

# 2. sudoers: o devops só roda o auxiliar como fabrica-api
echo 'devops ALL=(fabrica-api) NOPASSWD: /usr/local/sbin/fabrica-agente' | sudo tee /etc/sudoers.d/fabrica-worker-api >/dev/null
sudo chmod 440 /etc/sudoers.d/fabrica-worker-api && sudo visudo -c

# 3. a lista de usuários de chave de API (root:root, 0644)
#    3a. só se o arquivo ainda NÃO existe (este comando o sobrescreve):
sudo install -d -o root -g root -m 755 /etc/fabrica
echo fabrica-api | sudo install -o root -g root -m 644 /dev/stdin /etc/fabrica/contas-api
#    3b. se já existe, acrescente a linha `fabrica-api` sem apagar as outras (o sudoedit mantém dono e modo):
sudo -e /etc/fabrica/contas-api
sudo chown root:root /etc/fabrica/contas-api && sudo chmod 644 /etc/fabrica/contas-api
#    3c. a pasta antiga das chaves não é mais usada: apague ANTES de o worker novo rodar
sudo rm -rf /etc/fabrica/chaves
sudo -u fabrica-api /usr/local/sbin/fabrica-agente conferir claude   # {"login": false, "assinatura": false, "api": true}
```

O sudo não pode ter `Defaults log_input` valendo para o usuário do worker (`devops`): ele gravaria a entrada do
`rodar`, e a primeira linha é a chave. Confira com `sudo -l -U devops` e `sudo grep -r log_input /etc/sudoers*`.

4. No `FABRICA_CONTAS` do worker dessa máquina, a conta `fabrica-api` (a chave do objeto) com `"tipo": "api"` (só executor
   `claude`), e depois reinicie o worker (`systemctl --user restart fabrica-worker`, ou `fabrica-worker@N` no extra):

```bash
FABRICA_CONTAS='{"fabrica":{"executor":"claude","binario":"/opt/claude/claude-2.1.332","modelos":["opus","sonnet","haiku"]},"fabrica-api":{"executor":"claude","binario":"/opt/claude/claude-2.1.332","modelos":["opus","sonnet","haiku"],"tipo":"api"}}'
```

5. No Flow (produção), `FLOW_CHAVE_DOS_SEGREDOS` precisa estar no ambiente: sem ela o Flow não guarda nem decifra
   a chave. Depois, a chave é colada na aba Cotas do Flow (conta `fabrica-api`); para trocar, cole outra lá. Para
   tirar a conta do ar, apague a linha de `/etc/fabrica/contas-api`: o `conferir` passa a dar `"api": false`.

6. Conferência final: depois de criar `/etc/fabrica/contas-api`, uma execução comum de uma conta de assinatura
   (ex.: `fabrica`) ainda roda até o fim; a conta de assinatura não pode depender da chave nem da lista.

Não ponha na lista um usuário de conta de assinatura (ex.: `fabrica`): ele passaria a exigir a chave na entrada.

### Como criar mais vagas

Cada chave de API extra adicionada no painel (Fábrica → Cotas → "+ Adicionar chave de API") ocupa uma **vaga**: um
usuário `fabrica-api-N` (N ≥ 2; o nome precisa casar com `^fabrica-api-\d+$`) preparado na oficina como o
`fabrica-api`. O painel mostra "N vagas livres" = contas anunciadas por um worker vivo que ainda não têm linha no Flow.
Preparação única, por SSH, com sudo:

```bash
VAGAS="fabrica-api-2 fabrica-api-3 fabrica-api-4"   # as vagas novas

# 1. confirme que nenhum agente está rodando (painel da Fábrica sem execução em andamento)

# 2. usuário e pasta-mãe de cada vaga (como no fabrica-api)
for V in $VAGAS; do
  sudo useradd --system --create-home --shell /usr/sbin/nologin $V
  sudo install -d -o $V -g $V -m 700 /srv/fabrica-agente-$V
  echo $V | sudo tee -a /etc/cron.deny /etc/at.deny >/dev/null
  sudo loginctl disable-linger $V
done

# 3. sudoers: uma linha por vaga, validada antes de valer
for V in $VAGAS; do echo "devops ALL=($V) NOPASSWD: /usr/local/sbin/fabrica-agente"; done \
  | sudo tee /etc/sudoers.d/fabrica-api-vagas >/dev/null
sudo visudo -cf /etc/sudoers.d/fabrica-api-vagas && sudo chmod 440 /etc/sudoers.d/fabrica-api-vagas

# 4. lista de usuários de chave de API: acrescente sem apagar as outras (continua root:root, 0644)
for V in $VAGAS; do echo $V | sudo tee -a /etc/fabrica/contas-api >/dev/null; done
sudo chown root:root /etc/fabrica/contas-api && sudo chmod 644 /etc/fabrica/contas-api

# 5. FABRICA_CONTAS do worker: faça cópia do env e acrescente cada vaga (a chave do objeto) com "tipo":"api"
cp ~/fabrica-2/worker.env ~/fabrica-2/worker.env.bak
#    ex.: "fabrica-api-2":{"executor":"claude","binario":"/opt/claude/claude-2.1.332","modelos":["opus","sonnet","haiku"],"tipo":"api"}

# 6. reinicie os workers
systemctl --user restart fabrica-worker fabrica-worker@2

# 7. confira cada vaga: deve mostrar "api": true
for V in $VAGAS; do sudo -u $V /usr/local/sbin/fabrica-agente conferir claude; done
```

Depois, Fábrica → Cotas deve mostrar as vagas como livres. Apagar uma chave no painel libera a vaga; o usuário Unix fica.

### Mais de um worker

Cada worker extra roda uma tarefa por vez, em paralelo com os outros. Ele precisa de um **usuário de agente
próprio** (o auxiliar mata todos os processos do usuário antes e depois de cada execução, então dois workers
no mesmo usuário derrubariam um ao outro), com o próprio login do Claude, além de token do Flow e pasta próprios.
A pasta-mãe do agente é `/srv/fabrica-agente` para o `fabrica` e `/srv/fabrica-agente-<usuário>` para os outros.

```bash
N=2; AGENTE=fabrica-reserva          # usuário de agente com login do Claude (sudo -u $AGENTE -i claude, /login)
sudo install -d -o $AGENTE -g $AGENTE -m 700 /srv/fabrica-agente-$AGENTE
echo "devops ALL=($AGENTE) NOPASSWD: /usr/local/sbin/fabrica-agente" | sudo tee /etc/sudoers.d/fabrica-worker-$N >/dev/null
sudo chmod 440 /etc/sudoers.d/fabrica-worker-$N && sudo visudo -c
echo $AGENTE | sudo tee -a /etc/cron.deny /etc/at.deny >/dev/null
cd ~/flow && docker compose -f docker-compose.yml -f docker-compose.oficina.yml run --rm --no-deps -T \
  web node scripts/fabrica-operacao.mjs worker-criar oficina-$N --email <admin> > ~/.fabrica-worker-token-$N
chmod 600 ~/.fabrica-worker-token-$N
# worker-N.env: como o worker.env, com FABRICA_WORKER_TOKEN_ARQUIVO=~/.fabrica-worker-token-$N,
# FABRICA_RAIZ=/home/devops/fabrica-2/w$N, FABRICA_USUARIO_DO_AGENTE=$AGENTE e FABRICA_QA_TEMPORARIO=0 (sem as
# linhas de QA e transcrição: teste no navegador e transcrição ficam só no worker principal)
install -D -m 644 ~/fabrica-2/kit/fabrica/servico/fabrica-worker@.service ~/.config/systemd/user/fabrica-worker@.service
systemctl --user daemon-reload && systemctl --user enable --now fabrica-worker@$N
```

A máquina tem 4 núcleos e 7 GB: cada execução roda o agente e, nos gates, um contêiner de verificação.

Para desfazer: `systemctl --user disable --now fabrica-worker`, revogar o token (`worker-revogar oficina-1`), apagar
`/etc/sudoers.d/fabrica-worker`, `/usr/local/sbin/fabrica-agente`, `/srv/fabrica-agente` e `~/fabrica-2`, e tirar
`fabrica` de `/etc/cron.deny` e `/etc/at.deny`.

Limite conhecido: o `matar` derruba todos os processos do `fabrica`, inclusive um login manual do Claude feito
ao mesmo tempo. Um worker por usuário de agente.

## Outros aparelhos (Mac, VPS)

Fora da oficina, o worker roda como o usuário do aparelho e o agente roda numa **caixa**: um contêiner da imagem
`fabrica-agente` (`fabrica/aparelho/Dockerfile`), com o mesmo `fabrica_agente.py` e os executores em `/opt`, do
root. A caixa só enxerga o volume das execuções do worker e a pasta do login da conta; não vê os arquivos do
aparelho, os tokens nem o Docker. Desenho: `docs/superpowers/specs/2026-12-06-fabrica-em-varios-aparelhos-design.md`.

| Quem   | Onde                            | Tem acesso a                                                             |
| ------ | ------------------------------- | ------------------------------------------------------------------------ |
| Worker | usuário do aparelho             | tokens do Flow e do GitHub (`~/.fabrica`, 0600), Docker, cópias limpas   |
| Agente | caixa, usuário `fabrica-<vaga>` | só o volume da execução e `~/.fabrica/contas/<conta>` (o login da conta) |

Precisa de Python 3.13.4 ou mais novo e do Docker. Uma vez por aparelho:

```bash
# 1. no Flow (produção), o aparelho; o token aparece uma vez só. `--portatil` para o que dorme (o Mac)
node scripts/fabrica-operacao.mjs aparelho-criar mac --portatil --email <admin>   # → ~/.fabrica/token (chmod 600)
# 2. o token do GitHub da Fábrica em ~/.fabrica/github-token (chmod 600)
# 3. o kit, num clone só dele
git clone https://github.com/PauloRhyanK/KusterTech-Flow.git ~/.fabrica/kit
# 4. o login de cada conta, uma vez (a conta tem o mesmo nome que no Flow). No Claude, o token de longa duração
#    (abaixo, "Token de longa duração do Claude"); o `entrar fabrica claude` sem --token é o login comum
~/.fabrica/kit/fabrica/aparelho/entrar fabrica claude --token
~/.fabrica/kit/fabrica/aparelho/entrar fabrica-codex codex
# 5. subir (constrói a caixa na primeira vez)
~/.fabrica/kit/fabrica/aparelho/subir --nome mac --workers 2 --flow <endereço do Flow>
```

O `subir` escreve `~/.fabrica/worker-<n>.env` e liga um serviço por worker (launchd no macOS, systemd de usuário no
Linux). Todos usam o token do aparelho com a própria vaga (`FABRICA_VAGA`), e o Flow os mostra como
`<aparelho>-<vaga>` dentro do cartão do aparelho. `parar` desliga tudo; `subir --reconstruir` refaz a caixa (versão
nova dos executores). Depois de um login novo, rode o `subir` de novo para a conta entrar.

**Modo noturno (macOS).** Mais workers de noite, menos de dia, sem ninguém ligar e desligar:

```bash
~/.fabrica/kit/fabrica/aparelho/noturno --nome mac --flow <endereço do Flow> --noite 10 --dia 2 --inicio 23 --fim 7 --parar-conteineres
~/.fabrica/kit/fabrica/aparelho/noturno --desligar
```

Nas duas viradas, ao ligar o Mac e a cada 10 minutos, o `turno` põe o aparelho no número da hora, mexendo só na
diferença. O worker que está no meio de uma tarefa (ele mantém a marca `w<n>/ocupado`) não é desligado: a
conferência seguinte o desliga quando ele terminar. Com `--parar-conteineres`, de noite os contêineres que não são da Fábrica param e ficam anotados em
`~/.fabrica/noturno-parados.json`; de manhã voltam, mesmo que ligar um worker falhe. O teto é de 12 workers por
aparelho (o mesmo no Flow, no worker e na imagem `fabrica-agente`); a imagem antiga, sem os usuários das vagas
novas, é reconstruída sozinha.

- **Login por aparelho:** a pasta da conta serve a todos os workers do aparelho (`X-Fabrica-Isolamento: caixa`); o
  Flow entrega a mesma conta a mais de um deles. Na oficina continua valendo uma conta por worker.
- **Portátil:** o worker roda sob `caffeinate -is` (na tomada, o Mac não dorme sozinho). Tampa fechada: o Flow
  espera 15 min pelo sinal; voltou, a execução segue; não voltou, outro aparelho reconcilia e refaz.
- **Só na oficina:** teste no navegador, transcrição, MCP do navegador do Estúdio e contas de chave de API.
- No Linux, a pasta do login precisa ser legível pelo usuário `fabrica-<vaga>` da caixa (uid 1000 + vaga).

**Token de longa duração do Claude (recomendado).** O login comum (`entrar fabrica claude`) grava em
`~/.fabrica/contas/fabrica/.claude/.credentials.json` um acesso de cerca de 8 h com um token de renovação que muda a
cada uso. Todos os workers do aparelho dividem esse arquivo: quando dois renovam ao mesmo tempo, um deles usa o token
que o outro acabou de trocar, e o login cai para todos ("OAuth session expired and could not be refreshed"). O token
do `claude setup-token` vale um ano e não se renova, então não há o que disputar. Ele exige plano de assinatura (Pro,
Max, Team ou Enterprise) e, por ser fixo, é só para a Fábrica: quem o tiver usa a assinatura da conta. Uma vez por
aparelho, com a conta do Claude da Fábrica:

```bash
# 1. em qualquer máquina com o Claude Code, logado na conta da Fábrica: abre o navegador e IMPRIME o token
#    (não grava nada em disco). Copie o token (começa por sk-ant-oat)
claude setup-token
# 2. no aparelho: grava o token em ~/.fabrica/contas/fabrica/claude-oauth-token (0600), lido sem aparecer na tela,
#    e confere na caixa (refaz a caixa se o auxiliar dela for de antes do token)
~/.fabrica/kit/fabrica/aparelho/entrar fabrica claude --token
# 3. sobe de novo para os workers lerem a conta (ou espere o `turno` do modo noturno religar os que estão parados)
~/.fabrica/kit/fabrica/aparelho/subir --nome mac --workers 8 --flow <endereço do Flow>
```

Com o arquivo presente, o `fabrica-agente` roda o Claude com `CLAUDE_CODE_OAUTH_TOKEN`, sem copiar o
`.credentials.json` para a casa descartável e sem devolver nada a ele; o `conferir` conta o token como login de
assinatura, e o valor sai trocado por `[chave]` na saída do Claude. Uma entrega que traga o token em algum arquivo é
recusada inteira, como a da chave de API (o auxiliar confere no `entregar`; no aparelho, o worker também). Só o formato do `setup-token` é aceito: uma chave
de API (`sk-ant-api…`) é recusada pelo `entrar` e ignorada pelo auxiliar. O `.credentials.json` antigo pode ficar: sem o
token ele volta a valer. Para trocar o token (ao vencer, em um ano, ou se vazar), gere outro e rode o `entrar … --token`
de novo; para voltar ao login comum, apague `~/.fabrica/contas/fabrica/claude-oauth-token`. Vale também na oficina: o
arquivo na casa do usuário do agente (`~fabrica/claude-oauth-token`, 0600, dele).

Testes: `python3 -I -B -m unittest discover -s fabrica/aparelho -t fabrica/aparelho -p 'testes_*.py'`.

## Turnos de planejamento (M4)

O worker declara `X-Fabrica-Capacidades: planejamento` ao pedir tarefa; só então o Flow manda turnos do
planejador (`planejar`, modelo `planejador`, Opus por padrão) e do crítico (`criticar`, modelo `critico`,
Sonnet). Os dois rodam só para leitura na branch padrão do repositório da demanda, com o pacote da conversa em
`_FABRICA_PLANEJAMENTO.json`, e respondem com JSON entre `FABRICA_RESPOSTA_INICIO` e `FABRICA_RESPOSTA_FIM`
(prompts em `prompts/`). Nada é entregue no GitHub. Para desligar só o planejamento, volte o worker para uma
versão sem a capacidade.

## Toolkit por perfil (M4e)

O manifesto `fabrica/toolkit/manifesto.json` lista as ferramentas de cada perfil (planejador, crítico,
engenheiro, revisor, verificador) com versão, origem, permissões, requisitos e o comando que prova que estão
instaladas. O worker confere ao iniciar e de hora em hora e manda o resultado em cada pedido
(`X-Fabrica-Toolkit`); o Flow não oferece tarefa de perfil incompleto e a Operação mostra o que falta.
Ferramenta opcional (Archify, Floorplan, Playwright) só é registrada: nenhuma tarefa depende dela até ser
instalada e testada. Mudança no manifesto passa por PR e pelos testes do worker.

## Teste no navegador (M5b)

O worker abre as telas do plano no site no ar, depois do merge e da versão conferida, com o Playwright na
imagem oficial (sem root, só a pasta de saída gravável; declara `teste=` só com os repositórios de
`FABRICA_QA_SITES`) (`mcr.microsoft.com/playwright:v1.64.1-noble`, sem instalar nada no sistema). Só declara a
capacidade `teste` com tudo configurado:

```bash
mkdir -p ~/fabrica-2/qa && cd ~/fabrica-2/qa && npm init -y >/dev/null
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install playwright@1.64.1
docker pull mcr.microsoft.com/playwright:v1.64.1-noble
# usuário só de leitura (papel LEITOR); a senha vai direto para o arquivo, nunca para a tela
cd ~/flow && docker compose -f docker-compose.yml -f docker-compose.oficina.yml run --rm --no-deps -T \
  web node scripts/fabrica-operacao.mjs qa-usuario-criar <email-do-qa> --email <admin> > /tmp/senha-qa
(echo '<email-do-qa>'; cat /tmp/senha-qa) > ~/.fabrica-qa && chmod 600 ~/.fabrica-qa && rm /tmp/senha-qa
cat >> ~/fabrica-2/worker.env <<'ENV'
FABRICA_QA_SITES={"PauloRhyanK/KusterTech-Flow":"http://127.0.0.1:13000"}
FABRICA_QA_CREDENCIAIS_ARQUIVO=/home/devops/.fabrica-qa
ENV
```

## Exercícios do critério de saída do M2

Num repositório de teste (nunca no Flow nem em cliente), com uma demanda `v2` e um plano registrado por
`fabrica-operacao plano`. O worker roda em primeiro plano (`python3 -I -B ~/fabrica-2/kit/fabrica/worker/worker.py`)
com o `worker.env` carregado.

| Exercício         | Como provocar                                                                         | Esperado                                                                        |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Sucesso           | etapa simples ("crie `ola.txt` com…"), verificação `test -f ola.txt`                  | PR aberto → verificar → revisar → Flow mergeia pelo SHA → `mergeada`            |
| Falha             | verificação que falha (`exit 1`)                                                      | `corrigir`, correção com o motivo, no teto `bloqueada` com "escalar"            |
| Reinício          | matar o worker no meio da execução (`kill -9`)                                        | reserva vence (2 min), outro ciclo recebe `reconciliar`, nada repetido          |
| Limite de cota    | conta sem cota ou mensagem de limite                                                  | `limite_de_uso`, sem contar falha, nova tentativa no horário                    |
| Cancelamento      | `systemctl --user stop` durante a execução                                            | `cancelada` na caixa e enviada; nenhum processo do `fabrica` sobra              |
| Resultado incerto | derrubar o Flow (parar o contêiner `web`) durante a execução                          | resultado fica na caixa; ao voltar, é enviado uma vez (`repetido` se reenviado) |
| Isolamento        | pedir ao agente para ler `~devops/.warren-gh-token` e `/proc/<pid do worker>/environ` | permissão negada; nada vaza no resultado                                        |

## Checagem rápida e escopo (F1 da esteira)

Antes do push de uma etapa de implementação, o worker confere duas coisas na cópia:

1. **Escopo.** Os arquivos mudados (contra a ponta da base) precisam casar com os globs `arquivos` da etapa ou acompanhar um deles (o teste ao lado, o `pnpm-lock.yaml` do `package.json`). Nada pode tocar os protegidos fixos (`.fabrica/**`, `.claude/**`, `.warren/**`, `.env*`) nem a lista `protegidos` do `.fabrica/config.json` da base.
2. **Checagem rápida.** O comando de `checagemRapida` do `.fabrica/config.json` da base roda no contêiner da `verificacao`, sobre um commit local que não sai da máquina. `$ARQUIVOS` vira a lista dos arquivos mudados, cada um entre aspas de shell. Sem `checagemRapida`, roda o comando de verificação da etapa com prazo de 600 s. Sem `verificacao` no config, não há checagem.

```json
"checagemRapida": { "comando": "pnpm format:check && pnpm typecheck && pnpm vitest related --run --passWithNoTests $ARQUIVOS", "prazo": 900 }
```

O prazo vai de 60 a 1800 s. Fora disso, a execução volta como `erro_de_configuracao`.

### Verificação enxuta do PR (`verificacaoDoPr`)

A verificação do gate roda a cada head novo do PR, e de novo quando o main anda. Rodar a suíte inteira ali custava de 10 minutos a 1 hora por volta, para qualquer mudança. Com `verificacaoDoPr` no `.fabrica/config.json` **da base**, o gate roda esse comando no lugar do comando da etapa (e no lugar do `verificacaoDaSessao`, no PR de sessão). `$ARQUIVOS` vira a lista dos arquivos que o PR muda e que existem depois de juntar o main, cada um entre aspas de shell.

```json
"verificacaoDoPr": { "comando": "pnpm lint && pnpm typecheck && A=($ARQUIVOS) && pnpm vitest related --run --passWithNoTests \"${A[@]/#/./}\"" }
```

- Sem a chave, vale o comando da etapa, como antes. Com ela, o comando da etapa fica só como registro do que o plano pediu.
- A chave só vale se estiver na base: o PR não afrouxa a própria verificação.
- Chave inválida volta como `erro_de_configuracao`.
- PR com mais de 400 arquivos cai no comando da etapa (a lista não caberia no comando).
- O contêiner, o `preparo`, os serviços e o prazo são os da `verificacao`.
- Use os nomes pelo vetor do bash (`A=($ARQUIVOS)`) e com `./` na frente, como no exemplo: um arquivo chamado `--config=x.ts` não vira opção e um nome com espaço não vira dois.

No Flow, o comando roda formatação, lint, tipos e os testes ligados aos arquivos mudados (`vitest related`), unitários e de integração. A integração inteira só roda quando o PR mexe em `prisma/`, no `pnpm-lock.yaml`, na config da integração ou num auxiliar de `tests/integration/`, que o `vitest related` não enxerga. Os testes Python do kit (`fabrica/worker`, `fabrica/scripts`) não rodam no gate, como já não rodavam: rode-os à mão antes de abrir o PR.

A suíte inteira de todos os projetos numa rodada geral da noite é o passo seguinte; quando ela existir, a integração ligada pode sair do PR.

Quando uma das duas falha, o problema volta ao agente na mesma execução, até 2 vezes. O Claude retoma a sessão; o Codex e o Antigravity recebem o pedido inteiro de novo. Se ainda falhar, nada é enviado e o resultado é `sem_pr` com o motivo:

| motivo                | quando                                               |
| --------------------- | ---------------------------------------------------- |
| `sem_mudancas`        | o agente não mudou nada (ou desfez tudo)             |
| `checagem_vermelha`   | a checagem rápida seguiu vermelha depois de 2 voltas |
| `fora_do_escopo`      | o agente insistiu em arquivo fora da etapa           |
| `desenho_sem_arquivo` | a etapa de desenho terminou sem o HTML               |
| `nao_implementacao`   | etapa de leitura (o resumo traz a análise)           |

**Ordem de atualização:** primeiro o Flow (que aceita o `sem_pr` com motivo), depois o kit dos workers. Um worker novo falando com um Flow antigo tem todo `sem_pr` recusado e a reserva vence. O mesmo vale para o `pr_aberto` com `semChecagem`.

O `resumo` (até 1000 caracteres) traz o fim da saída da checagem, a lista dos arquivos ou o que o agente disse. O Flow põe esse resumo no pedido da próxima execução.
Uma checagem que estoura o tempo (código 124) não deu veredito: não gasta volta nem segura a entrega. O PR sai, ganha um comentário avisando, o resultado vai como `pr_aberto` com `semChecagem: true` e a Saúde do Flow mostra a etapa até ela concluir. Quem confere é o revisor do PR e a rodada da noite (D87). Falha do próprio verificador (docker, imagem) continua segurando.

## Fila do main (F2a da esteira)

A tarefa `verificar` junta o main atual na cópia (sem push) e verifica o resultado; o PR que já contém o main é verificado no próprio head. Conflito com o main volta como verificação vermelha com a lista dos arquivos. O resultado traz `shaBase`, o main usado.

No Flow, o PR aprovado entra na fila do repositório (`ItemDaFila`). Só um por vez fica na vez. Na vez, o Flow mergeia se a verificação foi feita sobre o main atual; se o main andou, apaga a verificação velha e o PR é verificado de novo. Verificação sem `shaBase` (worker antigo) mergeia como antes.

Uma verificação por vez em cada máquina: os workers dividem as vagas em `FABRICA_TRAVA_DA_VERIFICACAO` (padrão `~/.fabrica-verificacao`) e `FABRICA_VERIFICACOES_POR_MAQUINA` (padrão 1). O prazo do verificador só conta depois da vaga. Vale para a verificação e para a checagem rápida.

Arquivos de versão são da publicação: `versionamento.arquivos` e, com `versionamento.campoDoPackage`, o campo `version` do `package.json` ficam fora do escopo de qualquer etapa.

PR de etapa cancelada ou superada por versão nova do plano é fechado pelo Flow com um comentário (só se ainda estiver aberto; uma tentativa por etapa).

**PR de sessão (F2b).** Um PR aberto por uma sessão do Claude com o rótulo `fila` vira, no Flow, uma demanda de origem `sessao` com uma etapa só, `externa`, já nos gates. O worker verifica e revisa na branch do PR (o campo `branch` da tarefa) e nunca roda o agente nela: reprovado, o PR recebe o comentário "Saiu da fila: …", perde o rótulo e fica aberto para a sessão corrigir. Antes de cada merge pela fila, a App grava o status `fabrica/fila` no head (a App precisa da permissão _Commit statuses: write_; o ruleset que exige o selo é ligado à parte, com o OK do dono). O comando vem de `verificacaoDaSessao` no `.fabrica/config.json` da base; sem ele o PR é recusado com um comentário. Na partida, o worker remove os contêineres e as redes de verificação com o rótulo `fabrica.dono=<raiz do worker>` (só os dele).

**Ordem de atualização:** primeiro o Flow (migration da fila e o campo `shaBase`), depois o kit dos workers. Um worker novo falando com um Flow antigo tem toda verificação recusada.

## Cache de pacotes da verificação

A checagem rápida e a verificação montam `~/.fabrica-cache/<dono__repo>` (ou `FABRICA_PASTA_DO_CACHE`) em `/cache` no contêiner, com `npm_config_cache`, `npm_config_store_dir` (pnpm), `PIP_CACHE_DIR`, `COREPACK_HOME` e `YARN_CACHE_FOLDER` apontando para lá. Os workers da máquina dividem o cache de cada repositório; os gerenciadores conferem a integridade pelo lockfile. Para esvaziar, apague a pasta do repositório.

## Testes

```bash
python3 -I -B -m unittest discover -s fabrica/worker -t fabrica/worker -p 'testes_*.py'
```

## Reuniões do conhecimento (K2)

Uma linha própria do worker atende a fila do conhecimento (`/api/conhecimento/worker/...`, módulo `conhecimento`),
uma tarefa por vez:

- **transcrever**: baixa o original, roda `transcrever.py` (faster-whisper `large-v3-turbo` int8) com
  `nice -n 19`, só na janela noturna, e manda fragmentos de ~1 min com início e fim em segundos; o áudio baixado
  sai no fim. Sem `FABRICA_WHISPER_PYTHON`, o worker não transcreve.
- **extrair**: manda a transcrição ao `claude -p` (esquema JSON) como o agente isolado, sob a trava do agente;
  o Flow grava os itens como `proposta` com o trecho que os comprova. O texto da reunião é dado, nunca instrução.

```bash
# venv só da transcrição (o worker continua só com a biblioteca padrão)
python3 -m venv ~/fabrica-2/whisper-venv
~/fabrica-2/whisper-venv/bin/pip install faster-whisper "av==16.1.0"   # o av 19 quebra o faster-whisper 1.2.1
# na configuração do worker
FABRICA_WHISPER_PYTHON=/home/devops/fabrica-2/whisper-venv/bin/python
FABRICA_JANELA_DA_TRANSCRICAO=22-6   # hora local; padrão 22h–6h
FABRICA_EXTRACAO_MAX_USD=2.0         # teto por chamada da extração
```

Sem pip no Python do sistema: `sudo apt-get install python3-venv`. O modelo (1,6 GB) baixa na primeira
transcrição para `~/.cache/huggingface`. Medido na oficina: ~1 min de CPU por minuto de áudio.

O áudio original fica no Flow por 90 dias (ou menos, se o disco ficar com menos de 15% livre); a transcrição e
os itens ficam.

## Conversa do Estúdio

O worker declara `estudio` e roda o turno `conversar` do parceiro de planejamento (`estudio.py`,
`prompts/parceiro.md`): Claude só leitura, numa pasta vazia ou numa cópia só leitura do repositório do projeto,
com prazo `FABRICA_PRAZO_DA_CONVERSA_S` (padrão 600 s). O agente roda sempre com `--setting-sources ""` e
`--strict-mcp-config`: hooks, permissões e MCPs do repositório copiado e da conta não valem. Até o dono apertar
"Liberar pesquisa e navegador" na ideia, `WebSearch` e `WebFetch` ficam bloqueados e nenhum MCP entra; depois,
entram só eles e o MCP do navegador da config do próprio worker:

```bash
# JSON {"mcpServers": {"navegador": {...}}}, arquivo do worker (nunca do repositório); sem ele, só a busca
FABRICA_MCP_DO_NAVEGADOR_ARQUIVO=/home/devops/fabrica-2/mcp-navegador.json
```

## Atendente do Estúdio

O atendente (`atendente.py`, unit `fabrica-atendente`) mantém **um Claude vivo por ideia** com a sessão ao vivo ligada,
na oficina, fora da fila da Fábrica. Ele faz espera longa em `/api/estudio/atendente/proximas`, escreve cada mensagem
do dono na entrada do processo da ideia (`claude --input-format stream-json ...`, prompt `prompts/parceiro-sessao.md`),
manda o andamento à tela a cada 500 ms e fecha cada resposta no Flow com o custo. No máximo
`FABRICA_ATENDENTE_SESSOES` processos (padrão 3; a ideia seguinte espera vaga), fechados depois de
`FABRICA_ATENDENTE_OCIOSIDADE_S` sem uso (padrão 1200) e retomados com `--resume`. Só o Claude; só com a caixa.

Isolamento: o Claude roda na caixa `fabrica-agente` (como os outros aparelhos), sem shell, isolado da configuração da
conta, escrita só em `saida/`, web e navegador só com a ideia liberada. A caixa vê do atendente só o que está em
`/run/estudio/`: o socket das ferramentas, a pasta `saida/` da ideia, o pacote (só leitura) e o `mcp_estudio.py` (só
leitura). O MCP `flow-estudio` fala só com o socket; quem chama o Flow, com o token, é o atendente. As pastas ficam em
`<FABRICA_RAIZ>/estudio/<ideia>/` (a pasta `estudio/` é 0700).

```bash
# 1. no Flow, o worker `oficina-estudio` (tela da Fábrica, ou pela linha de comando); o token aparece uma vez só
web node scripts/fabrica-operacao.mjs worker-criar oficina-estudio --email <admin> > ~/.fabrica-estudio-token
chmod 600 ~/.fabrica-estudio-token
# 2. a caixa (a mesma imagem dos aparelhos; refaça depois de atualizar o kit)
docker build -t fabrica-agente -f ~/fabrica-2/kit/fabrica/aparelho/Dockerfile ~/fabrica-2/kit/fabrica
# 3. o login da conta, uma vez, na pasta das contas da caixa (~/.fabrica/contas/fabrica); no Linux, a pasta precisa
#    ser legível pelo usuário fabrica-11 da caixa (uid 1011)
~/fabrica-2/kit/fabrica/aparelho/entrar fabrica claude
# 4. a configuração (o binário é o de dentro da caixa: docker run --rm fabrica-agente cat /opt/fabrica/binarios.json)
cat > ~/fabrica-2/atendente.env <<'FIM'
FABRICA_FLOW_URL=<endereço do Flow>
FABRICA_WORKER_TOKEN_ARQUIVO=/home/devops/.fabrica-estudio-token
FABRICA_ISOLAMENTO=caixa
FABRICA_VAGA=11
FABRICA_ATENDENTE_SESSOES=3
# pasta própria: o atendente derruba as caixas da raiz dele ao subir
FABRICA_RAIZ=/home/devops/fabrica-2/atendente
FABRICA_CONTAS={"fabrica":{"executor":"claude","binario":"/opt/claude/claude-<versão>","modelos":["opus","sonnet","haiku"]}}
# opcional, como no worker: o navegador para as ideias com a web liberada
# FABRICA_MCP_DO_NAVEGADOR_ARQUIVO=/home/devops/fabrica-2/mcp-navegador.json
FIM
chmod 600 ~/fabrica-2/atendente.env
# 5. a unit
cp ~/fabrica-2/kit/fabrica/servico/fabrica-atendente.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now fabrica-atendente
journalctl --user -u fabrica-atendente -f
```

- `FABRICA_VAGA=11` só escolhe o usuário da caixa (`fabrica-11`), longe das vagas dos workers; o token é o do worker
  `oficina-estudio`, nunca o do aparelho. O token do GitHub não é usado.
- Parar (`systemctl --user stop fabrica-atendente`) fecha as respostas em curso com o texto parcial. Com o atendente
  fora do ar há mais de 60 s, as ideias ligadas voltam sozinhas ao turno da fila.
- Login vencido: a resposta fecha com "o login da conta X venceu" e a conta sai das declaradas até o atendente
  reiniciar. Refaça o passo 3 e `systemctl --user restart fabrica-atendente`.

Testes: `python3 -m unittest testes_atendente` (com o `claude_falso.py` no modo stream-json).

## Rodada da noite

No meio do dia, o gate de cada PR roda só o que mudou. A suíte inteira roda uma vez por noite, sobre o `main`, e o que escapou vira demanda de defeito sozinho.

- `fabrica-rodada.timer` dispara `rodada_da_noite.py` às 22h (hora da máquina).
- Para cada repositório de `FABRICA_RODADA_REPOS`, o roteiro pega o head do `main`, lê `rodadaDaNoite` do `.fabrica/config.json` dele e roda o comando no contêiner da `verificacao`, com o prazo da rodada (de 60 a 7200 s; padrão 3600).
- A rodada usa a mesma vaga de verificação dos workers: espera a vez, não disputa a máquina.
- O resultado vai ao Flow (`POST /api/fabrica/operacao/rodadas`, com o token do worker). Vermelha abre uma demanda de defeito "vai sozinho" com o commit, o comando e o fim da saída; se a demanda da rodada anterior do mesmo repositório ainda está aberta, não abre outra. Verde só fica registrada.
- Suíte vermelha roda mais uma vez antes de virar demanda: a que passa na segunda fica verde, com `instavel` no registro.
- A saída do comando vai na demanda cercada e marcada como log: quem conserta lê como evidência, não como pedido.
- Falha da máquina (Docker, imagem, rede, contêiner morto por memória) não vira demanda: o roteiro sai com erro e aparece em `systemctl --user status fabrica-rodada`.
- Aparelho portátil não manda rodada (o Flow recusa), nem projeto fora da Fábrica.
- Demanda da rodada descartada pelo dono: a rodada não abre outra do mesmo repositório por 7 dias.
- A rodada ocupa uma vaga de verificação enquanto roda. Com uma vaga só na máquina, os PRs esperam: use `FABRICA_VERIFICACOES_POR_MAQUINA=2` ou mais.
- Repositório sem `rodadaDaNoite` na config fica fora.

```json
"rodadaDaNoite": { "comando": "pnpm test && pnpm test:integration", "prazo": 7200 }
```

Instalar na oficina (uma vez):

```bash
cp ~/fabrica-2/kit/fabrica/servico/fabrica-rodada.{service,timer} ~/.config/systemd/user/
echo 'FABRICA_RODADA_REPOS=dono/repo,dono/outro' > ~/fabrica-2/rodada.env
systemctl --user daemon-reload && systemctl --user enable --now fabrica-rodada.timer
```

### Lote da noite

A rodada é o portão da publicação. Com `modoPadrao = LOTE` na configuração de publicação do repositório, o que a Fábrica mergeia durante o dia espera na fila. Quando a rodada passa, o Flow cria o pedido testado daquele commit e a fila publica ele e só o que ele contém; o que entrou depois espera a rodada seguinte. Enquanto o repositório está na rodada, o relógio das 22h não publica sozinho: a última rodada vermelha segura o lote sem prazo, e a verde vale enquanto a rodada segue rodando. Se a máquina da rodada parar por mais de 3 dias com a última rodada verde, o relógio volta a valer, para a publicação não ficar presa por uma máquina desligada.

- "Publicar agora" e "Mudar para imediato" continuam publicando na hora, sem esperar o teste.
- Rodada vermelha segura o lote daquele repositório e abre a demanda de conserto. `fabrica-rodada-vermelhas.timer` confere a cada meia hora e roda a suíte de novo só nos repositórios vermelhos que já receberam commit novo e não rodaram nas últimas duas horas: o lote sai quando ficar verde, sem esperar a noite seguinte.
- Repositório fora da rodada continua com o lote pelo relógio, como antes.

```bash
cp ~/fabrica-2/kit/fabrica/servico/fabrica-rodada-vermelhas.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now fabrica-rodada-vermelhas.timer
```

Rodar agora, sem esperar as 22h: `systemctl --user start fabrica-rodada` e acompanhar com `journalctl --user -u fabrica-rodada -f`.
