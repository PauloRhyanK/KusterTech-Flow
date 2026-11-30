-- Estúdio E6 (revisão #358): o formulário de demanda leva "Tem tela?" e o planejamento pesado à ideia.
ALTER TABLE "Ideia" ADD COLUMN "temTela" BOOLEAN;
ALTER TABLE "Ideia" ADD COLUMN "planejamentoPesado" BOOLEAN NOT NULL DEFAULT false;
