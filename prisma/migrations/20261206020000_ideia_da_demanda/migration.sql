-- Ideia aberta a partir de uma demanda ("Levar ao Estúdio").
ALTER TABLE "Ideia" ADD COLUMN "demandaId" TEXT;

CREATE INDEX "Ideia_demandaId_idx" ON "Ideia"("demandaId");

ALTER TABLE "Ideia" ADD CONSTRAINT "Ideia_demandaId_fkey" FOREIGN KEY ("demandaId") REFERENCES "Demanda"("id") ON DELETE SET NULL ON UPDATE CASCADE;
