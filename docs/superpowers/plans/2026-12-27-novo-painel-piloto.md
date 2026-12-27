# Novo KusterTech Flow — plano do piloto

> Data-base: 27/12/2026. **Versão pública.** Os detalhes de servidores, o roteiro operacional, o levantamento com as evidências e a revisão completa ficam fora do Git, com o Paulo.
> Telas: [`2026-12-27-novo-painel-esboco-telas.html`](2026-12-27-novo-painel-esboco-telas.html) (baixe e abra no navegador; dados fictícios). O resultado da revisão independente está na seção 6.
> **[P]** = ainda precisa ser provado na instalação real.

## Resumo

O painel será o Paperclip com a cara da KusterTech, numa instância nova. Tema e menu entram como um conjunto pequeno de ajustes sobre a versão oficial; Tickets, Publicações e Monitoramento entram num plugin próprio. O piloto usa o **CAISv2**, com Paulo e o outro desenvolvedor.

O que o levantamento mudou:
- **O Flow está parado desde 21/12.** Os relatos dos apps não estão entrando; os dados estão preservados.
- **O Flow volta restrito:** com uma lista de tarefas permitidas, em modo consulta e sem as credenciais do GitHub.
- **O deploy já não depende do Flow:** o CAISv2 foi publicado duas vezes em 22/12 com ele parado.
- **Hoje cada relato abre uma demanda.** Triagem e duplicados precisam ser construídos.

### Decisões que esperam o Paulo
| # | Decisão | Opções e consequência | Recomendação | Trava |
|---|---|---|---|---|
| P1 | Onde hospedar | **VPS menor** (4 CPU, 8 GB): cerca de R$ 40/mês · VPS média (12 GB): cerca de R$ 51 · Oficina: sem custo, mas o painel cai junto com ela. Valores de 27/12 convertidos com câmbio de 04/12, sem impostos; conferir no pedido | VPS menor. O Flow e os coletores ficam onde estão no piloto | I1 |
| P2 | Como acessar | **Só pela Tailscale**: nada aberto na internet, e o dev instala o aplicativo · endereço público: abre em qualquer lugar, com a tela de login exposta | Tailscale | I1 |
| P3a | O texto dos relatos pode ir para uma IA externa? | **Sim, depois do filtro**: nome, contato e anexos nunca vão; o filtro reduz o risco, não o elimina · não: a triagem fica toda com pessoas | Sim | T3 |
| P3b | Você já decidiu que bug claro vira tarefa sozinho. Aceita adiar isso? | **Confirmar à mão nas duas primeiras semanas**: dá para medir os erros antes de confiar · automático desde que a IA entrar: menos trabalho, com risco de tarefa errada | Adiar duas semanas | T3 |
| P4 | Painel ler código no GitHub | **App nova só de leitura**, com acesso ao conteúdo do CAISv2: mostra "este commit já está contido no deploy" · sem conteúdo: só reconhece commit idêntico | Leitura, só no repositório piloto | B2 |
| P5 | Acesso do dev | **Papel `operator`**: trabalha normalmente, mas também pode convidar pessoas e criar agentes, porque o Paperclip não tem papel só de tarefas · `viewer`: só lê | `operator` | I3 |
| P6 | Aviso "está no ar" a quem relatou | **Por botão**: tarefa concluída não quer dizer publicada · automático: pode prometer o que ainda não saiu | Botão | T2 |
| P7 | Esboço das telas | Aprovar ou pedir mudanças em [`esboço das telas`](2026-12-27-novo-painel-esboco-telas.html) | Aprovar antes de começar as telas | A1, B1, B2, B3 |

### Premissas que assumi (reversíveis)
- **Piloto no CAISv2:** é o único que já tem relatos, deploy manual e versão pública.
- **Português** no menu, nas colunas e nas telas novas; o detalhe da tarefa fica em inglês. Traduzir tudo criaria conflito a cada atualização.
- Paulo faz o merge dos PRs das sessões de execução.
- Melhoria e dúvida vão para revisão humana; a Fábrica só sugere sobre bugs.
- Nome mantido: KusterTech Flow.
- Erros do GlitchTip e alertas ficam fora do piloto.

## 1. Decisões de arquitetura

### 1.1 Peças
| Peça | Onde roda | Papel |
|---|---|---|
| Painel (Paperclip `v2026.1221.0`, imagem derivada) | VPS nova | Projetos, tarefas, contas e telas |
| Plugin `kustertech-painel` | Dentro do painel | Tickets, Publicações, Monitoramento e links |
| Flow (web, worker restrito, Postgres) | Oficina | Importa relatos, guarda tickets, faz a triagem e cria a tarefa |
| Beszel e Uptime Kuma | Oficina | Coletam e guardam as métricas |
| GitHub Actions | Runner de cada projeto | Publica; não conhece o painel |

- **Um plugin, três módulos.** Os três precisam do mesmo cadastro de projeto, e plugins não leem o banco uns dos outros. Cada módulo tem sua pasta e suas migrations.
- **Repositório novo e privado `kustertech-painel`:** `tema/` (arquivos novos e ajustes aplicados sobre a tag oficial), `plugin/`, `infra/`, `docs/`. Não há fork do servidor: a interface é compilada e copiada sobre a imagem oficial fixada por digest. Se um ajuste não aplicar numa versão nova, a construção falha às claras.
- **Instância nova.** A atual serviu só à fila de agentes e não tem histórico humano.

### 1.2 Quem grava, quem consulta
| Dado | Grava (único) | Consulta | Vínculo | Se a integração cair |
|---|---|---|---|---|
| Projeto, tarefa, responsável, prioridade, status, comentário | Paperclip | Plugin; worker do Flow (só status) | id do projeto e da tarefa | Painel fora: GitHub e deploy seguem; tickets esperam no Flow |
| Cadastro do projeto (repositório, endereço da versão, máquinas, monitores, links) | Configuração validada do plugin | Os três módulos | id do projeto + `ambiente` | Está no próprio painel |
| Relato completo, anexos, sinais | Flow, importação | Plugin, pela API do Flow, sem cópia | sistema + id externo | App guarda o relato e entrega depois, por cursor [P: prazo de retenção] |
| Triagem (veredito, motivo, quem decidiu, tarefa ligada) | Flow, `triagem` | Plugin, pela API do Flow | relato → `tarefaId` | Tela diz "Flow indisponível"; o quadro continua |
| Tarefa nascida de ticket: resumo filtrado, contexto e link | Flow **pede**; Paperclip grava e passa a ser o dono | Quadro | chave `kustertech:ticket:<relatoId>` | Fica `a_criar` e é reenviada com a mesma chave |
| Status da tarefa para o andamento | Paperclip | Flow, em cache com hora da leitura | `tarefaId` | Usa o último status e não avisa nada novo |
| Andamento devolvido ao app | Flow, caixa de saída | App | relato + estado | Reenvio como hoje |
| Intenção de publicar | Plugin, `publicacoes` | Tela Publicações | projeto, commit ou PR, tarefa | Deploy não consulta esse dado |
| Execução do deploy | GitHub Actions | Plugin, a cada 2 a 5 min; cache com hora da leitura | commit | Último valor com a hora; nunca "publicado" por suposição |
| Versão no ar | O próprio site | Plugin | `urlDaVersao` | "Sem resposta desde X"; sem endereço: "o projeto não informa" |
| Métrica de máquina | Beszel | Plugin, cache de 30 s | nome da máquina no Beszel | "Coletor inacessível", diferente de "fora do ar" |
| Checagem de site e certificado | Uptime Kuma | Plugin, cache de 60 s | id do monitor | Idem |
| Demandas e fila antigas | Ninguém (somente leitura) | Telas do Flow, por link | ids antigos preservados | Dump guardado fora da Oficina |

### 1.3 Contratos fechados pelo coordenador
**C1 · Projeto.** `projeto` é o id do projeto no Paperclip + `ambiente` (`producao` ou `qa`). O plugin guarda repositório (`dono/nome`), `urlDaVersao`, workflow, máquinas, monitores e links. O Flow guarda só `SistemaConectado.projetoPaperclipId` (campo novo), preenchido na tela de sistemas conectados.

**C2 · API de tickets (Flow → plugin).** Bearer próprio, só pela Tailscale; resposta com `lidoEm`.
| Rota | Uso |
|---|---|
| `GET /api/tickets?estado=&projeto=&cursor=` | Lista, sem texto completo |
| `GET /api/tickets/:id` | Texto, transcrição, sinais, histórico e anexos com URL assinada de 5 min |
| `GET /api/tickets/por-tarefa/:tarefaId` | Relatos ligados a uma tarefa |
| `POST /api/tickets/:id/decisao` | `{acao, tarefaId?, mensagem?, versao, autor:{id,nome}}`; `acao` = `criar-tarefa`, `vincular`, `sem-tarefa`, `desfazer` ou `avisar`. `versao` antiga dá 409 |

Estados da triagem: `pendente`, `revisao`, `a_criar`, `vinculado`, `sem_tarefa`.

**C3 · Criação da tarefa.** Só o worker do Flow cria tarefa a partir de ticket, inclusive quando a pessoa clica no painel. Usa `POST /api/companies/:id/issues/batch` com um item: `projectId`, sem responsável, sem agente, **sem canal**, rótulo `flow.ticket`, texto congelado antes do envio e chave permanente. A descrição leva resumo, contexto e link; se o app não mandar resumo, vai um trecho filtrado de até 500 caracteres. Conflito 409 vai para revisão; nunca recria sozinho. A credencial é presa à empresa, com as ações `tasks.create` e `read` e **sem restrição de canal** (uma chave restrita a canal cria a tarefa, mas recebe 403 ao ler o status). `GET /api/issues/:id` devolve `{kind:"thread", issue, comments}` para essa chave: usar `issue.status` e descartar os comentários.

**C4 · Deploys (Publicações → Monitoramento).** Função interna `listarDeploys(projetoId, ambiente, desde)` → `{commit, resultado, ocorridoEm, fonte, url, temIntencao}`. Monitoramento mostra o fato ao lado do gráfico de estado, sem dizer que causou algo.

**C5 · Acesso.** Dado de ticket e toda escrita passam por `performAction`/`apiRoutes`, com o papel conferido no worker (`exigirPapel`): listar os membros, casar pelo usuário, exigir vínculo ativo e recusar quem não for pessoa. `getData` não identifica o usuário e fica proibido para isso.

**C6 · Rede.** O plugin lê Flow, Beszel e Kuma por HTTPS na Tailscale, com endereço fixo na configuração. O Flow chama o painel do mesmo jeito. Os navegadores dos dois também alcançam o Flow, para anexos e histórico. O painel sai para a API do GitHub e para o endereço de versão dos sites cadastrados. Nada além disso é liberado.

**C7 · Publicações nunca publica.** O cliente do GitHub só faz GET (exceto o pedido de token). Se a credencial vier com permissão de escrita, o plugin se recusa a usá-la. A regra vale para a instalação inteira: nenhum agente, nenhuma conexão com o GitHub e nenhum token de escrita ou chave de deploy no painel.

### 1.4 Regras de triagem
| Caso | Resultado |
|---|---|
| Bug claro | Vira tarefa. Conforme P3b, uma pessoa confirma nas duas primeiras semanas |
| Bug duplicado de tarefa aberta | Sugestão "ligar à tarefa X"; pode ser desfeito |
| Duplicado de tarefa concluída ou cancelada | Sempre revisão: "já corrigido" ou "voltou" (tarefa nova que cita a anterior) |
| Incerto, só anexo, áudio sem transcrição, IA fora | Revisão humana |
| Melhoria ou dúvida | Revisão humana; não vira tarefa sozinha |
| `orientado` | Só consulta |

A classificação é uma chamada única ao modelo, sem ferramentas nem acesso a código. Não usa a fila, os aparelhos nem as contas da Fábrica antiga. **Ela não segura o piloto:** enquanto não entra, uma pessoa faz a triagem na mesma tela. O filtro de e-mail, telefone, documento e aparência de segredo vale com ou sem IA.

## 2. Escopo do piloto

- **Projeto:** CAISv2. **Usuários:** Paulo (administrador) e o dev (`operator`).
- **Telas:** Projetos, quadro e detalhe da tarefa, Tickets, Publicações, Monitoramento e aba do projeto com links.
- **Máquinas e sites:** as que servem o CAISv2 mais a Oficina, por causa do runner; os monitores da CAIS já cadastrados no Kuma.

**Fica para depois:** IA de triagem (entra durante o piloto, sem travar), cadastro editável pela tela, tela de entrada redesenhada, gráficos históricos (link para o Beszel), importar a fila antiga para o plugin, levar Beszel e Kuma para a VPS, mover o Flow, GlitchTip, alertas, tradução do detalhe da tarefa, demais projetos, comentários do relato copiados para a tarefa, avisos automáticos de "no ar".

### Prova do piloto (de ponta a ponta)
1. Um relato realista, com dados fictícios e um anexo, entra pelo CAIS com uma conta de teste e aparece em Tickets uma única vez.
2. Paulo cria a tarefa pelo ticket, sem agente. Um segundo relato igual é ligado à mesma tarefa.
3. O dev assume a tarefa, abre no GitHub um PR pequeno e inócuo, mas verdadeiro, e move a tarefa até concluída. O PR é mergeado.
4. A intenção de publicar é registrada. **O painel é desligado** e o commit desse PR é publicado pelo workflow no GitHub.
5. O painel volta e mostra a execução, a versão confirmada e a ligação com a intenção.
6. Monitoramento mostra a máquina, o site, o HTTPS, a última checagem e o deploy na linha do tempo.
7. Paulo aperta "avisar que está no ar" e o app recebe o andamento.

O passo 4 dispara um deploy real: precisa do ok do Paulo na hora.

## 3. Backlog por etapas

Dono = sessão de execução (seção 5). Quem é dono de um arquivo compartilhado é o único que o altera.

| # | Tarefa | Entrega | Dono | Depende de | Em paralelo com | Critério de aceite |
|---|---|---|---|---|---|---|
| **Fundação** | | | | | | |
| F1 | Repositório, plugin vazio e contratos | `kustertech-painel` privado; manifesto com as 3 páginas, aba do projeto e job já registrados; tipos C1, C2 e C4 com exemplos; `exigirPapel` | Fundação | ok do Paulo para criar o repositório | F3, T1 | Plugin instala numa instância local; as páginas abrem vazias |
| F2 | Cadastro e links | Configuração validada do CAISv2 e aba "KusterTech" no projeto, só com links | Fundação | F1 | A1, B1–B3 | Configuração inválida é recusada com mensagem clara; os links abrem |
| F3 | Provas técnicas | Nota curta: imagem derivada, plugin por caminho local, leitura de endereço `.ts.net`, anexo de outra origem na tela, lote na 1221 | Fundação | — | F1, I1, T1 | Cada [P] vira "sim" com comando e resultado, ou volta ao coordenador |
| F4 | Construção da imagem | Imagem = oficial por digest + interface + plugin já compilado, num registro privado, fixada por digest | Fundação | F1, F3 | I1, T1 | Construção reproduzível; falha se um ajuste do tema não aplicar; a VPS baixa com credencial só de leitura |
| I1 | VPS, acesso e segredos | Compose, Postgres, HTTPS na Tailscale, firewall fechado, regras C6 | Infra | P1, P2, F1 | T1, F4 | Abre só pela Tailscale; a porta não responde no IP público |
| I2 | Backup e restauração | restic para fora da máquina; banco a cada 6 h, arquivos e chave mestra por dia | Infra | I1 | A1, B1–B3 | Restauração em ambiente limpo: login, contagens, anexo e segredo conferidos |
| I3 | Contas | Paulo e dev; cadastro fechado; redefinição de senha ensaiada | Infra | I1, P5 | B1–B3 | Terceiro cadastro recusado; os dois entram; zero agentes e zero conexões na instalação |
| I4 | Leituras de Beszel e Kuma | HTTPS na Tailscale, página de status, chave do Kuma e usuário só de leitura do Beszel; respostas reais, sem dado sensível, para teste | Infra | ok do Paulo | F1, T1 | As leituras funcionam; a credencial não altera nada |
| T1 | Flow seguro para religar | `FLOW_WORKER_TAREFAS` (lista permitida) e modo consulta: só gravam a sessão, os sistemas conectados e a triagem | Flow | — | F1, I1 | Teste percorre ações e rotas, inclusive as de token; o resto é recusado; sem as variáveis, tudo igual |
| **Módulos** | | | | | | |
| A1 | Tema e navegação | Cores, fontes, nome e ícones, menu, prioridade e pessoa no cartão, encaixe do plugin no menu | Tema | F1, P7 | B1–B3, T2 | Computador e celular, claro e escuro; sem itens de agente; contraste ≥ 4,5:1 |
| T2 | Triagem no Flow | `TriagemDoRelato`, API C2, criação C3, filtro de dados pessoais, anexos por relato, andamento pelo status da tarefa | Flow | T1, P6 | A1, B1–B3 | Mesmo relato duas vezes = 1 ticket e 0 demandas; queda antes, durante e depois = 1 tarefa; status lido de volta com a chave restrita |
| T3 | IA de triagem | Função isolada, desligada por padrão | Flow | T2, P3a, P3b | V1–X1 | IA fora leva à revisão; texto malicioso não muda o formato nem cria tarefa |
| B1 | Tela Tickets | Fila de revisão, lista, detalhe, ações e painel na tarefa | Tickets | F1, P7 (usa exemplos do C2) | A1, B2, B3, T2 | Funciona com os exemplos; Flow fora mostra o aviso e não quebra o quadro |
| B2 | Publicações | Intenção com ordem e lote opcionais, prioridade lida da tarefa, execuções, versão confirmada | Publicações | F2, P7; P4 para a leitura real | A1, B1, B3 | Exata, contida, falha e "sem intenção" corretas; teste reprova qualquer escrita no GitHub |
| B3 | Monitoramento | Máquinas e sites, valores atuais, com hora da leitura e estados distintos | Monitoramento | F2, I4, P7 | A1, B1, B2 | "Fora do ar", "sem dado recente" e "coletor inacessível" são três textos diferentes |
| **Integração** | | | | | | |
| V0 | Instruções de publicação | Corrigir a skill `flow-integracao` (no CAISv2 e a global), que ainda proíbe o deploy manual | Integração | ok do Paulo | onda 2 | Um agente no CAISv2 indica o workflow, e não a fila |
| V1 | Montagem | Plugin, tema e imagem na VPS; chave e projeto criados para o Flow | Integração | F4, I1–I4, A1, B1–B3 | — | Login e quadro; Publicações e Monitoramento com dados reais; Tickets mostra "Flow indisponível" |
| V2 | Religar o Flow restrito | Roteiro da seção 4.2 executado | Integração | V1, T1, T2 | — | Relatos parados entram em Tickets; nenhum deploy, merge, demanda ou agente é disparado |
| V3 | Prova do piloto | Os 7 passos da seção 2 | Integração | V0, V2 | T3 | Todos passam, com evidência |
| **Transição** | | | | | | |
| X1 | Uso diário | Duas semanas com os dois no painel | Paulo e dev | V3 | X2 | Sem gatilho de retorno (4.3) |
| X2 | Aposentar a instância antiga | Volume copiado; chaves revogadas; serviços desligados | Infra | V3, ok do Paulo | X1 | Chaves antigas devolvem 401; volume preservado |
| X3 | Decidir a continuação | Próximo projeto, automático ou não, coletores na VPS | Paulo | X1 | — | Decisão registrada |

**Arquivos e contratos compartilhados**
| Item | Dono | Regra |
|---|---|---|
| Manifesto do plugin, tipos C1/C2/C4, `exigirPapel`, `cadastro` | Fundação | Os módulos pedem mudança; não editam |
| `tema/` e lista do menu | Tema | O plugin só usa os encaixes |
| `infra/`, compose, segredos do painel | Infra | Nenhum segredo no repositório |
| Schema, worker e API do Flow | Flow | Uma sessão só nesse repositório |
| `plugin/src/<módulo>/` e suas migrations | Sessão do módulo | Prefixo de tabela próprio; não ler tabela de outro módulo |
| VPS do painel, rede, credenciais de leitura e serviços antigos do Paperclip | Infra | Com ok do Paulo antes de cada mudança |
| Flow na Oficina e montagem final | Integração | Com ok do Paulo antes de cada mudança |
| GitHub App, contratação e merge dos PRs | Paulo | Nenhuma sessão faz por ele |

## 4. Sequência de transição

### 4.1 Marcos
| Marco | O que muda | Tela antiga de Demandas |
|---|---|---|
| M0 · hoje | Flow parado; GitHub e deploy manual | Inacessível; dados preservados |
| M1 · fundação pronta | Painel no ar só para teste | Inacessível |
| M2 · Flow restrito (V2) | Relatos voltam a entrar e vão para a triagem | **Somente leitura desde a primeira subida.** Não recebe mais nada |
| M3 · prova aprovada (V3) | **O painel entra no uso diário** no CAISv2 | Consulta do histórico, por link |
| M4 · fim das duas semanas | Decide-se o próximo projeto e a instância antiga é desligada | Consulta |
| M5 · depois do primeiro ciclo | Decide-se se o Flow vira só o serviço de tickets | Tela sai; o banco e o dump ficam |

Demandas de relato que estavam abertas viram itens de revisão, com link para a demanda original. O vínculo antigo não é alterado.

### 4.2 Religar o Flow (V2)
Ordem: banco → cópia conferida e guardada fora da máquina → retirada das credenciais do GitHub → imagem com T1 e T2 → migrations → web em modo consulta → worker com a lista permitida → observação.

Lista do worker no piloto: `buscar-relatos`, `recuperar-anexos-de-relatos`, `enviar-andamento`, `criar-tarefas-de-bug`, `ler-status-das-tarefas` e, só depois da T3, `triar-tickets`. Nenhuma limpeza de arquivos no piloto. Os comandos estão no roteiro interno.

### 4.3 Voltar atrás durante o piloto
Voltar se ocorrer: painel fora por mais de 4 horas úteis, ou duas vezes na semana; perda de dado; um dos dois sem acesso por um dia útil; relato preso ou tarefa duplicada repetidamente. **Parar na hora** se houver exposição de segredo, deploy disparado pelo painel ou agente agindo sozinho.

Como: exportar as tarefas abertas para issues do GitHub, triar os relatos na tela de Tickets do Flow, que mostra o estado da triagem, e parar o painel sem apagar nada. O deploy não muda. Perdem-se o quadro único e a triagem assistida; os comentários ficam no painel parado e no backup.

Atualizar o Paperclip pede cuidado: voltar à versão anterior exige também restaurar o backup do banco. Durante o piloto a versão fica congelada, salvo falha de segurança.

## 5. Prompts de execução

**Ondas de disparo**
| Onda | Sessões | Condição |
|---|---|---|
| 1 | Fundação · Flow · Infra | Fundação espera o ok para criar o repositório; Flow (T1) pode começar já. Infra faz a I4 com ok do Paulo; a I1 espera P1, P2 e a F1 |
| 2 | Tema · Tickets · Publicações · Monitoramento | F1 mergeada e P7 aprovada. Publicações e Monitoramento usam a F2 assim que sair; a leitura real do GitHub espera P4 |
| 3 | Integração | F4, I1–I4, T1, T2, A1 e B1–B3 prontos. A V0 pode sair antes |

O bloco comum abaixo vai no início de todos os prompts.

### 5.0 Bloco comum
```text
Contexto: a KusterTech está montando um painel interno sobre o Paperclip v2026.1221.0 para Paulo e outro desenvolvedor. O piloto é o projeto CAISv2.
Leia antes de tudo, inteiro: plano.md, na pasta interna do planejamento que o Paulo indicar. Depois, só a seção da sua frente em levantamento.md, na mesma pasta. O plano prevalece sobre o levantamento.
Regras:
- Os contratos C1 a C7 (seção 1.3) são fixos. Se um deles não servir, pare esse ponto, registre em docs/pendencias.md do repositório painel e avise o coordenador; não mude sozinho.
- Altere só os arquivos de que você é dono (tabela no fim da seção 3).
- Trabalhe numa worktree em ~/worktrees/<projeto>/<nome>. Entregue por PR pequeno, com a evidência dos testes. Não faça merge: quem mergeia é o Paulo.
- Nada de segredo, IP interno ou dado de cliente em repositório, PR ou log. O repositório KusterTech-Flow é público.
- Não altere produção, Oficina, VPS nem configurações do GitHub. Não acione workflow de deploy. Só Infra e Integração fazem isso, cada uma no que é dela, com o ok do Paulo na hora.
- Escreva o teste antes nas regras de negócio. Confira telas no navegador, no computador e no celular.
- Termine com: o que ficou pronto, comando e resultado das verificações, o que não foi provado e o que a próxima sessão precisa saber.
```

### 5.1 Fundação (F1, F2, F3, F4) — onda 1
```text
[bloco comum]
Você é dono da fundação do repositório kustertech-painel: manifesto do plugin, contratos, cadastro e construção da imagem.
Antes de criar o repositório no GitHub (privado, conta PauloRhyanK), peça o ok do Paulo. Até lá, trabalhe em ~/projects/kustertech-painel, local.
Entregue nesta ordem, um PR por item:
1. F1. Estrutura tema/, plugin/, infra/ e docs/. Plugin "kustertech-painel" com o manifesto completo desde já: páginas tickets, publicacoes e monitoramento, aba "KusterTech" no projeto, painel de tickets na tarefa e um job de leitura do GitHub. Cada módulo em plugin/src/<modulo>/, com migrations próprias e prefixo de tabela. Tipos e validação de C1, C2 e C4, com exemplos fictícios reutilizáveis. exigirPapel(userId, papel), consultando os membros no worker (C5). Este PR libera a onda 2: faça-o primeiro e pequeno.
2. F3. Prove numa instância local descartável da v2026.1221.0: (a) imagem derivada da oficial por digest, trocando só a interface compilada; (b) instalação do plugin por caminho local dentro da imagem, sobrevivendo a reinício; (c) ctx.http.fetch para um nome .ts.net; (d) imagem e vídeo de outra origem na tela do plugin; (e) POST /issues/batch com projectId, sem canal e sem responsável, usando a chave restrita exatamente como em C3, seguido de GET da tarefa e repetição com a mesma chave; (f) que nenhuma execução de agente nasce dessa tarefa. Escreva docs/provas.md com comando e resultado. O que falhar volta ao coordenador com uma alternativa.
3. F2. Cadastro por configuração validada, sem tela de edição, mais uma aba no projeto só com links: repositório, ambiente, workflow, urlDaVersao, máquinas (nome no Beszel), monitores (id no Kuma) e links de documentação.
4. F4. Construção da imagem única (interface + plugin) com etiqueta <versão do Paperclip>-<commit>. Publique num registro privado e entregue o digest; o plugin vai já compilado. Deve falhar se um ajuste de tema não aplicar. Verifique o espaço em disco do executor: a imagem oficial é grande.
Fora do escopo: telas dos módulos, cores e menu, VPS.
Pronto quando: os critérios de F1 a F4 no plano passam e outra pessoa sobe tudo localmente seguindo o README.
```

### 5.2 Infra (I1, I2, I3, I4, X2) — onda 1
O prompt completo fica no plano interno, porque descreve servidores e acessos. As entregas e os aceites estão na seção 3.

### 5.3 Flow (T1, T2, T3) — onda 1
```text
[bloco comum]
Você é dono do repositório KusterTech-Flow. Parta de origin/main (o checkout principal está muito atrasado). Leia CLAUDE.md e a seção 2 do levantamento, 2.1 a 2.9.
O aviso "Flow desligado" do AGENTS.md continua valendo: você altera o código, não religa nada. Se um documento do repositório contrariar o plano, registre a mudança em docs/decisoes-aprovadas.md como emenda, em texto que possa ser público.
Entregue, um PR por item:
1. T1. FLOW_WORKER_TAREFAS: lista de tarefas do worker permitidas, aplicada em criarTarefasDoCiclo; nome desconhecido impede a subida; sem a variável, comportamento igual ao de hoje. A lista do piloto está na seção 4.2. FLOW_MODO_CONSULTA: só podem gravar a sessão, os sistemas conectados e a triagem; todo o resto é recusado com mensagem clara, tanto em exigirPermissao quanto nas rotas por token (demandas, publicações, eventos da Fábrica, decisões). Um teste percorre ações e rotas para que uma nova não escape. O Flow deve subir e importar relatos sem GITHUB_APP_ID nem GITHUB_APP_PRIVATE_KEY. Inclua as variáveis nos dois compose. Atualize o AGENTS.md: religar exige "up", e a regra "Fila da Fábrica" não volta.
2. T2. Tabela TriagemDoRelato e módulo triagem no catálogo. O relato "segue" cria a triagem na mesma transação e deixa de abrir demanda. API C2 com token próprio. Tarefa criar-tarefas-de-bug conforme C3, com texto congelado e chave permanente; use um cliente separado da configuração da fila de agentes, com variáveis próprias no worker (endereço HTTPS na Tailscale, empresa e chave), porque hoje as PAPERCLIP_* só existem na web. Campo SistemaConectado.projetoPaperclipId, editável na tela de sistemas conectados. Filtro puro, com testes, para e-mail, telefone, documento e aparência de segredo, aplicado ao texto da tarefa. A tela de Tickets do Flow mostra o estado da triagem. Tarefa ler-status-das-tarefas. Anexos pertencem ao relato, com URL assinada de 5 minutos. Andamento segundo a seção 2.7 do levantamento; "entregue" só pela ação avisar. Relatos antigos mantêm demandaId; os que tinham demanda aberta entram em revisão. Migration só aditiva.
3. T3, depois de P3a e P3b. Função classificar(entrada) com saída validada, provedor e modelo por configuração, chave própria com teto e desligada por padrão. Modo "sugerir": grava sugestão e motivo, sem criar tarefa. Use o mesmo filtro da T2. Nunca envie autor, contato, anexo, id externo ou endereço do sistema. O duplicado só pode ser um id da lista oferecida.
Testes obrigatórios: mesmo relato duas vezes; queda antes, durante e depois da criação; 409; tarefa removida; dois títulos iguais em projetos diferentes; duplicado de tarefa concluída; IA fora; relato com instrução maliciosa; worker restrito sem publicação, Fábrica nem GlitchTip.
Rode pnpm format:check, lint, typecheck, test e a integração do que mudou.
Pronto quando: os critérios de T1 e T2 passam. T3 não segura o piloto.
```

### 5.4 Tema e navegação (A1) — onda 2
```text
[bloco comum]
Você é dono de tema/ no kustertech-painel. Leia a seção 1 do levantamento (1.2, 1.4 a 1.6), docs/identidade-visual.md e src/lib/ui/tokens.ts do Flow, e abra esboco-telas.html.
Pré-condição: Paulo aprovou o esboço das telas (P7).
Entregue: cores, raio e fontes num arquivo próprio; nome, ícones, e título com a marca (não redesenhe entrada nem convite); menu com Tarefas, Projetos, Tickets, Publicações, Monitoramento e Caixa de entrada; itens de agente fora do menu, no computador e no celular; encaixe para o plugin nas duas barras; quadro como visão inicial, com pessoa e prioridade no cartão; textos de menu e colunas em português.
Limites: não toque em servidor, banco, API nem em IssueDetail.tsx. Mantenha a lista de arquivos ajustados em tema/README.md. Os ajustes aplicam sobre a tag limpa sem conflito.
Verifique: claro e escuro, computador e celular, contraste de pelo menos 4,5:1; criar, atribuir a uma pessoa, comentar, anexar e arrastar uma tarefa sem nenhuma execução de agente; reaplicar o tema do zero.
Pronto quando: o critério de A1 passa, com capturas de tela.
```

### 5.5 Tickets (B1) — onda 2
```text
[bloco comum]
Você é dono de plugin/src/tickets/. Leia a seção 2 do levantamento, principalmente a 2.3 e a 2.8, e siga o esboco-telas.html aprovado. Use os exemplos do contrato C2; não espere o Flow.
Entregue: página com a fila de revisão primeiro e depois a lista, com app, data, resultado, tarefa e status; detalhe com relato, transcrição, sinais, anexos e histórico; ações criar tarefa, ligar a uma existente, sem tarefa, desfazer e avisar que está no ar; painel na tarefa com os relatos ligados. A sugestão da IA aparece como sugestão, com o motivo.
Regras: leitura e escrita por performAction com exigirPapel. O token do Flow só existe no worker. O plugin não guarda cópia de ticket nem cria tarefa: envia a decisão, e o Flow cria (C3). Enquanto isso, mostre "criando tarefa". Trate 409 recarregando o ticket.
Estados: vazio, carregando, Flow indisponível, anexo vencido (pede outro endereço), tarefa removida.
Teste com servidor falso do C2, incluindo queda e resposta lenta.
Pronto quando: o critério de B1 passa e a troca do servidor falso pelo real é só configuração.
```

### 5.6 Publicações (B2) — onda 2
```text
[bloco comum]
Você é dono de plugin/src/publicacoes/. Leia a seção 3 do levantamento e siga o esboco-telas.html aprovado.
Princípio: esta tela organiza e observa. Ela não dispara, repete, cancela, trava nem conserta deploy, e nenhum workflow a consulta.
Entregue: intenção (commit ou PR, quem pediu, tarefa, observação; ordem e lote da madrugada opcionais) com estado aberta, encerrada ou descartada, mudado só por pessoas; a prioridade é lida da tarefa ligada, nunca gravada aqui; job de leitura do GitHub a cada 2 a 5 minutos, com cache e hora da leitura; ligação exata, contida ou nenhuma; deploy "sem intenção registrada" visível; versão confirmada por urlDaVersao; lista do lote com link para o workflow e comando para copiar; função listarDeploys (C4); link para a fila antiga no Flow.
Credencial: GitHub App nova, só leitura, instalada só no repositório piloto. Quem cria é o Paulo (P4). Até lá, use respostas gravadas. Recuse token com qualquer permissão de escrita (C7).
Teste: nenhum método além de GET, exceto o pedido de token; rotas dispatches, rerun, cancel e approve inexistentes; exata, contida, falha, volta e divergência; GitHub fora; projeto sem urlDaVersao nunca aparece como "confirmado".
Não importe o histórico antigo neste ciclo.
Pronto quando: o critério de B2 passa.
```

### 5.7 Monitoramento (B3) — onda 2
```text
[bloco comum]
Você é dono de plugin/src/monitoramento/. Leia a seção 4 do levantamento e siga o esboco-telas.html aprovado.
Entregue: Máquinas (CPU, memória, disco, rede nos dois sentidos e contêineres) e Sites (disponibilidade, tempo de resposta, dias de HTTPS e última checagem). Só valores atuais. O último deploy aparece como fato, por listarDeploys (C4), sem frase de causa. Enquanto B2 não termina, use o exemplo do contrato.
Leitura: Beszel com usuário só de leitura; Kuma pela página de status (estado, hora, tempo) e por /metrics (certificado), casados pelo id do monitor. Endereço e credencial por configuração, só no worker. Não copie séries para o banco; cache de 30 s e 60 s com a hora visível. Para o histórico, use link para o Beszel.
Diferencie "fora do ar", "agente sem resposta", "sem dado recente" (mais de 5 minutos), "pausado" e "coletor inacessível". Use como teste as respostas reais de Beszel e Kuma que a Infra entrega na I4. Leia por ctx.http.fetch, que aceita endereços da Tailscale.
Fora do escopo: alertas, GlitchTip e qualquer ação sobre máquina.
Pronto quando: o critério de B3 passa.
```

### 5.8 Integração e prova (V0, V1, V2, V3) — onda 3
O prompt completo fica no plano interno, pelo mesmo motivo. As entregas e os aceites estão na seção 3; a prova, na seção 2.

## 6. O que a revisão independente mudou
Três achados bloqueavam religar o Flow e foram corrigidos:
1. **Credenciais do GitHub:** o Flow volta sem elas, para que nada antigo consiga mergear ou publicar.
2. **Montagem e religação** dependiam uma da outra. Agora são etapas em sequência.
3. **A cópia do banco** estava na ordem errada do roteiro.

Também entraram: modo consulta de verdade, lista exata de tarefas do worker, filtro de dados pessoais fora da IA, credencial que consegue ler o status, correção das instruções que proíbem o deploy manual, donos separados para Infra e Integração, regras de rede completas e uma prova com PR verdadeiro.

**Cortes aceitos:** IA fora do caminho do piloto, prioridade única (a da tarefa), cadastro por configuração, tela de entrada sem redesenho.
**Cortes recusados:** ordem e lote em Publicações; rede e contêineres em Monitoramento. O Paulo pediu esses itens, e eles entram na forma mais simples: campos opcionais e valores atuais.
