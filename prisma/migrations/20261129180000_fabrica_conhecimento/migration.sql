-- Fábrica 2.0 (M4d): catálogo de conhecimento com escopo por cliente e projeto.
-- CreateTable
CREATE TABLE "ItemDeConhecimento" (
    "id" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "camada" TEXT NOT NULL,
    "clienteId" TEXT,
    "projetoId" TEXT,
    "titulo" TEXT NOT NULL,
    "resumo" TEXT NOT NULL,
    "origemUrl" TEXT,
    "versao" TEXT NOT NULL,
    "situacao" TEXT NOT NULL DEFAULT 'proposta',
    "validoAte" TIMESTAMP(3),
    "responsavelId" TEXT,
    "demandaId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ItemDeConhecimento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ItemDeConhecimento_demandaId_key" ON "ItemDeConhecimento"("demandaId");

-- CreateIndex
CREATE INDEX "ItemDeConhecimento_situacao_idx" ON "ItemDeConhecimento"("situacao");

-- CreateIndex
-- NULLS NOT DISTINCT: item da empresa (sem cliente nem projeto) também é único pela chave
CREATE UNIQUE INDEX "ItemDeConhecimento_chave_clienteId_projetoId_key" ON "ItemDeConhecimento"("chave", "clienteId", "projetoId") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_projetoId_fkey" FOREIGN KEY ("projetoId") REFERENCES "Projeto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_camada_valida" CHECK ("camada" IN ('empresa', 'biblioteca', 'projeto'));
ALTER TABLE "ItemDeConhecimento" ADD CONSTRAINT "ItemDeConhecimento_situacao_valida" CHECK ("situacao" IN ('confirmado', 'proposta', 'hipotese', 'desatualizado'));
