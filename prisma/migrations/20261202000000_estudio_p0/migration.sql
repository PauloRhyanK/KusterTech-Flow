-- AlterTable
ALTER TABLE "Demanda" ADD COLUMN     "ideiaId" TEXT;

-- AlterTable
ALTER TABLE "FonteDeConhecimento" ADD COLUMN     "duracaoSeg" INTEGER,
ADD COLUMN     "ideiaId" TEXT;

-- AlterTable
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN     "ferramentas" JSONB,
ADD COLUMN     "ideiaId" TEXT,
ALTER COLUMN "demandaId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Ideia" (
    "id" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "origem" TEXT NOT NULL,
    "clienteId" TEXT,
    "projetoId" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'rascunho',
    "parceiro" TEXT NOT NULL DEFAULT 'claude:opus',
    "autonomiaDoPlanejamento" TEXT NOT NULL DEFAULT 'assistido',
    "aprovacaoVisual" TEXT NOT NULL DEFAULT 'cada_tela',
    "nivelDeExecucao" "NivelDeAcompanhamento" NOT NULL DEFAULT 'APROVAR_DESENHO',
    "escopo" JSONB NOT NULL,
    "ferramentas" JSONB NOT NULL,
    "webLiberadaEm" TIMESTAMP(3),
    "criadaPorId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadaEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ideia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MensagemDaIdeia" (
    "seq" BIGSERIAL NOT NULL,
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "autor" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "ferramentas" JSONB,
    "pergunta" JSONB,
    "opcao" TEXT,
    "ferramentasPedidas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fonteId" TEXT,
    "turnoId" TEXT,
    "usuarioId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MensagemDaIdeia_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "RegistroDaIdeia" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "bloqueia" BOOLEAN NOT NULL DEFAULT false,
    "origem" JSONB NOT NULL,
    "substituiId" TEXT,
    "resposta" TEXT,
    "decididoPorId" TEXT,
    "decididoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistroDaIdeia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialDaIdeia" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "fonteId" TEXT,
    "origem" JSONB,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialDaIdeia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Ideia_estado_atualizadaEm_idx" ON "Ideia"("estado", "atualizadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "MensagemDaIdeia_id_key" ON "MensagemDaIdeia"("id");

-- CreateIndex
CREATE UNIQUE INDEX "MensagemDaIdeia_turnoId_key" ON "MensagemDaIdeia"("turnoId");

-- CreateIndex
CREATE INDEX "MensagemDaIdeia_ideiaId_seq_idx" ON "MensagemDaIdeia"("ideiaId", "seq");

-- CreateIndex
CREATE INDEX "RegistroDaIdeia_ideiaId_tipo_estado_idx" ON "RegistroDaIdeia"("ideiaId", "tipo", "estado");

-- CreateIndex
CREATE INDEX "MaterialDaIdeia_ideiaId_idx" ON "MaterialDaIdeia"("ideiaId");

-- CreateIndex
CREATE INDEX "Demanda_ideiaId_idx" ON "Demanda"("ideiaId");

-- CreateIndex
CREATE INDEX "FonteDeConhecimento_ideiaId_idx" ON "FonteDeConhecimento"("ideiaId");

-- CreateIndex
CREATE INDEX "TurnoDePlanejamento_ideiaId_iniciadoEm_idx" ON "TurnoDePlanejamento"("ideiaId", "iniciadoEm");

-- AddForeignKey
ALTER TABLE "Demanda" ADD CONSTRAINT "Demanda_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FonteDeConhecimento" ADD CONSTRAINT "FonteDeConhecimento_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ideia" ADD CONSTRAINT "Ideia_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ideia" ADD CONSTRAINT "Ideia_projetoId_fkey" FOREIGN KEY ("projetoId") REFERENCES "Projeto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ideia" ADD CONSTRAINT "Ideia_criadaPorId_fkey" FOREIGN KEY ("criadaPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MensagemDaIdeia" ADD CONSTRAINT "MensagemDaIdeia_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistroDaIdeia" ADD CONSTRAINT "RegistroDaIdeia_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialDaIdeia" ADD CONSTRAINT "MaterialDaIdeia_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Turno do Estúdio: a finalidade `conversar` e um dono só (demanda ou ideia), escrito à mão.
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar'));
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_dono_unico" CHECK (
  ("demandaId" IS NOT NULL AND "ideiaId" IS NULL AND "finalidade" <> 'conversar')
  OR ("ideiaId" IS NOT NULL AND "demandaId" IS NULL AND "finalidade" = 'conversar')
);
