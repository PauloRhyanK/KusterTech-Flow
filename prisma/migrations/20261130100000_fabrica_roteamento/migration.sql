-- Fábrica 2.0 (M5a): quem executa cada tarefa (executor, conta, modelo), escolhido pela regra.
-- AlterTable
ALTER TABLE "ExecucaoOperacional" ADD COLUMN     "conta" TEXT,
ADD COLUMN     "executor" TEXT,
ADD COLUMN     "modelo" TEXT;

-- AlterTable
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN     "conta" TEXT;

