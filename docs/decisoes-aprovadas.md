# Central de Operações — Registro das decisões aprovadas

**Estado:** descoberta funcional e UX/UI encerrada na **Decisão 69**  
**Emenda:** ver a seção 7 (18/11/2026), que suspende, revoga e altera decisões listadas abaixo.  
**Data de consolidação:** 23/10/2026  
**Finalidade:** complementar o documento existente **“Blueprint UX/UI — Central de Operações”** no repositório. Este registro preserva decisões e limites do produto; **não prescreve arquitetura nem implementação**.

> **Orientação a quem vai planejar:** leia primeiro o Blueprint já existente. Use este registro como fonte das decisões firmadas. Em caso de inconsistência entre os dois, destaque o ponto para conciliação; não escolha silenciosamente uma versão. A numeração individual abaixo começa na D13, pois as decisões D01–D12 não estão integralmente reconstituídas no histórico disponível para esta consolidação. O contexto anterior é resumido sem atribuir números inventados.

## 1. Visão e limites do produto

A Central de Operações é um **painel administrativo self-hosted** para acompanhar, em um só lugar, clientes, projetos de software, entregas, homologações, infraestrutura e desenvolvimento com agentes de IA.

**Hierarquia de navegação e negócio:** `Cliente → Projeto → Milestone → Issue`.

- Um projeto pode atender **múltiplos clientes** sem ser duplicado. Uma milestone pertence ao projeto e pode estar associada a mais de um cliente; uma issue pode referenciar o GitHub e outros vínculos técnicos sem criar uma cópia por cliente.
- **GitHub** permanece como referência para issues abertas/fechadas, PRs e CI. O painel cria suas **próprias milestones** e vincula issues existentes do GitHub (inclusive de múltiplos repositórios associados ao projeto).
- A gestão de QA/homologação é **independente por cliente e versão**, ainda que o ambiente físico de DEV, QA ou PROD do projeto seja compartilhado inicialmente.
- O MVP é **administrativo**. A estrutura deve permitir um futuro portal do cliente, sem implementá-lo agora.
- Infraestrutura centraliza o inventário e contexto operacional; **não recria** Beszel, GlitchTip, GitHub, Docker ou uma plataforma completa de observabilidade.
- A Central de Desenvolvimento acompanha issues, PRs e execuções. O **Warren é o motor inicial**; o **Alfred é candidato futuro**, condicionado a sandbox adequado e critérios objetivos de qualidade. Isso não equivale a implementar um motor próprio de agentes no MVP.

## 2. Decisões aprovadas — índice detalhado

### 2.1. Coordenação e entregas (D13–D20)

- **D13 — Paralelismo inteligente e controlado.** Permitir agentes independentes em paralelo quando dependências e conflitos não impedirem, respeitando limites globais e por projeto; não assumir paralelismo irrestrito.
- **D14 — Lista de Projetos visual.** Utilizar linhas compactas com indicadores úteis e acesso ao detalhe; evitar excesso de cards ou dashboards na listagem.
- **D15 — Motores de agentes.** Warren inicial; Alfred como principal candidato de evolução, somente após validação de segurança/sandbox e gates de qualidade. Não antecipar a migração.
- **D16 — Milestones no painel.** Milestones são entidades do painel, vinculadas a issues já existentes no GitHub; não dependem de GitHub Milestones.
- **D17 — Progresso de desenvolvimento.** Percentual calculado por **issues únicas fechadas / issues únicas vinculadas** à milestone, e separado da homologação.
- **D18 — Página Entregas.** Organização *milestones primeiro*, com acesso às issues; issues fora de milestones continuam encontráveis.
- **D19 — Criação flexível de milestone.** Criar milestone sem exigir associação imediata; seleção/vinculação de issues é opcional na criação e pode ser feita depois.
- **D20 — Estados separados.** Progresso no GitHub, presença no ambiente, validação QA e aceite do cliente não são o mesmo estado.

### 2.2. Homologação, ambientes e rastreabilidade (D21–D33)

- **D21 — Timeline e ações explícitas.** Reunir interações e eventos numa timeline; diferenciar comentários de ações que alteram a homologação, sempre com contexto de versão/ambiente.
- **D22 — Milestone × Issue.** Estados de homologação da milestone e das issues são distintos. A aprovação da milestone exige 100% das issues do escopo fechadas e ausência de correções bloqueadoras; não exige aprovar cada issue individualmente.
- **D23 — Detecção híbrida de ambiente.** Determinar se uma alteração está em DEV/QA/PROD por evidências de deploy, versão, commit/PR/issue; aceitar confirmação manual auditável quando as evidências forem insuficientes.
- **D24 — Fila QA por projeto.** A fila administrativa de homologação vive no projeto, agrupada por milestone; não é um novo módulo global.
- **D25 — Entrada automática na fila.** Quando uma alteração é identificada/conferida em QA, entra na fila administrativa pertinente; eventual disponibilização ao cliente é uma ação explícita.
- **D26 — Visibilidade por interação.** Cada comentário/decisão tem classificação interna ou compartilhável, respeitando autorização.
- **D27 — Reteste após correção.** Quando houver evidência de correção relacionada implantada em QA, a homologação correspondente passa a **Aguardando reteste**, sem apagar o histórico. Sem evidência, requer confirmação manual.
- **D28 — QA não publica automaticamente.** Aprovação de QA permite avaliar autorização de publicação; não dispara deploy.
- **D29 — Exigências para autorizar PROD.** Itens da composição da versão que precisam de QA devem estar validados; casos de relação desconhecida entre alterações/versões exigem verificação humana. Não confundir CI, issue fechada e QA aprovado.
- **D30 — Autorização vinculada à composição exata.** Mudança na composição exige nova avaliação/autorização. Aprovações de itens comprovadamente não afetados podem ser preservadas; incerteza exige conferência.
- **D31 — Papéis.** Administradores e aprovadores autorizados podem homologar conforme escopo; testadores autorizados podem comentar e pedir correções; **somente administradores autorizam PROD**. O portal externo fica para evolução futura.
- **D32 — Triagem manual de correção.** Diante de correção solicitada, administrador decide reabrir issue, criar uma issue de correção vinculada, ou responder sem abrir tarefa. Não abrir issues automaticamente no MVP.
- **D33 — Herança de milestone da correção.** Uma nova issue de correção associada a uma issue original herda a milestone por padrão, alterando o progresso quando dentro do escopo. Permitir reclassificação justificada como fora do escopo.

### 2.3. Projetos compartilhados, navegação e contexto (D34–D49)

- **D34 — Projeto único para múltiplos clientes.** Cliente não duplica projeto técnico; acessos e homologações permanecem segregados.
- **D35 — Milestone única e compartilhável.** Uma milestone do projeto pode estar relacionada a vários clientes, com homologações separadas.
- **D36 — Ambientes por projeto inicialmente.** DEV/QA/PROD compartilhados entre os clientes do projeto no MVP; ambientes específicos por cliente são evolução possível, não pressuposto inicial.
- **D37 — Entradas Clientes e Projetos.** Ambas levam aos mesmos registros, mas com contexto distinto.
- **D38 — Página do Cliente.** Resumo operacional dos projetos associados, entregas relevantes e homologações pendentes.
- **D39 — Persistência do contexto.** Ao entrar pelo Cliente, a navegação interna mantém esse cliente até mudança explícita para visão administrativa global.
- **D40 — Issue com página própria.** Detalhamento completo contextual, sem reproduzir todas as funcionalidades do GitHub.
- **D41 — Detalhe da Milestone em duas abas.** **Issues** e **Homologação**.
- **D42 — Homologação global/contextual.** Pelo cliente, abrir sua timeline; pela visão global, mostrar estados de todos os clientes e permitir entrar em cada histórico.
- **D43 — Detalhe de Issue em duas colunas no desktop.** Conteúdo e timeline na área principal; contexto técnico, status, GitHub, versão e ambiente na lateral. Uma coluna no mobile.
- **D44 — Versão atual em destaque.** Rodada de QA atual visível; anteriores recolhidas/consultáveis dentro do histórico persistente, sem criar timelines descartáveis.
- **D45 — Lista de Issues da Milestone compacta.** Linhas operacionais, filtros por pendências/QA/aprovadas e acesso ao detalhe.
- **D46 — Lista de Milestones compacta.** Linhas com progresso de desenvolvimento, homologação e pendências; evitar grid excessivo de cards.
- **D47 — Resumo do Projeto começa por próximas ações.** Em seguida, entregas e indicadores essenciais; saúde técnica como resumo e acesso ao detalhe.
- **D48 — Fila de homologação orientada a ações.** Padrão mostra o que requer intervenção do usuário; filtros para aguardando outros, aprovados e todos; agrupamento por milestone, respeitando contexto/permissão.
- **D49 — Navegação principal estável.** Menu global de **Visão Geral, Clientes, Projetos, Infraestrutura, Central de Desenvolvimento**; hierarquia por breadcrumbs e abas contextuais. Não colocar árvore inteira no menu.

### 2.4. Visão Geral e Infraestrutura (D50–D55)

- **D50 — Visão Geral por prioridade.** Pendências e alertas acionáveis no topo; resumos de Projetos e Infraestrutura abaixo, em colunas adaptáveis.
- **D51 — Inventário unificado.** Listar servidores, containers, bancos, storage e demais recursos numa única interface, com filtros por tipo, projeto e situação; página por recurso.
- **D52 — Detalhe de VPS operacional.** Na mesma tela: problemas prioritários, CPU, memória, disco, containers e projetos associados; aprofundamento nas ferramentas próprias.
- **D53 — Detalhe do container.** Estado, eventos recentes, prévia de logs **quando houver fonte segura disponível** e links para ferramentas externas. Não criar terminal ou gerenciador Docker completo.
- **D54 — Alertas centralizados.** Fila única em Infraestrutura, com aparições contextuais na Visão Geral e Projetos apontando ao **mesmo registro**; diferenciar reconhecer de resolver.
- **D55 — Descoberta assistida com revisão.** Recursos sugeridos por integrações entram em **A revisar**. Confirmar identidade e associações ou ignorar; não cadastrar/excluir definitivamente só com descoberta. Um recurso pode atender vários projetos.

### 2.5. Central de Desenvolvimento e execução (D56–D59)

- **D56 — Fila operacional unificada.** Issues, PRs e execuções numa lista com filtros de projeto, situação e origem; prioridades claras. GitHub e motor continuam fontes independentes.
- **D57 — Detalhe de execução.** Página de estado atual, timeline de eventos, falhas, evidências e logs/links, conforme disponibilidade real. Não usar porcentagem de progresso inventada.
- **D58 — Paralelismo agrupado.** Execuções agrupadas visualmente por projeto e issue, com expansão para visualizar agentes individuais e dependências. Não adicionar nível obrigatório de “execução” à hierarquia Cliente → Projeto → Milestone → Issue.
- **D59 — Capacidade compacta.** Mostrar ocupação/limites confiáveis; motivos explícitos de espera por capacidade, dependência ou intervenção. Não equiparar consumo de agentes a avanço de entrega.

### 2.6. MVP e acabamento funcional (D60–D69)

- **D60 — Prioridade do MVP.** Entregar **núcleo de GitHub → entregas → QA → homologação → autorização de publicação** de ponta a ponta. Infraestrutura e Central de Desenvolvimento começam com base funcional e evoluem incrementalmente; portal do cliente, descoberta/observabilidade e orquestração avançadas ficam para depois.
- **D61 — Configuração inicial progressiva.** Projeto pode ser criado e utilizado parcialmente; checklist no Resumo para GitHub, clientes, ambientes e milestones. Não bloquear funções independentes de integrações pendentes.
- **D62 — Milestone global consolida homologações por cliente.** Mostrar quantidades por situação (ex.: 1 aprovada, 1 pendente, 1 correção); detalhes expansíveis. No contexto do cliente, mostrar só o estado dele.
- **D63 — Registrar ações no contexto individual do cliente.** Cliente, milestone e versão são explícitos; conferência antes de decisões críticas. Não aprovar clientes diferentes por engano na lista global.
- **D64 — Três ações explícitas na Issue.** **Testado e aprovado**, **Solicitar correção** e **Comentário**, cada qual com formulário contextual na timeline; conferir cliente/milestone/versão. Comentário sozinho não altera homologação.
- **D65 — A fila direciona, não duplica formulários.** Pendência abre a Issue ou Milestone correta no contexto de cliente/versão e, ao retornar, preserva filtros e posição na fila.
- **D66 — Estados vazios e falhas contextuais.** Distinguir nenhum registro, não configurado, falha de integração, dados desatualizados e ausência de evidência. Orientar recuperação; bloquear apenas ações dependentes de dados não confiáveis.
- **D67 — Confirmação proporcional ao risco.** Comentário simples; correção com revisão contextual; aprovação QA e autorização PROD com contexto explícito, revalidação da situação atual e bloqueio quando necessário. Não declarar sucesso antes de confirmação persistida.
- **D68 — Quatro estados independentes de publicação.** **Homologação QA**, **autorização PROD**, **deploy efetivo** e **verificação em produção** são evidências/estados distintos. Deploy externo sem autorização é sinalizado, não presumidamente bloqueado.
- **D69 — Regra para publicação compartilhada.** Para autorizar PROD exigir **QA aprovado das alterações aplicáveis**, **composição identificada e confirmada** e **ausência de correções bloqueadoras**. Homologações individuais de clientes ainda pendentes **não bloqueiam automaticamente** a autorização; permanecem visíveis e independentes. Casos com bloqueio real ou exigência específica conhecida não podem ser ignorados.

## 3. Invariantes que a implementação não pode quebrar

1. **Identidade única:** Cliente, Projeto, Milestone, Issue, Recurso e seus vínculos não devem ser duplicados apenas porque aparecem em diferentes telas/contextos.
2. **Cliente isolado no domínio de homologação:** estados, decisões e timelines por cliente/versão não vazam nem se confundem. O recurso técnico compartilhado continua único.
3. **Fonte de verdade preservada:** estado GitHub ≠ presença em QA ≠ aceite ≠ autorização de PROD ≠ deploy real ≠ verificação em PROD.
4. **Histórico auditável:** decisões humanas e evidências de sistema preservam autor/origem, data, cliente, item, versão e evento anterior; novo deploy não apaga histórico.
5. **Relação issue/versão confiável:** ausência de mapeamento não autoriza deduzir que a correção foi publicada. Manual deve ser identificado como manual e rastreável.
6. **Correções impactam escopo:** quando pertinente, issue de correção integra a milestone e afeta progresso/impedimentos; sem triagem automática irreversível.
7. **PROD não é comando de deploy:** autorização não causa automaticamente a publicação. Publicação externa não autorizada vira divergência registrável.
8. **Ações dependem de permissão e validação atual:** nunca confiar somente no estado que a tela apresentou minutos atrás.
9. **Sem falso verde:** ausência de dados de integração/monitoramento não é saúde comprovada; conclusão do agente não equivale a PR/CI/QA aprovados.
10. **Proteção de dados:** visibilidade interna/compartilhável e segregação por cliente; não expor segredos em prévias de logs, informações de agentes ou configurações.

## 4. Fluxos e telas prioritários para o MVP

Use o **Blueprint UX/UI existente** para o detalhamento visual. Este registro indica onde a documentação/planejamento deve ser rigoroso:

| Tela/fluxo | O que precisa ficar inequívoco |
|---|---|
| Visão Geral | Pendências acionáveis e links contextuais; resumos sem dados falsos |
| Clientes → Cliente | Projetos associados; homologação exclusiva do contexto; sem duplicação |
| Projetos → Resumo | Próximas ações; configuração progressiva; limitações da integração |
| Projeto → Entregas | Milestones compactas, issues vinculadas e progresso de dev distinto de QA |
| Milestone → Issues/Homologação | Escopo, filtros, progresso, estados independentes por cliente |
| Issue → detalhe | Cliente, versão QA, timeline persistente, três ações contextuais, correções relacionadas |
| Fila de homologação | Próximas ações por milestone, navegação direta e retorno com filtros preservados |
| Publicações | Quatro evidências independentes; composição e bloqueios; divergências de deploy |
| Infraestrutura (base) | Inventário e vínculos, links a monitoramento, indicadores confiáveis |
| Central de Desenvolvimento (base) | GitHub + execuções Warren disponíveis; sem confusão entre estados |

**Elementos deliberadamente fora do primeiro corte:** portal de cliente; motor próprio de agentes; migração antecipada ao Alfred; terminal remoto/controle destrutivo de containers; visualizador completo de logs; dashboard avançado de capacidade; política de publicação altamente configurável; descoberta e automação de infraestrutura avançadas. Esses itens podem continuar como visão futura, sem virar pré-requisito de MVP.

## 5. Critérios mínimos de aceite transversal

- **A01:** navegar Cliente → Projeto → Milestone → Issue e voltar, preservando o contexto do cliente.
- **A02:** associar dois clientes ao mesmo projeto/milestone sem duplicar entidades técnicas; homologar clientes independentemente.
- **A03:** listar issues e computar progresso de milestone sem duplicar contagem, inclusive com issues de correção dentro do escopo.
- **A04:** issue fechada no GitHub, mas sem evidência em QA, **não** aparecer pronta para teste automaticamente.
- **A05:** nova versão com correção identificada retorna a *Aguardando reteste* para quem foi afetado, preservando aprovações e histórico das versões anteriores.
- **A06:** comentários não alteram estado; aprovações e correções explicitam cliente, milestone, issue (se aplicável), versão, autor e ação.
- **A07:** aprovação de milestone só ocorre com issues do escopo fechadas e sem correções bloqueadoras.
- **A08:** composição de publicação alterada exige rever autorização; itens comprovadamente inalterados conservam aprovações pertinentes.
- **A09:** QA validado ≠ autorização PROD ≠ deploy ≠ verificação de PROD, inclusive quando um deploy ocorre fora do painel.
- **A10:** publicação compartilhada pode ser autorizada apesar de aceite individual pendente **somente** se verificações das alterações aplicáveis e ausência de bloqueios forem atendidas.
- **A11:** falha de GitHub ou de outra integração mantém informação anterior identificada como potencialmente desatualizada e bloqueia operações dependentes da confirmação.
- **A12:** lista de homologação prioriza ações elegíveis do usuário e navega ao local correto mantendo filtro/posição.
- **A13:** tela de projeto parcialmente configurado permite as operações independentes e orienta as pendentes.
- **A14:** recurso de infraestrutura compartilhado e alerta aparecem em vários contextos sem duplicação de registros.
- **A15:** execução Warren pode concluir sem fechar issue/PR; UI não infere entrega aprovada, nem inventa progressos ou etapas.
- **A16:** permissões impedem leitura ou escrita cruzada entre contextos não autorizados, inclusive no servidor e não só no frontend.

## 6. Questões deixadas deliberadamente para o planejamento técnico

Estas **não são decisões funcionais abertas para redescoberta**. São pontos para o Claude Code analisar ao inspecionar o repositório e as integrações, apresentando opções somente quando indispensável:

- Como modelar identidade, associação muitos-para-muitos, histórico por cliente e versão e trilha de auditoria sem acoplamento excessivo.
- Como correlacionar repos/commits/PRs/issues e builds de QA/PROD; o que fazer quando o dado não existe, diverge ou chega fora de ordem.
- Que integrações, webhooks, polling, permissões e limites efetivamente estão disponíveis; deduplicação e reprocessamento de eventos.
- Como representar evidência automática versus confirmação manual e validar decisões críticas contra dados atuais.
- Qual o modelo mínimo de autenticação/autorização para o MVP administrativo, preservando a futura segregação de clientes.
- Quais componentes visuais e contratos de dados são **necessários para construir a experiência já decidida**, sem transformar documentação em especificação detalhista de cada função.
- Como iniciar a aplicação e realizar entregas verticais, testes e validação UI/UX com as ferramentas efetivamente presentes no repositório.

**Regra de planejamento:** começar com o menor conjunto coerente de funcionalidades utilizáveis de ponta a ponta. Separar funcionalidades em incrementos verificáveis, cada qual com critério de aceite e relação com o Blueprint. Não escolher tecnologias antes de examinar o repositório. Não expandir a visão para subsistemas especulativos.

---

**Fim da fase de descoberta.** Este documento é um **registro complementar de decisões**, não um pedido para recriar o produto ou elaborar uma arquitetura extensa antes de entregar valor.

## 7. Emenda de 18/11/2026 — base enxuta

Este documento prevalece sobre os demais, então a mudança fica registrada aqui, numa seção nova, sem apagar o texto original das seções 1 a 6. A spec está em [`docs/superpowers/specs/2026-11-18-base-enxuta-no-ar-design.md`](superpowers/specs/2026-11-18-base-enxuta-no-ar-design.md).

**Suspensas até existir cliente homologando** (os módulos estão congelados): D16 a D33, D35, D36, D41 a D46, D48, D62 a D65, D68, D69. Critérios A03 a A10 e A12.

**Revogadas:** D54 (alertas centralizados). De D51 a D53 e D55, a parte que trata de métricas vindas de ferramentas externas, containers como registros, descoberta assistida e atalhos para Beszel e GlitchTip. O inventário unificado e a página por recurso continuam.

**Alteradas:**

- **D49** (menu): passa a ser Trabalho (Início, Fábrica) e Cadastro (Clientes, Projetos, Máquinas).
- **D50** (Visão Geral): passa a ser o Início, que mostra primeiro o que espera o Paulo.
- **D56** (fila unificada): deixa de ser módulo global e vira aba do projeto.
- **D60** (prioridade do MVP): o núcleo deixa de ser GitHub → entregas → QA → homologação → autorização, e passa a ser demanda → Fábrica → publicação.
- **D47** e **D61**: o Resumo e o checklist do projeto mostram só o que é de módulo ativo.

**Novas:**

- **D70 — Só GitHub e Fábrica.** O Flow conversa com o GitHub e com a Fábrica, e lê arquivos locais da máquina onde roda. Qualquer outra integração exige decisão nova.
- **D71 — Módulos congelados não aparecem nem rodam.** Uma lista única define os módulos ativos; menu, rotas, API e worker a obedecem.
- **D72 — Início pelo que espera o Paulo.** Decisões e avisos primeiro, depois o que a Fábrica está fazendo, depois a oficina.
- **D73 — Avisos locais, não fila de alertas.** Os avisos da máquina local vêm de arquivo gravado pelos scripts da oficina.
- **D74 — Tela desenhada antes, conferida depois.** Toda tela nova tem desenho aprovado pelo Paulo antes do desenvolvimento e é conferida no navegador, com capturas, antes da entrega.
- **D75 — Etapas de demanda são modelo, não regra fixa.** Vale a partir do produto 3.
- **D76 — A publicação confere o site no ar (exceção à D70).** Aprovada pelo Paulo em 25/11/2026. Depois de um deploy verde, o Flow lê a `urlDaVersao` do repositório (só GET, só https, sem credencial, URL definida por quem tem `configuracoes.gerenciar`) e só marca a publicação como publicada quando o site mostra o commit. Motivo: em 25/11 um deploy verde foi ao servidor antigo e o Flow marcou "Publicado" sem nada ter mudado no ar.

- **D77 — Pronto é no ar e conferido no site.** Aprovada pelo Paulo em 25/11/2026. O "entregue" da Fábrica é etapa intermediária; a demanda só fecha quando todas as suas partes estão no ar, conferidas como na D76 (ou confirmadas pelo Paulo com "Conferi no ar"). Spec: [`2026-11-25-demanda-ate-o-ar-design.md`](superpowers/specs/2026-11-25-demanda-ate-o-ar-design.md).
- **D78 — Nada fica "para depois".** Aprovada pelo Paulo em 25/11/2026. Quando falta uma parte, a demanda continua aberta e a Fábrica planeja tudo, até a entrega total, dentro da mesma demanda.
- **D79 — Uma demanda pode ter partes em vários repositórios.** Aprovada pelo Paulo em 25/11/2026. Cada parte tem estado e ordem de publicação próprios; o pedido a outro repositório é uma parte, nunca um texto.
- **D80 — Núcleo do Flow.ia primeiro, como versão.** Aprovada pelo Paulo em 25/11/2026. Uma mudança no núcleo entra primeiro no `flowia` de origem, como versão, e depois nos forks. O núcleo serve vários clientes e áreas, e todos os agentes da Fábrica seguem essa regra.
- **D81 — O Flow lê os erros do GlitchTip (exceção à D70).** Aprovada pelo Paulo em 26/11/2026. O Flow lê a API do GlitchTip da organização configurada no `.env` (só GET, só https, token só no `.env`) para acompanhar os erros dos sistemas em produção e abrir demandas; nunca escreve no GlitchTip. Spec: [`2026-11-26-erros-do-glitchtip-design.md`](superpowers/specs/2026-11-26-erros-do-glitchtip-design.md).
- **D82 — O Flow lê as métricas do Beszel (exceção à D70).** Aprovada pelo Paulo em 26/11/2026. O Flow lê a API do hub do Beszel na máquina em que roda (endereço e usuário só de leitura no `.env`), só a autenticação e GETs, para mostrar CPU, memória, disco, rede, carga e contêineres das máquinas do cadastro; nunca altera nada no Beszel. Spec: [`2026-11-26-maquinas-do-beszel-design.md`](superpowers/specs/2026-11-26-maquinas-do-beszel-design.md).
- **D83 — Sistemas conectados (exceção à D70).** Aprovada pelo Paulo em 21/11/2026 (registrada no plano como D76, renumerada em 26/11 porque a D76 passou a ser a da publicação). O Flow também conversa com os sistemas registrados em "Sistemas conectados", só para buscar relatos e devolver andamento, sempre por iniciativa do Flow (só https, token cifrado no banco, endereço público). Spec: [`2026-11-19-relatos-de-usuarios-design.md`](superpowers/specs/2026-11-19-relatos-de-usuarios-design.md).
- **D84 — Avisos do Estúdio pelo Telegram (exceção à D70).** Aprovada pelo Paulo em 30/11/2026. O Flow manda avisos curtos (crítico terminou, pergunta para o dono, demanda liberada) pelo mesmo bot e conversa dos alertas das VPS. Token e conversa só no `.env`; o texto não leva dado de cliente além do título da ideia.
- **D85 — Doop como editor do Canvas (exceção à D70).** Aprovada pelo Paulo em 30/11/2026. O Flow conversa com uma instalação local do Doop (imagem oficial, sem modificação, AGPL-3.0), na oficina se a medição couber com folga. O Flow é a fonte de verdade das versões e aprovações das telas; só o worker usa a chave do Doop, nunca o agente.
- **D86 — Verificação rápida de dia, teste completo e publicação no lote da noite.** Aprovada pelo Paulo em 06/12/2026. A verificação de cada demanda é enxuta (só o que mudou). Por padrão nada publica na hora: o que entrou no dia publica junto no lote das 22h, depois do teste completo da rodada da noite sobre o main. "Publicar agora" continua valendo, sem burocracia, para a urgência. Se o teste do lote de um projeto falha, o lote daquele projeto fica seguro, a Fábrica abre a demanda de conserto e tenta resolver sozinha, e o lote sai quando o teste passar; os outros projetos publicam normalmente. Vale para todos os projetos, inclusive o próprio Flow (que hoje se publica a cada merge: a troca fica para um passo próprio). Substitui o "no ar ao mergear" da M6 nos repositórios que tiverem publicação configurada.
- **D87 — PR sem verificação em contêiner; um teste só, à noite.** Aprovada pelo Paulo em 06/12/2026 ("nada de toda PR uma verificação; algo só de QA para o main"). O PR passa pelo revisor e mergeia; o agente confere a própria entrega antes do push; o teste completo é o da rodada da noite sobre o main (D86). O alcance de arquivos do plano orienta o agente e não barra a entrega, e a fila do main não reverifica quando o main anda. Vale para todos os repositórios, inclusive PR de sessão em repositório sem `verificacaoDaSessao`. `FABRICA_VERIFICACAO_POR_PR=1` no ambiente do Flow volta à verificação por PR.
- **D88 — Plano técnico não vai ao dono.** Aprovada pelo Paulo em 07/12/2026 ("são planos que eu nem sei analisar, não faz sentido eu analisar esse tipo de plano"). A política aprova o plano sem ele quando o crítico aprovou, a demanda não tem tela e o nível é "Vai sozinho". Risco da triagem, achado médio do crítico e arquivo sensível declarável (migração, dependência, configuração) deixam de chamá-lo: respondem por eles o crítico, o revisor do PR e a rodada da noite. Continuam indo ao dono: tela, pedido de cliente, nível diferente de "Vai sozinho", plano que o crítico não aprovou depois do limite de versões, arquivo de `SEMPRE_O_DONO` (segredo, o que controla a Fábrica, autorização e infraestrutura do Flow) e comando de verificação que não é script ou teste do próprio repositório. A lista de comandos conhecidos passa a aceitar `npm`, `corepack pnpm`, `npx vitest run` e `node` num arquivo do repositório.
- **D89 — Fila direta para o que a sessão já revisou; revisão na frente.** Aprovada pelo Paulo em 07/12/2026 ("tô querendo subir uns trem rápido que a sessão já revisou e tem que ficar demorando"). O PR de sessão com o rótulo `fila-direta` entra na fila do main sem o revisor da Fábrica: a revisão fica gravada como aprovada pela sessão. Continuam valendo o conflito com o main, o arquivo protegido que só o dono libera e o merge pela App. O rótulo `fila` segue com o revisor. Junto: o último worker livre (os dois últimos numa frota de oito ou mais) fica reservado para revisão e merge; as correções de PR de sessão ocupam no máximo um terço da frota; e o PR que só traz pacote de planejamento e documentos só é reprovado pelo que impede executar o plano.

**Invariantes:** 1, 4, 8, 9 e 10 seguem valendo para tudo. 2, 3, 5, 6 e 7 seguem valendo para os módulos congelados e voltam a ser exercitados quando eles forem religados.

## 8. Emenda de 07/12/2026 — reorganização do Flow

Desenho aprovado pelo Paulo seção a seção em 07/12/2026. A spec é [`docs/superpowers/specs/2026-12-07-reorganizacao-do-flow-design.md`](superpowers/specs/2026-12-07-reorganizacao-do-flow-design.md). As decisões valem a partir da fase indicada na spec; até lá, o que existe continua funcionando.

**Novas:**

- **D90 — Conversa por assunto com sessão de agente.** O planejamento acontece numa conversa ligada a um projeto, a uma demanda ou a nada (ideia nova). O agente é uma sessão de CLI de agente: ChatGPT (Codex) primeiro, Claude quando a cota acaba, e a troca é avisada na conversa. O histórico fica guardado no Flow num formato neutro de motor. A conversa segue o método de planejamento do dono, guardado como configuração do Flow e fora do repositório. Substitui o Estúdio, o "Planejar comigo" e o chat do Decidir.
- **D91 — Plano de produto aprovado uma vez.** O plano dividido (demandas, ordem, dependências e telas) é aprovado uma vez pelo dono, e a Fábrica executa o resto. Depois disso, o dono só é chamado para decisão de negócio ou para conferir tela pronta. O plano técnico de cada demanda segue a D88.
- **D92 — Plantão resolve a operação.** Falha de máquina, rede, login, publicação ou teste da noite vai a um plantão, nunca ao dono.
  - O plantão age por ações prontas que o Flow executa e registra.
  - Sozinho, pode: tentar de novo, voltar a versão do site, reiniciar worker, tirar da fila conta ou máquina com login vencido, limpar disco da Fábrica e abrir conserto por PR.
  - Nunca sozinho: apagar dado de cliente, mexer em senha ou chave, gastar dinheiro, alterar dado de produção de cliente.
  - Quando não consegue resolver, avisa uma vez.
- **D93 — Espera você único e Início por progresso.** Existe uma só lista gravada do que espera o dono, com três tipos: aprovar plano, decisão de negócio e conferir tela. O Início mostra essa lista, os planos em andamento como barras de progresso e o placar do dia. Altera a D72.
- **D94 — Uma sessão por demanda na construção.** Cada demanda é construída por uma sessão de agente (teste, código, PR). A correção pedida pela revisão volta para a mesma sessão, em até 3 voltas. Substitui o laço planejador/crítico e as etapas operacionais.
- **D95 — Toda máquina é aparelho.** Oficina, Mac e VPS usam o mesmo kit e a mesma caixa, com vagas e contas.
- **D96 — Menu.** O menu passa a ser Início, Conversas, Projetos e Máquinas, mais Configurações. Clientes, conhecimento, publicação e demandas ficam dentro do projeto. Altera a D49 (emenda de 18/11).
- **D97 — Canvas sem Doop.** O Canvas de cada projeto é o conjunto das telas HTML com mapa de navegação, versões e aprovações, ligadas às decisões que as justificam. O editor Doop fica desligado. Suspende a D85.
- **D98 — Congelados saem.** Os módulos congelados desde 18/11 (entregas, ambientes, homologação e publicação com autorização) são apagados na fase de limpeza, com backup do banco. A suspensão das D16 a D33 e das demais listadas na emenda de 18/11 vira revogação quando isso acontecer.
- **D99 — Nada grande novo no motor antigo.** Durante a migração, o motor antigo só recebe conserto quando algo estiver parando o dono.
- **D100 — No `fila-direta`, o CI só informa.** Aprovada pelo Paulo em 16/12/2026 ("eu nao quero que a fila teste tudo, so que organize a ordem das cosias e deixa subir sozinho"). No PR de sessão com `fila-direta`, a fila ordena e mergeia sem esperar nem julgar o CI; um teste vermelho ou lento não segura, não devolve à Fábrica e não cancela. Continuam valendo o conflito com o main, o arquivo protegido que só o dono libera e o merge pela App. O rótulo `fila` segue com revisão e CI verde. Consequência aceita: código quebrado pode chegar à produção e o conserto vem depois. Altera a D89.

## 9. Emenda de 27/12/2026 — Flow restrito a relatos e tickets

O Flow deixa de conduzir demandas, publicações e a Fábrica. Ele volta só para receber os relatos dos sistemas conectados e guardar os tickets.

- **D101 — Modo consulta e lista de tarefas.** Com `FLOW_MODO_CONSULTA` ligada, só gravam a sessão, os sistemas conectados e a triagem dos tickets; toda outra ação de tela e rota por token é recusada com mensagem clara, na entrada e de novo em `exigirPermissao`. Com `FLOW_WORKER_TAREFAS` preenchida, o worker roda só as tarefas da lista, e um nome desconhecido impede a subida. Com o modo consulta ligado, a lista é obrigatória: sem ela, o worker não sobe. Sem as variáveis, nada muda. O Flow sobe e importa relatos sem as credenciais da GitHub App, do GlitchTip e do Telegram. O histórico de demandas e publicações fica só para leitura. Um teste percorre todas as ações e rotas e reprova a que não recusar nem estiver liberada. Enquanto o Flow estiver restrito, ficam suspensas as decisões que dependem de escrita fora dessas áreas, entre elas D86 a D89 e D100.
- **D102 — Relato vira ticket, e o ticket vira tarefa no painel.** O relato que segue deixa de abrir demanda: abre uma triagem, na mesma transação. Altera a D83 nesse ponto; a busca, os sinais e o relato só de consulta continuam iguais.
  - **Quem decide:** uma pessoa, no painel, pela API de tickets. Por padrão até o bug claro espera confirmação; o modo automático está previsto na configuração, só para bug claro, e passa a ter efeito quando houver um classificador. Duplicado, melhoria, dúvida e incerto sempre esperam uma pessoa. A tela de Tickets do Flow mostra o estado, sem botões de decisão.
  - **Uma tarefa por ticket:** o texto é congelado antes do primeiro envio e a chave é permanente, então repetir depois de uma queda devolve a mesma tarefa. Pedido em conflito, recusado ou de tarefa removida volta para revisão, e também o que o painel recusa por falta de acesso cinco vezes. Sem resposta clara, o Flow segue tentando com o mesmo pedido e registra isso uma vez no histórico. O status da tarefa vem sempre da leitura, nunca da resposta da criação.
  - **O que sai do Flow:** um trecho ou resumo citado, o contexto técnico e o link do ticket. Nome, contato, documento e o que parece segredo são filtrados. O relato inteiro e os anexos ficam no Flow; o anexo abre por endereço assinado de 5 minutos.
  - **Avisos a quem relatou:** recebido, na fila e em andamento saem do status da tarefa. "Está no ar" só sai quando uma pessoa manda, em ticket com tarefa ligada, uma vez.
  - **Relatos antigos:** mantêm a demanda ligada. Os que tinham demanda aberta entram em revisão; nenhuma tarefa é criada sozinha para eles.
  - **Trocar o token:** é na edição do sistema. Revogar e conectar de novo cria outro sistema e duplica os tickets; a tela avisa.
  - **Anexos:** passam a pertencer ao relato. Os anexos novos não têm limpeza automática por enquanto; o prazo de guarda será decidido antes do uso definitivo.
