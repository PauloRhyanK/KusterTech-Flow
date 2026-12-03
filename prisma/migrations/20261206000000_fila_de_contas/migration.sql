-- AlterTable
ALTER TABLE "ContaDeExecucao" ADD COLUMN     "tipo" TEXT NOT NULL DEFAULT 'assinatura';

-- AlterTable
ALTER TABLE "Demanda" ADD COLUMN     "avisosDaChave" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "filaDeContas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "tetoApiUsd" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "ExecucaoOperacional" ADD COLUMN     "custoUsd" DECIMAL(12,4);

-- AlterTable
ALTER TABLE "Ideia" ADD COLUMN     "filaDeContas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "tetoApiUsd" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN     "custoUsd" DECIMAL(12,4);
