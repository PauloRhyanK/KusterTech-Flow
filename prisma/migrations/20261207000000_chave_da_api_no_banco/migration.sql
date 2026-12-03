-- AlterTable
ALTER TABLE "ContaDeExecucao" ADD COLUMN     "chaveApiCifrada" TEXT,
ADD COLUMN     "chaveApiFinal" TEXT,
ADD COLUMN     "chaveApiTrocadaEm" TIMESTAMP(3),
ADD COLUMN     "chaveApiTrocadaPorId" TEXT;
