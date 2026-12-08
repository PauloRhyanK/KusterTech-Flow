-- Sessão ao vivo do Estúdio: o atendente mantém um `claude` vivo por ideia e a resposta aparece em andamento.
ALTER TABLE "Ideia"
  ADD COLUMN "sessaoAoVivo" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sessaoClaude" TEXT,
  ADD COLUMN "sessaoConta" TEXT,
  ADD COLUMN "sessaoAbertaEm" TIMESTAMP(3);

ALTER TABLE "MensagemDaIdeia"
  ADD COLUMN "passos" JSONB,
  ADD COLUMN "entregueAoAtendenteEm" TIMESTAMP(3);

CREATE TABLE "RespostaAoVivo" (
    "id" TEXT NOT NULL,
    "ideiaId" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "texto" TEXT NOT NULL DEFAULT '',
    "passos" JSONB NOT NULL DEFAULT '[]',
    "pergunta" JSONB,
    "versao" INTEGER NOT NULL DEFAULT 0,
    "pararPedido" BOOLEAN NOT NULL DEFAULT false,
    "iniciadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimoEventoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RespostaAoVivo_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RespostaAoVivo_ideiaId_key" ON "RespostaAoVivo"("ideiaId");

ALTER TABLE "RespostaAoVivo" ADD CONSTRAINT "RespostaAoVivo_ideiaId_fkey" FOREIGN KEY ("ideiaId") REFERENCES "Ideia"("id") ON DELETE CASCADE ON UPDATE CASCADE;
