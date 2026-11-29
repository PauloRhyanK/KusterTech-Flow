-- Fábrica 2.0 (M5d): tokens que o agente usou em cada execução e turno (painel de Desempenho).
-- AlterTable
ALTER TABLE "ExecucaoOperacional" ADD COLUMN     "tokens" INTEGER;

-- AlterTable
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN     "tokens" INTEGER;

