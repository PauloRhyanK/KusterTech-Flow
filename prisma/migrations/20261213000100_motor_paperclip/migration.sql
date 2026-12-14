ALTER TABLE "Demanda" ADD COLUMN "paperclipEntrada" JSONB, ADD COLUMN "paperclipTarefaId" TEXT;
CREATE UNIQUE INDEX "Demanda_paperclipTarefaId_key" ON "Demanda"("paperclipTarefaId");
