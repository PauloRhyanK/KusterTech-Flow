-- F2b da esteira: a etapa externa é o PR de uma sessão do Claude com o rótulo `fila` (gates, fila e merge pela
-- App; o agente nunca roda nela). Só aditiva.
ALTER TABLE "EtapaOperacional" ADD COLUMN "externa" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "EtapaOperacional" ADD COLUMN "branch" TEXT;
