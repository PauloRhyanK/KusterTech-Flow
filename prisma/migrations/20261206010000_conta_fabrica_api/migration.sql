-- Fila de contas (F6): a chave de API da Anthropic é a conta `fabrica-api`, do tipo `api`.
-- Nasce DESLIGADA: o dono a liga na tela de Cotas depois de instalar a chave na oficina.
-- A chave em si nunca entra no banco; aqui fica só a linha da conta.
INSERT INTO "ContaDeExecucao" ("chave", "executor", "rotulo", "ordem", "ligada", "modeloPadrao", "modelos", "tipo", "atualizadaEm") VALUES
  ('fabrica-api', 'claude', 'Chave de API', 6, false, 'sonnet', '["opus","sonnet","haiku"]', 'api', CURRENT_TIMESTAMP)
ON CONFLICT ("chave") DO NOTHING;
