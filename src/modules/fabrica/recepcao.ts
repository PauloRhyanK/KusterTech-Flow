import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { log } from '@/lib/log'
import {
  aplicarConsertosDoRetrato,
  consertosParaAFabrica,
  type ConsertoParaAFabrica,
} from '@/modules/fila-de-publicacao/consertos'
import { resumirErroParaLog } from '@/modules/github/model'
import { retratoSchema } from './contrato'
import { gravarIntervalosDoRetrato } from './escritorio/intervalos'
import {
  decidirGravacaoDoRetrato,
  extrairTokenDaFabrica,
  hashDoTokenDaFabrica,
  LIMITE_DO_CORPO_DO_RETRATO,
} from './model'

// `consertos` são os pedidos de conserto de publicação ainda abertos; o kit antigo ignora o corpo.
export type RespostaDaRecepcao =
  { erro: string } | { resultado: 'gravado' | 'descartado'; consertos: ConsertoParaAFabrica[] }

export interface EntradaDaRecepcao {
  authorization: string | null
  contentType: string | null
  contentLength: string | null
  corpo: () => Promise<string>
}

export interface SaidaDaRecepcao {
  status: 200 | 400 | 401 | 413 | 415 | 500
  corpo: RespostaDaRecepcao
}

const CORPO_INVALIDO: SaidaDaRecepcao = { status: 400, corpo: { erro: 'Corpo inválido.' } }

export async function autenticarFonte(
  authorization: string | null,
): Promise<{ id: string } | null> {
  const token = extrairTokenDaFabrica(authorization)
  if (token === null) return null
  const fonte = await db.fonteDaFabrica.findUnique({
    where: { tokenHash: hashDoTokenDaFabrica(token) },
    select: { id: true, revogadaEm: true },
  })
  return fonte && fonte.revogadaEm === null ? { id: fonte.id } : null
}

// Cria ou atualiza só se o guardado não for mais novo, num único comando: o `ON CONFLICT ... WHERE`
// reavalia a condição sobre a linha já travada, então envios simultâneos nunca trocam o mais novo
// por um mais antigo (o `updateMany` do Prisma lê os ids antes e perdia essa garantia).
async function gravarSeForMaisNovo(
  fonteId: string,
  geradoEm: Date,
  conteudo: Prisma.InputJsonValue,
  agora: Date,
): Promise<'gravado' | 'descartado'> {
  // As colunas são TIMESTAMP(3) sem fuso, guardadas em UTC como o Prisma faz.
  const json = JSON.stringify(conteudo)
  const linhas = await db.$executeRaw`
    INSERT INTO "RetratoDaFabrica" ("fonteId", "geradoEm", "recebidoEm", "conteudo")
    VALUES (
      ${fonteId},
      (${geradoEm.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
      (${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
      ${json}::jsonb
    )
    ON CONFLICT ("fonteId") DO UPDATE
      SET "geradoEm" = EXCLUDED."geradoEm",
          "recebidoEm" = EXCLUDED."recebidoEm",
          "conteudo" = EXCLUDED."conteudo"
      WHERE "RetratoDaFabrica"."geradoEm" <= EXCLUDED."geradoEm"
  `
  return linhas > 0 ? 'gravado' : 'descartado'
}

// Sem sessão: o token da fonte é a autorização. Nenhuma escrita antes de autenticar e validar o corpo.
export async function receberRetratoDaFabrica(
  e: EntradaDaRecepcao,
  agora: Date,
): Promise<SaidaDaRecepcao> {
  try {
    const fonte = await autenticarFonte(e.authorization)
    if (fonte === null) return { status: 401, corpo: { erro: 'Token inválido.' } }

    if (!(e.contentType ?? '').toLowerCase().includes('application/json')) {
      return { status: 415, corpo: { erro: 'Envie o corpo como application/json.' } }
    }

    const corpoGrande: SaidaDaRecepcao = { status: 413, corpo: { erro: 'Corpo maior que 256 KB.' } }
    if (e.contentLength !== null && Number(e.contentLength) > LIMITE_DO_CORPO_DO_RETRATO) {
      return corpoGrande
    }
    const texto = await e.corpo()
    if (Buffer.byteLength(texto, 'utf8') > LIMITE_DO_CORPO_DO_RETRATO) return corpoGrande

    let json: unknown
    try {
      json = JSON.parse(texto)
    } catch {
      return CORPO_INVALIDO
    }
    const lido = retratoSchema.safeParse(json)
    if (!lido.success) return CORPO_INVALIDO

    const geradoEm = new Date(lido.data.geradoEm)
    const guardado = await db.retratoDaFabrica.findUnique({
      where: { fonteId: fonte.id },
      select: { geradoEm: true },
    })
    const decisao = decidirGravacaoDoRetrato(guardado?.geradoEm ?? null, geradoEm, agora)
    if (decisao === 'futuro') return CORPO_INVALIDO

    await db.fonteDaFabrica.update({ where: { id: fonte.id }, data: { ultimoUsoEm: agora } })
    if (decisao === 'descartar') {
      return {
        status: 200,
        corpo: { resultado: 'descartado', consertos: await consertosParaAFabrica() },
      }
    }

    const resultado = await gravarSeForMaisNovo(fonte.id, geradoEm, lido.data, agora)
    // Um retrato atrasado nunca muda um conserto: só o gravado (o mais novo) conta.
    if (resultado === 'gravado' && lido.data.consertos) {
      await aplicarConsertosDoRetrato(lido.data.consertos, agora)
    }
    if (resultado === 'gravado' && lido.data.versao === 2) {
      // Os intervalos só alimentam a previsão do escritório: uma falha aqui não recusa o retrato.
      try {
        await gravarIntervalosDoRetrato(fonte.id, lido.data)
      } catch (erro) {
        log.error(
          { erro: resumirErroParaLog(erro) },
          'intervalos do retrato da Fábrica não gravados',
        )
      }
    }
    return { status: 200, corpo: { resultado, consertos: await consertosParaAFabrica() } }
  } catch (erro) {
    log.error({ erro: resumirErroParaLog(erro) }, 'recepção do retrato da Fábrica falhou')
    return { status: 500, corpo: { erro: 'Falha ao registrar o retrato.' } }
  }
}
