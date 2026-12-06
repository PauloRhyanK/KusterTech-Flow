-- Apagar a etapa não pode transformar o plano dela no plano da própria ideia.
-- DropForeignKey
ALTER TABLE "PlanoMestre" DROP CONSTRAINT "PlanoMestre_etapaId_fkey";

-- AddForeignKey
ALTER TABLE "PlanoMestre" ADD CONSTRAINT "PlanoMestre_etapaId_fkey" FOREIGN KEY ("etapaId") REFERENCES "EtapaDoRoteiro"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
