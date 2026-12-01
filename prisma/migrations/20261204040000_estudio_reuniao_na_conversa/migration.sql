-- Reunião do projeto anexada na conversa do Estúdio (E16): a mensagem do dono aponta a fonte K2.
ALTER TABLE "MensagemDaIdeia" ADD COLUMN "reuniaoId" TEXT;

CREATE INDEX "MensagemDaIdeia_reuniaoId_idx" ON "MensagemDaIdeia"("reuniaoId");

ALTER TABLE "MensagemDaIdeia" ADD CONSTRAINT "MensagemDaIdeia_reuniaoId_fkey" FOREIGN KEY ("reuniaoId") REFERENCES "FonteDeConhecimento"("id") ON DELETE SET NULL ON UPDATE CASCADE;
