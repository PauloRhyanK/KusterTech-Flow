-- Triagem dos tickets (D102). Só acrescenta: nenhuma coluna, tabela ou linha existente é alterada ou apagada.
-- CreateEnum
CREATE TYPE "EstadoDaTriagem" AS ENUM ('PENDENTE', 'REVISAO', 'A_CRIAR', 'VINCULADO', 'SEM_TAREFA');

-- AlterTable
ALTER TABLE "SistemaConectado" ADD COLUMN     "projetoPaperclipId" UUID;

-- AlterTable
ALTER TABLE "Relato" ADD COLUMN     "resumo" TEXT,
ADD COLUMN     "titulo" TEXT;

-- CreateTable
CREATE TABLE "AnexoDoRelato" (
    "id" TEXT NOT NULL,
    "relatoId" TEXT NOT NULL,
    "posicao" INTEGER NOT NULL,
    "nome" TEXT NOT NULL,
    "conteudo" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnexoDoRelato_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TriagemDoRelato" (
    "relatoId" TEXT NOT NULL,
    "estado" "EstadoDaTriagem" NOT NULL DEFAULT 'PENDENTE',
    "veredito" TEXT,
    "sugestao" JSONB,
    "motivo" TEXT,
    "tarefaId" UUID,
    "tarefaStatus" TEXT,
    "statusLidoEm" TIMESTAMP(3),
    "leituraTentadaEm" TIMESTAMP(3),
    "pedido" TEXT,
    "pedidoIncerto" BOOLEAN NOT NULL DEFAULT false,
    "tarefaCriadaId" UUID,
    "tarefaCriadaRemovida" BOOLEAN NOT NULL DEFAULT false,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "recusas" INTEGER NOT NULL DEFAULT 0,
    "proximaTentativaEm" TIMESTAMP(3),
    "ultimoErro" TEXT,
    "versao" INTEGER NOT NULL DEFAULT 0,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadaEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TriagemDoRelato_pkey" PRIMARY KEY ("relatoId")
);

-- CreateTable
CREATE TABLE "EventoDaTriagem" (
    "id" TEXT NOT NULL,
    "relatoId" TEXT NOT NULL,
    "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "autorId" TEXT,
    "autorNome" TEXT,
    "acao" TEXT NOT NULL,
    "detalhe" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "EventoDaTriagem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnexoDoRelato_relatoId_posicao_idx" ON "AnexoDoRelato"("relatoId", "posicao");

-- CreateIndex
CREATE INDEX "TriagemDoRelato_estado_proximaTentativaEm_idx" ON "TriagemDoRelato"("estado", "proximaTentativaEm");

-- CreateIndex
CREATE INDEX "TriagemDoRelato_tarefaId_idx" ON "TriagemDoRelato"("tarefaId");

-- CreateIndex
CREATE INDEX "EventoDaTriagem_relatoId_em_idx" ON "EventoDaTriagem"("relatoId", "em");

-- AddForeignKey
ALTER TABLE "AnexoDoRelato" ADD CONSTRAINT "AnexoDoRelato_relatoId_fkey" FOREIGN KEY ("relatoId") REFERENCES "Relato"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TriagemDoRelato" ADD CONSTRAINT "TriagemDoRelato_relatoId_fkey" FOREIGN KEY ("relatoId") REFERENCES "Relato"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventoDaTriagem" ADD CONSTRAINT "EventoDaTriagem_relatoId_fkey" FOREIGN KEY ("relatoId") REFERENCES "TriagemDoRelato"("relatoId") ON DELETE CASCADE ON UPDATE CASCADE;


-- Os relatos que já existem ganham a triagem. Demanda aberta (ou relato sem demanda) espera uma pessoa; o que já foi
-- encerrado fica como resolvido. `demandaId` continua como está, e nenhuma tarefa é criada por aqui.
INSERT INTO "TriagemDoRelato" ("relatoId", "estado", "motivo", "atualizadaEm")
SELECT r."id",
       CASE WHEN d."encerrada" IS NOT NULL THEN 'SEM_TAREFA' ELSE 'REVISAO' END::"EstadoDaTriagem",
       CASE
         WHEN d."id" IS NULL THEN 'Relato antigo sem demanda.'
         WHEN d."encerrada" IS NULL THEN 'Relato antigo: a demanda dele ainda estava aberta.'
         ELSE 'Relato antigo: a demanda dele já foi encerrada.'
       END,
       CURRENT_TIMESTAMP
  FROM "Relato" r
  LEFT JOIN "Demanda" d ON d."id" = r."demandaId"
 WHERE r."resultado" = 'SEGUE';
