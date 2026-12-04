-- Teto por chave de API: o teto único vira um mapa { "<conta api>": <US$> } na demanda e na ideia.
ALTER TABLE "Demanda" ADD COLUMN "tetosApiUsd" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Ideia" ADD COLUMN "tetosApiUsd" JSONB NOT NULL DEFAULT '{}';

-- O teto de antes era da chave `fabrica-api`: só vale onde a fila ainda a tem.
UPDATE "Demanda"
SET "tetosApiUsd" = jsonb_build_object('fabrica-api', "tetoApiUsd")
WHERE "tetoApiUsd" IS NOT NULL AND 'fabrica-api' = ANY("filaDeContas");

UPDATE "Ideia"
SET "tetosApiUsd" = jsonb_build_object('fabrica-api', "tetoApiUsd")
WHERE "tetoApiUsd" IS NOT NULL AND 'fabrica-api' = ANY("filaDeContas");

ALTER TABLE "Demanda" DROP COLUMN "tetoApiUsd";
ALTER TABLE "Ideia" DROP COLUMN "tetoApiUsd";
