-- Liberação das filhas do plano mestre (P2, E14a): campos da filha na demanda e a política que aprovou a revisão.
-- AlterTable
ALTER TABLE "Demanda" ADD COLUMN     "aguardaDecisao" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "criteriosDoPlano" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "dependeDe" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "escopoDoPlano" JSONB,
ADD COLUMN     "liberacao" JSONB,
ADD COLUMN     "liberadaEm" TIMESTAMP(3),
ADD COLUMN     "ordemNoPlano" INTEGER,
ADD COLUMN     "planoMestreId" TEXT;

-- AlterTable
ALTER TABLE "RevisaoDoPlano" ADD COLUMN     "politica" TEXT;

-- CreateIndex
CREATE INDEX "Demanda_planoMestreId_ordemNoPlano_idx" ON "Demanda"("planoMestreId", "ordemNoPlano");

-- AddForeignKey
ALTER TABLE "Demanda" ADD CONSTRAINT "Demanda_planoMestreId_fkey" FOREIGN KEY ("planoMestreId") REFERENCES "PlanoMestre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Histórico coerente: o que a política aprovou até aqui foi o "vai sozinho" de baixo risco.
UPDATE "RevisaoDoPlano" SET "politica" = 'vai_sozinho' WHERE "aprovadaPelaPolitica" = true;
