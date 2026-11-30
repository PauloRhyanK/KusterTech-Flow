-- K2: a mensagem do dono no "Planejar comigo" pode anexar uma reunião (fonte do conhecimento).
ALTER TABLE "MensagemDoPlanejamento" ADD COLUMN "fonteId" TEXT;

ALTER TABLE "MensagemDoPlanejamento" ADD CONSTRAINT "MensagemDoPlanejamento_fonteId_fkey"
  FOREIGN KEY ("fonteId") REFERENCES "FonteDeConhecimento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "MensagemDoPlanejamento_fonteId_idx" ON "MensagemDoPlanejamento"("fonteId");
