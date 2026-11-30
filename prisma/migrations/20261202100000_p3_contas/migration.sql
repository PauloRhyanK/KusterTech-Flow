-- P3: contas de execução (conta reserva, Codex, Antigravity), troca registrada e modelo escolhido pelo dono.
CREATE TABLE "ContaDeExecucao" (
    "chave" TEXT NOT NULL,
    "executor" TEXT NOT NULL,
    "rotulo" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "ligada" BOOLEAN NOT NULL DEFAULT false,
    "modeloPadrao" TEXT NOT NULL,
    "modelos" JSONB NOT NULL,
    "atualizadaEm" TIMESTAMP(3) NOT NULL,
    "atualizadaPorId" TEXT,

    CONSTRAINT "ContaDeExecucao_pkey" PRIMARY KEY ("chave")
);

ALTER TABLE "ExecucaoOperacional" ADD COLUMN "contaPrevista" TEXT;
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN "contaPrevista" TEXT;
ALTER TABLE "WorkerDaFabrica" ADD COLUMN "contas" JSONB;
ALTER TABLE "Demanda" ADD COLUMN "modeloEscolhido" TEXT;

-- Contas de execução
-- A principal é a de hoje. A reserva já trabalha em paralelo e o dono liberou o uso (30/11, D6).
-- Codex e Antigravity nascem desligadas: só o dono liga, depois do aceite. Modelos: D4.
INSERT INTO "ContaDeExecucao" ("chave", "executor", "rotulo", "ordem", "ligada", "modeloPadrao", "modelos", "atualizadaEm") VALUES
  ('fabrica', 'claude', 'Claude principal', 1, true, 'sonnet', '["opus","sonnet","haiku"]', CURRENT_TIMESTAMP),
  ('fabrica-reserva', 'claude', 'Claude reserva', 2, true, 'sonnet', '["opus","sonnet","haiku"]', CURRENT_TIMESTAMP),
  ('fabrica-codex', 'codex', 'Codex', 3, false, 'gpt-6.2-sol', '["gpt-6.2-sol","gpt-6.2-astra","gpt-6-luna"]', CURRENT_TIMESTAMP),
  ('fabrica-agy', 'agy', 'Antigravity', 4, false, 'gemini-4-neon-high', '["gemini-4-neon-high","gemini-4-carbon-high","gemini-3.8-flash-medium"]', CURRENT_TIMESTAMP)
ON CONFLICT ("chave") DO NOTHING;
