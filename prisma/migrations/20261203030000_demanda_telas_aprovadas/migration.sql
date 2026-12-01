-- E10: as telas aprovadas no Estúdio que a demanda leva (ids de VersaoDaTela). Só aditiva.
ALTER TABLE "Demanda" ADD COLUMN "telasAprovadas" TEXT[] DEFAULT ARRAY[]::TEXT[];
