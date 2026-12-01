-- AlterTable
ALTER TABLE "MensagemDaIdeia" ADD COLUMN     "papel" TEXT;

-- CreateTable
CREATE TABLE "PedidoDeEspecialista" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "papel" TEXT NOT NULL,
    "pergunta" TEXT NOT NULL DEFAULT '',
    "modelo" TEXT NOT NULL,
    "pedidoPor" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'aberto',
    "turnoId" TEXT,
    "mensagemId" TEXT,
    "criadoPorId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PedidoDeEspecialista_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PedidoDeEspecialista_turnoId_key" ON "PedidoDeEspecialista"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoDeEspecialista_mensagemId_key" ON "PedidoDeEspecialista"("mensagemId");

-- CreateIndex
CREATE INDEX "PedidoDeEspecialista_estado_criadoEm_idx" ON "PedidoDeEspecialista"("estado", "criadoEm");

-- CreateIndex
CREATE INDEX "PedidoDeEspecialista_ideiaId_criadoEm_idx" ON "PedidoDeEspecialista"("ideiaId", "criadoEm");

-- AddForeignKey
ALTER TABLE "PedidoDeEspecialista" ADD CONSTRAINT "PedidoDeEspecialista_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Um especialista em curso por ideia (um turno do Estúdio por ideia por vez)
CREATE UNIQUE INDEX "PedidoDeEspecialista_um_em_curso" ON "PedidoDeEspecialista"("ideiaId") WHERE "estado" = 'em_curso';

-- Turno `especialista` do Estúdio (E12): de uma ideia, como `conversar` e `desenhar`
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar', 'desenhar', 'especialista'));
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_dono_unico";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_dono_unico" CHECK (
  ("demandaId" IS NOT NULL AND "ideiaId" IS NULL AND "finalidade" NOT IN ('conversar', 'desenhar', 'especialista'))
  OR ("ideiaId" IS NOT NULL AND "demandaId" IS NULL AND "finalidade" IN ('conversar', 'desenhar', 'especialista'))
);
