# Paperclip na Fábrica

O Flow continua dono do cadastro, da demanda e da esteira GitHub. O Paperclip mantém a fila, a reserva, as tentativas e o resultado da execução. Uma demanda nova só ganha motor Paperclip ao marcar a opção na criação. O recorte inicial cobre correções pequenas, sem tela ou anexos, em repositórios permitidos. As demandas existentes e as demais novas seguem pelo motor escolhido no projeto.

## Ativação em ambiente isolado

1. Use o Paperclip 2026.1207.0 com o digest `sha256:a6398e2a3398e66359a69aeb031a57624d81c668d265103458dbba9c9d561fef`. Preserve o banco separado do piloto. Para uma conexão entre serviços, mantenha a API autenticada numa rede privada com HTTPS. Use chaves próprias do canal para a web e o executor. A web usa os escopos `tasks.create`, `read` e `label`. A credencial do executor precisa dos quatro escopos nativos mínimos usados atualmente: `tasks.claim`, `tasks.claim_renew`, `tasks.complete` e `tasks.fail`. O escopo `tasks.claim` sozinho autoriza reservar, mas não permite renovar.
2. Use um canal privado exclusivo do Flow, sem pool gerenciado, agendas ou heartbeat de agente. Configure a fila nativa com `defaultLeaseSec: 30`, `maxLeaseSec: 30` e `maxClaimAttempts: 2`. Restrinja o canal ao produtor e ao executor autorizados. As chaves e o login ChatGPT do executor ficam no ambiente autorizado de cada processo.
3. No Flow isolado, aplique as migrations e habilite `fabrica-operacao`. Configure `PAPERCLIP_URL`, `PAPERCLIP_EMPRESA`, `PAPERCLIP_CANAL`, `PAPERCLIP_TOKEN` e a lista `PAPERCLIP_REPOSITORIOS` com um único `dono/repo` inicial. Forneça ao Flow e ao executor a mesma chave de assinatura de 32 bytes em base64 em `PAPERCLIP_PACOTE_CHAVE`, pelo ambiente de segredos. Essa assinatura é independente das chaves Paperclip. Drene o canal antes de rotacioná-la para preservar o retry com o mesmo conteúdo.
4. Inicie um único consumidor em uma conta de sistema dedicada, sem acesso a dados e diretórios de outros projetos ou do operador. O executor usa um perfil Codex com acesso à worktree, metadados Git do repositório, temporários próprios e rede das ferramentas desativada. Antes de liberar tarefas reais, valide esse perfil no sistema operacional que vai executar e confirme que as ferramentas não conseguem ler as credenciais. Use o login oficial Codex já autorizado nessa conta e injete `PAPERCLIP_EXECUTOR_TOKEN` por ambiente. Use um checkout de referência com `origin/HEAD` atualizado, origem verificada e dependências já instaladas (`npm ci` na conta do executor): os `node_modules` da raiz e das subpastas de primeiro nível são copiados para a worktree, porque a execução não tem rede. Cada tentativa usa worktree própria e o Codex tem teto de 10 minutos. A perda da reserva ou do processo consumidor encerra a sessão e impede o registro de resultado antigo. [Perfis de permissões do Codex](https://learn.chatgpt.com/docs/permissions)

```sh
python3 fabrica/paperclip/executor.py \
  --url 'https://paperclip.exemplo.com' --flow-url 'https://flow.exemplo.com' \
  --empresa '<uuid>' --canal 'flow/entregas' \
  --estado '/caminho/privado/estado-paperclip' --repo 'dono/repo=/caminho/checkout-referencia'
```

Em **Demandas › Nova demanda**, escolha um repositório permitido, **Vai sozinho**, **Sem tela** e **Usar Paperclip**. Use o título e a descrição para informar objetivo, escopo permitido e teste de aceite. Inclua somente contexto técnico autorizado. Abra a demanda e clique **Encaminhar ao Paperclip**. A mesma demanda sempre usa a mesma chave de submissão, inclusive após um timeout. **Atualizar execução** consulta a própria tarefa e mostra estado, tentativas, reserva, intervenção solicitada, resultado, evidências e métricas disponíveis. Uma execução concluída aguarda conferência humana do diff, que fica no diretório privado do executor. Aplique o diff num checkout limpo e rode ali a verificação: a execução pode alterar as dependências copiadas, e essa mudança não aparece no diff. O PR em rascunho segue pelo GitHub, usando o processo do projeto.

Para verificar em uma base PostgreSQL descartável, rode `FLOW_MODULOS_EXTRAS=fabrica-operacao pnpm test:integration tests/integration/paperclip.spec.ts` com `DATABASE_URL_TEST` definida. Para incluir a API nativa, passe também `PAPERCLIP_TEST_CONTAINER` com o nome do contêiner isolado do piloto. O ensaio trabalha com uma demanda fictícia e um canal próprio. Rode `python3 -B -m unittest discover -s fabrica/paperclip -p 'testes_*.py'` para conferir o executor sem inferência.

## Transição e contingência

- Comece com uma demanda nova, pequena e de um único repositório. Registre tempo, tentativas, tokens reportados, testes e intervenções. O estado do Paperclip mede execução. Merge, aprovação e publicação continuam com a esteira existente.
- Para interromper a entrada, retire o repositório de `PAPERCLIP_REPOSITORIOS`. O motor padrão passa a atender as novas demandas desse projeto. Mantenha a URL e a chave de leitura vigentes para consultar o histórico. Pare o consumidor de modo controlado se for necessário suspender a execução. Uma reserva que expirar continua sob autoridade do Paperclip.
- Em falha de rede, corrija a conexão e reenvie a mesma demanda. A transferência ou o encerramento de uma demanda Paperclip no Flow exige procedimento operacional separado e aprovação do dono. Antes de qualquer transferência, confirme no Paperclip o cancelamento, o fim da reserva e a ausência de processo na worktree. Preserve o resultado e o vínculo de auditoria.
- Revise a triagem, execução, QA e publicação antes de retirar qualquer responsabilidade do worker atual. Warren e o worker v2 continuam disponíveis para suas demandas. As sessões locais do Zed seguem independentes.

## Contexto e ECC

Use as instruções do Git como contrato e trate o Flow como fonte de objetivo e evidências da demanda. ECC 2.2.3 pode fornecer capacidades por projeto, com uma modalidade por harness. Para bugs e regras críticas, passe `--ecc-tdd /caminho/tdd-workflow/SKILL.md` com a skill já auditada. O executor oferece somente leitura desse arquivo. Mantenha o prompt curto, uma sessão principal e nenhum hook ou memória observacional como padrão. Registre o modelo, o harness e o consumo informado pela sessão. O cache reportado integra a entrada. Cota de assinatura e gasto real exigem evidência própria. Trate o aprendizado retornado como proposta de revisão do projeto, com fonte e data, antes de reaproveitá-lo em outros contextos.

## Suporte em ambiente isolado

Escolha um relato da CAIS com versão verificável e risco baixo. Separe o contexto inicial da resolução original. O executor recebe apenas identificador, versão, perfil funcional e relato sanitizado, sem histórico de resolução ou dados pessoais. Reproduza o caminho na versão do relato com dados fictícios. Preserve uma resposta local e a evidência de sua verificação antes de consultar a resolução original.

Compare então o diagnóstico, a orientação, a compatibilidade com a versão e pontos ausentes. Salve o aprendizado com fonte, data, versão, evidência e restrições de escopo. O replay é somente leitura. Para um próximo relato pendente, use a chave estável `kustertech:suporte:<id-canonico>` no canal isolado e confirme que a fila existente ainda não executa aquele relato. A comunicação externa e as ações sensíveis dependem da autorização aplicável.
