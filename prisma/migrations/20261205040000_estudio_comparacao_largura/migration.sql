-- Largura do trecho comparado e da captura implementada (E20): as regiões da diferença são desenhadas na escala
-- certa mesmo quando a página implementada é mais larga que 1280 px. Só aditiva; linhas antigas ficam nulas.

-- AlterTable
ALTER TABLE "ComparacaoVisual" ADD COLUMN "larguraComparada" INTEGER,
ADD COLUMN "larguraImplementada" INTEGER;
