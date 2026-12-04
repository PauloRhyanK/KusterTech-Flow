# Decidir: travas claras e atendente no motor v2

Data: 03/12/2026. Desenho aprovado pelo dono em 03/12: [`2026-12-03-decidir-travas-claras-desenho.html`](2026-12-03-decidir-travas-claras-desenho.html).

## Problema

O dono recebe no Decidir mensagens que não entende ("O teste no navegador falhou 3 vezes por problema técnico") e o chat não responde. As causas:

1. **Toda falha técnica é igual.** Disco cheio, Docker, rede e tempo esgotado contam para o mesmo teto de 3 que um erro de código, e a etapa trava para o dono. Nenhum código separa ambiente de código.
2. **O motivo chega cortado e sem estrutura.** Ele é cortado em 500 no worker, em 500 no contrato e em 300 na demanda (com o prefixo `A etapa "…" travou:` dentro dos 300). O evento `travada` tem `url: null` no v2 e o Decidir não lê `EtapaOperacional`, `ExecucaoOperacional` nem `EvidenciaDaEtapa`.
3. **A pergunta é sempre a mesma.** "Qual caminho seguimos?", com Retomar e Encerrar, para qualquer trava.
4. **Não há atendente no v2.** `recepcao-fabrica.ts` exclui demandas v2 da busca do atendente legado, e nada no worker v2 responde conversas.
5. **O texto da retomada some.** O `resposta` do dono no `retomada` não chega à etapa.

## O que muda (visão do dono)

- Falha de ambiente **não vira pergunta**. A Fábrica tenta de novo mais tarde e, se persistir, a máquina aparece com problema na tela da Fábrica. No Decidir, só o contador "resolvidos sozinhos hoje".
- Cada trava mostra, como no desenho: título; **"O que preciso de você"** (uma pergunta, a recomendação, botões com a recomendada primeiro); três fatos (**O que é / O que aconteceu / O que já tentei**); detalhes técnicos recolhidos.
- O chat à direita tem um **atendente de IA** que conhece a demanda, a etapa, o PR e as tentativas, e responde em português simples. Ele pode sugerir um dos botões do cartão, nunca uma ação fora deles.
- Ao retomar, o que o dono escrever vira a instrução da próxima tentativa.

## Decisões

- **D1. Classificação.** Função pura `classificarFalha(resultado)` em `src/modules/fabrica-operacao/falhas.ts` devolve `ambiente | configuracao | codigo | decisao`. Regras por tipo e por padrão de texto conhecido (lista no mapa de motivos abaixo). Desconhecido conta como `codigo` (tenta corrigir antes de chamar o dono).
- **D2. Ambiente não conta para o teto.** Falha `ambiente` volta a `pendente` com `proximaTentativaEm` crescente (5, 15, 30, 60 min, depois 60 min), grava `falhasDeAmbiente` e nunca bloqueia a etapa. A partir da 4ª seguida na mesma máquina, a máquina fica marcada com problema na tela da Fábrica (sem Telegram: o bot ainda não existe; ligar quando existir). Vale também para o turno `testar`: falha de ambiente não conta para `MAX_FALHAS_DO_TESTE`.
- **D3. Trava estruturada.** O evento `travada` do v2 ganha `detalhe` opcional (contrato da demanda): `{ etapa, tipoDaEtapa, categoria, motivo (até 4000, guardando o fim), tentativas: [{ em, acao, resultado }] (até 6), prUrl, falhasTecnicas, correcoes }`. `motivo` (300) continua para o legado. Para o teste no navegador, `detalhe` carrega o motivo dos turnos que falharam.
- **D4. Cartão por regra.** Função pura `cartaoDaTrava(detalhe, demanda)` em `src/modules/decidir/trava.ts` devolve `{ pergunta, recomendacao, acoes[], fatos: { oQueE, oQueAconteceu, oQueJaTentei[] }, tecnico }`. Absorve a etapa `travas-com-contexto` do plano da Fábrica (o dono decidiu em 03/12; a etapa sai do plano por uma versão nova). O cartão aparece na hora, sem esperar IA.
- **D5. Ações por categoria.**
  - `codigo`: **Tentar de novo com uma instrução** (texto opcional), **Tentar com modelo mais forte**, **Encerrar a demanda**, link **Ver o PR**.
  - `configuracao`: **Já ajustei, tentar de novo**, com o que ajustar e onde (conta, chave, config do repositório).
  - `decisao`: as ações que já existem para o caso (aprovar e mergear, publicar mesmo assim, encerrar).
  - Recomendação: `codigo` com uma tentativa de modelo forte ainda não feita → modelo mais forte; já feita → encerrar ou instrução; `configuracao` → ajustar.
- **D6. Instrução da retomada.** `destravarEtapasRetomadas` passa o texto da `retomada` para `pedidoDeCorrecao` das etapas que destrava; `levaPedido` passa a valer para elas.
- **D7. Modelo mais forte.** `EtapaOperacional.modeloForcado` (nullable). A ação grava o próximo modelo da escada da demanda (`modeloEscolhido` → o mais forte da lista do worker para o mesmo executor) e retoma. `pegarTarefa` usa `modeloForcado` quando houver.
- **D8. Atendente v2.** Nova finalidade de turno `atender` (mesmo caminho do `TurnoDePlanejamento`, como o `estudio.turno`): sem repositório gravável, pacote com a conversa, o `detalhe` da trava, a demanda, a etapa, o resultado das execuções e o link do PR. Devolve `{ mensagem, acaoSugerida? }`, onde `acaoSugerida` só pode ser uma das ações do cartão. Oferecido quando o dono escreve numa conversa de demanda v2 (`aguardaAgenteDesde`). `recepcao-fabrica.ts` continua excluindo v2 do atendente legado.
- **D9. Contador.** "Resolvidos sozinhos hoje" = etapas com falha de ambiente hoje que já saíram desse estado.

## Mapa dos motivos de hoje → categoria

- **ambiente:** `erro no worker: OSError|ENOSPC|…`, `o docker não respondeu a tempo`, `não consegui exportar o commit`, `verificador: …`, `a verificação estourou o tempo (código 124)`, `prazo de N s estourado`, `o Claude terminou com código N` sem resultado, `reconciliação: nada entregue`, QA `passou do prazo` / `não rodou` / `não devolveu o resultado`, `as telas aprovadas não chegaram`, `ErroDeGit` de rede (fetch/push).
- **configuracao:** todo `erro_de_configuracao`; chave de API (`MOTIVO_*` do worker).
- **codigo:** `execução terminou sem PR`, `a correção não mudou nada no PR`, `PR sem URL`, `conflito com a base sem resolver`, resposta fora dos marcadores, revisão sem veredito, `escalar: …`, merge recusado 3 vezes, invariantes de etapa.
- **decisao:** `humano` (sem CI, arquivos protegidos, CI desconhecido, sensível), PR fechado ou sumido, versão do plano que tirou a etapa, desenho recusado 3 vezes, problemas no nível da demanda (conferir telas, publicação sem dono, parte descartada, plano sem mudança).

`ErroDeGit` de merge local (como o código 128 de 03/12) é `codigo` quando a mensagem fala de conflito e `ambiente` nos demais casos; o defeito em si já foi corrigido no PR 398.

## Fases (cada uma um PR, nesta ordem)

1. **Ambiente não trava** (D1, D2): `falhas.ts`, `etapas.ts`, `service.ts`, `planejamento.ts` (testar), migração de `falhasDeAmbiente`, luz de problema na máquina na tela da Fábrica. É o que mais tira coisa do Decidir.
2. **Trava estruturada e cartão** (D3, D4, D5 sem modelo forte, D9): contrato da demanda, `demandas-v2.ts`, `decidir/trava.ts`, componentes do cartão conforme o desenho. Tela conferida no navegador (D74).
3. **Retomar com instrução e modelo mais forte** (D6, D7): migração `modeloForcado`, ação nova no Decidir.
4. **Atendente v2** (D8): finalidade `atender` no Flow e no worker Python, chat do Decidir.

## Testes

- Unitários antes do código: `classificarFalha` com cada motivo do mapa; `proximaTentativaDeAmbiente`; `cartaoDaTrava` por categoria (pergunta, recomendação primeiro, ações válidas); recorte do `motivo` guardando o fim.
- Integração: falha de ambiente 5 vezes não bloqueia e não trava a demanda; falha de código 3 vezes trava com `detalhe` completo; retomada com texto vira `pedidoDeCorrecao`; modelo forçado vai na tarefa; turno `atender` só sugere ação do cartão.
- Worker: `atender` monta o pacote sem segredo e devolve o formato do contrato.
- Navegador: cartão novo no Decidir em desktop e celular, com uma trava de código e uma de configuração.

## Fora do escopo

- Telegram (espera o bot).
- Reescrever com IA o texto do cartão: o cartão é por regra; a IA fica no chat.
- Mudar os itens de planejamento do Decidir (etapas `motivos-da-aprovacao` e `contexto-no-decidir` seguem na Fábrica).
