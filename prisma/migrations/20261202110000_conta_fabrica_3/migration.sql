-- P3: o terceiro worker da oficina (PR #343) roda como `fabrica-3`, com o login da mesma assinatura da principal.
-- Ligada como as outras contas Claude: cada worker declara a sua e elas trabalham juntas (D6).
INSERT INTO "ContaDeExecucao" ("chave", "executor", "rotulo", "ordem", "ligada", "modeloPadrao", "modelos", "atualizadaEm") VALUES
  ('fabrica-3', 'claude', 'Claude principal (3º worker)', 5, true, 'sonnet', '["opus","sonnet","haiku"]', CURRENT_TIMESTAMP)
ON CONFLICT ("chave") DO NOTHING;
