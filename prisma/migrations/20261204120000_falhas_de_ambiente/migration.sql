-- Falhas de ambiente seguidas da etapa (D2 da spec das travas claras): medem só a espera, nunca travam.
ALTER TABLE "EtapaOperacional" ADD COLUMN "falhasDeAmbiente" INTEGER NOT NULL DEFAULT 0;

-- As últimas execuções de cada máquina (tela da Fábrica).
CREATE INDEX "ExecucaoOperacional_workerId_encerradaEm_idx" ON "ExecucaoOperacional"("workerId", "encerradaEm");
