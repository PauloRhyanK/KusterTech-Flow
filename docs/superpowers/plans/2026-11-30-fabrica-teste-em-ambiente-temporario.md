# Fábrica — teste no navegador em ambiente temporário (padrão em todos os projetos)

> Decisão do dono (30/11/2026): todo projeto tem teste no navegador; onde não há site que se publica sozinho,
> o worker sobe o app num ambiente temporário com dados falsos e testa. Claude define a ordem dos projetos.

**Objetivo:** a etapa "Testada" de qualquer projeto roda o teste no navegador (computador e celular, com
capturas) sobre o código do PR mergeado, num ambiente que nasce e morre no teste, sem dado real.

## Como funciona

1. **Config por projeto** em `.fabrica/config.json` → `qa`: imagem, `preparo` (instalar), `subir` (comando que
   sobe o app), `porta`, `servicos` (ex.: Postgres descartável), `semente` (comando que cria dados falsos e o
   usuário de teste), `usuario` (e-mail e senha **falsos**, só do ambiente) e `env` (variáveis falsas).
2. **Worker (capacidade `teste`):** para a demanda em "Testada", clona o commit mergeado, sobe os serviços e o
   app no contêiner (rede isolada, sem segredo), roda a semente, espera a porta responder, faz o login de teste e
   abre as rotas do plano (`conteudo.qa`) em computador e celular — o mesmo `qa_navegador.mjs` de hoje.
   Capturas e resultado pelo contrato que já existe; o ambiente é apagado no fim (sucesso, falha ou tempo).
3. **Flow:** `teste.possivel` passa a ser "site que se publica sozinho **ou** projeto com `qa` na config".
   Sem `qa`, continua a conferência do dono ("Conferi as telas, pode seguir").
4. **Recursos:** um teste por vez na oficina, tempo máximo (15 min por padrão), memória limitada.

## Tarefas

1. Contrato da config `qa` (validação no kit e no worker) + testes.
2. Ambiente temporário no worker: subir serviços e app, esperar a porta, rodar a semente, derrubar sempre.
3. Teste no navegador contra o ambiente (reuso do `qa_navegador.mjs`), capturas e resultado.
4. Flow: `teste.possivel` com `qa` na config; o planejador passa a escrever `conteudo.qa` também em projetos de
   cliente; a oferta do teste considera o commit mergeado (não a versão no ar).
5. Configurar projeto a projeto (PR em cada repositório com `qa` e, se faltar, uma semente de dados falsos).
   **Ordem:** Flow.ia → CAIS v2 → WhatsApp Door → Igreja Paraíso (igreja-paraiso, ChurchManager) → Agroflow →
   Motor adaptativo → fabrica-teste. (Primeiro os que mais recebem demandas com tela.)
6. Aceite: uma demanda com tela em cada projeto passa por "Testada" com capturas.

## Riscos

- Apps que dependem de serviço externo (pagamento, WhatsApp, e-mail) sobem com variáveis falsas e o que depende
  deles fica fora das rotas de teste; a semente usa só dado fictício.
- Projeto pesado demais para a oficina: o teste estoura o tempo, vira falha técnica e cai na conferência do dono.
