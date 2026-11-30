-- CreateTable
CREATE TABLE "Canvas" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "projetoId" TEXT,
    "titulo" TEXT NOT NULL,
    "editor" TEXT NOT NULL DEFAULT 'flow',
    "externoId" TEXT,
    "identidade" JSONB,
    "sincronizadoEm" TIMESTAMP(3),
    "erroDeSincronia" TEXT,
    "falhasDeSincronia" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Canvas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelaDoCanvas" (
    "id" TEXT NOT NULL,
    "canvasId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "trilha" TEXT NOT NULL DEFAULT '',
    "ordem" INTEGER NOT NULL,
    "largura" INTEGER NOT NULL DEFAULT 1440,
    "altura" INTEGER NOT NULL DEFAULT 900,
    "externoId" TEXT,
    "versaoExterna" TEXT,
    "htmlNoDoop" TEXT,
    "aprovacaoExterna" TEXT,
    "removidaNoDoopEm" TIMESTAMP(3),
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelaDoCanvas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VersaoDaTela" (
    "id" TEXT NOT NULL,
    "telaId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "html" TEXT NOT NULL,
    "resumo" TEXT NOT NULL DEFAULT '',
    "mudancas" JSONB NOT NULL DEFAULT '[]',
    "autor" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'proposta',
    "baseId" TEXT,
    "observacao" TEXT,
    "versaoExterna" TEXT,
    "aprovadaPorId" TEXT,
    "aprovadaEm" TIMESTAMP(3),
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VersaoDaTela_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Canvas_ideiaId_key" ON "Canvas"("ideiaId");

-- CreateIndex
CREATE UNIQUE INDEX "Canvas_externoId_key" ON "Canvas"("externoId");

-- CreateIndex
CREATE INDEX "Canvas_editor_sincronizadoEm_idx" ON "Canvas"("editor", "sincronizadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "TelaDoCanvas_externoId_key" ON "TelaDoCanvas"("externoId");

-- CreateIndex
CREATE INDEX "TelaDoCanvas_canvasId_ordem_idx" ON "TelaDoCanvas"("canvasId", "ordem");

-- CreateIndex
CREATE UNIQUE INDEX "VersaoDaTela_telaId_numero_key" ON "VersaoDaTela"("telaId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "VersaoDaTela_telaId_versaoExterna_key" ON "VersaoDaTela"("telaId", "versaoExterna");

-- AddForeignKey
ALTER TABLE "Canvas" ADD CONSTRAINT "Canvas_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Canvas" ADD CONSTRAINT "Canvas_projetoId_fkey" FOREIGN KEY ("projetoId") REFERENCES "Projeto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelaDoCanvas" ADD CONSTRAINT "TelaDoCanvas_canvasId_fkey" FOREIGN KEY ("canvasId") REFERENCES "Canvas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VersaoDaTela" ADD CONSTRAINT "VersaoDaTela_telaId_fkey" FOREIGN KEY ("telaId") REFERENCES "TelaDoCanvas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VersaoDaTela" ADD CONSTRAINT "VersaoDaTela_aprovadaPorId_fkey" FOREIGN KEY ("aprovadaPorId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Uma versão aprovada por tela (o Flow é a fonte de verdade das aprovações).
CREATE UNIQUE INDEX "VersaoDaTela_uma_aprovada" ON "VersaoDaTela"("telaId") WHERE "estado" = 'aprovada';
