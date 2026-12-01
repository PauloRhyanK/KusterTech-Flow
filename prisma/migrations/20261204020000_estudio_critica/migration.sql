-- CreateTable
CREATE TABLE "DecisaoSobreAchado" (
    "id" TEXT NOT NULL,
    "revisaoId" TEXT NOT NULL,
    "indice" INTEGER NOT NULL,
    "gravidade" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "acao" TEXT NOT NULL,
    "nota" TEXT,
    "decididoPorId" TEXT,
    "decididoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisaoSobreAchado_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DecisaoSobreAchado_revisaoId_indice_key" ON "DecisaoSobreAchado"("revisaoId", "indice");

-- AddForeignKey
ALTER TABLE "DecisaoSobreAchado" ADD CONSTRAINT "DecisaoSobreAchado_revisaoId_fkey" FOREIGN KEY ("revisaoId") REFERENCES "RevisaoDoPlanoMestre"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisaoSobreAchado" ADD CONSTRAINT "DecisaoSobreAchado_decididoPorId_fkey" FOREIGN KEY ("decididoPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- O que a decisão pode ser (E15a): gravidade do contrato do crítico (#341) e as três ações da tela 7
ALTER TABLE "DecisaoSobreAchado" ADD CONSTRAINT "DecisaoSobreAchado_gravidade_valida" CHECK ("gravidade" IN ('alta', 'media', 'baixa'));
ALTER TABLE "DecisaoSobreAchado" ADD CONSTRAINT "DecisaoSobreAchado_acao_valida" CHECK ("acao" IN ('aceitar_risco', 'corrigir', 'discordar'));
ALTER TABLE "DecisaoSobreAchado" ADD CONSTRAINT "DecisaoSobreAchado_indice_valido" CHECK ("indice" >= 0);
