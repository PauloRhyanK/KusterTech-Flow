-- Plano mestre (P2, E13a). Pedido de cliente começa desligado em todas as ideias: a resolução da pergunta 1
-- (01/12) define "pedido de cliente" pela chave do dono ou pela origem em relato/ticket, nunca só pelo cliente.
-- AlterTable
ALTER TABLE "Ideia" ADD COLUMN     "pedidoDoCliente" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "origemExterna" TEXT;
ALTER TABLE "Ideia" ADD CONSTRAINT "Ideia_origemExterna_valida" CHECK ("origemExterna" IS NULL OR "origemExterna" IN ('relato', 'ticket'));

-- AlterTable
ALTER TABLE "TurnoDePlanejamento" ADD COLUMN     "baseDoPainel" JSONB;

-- CreateTable
CREATE TABLE "PlanoMestre" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'consolidando',
    "projetoId" TEXT NOT NULL,
    "repositorioId" TEXT,
    "telas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "titulo" TEXT NOT NULL,
    "temTela" BOOLEAN NOT NULL DEFAULT false,
    "rodadasSemODono" INTEGER NOT NULL DEFAULT 0,
    "pedidoDoDono" TEXT,
    "ultimoAvisoEm" TIMESTAMP(3),
    "pedidoPorId" TEXT,
    "aprovadoPorId" TEXT,
    "aprovadoEm" TIMESTAMP(3),
    "revisaoAprovadaId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanoMestre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RevisaoDoPlanoMestre" (
    "id" TEXT NOT NULL,
    "planoMestreId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "conteudo" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "problemas" JSONB,
    "critica" JSONB,
    "rodada" INTEGER NOT NULL DEFAULT 1,
    "baseDoPainel" JSONB NOT NULL,
    "motivo" TEXT NOT NULL,
    "modeloPlanejador" TEXT,
    "modeloCritico" TEXT,
    "turnoId" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevisaoDoPlanoMestre_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlanoMestre_ideiaId_key" ON "PlanoMestre"("ideiaId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanoMestre_revisaoAprovadaId_key" ON "PlanoMestre"("revisaoAprovadaId");

-- CreateIndex
CREATE UNIQUE INDEX "RevisaoDoPlanoMestre_turnoId_key" ON "RevisaoDoPlanoMestre"("turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "RevisaoDoPlanoMestre_planoMestreId_numero_key" ON "RevisaoDoPlanoMestre"("planoMestreId", "numero");

-- AddForeignKey
ALTER TABLE "PlanoMestre" ADD CONSTRAINT "PlanoMestre_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanoMestre" ADD CONSTRAINT "PlanoMestre_projetoId_fkey" FOREIGN KEY ("projetoId") REFERENCES "Projeto"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevisaoDoPlanoMestre" ADD CONSTRAINT "RevisaoDoPlanoMestre_planoMestreId_fkey" FOREIGN KEY ("planoMestreId") REFERENCES "PlanoMestre"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Os turnos do plano mestre são de uma ideia (nunca de uma demanda). A lista leva todas as finalidades do
-- Estúdio na P2 (`especialista` do E12, `consolidar` deste incremento, `criticar_plano` do E15a), para a ordem
-- de chegada das migrações não tirar nenhuma.
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_finalidade_valida";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_finalidade_valida" CHECK ("finalidade" IN ('planejar', 'criticar', 'testar', 'conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano'));
ALTER TABLE "TurnoDePlanejamento" DROP CONSTRAINT "TurnoDePlanejamento_dono_unico";
ALTER TABLE "TurnoDePlanejamento" ADD CONSTRAINT "TurnoDePlanejamento_dono_unico" CHECK (
  ("demandaId" IS NOT NULL AND "ideiaId" IS NULL AND "finalidade" NOT IN ('conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano'))
  OR ("ideiaId" IS NOT NULL AND "demandaId" IS NULL AND "finalidade" IN ('conversar', 'desenhar', 'especialista', 'consolidar', 'criticar_plano'))
);
