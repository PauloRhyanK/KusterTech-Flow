-- K1 (Knowledge): busca textual em português. A função é IMMUTABLE para valer em coluna gerada.
CREATE EXTENSION IF NOT EXISTS unaccent;
-- Sem acento, minúsculo e com o plural -ões/-ães igualado a -ão (o radical do Snowball não une
-- "decisão" e "decisões"). Usada igual no texto e na consulta.
CREATE OR REPLACE FUNCTION conhecimento_normalizar(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT regexp_replace(lower(public.unaccent('public.unaccent'::regdictionary, $1)), '([oa])es\M', 'ao', 'g') $$;


-- AlterTable
ALTER TABLE "RevisaoDoPlano" ADD COLUMN     "conhecimentoConsultado" JSONB;

-- AlterTable
ALTER TABLE "ItemDeConhecimento" ADD COLUMN     "aprovadoEm" TIMESTAMP(3),
ADD COLUMN     "aprovadoPorId" TEXT,
ADD COLUMN     "dimensao" TEXT NOT NULL DEFAULT 'engenharia',
ADD COLUMN     "sensibilidade" TEXT NOT NULL DEFAULT 'interna',
ADD COLUMN     "tipo" TEXT NOT NULL DEFAULT 'conceito',
ADD COLUMN     "vigenteDesde" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "VersaoDoItem" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "titulo" TEXT NOT NULL,
    "resumo" TEXT NOT NULL,
    "situacao" TEXT NOT NULL,
    "versao" TEXT NOT NULL,
    "autorId" TEXT,
    "motivo" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VersaoDoItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FonteDeConhecimento" (
    "id" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "clienteId" TEXT,
    "projetoId" TEXT,
    "demandaId" TEXT,
    "dataDoDocumento" TIMESTAMP(3),
    "classificacao" TEXT NOT NULL DEFAULT 'interna',
    "consentimento" TEXT,
    "retencaoAte" TIMESTAMP(3),
    "estado" TEXT NOT NULL DEFAULT 'disponivel',
    "criadaPorId" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removidaEm" TIMESTAMP(3),
    "removidaPorId" TEXT,
    "motivoRemocao" TEXT,

    CONSTRAINT "FonteDeConhecimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RevisaoDaFonte" (
    "id" TEXT NOT NULL,
    "fonteId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "caminho" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevisaoDaFonte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fragmento" (
    "id" TEXT NOT NULL,
    "revisaoId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "texto" TEXT NOT NULL,
    "pagina" INTEGER,
    "inicioSeg" INTEGER,
    "fimSeg" INTEGER,

    CONSTRAINT "Fragmento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvidenciaDoItem" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "revisaoId" TEXT NOT NULL,
    "fragmentoId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvidenciaDoItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RelacaoDeConhecimento" (
    "id" TEXT NOT NULL,
    "origemId" TEXT NOT NULL,
    "destinoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'proposta',
    "validoDesde" TIMESTAMP(3),
    "validoAte" TIMESTAMP(3),
    "fonteId" TEXT,
    "criadaPorId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decididaEm" TIMESTAMP(3),

    CONSTRAINT "RelacaoDeConhecimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsultaDeConhecimento" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT,
    "demandaId" TEXT,
    "finalidade" TEXT NOT NULL,
    "termos" INTEGER NOT NULL,
    "resultados" TEXT[],
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsultaDeConhecimento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VersaoDoItem_itemId_numero_key" ON "VersaoDoItem"("itemId", "numero");

-- CreateIndex
CREATE INDEX "FonteDeConhecimento_projetoId_estado_idx" ON "FonteDeConhecimento"("projetoId", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "RevisaoDaFonte_fonteId_numero_key" ON "RevisaoDaFonte"("fonteId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "RevisaoDaFonte_fonteId_hash_key" ON "RevisaoDaFonte"("fonteId", "hash");

-- CreateIndex
-- colunas geradas da busca (o Prisma só as conhece como Unsupported)
ALTER TABLE "ItemDeConhecimento" ADD COLUMN "busca" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('portuguese', conhecimento_normalizar(coalesce("titulo", ''))), 'A') ||
  setweight(to_tsvector('portuguese', conhecimento_normalizar(coalesce("resumo", ''))), 'B')
) STORED;
ALTER TABLE "Fragmento" ADD COLUMN "busca" tsvector GENERATED ALWAYS AS (
  to_tsvector('portuguese', conhecimento_normalizar(coalesce("texto", '')))
) STORED;

CREATE INDEX "Fragmento_busca_idx" ON "Fragmento" USING GIN ("busca");

-- CreateIndex
CREATE UNIQUE INDEX "Fragmento_revisaoId_ordem_key" ON "Fragmento"("revisaoId", "ordem");

-- CreateIndex
CREATE UNIQUE INDEX "EvidenciaDoItem_itemId_revisaoId_fragmentoId_key" ON "EvidenciaDoItem"("itemId", "revisaoId", "fragmentoId");

-- CreateIndex
CREATE UNIQUE INDEX "RelacaoDeConhecimento_origemId_destinoId_tipo_key" ON "RelacaoDeConhecimento"("origemId", "destinoId", "tipo");

-- CreateIndex
CREATE INDEX "ConsultaDeConhecimento_criadaEm_idx" ON "ConsultaDeConhecimento"("criadaEm");

-- CreateIndex
CREATE INDEX "ItemDeConhecimento_busca_idx" ON "ItemDeConhecimento" USING GIN ("busca");

-- AddForeignKey
ALTER TABLE "VersaoDoItem" ADD CONSTRAINT "VersaoDoItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ItemDeConhecimento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_projetoId_fkey" FOREIGN KEY ("projetoId") REFERENCES "Projeto"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevisaoDaFonte" ADD CONSTRAINT "RevisaoDaFonte_fonteId_fkey" FOREIGN KEY ("fonteId") REFERENCES "FonteDeConhecimento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fragmento" ADD CONSTRAINT "Fragmento_revisaoId_fkey" FOREIGN KEY ("revisaoId") REFERENCES "RevisaoDaFonte"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenciaDoItem" ADD CONSTRAINT "EvidenciaDoItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ItemDeConhecimento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenciaDoItem" ADD CONSTRAINT "EvidenciaDoItem_revisaoId_fkey" FOREIGN KEY ("revisaoId") REFERENCES "RevisaoDaFonte"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenciaDoItem" ADD CONSTRAINT "EvidenciaDoItem_fragmentoId_fkey" FOREIGN KEY ("fragmentoId") REFERENCES "Fragmento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelacaoDeConhecimento" ADD CONSTRAINT "RelacaoDeConhecimento_origemId_fkey" FOREIGN KEY ("origemId") REFERENCES "ItemDeConhecimento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelacaoDeConhecimento" ADD CONSTRAINT "RelacaoDeConhecimento_destinoId_fkey" FOREIGN KEY ("destinoId") REFERENCES "ItemDeConhecimento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RelacaoDeConhecimento" ADD CONSTRAINT "RelacaoDeConhecimento_fonteId_fkey" FOREIGN KEY ("fonteId") REFERENCES "FonteDeConhecimento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

