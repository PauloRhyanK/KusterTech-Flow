import { NextResponse } from 'next/server'
import { respostaDeApiNaoEncontrada } from '@/lib/api-nao-encontrada'
import { autorizar, ErroDeAutorizacao } from '@/lib/auth/autorizar'
import { obterSessao } from '@/lib/auth/sessao'
import { ErroDeDominio } from '@/lib/erros'
import { mesmaOrigem } from '@/lib/mesma-origem'
import { recusaDeRotaEmConsulta } from '@/lib/modo-consulta-rota'
import { moduloAtivo } from '@/lib/modulos'
import {
  lerArquivosSoltos,
  lerZip,
  LIMITES_DO_PACOTE,
  type LeituraDoPacote,
} from '@/modules/estudio/pacote'
import { anexarPacote, ideiaAceitaPacoteDe } from '@/modules/estudio/pacote-service'

export const dynamic = 'force-dynamic'

const SEM_CACHE = { 'Cache-Control': 'no-store' }
const resposta = (status: number, corpo: object) =>
  NextResponse.json(corpo, { status, headers: SEM_CACHE })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** O que os navegadores mandam para um .zip (alguns mandam `application/octet-stream` ou nada). */
const MIMES_DO_ZIP = [
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
  '',
]
/** Folga do corpo multipart sobre o total do pacote (cabeçalhos das partes). */
const FOLGA_DO_CORPO = 1024 * 1024
const STATUS_DA_RECUSA = {
  arquivos_demais: 413,
  grande_demais: 413,
  zip_invalido: 422,
  vazio: 422,
} as const

/**
 * Pacote de especificação de uma ideia do Estúdio: `multipart/form-data` com um `.zip` ou vários arquivos (campo
 * `arquivos`; o nome do arquivo pode levar a pasta). Mesma origem obrigatória (a sessão é por cookie).
 */
export async function POST(
  request: Request,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  const recusa = recusaDeRotaEmConsulta()
  if (recusa) return recusa
  if (!moduloAtivo('estudio')) return respostaDeApiNaoEncontrada()
  const sessao = await obterSessao()
  if (!sessao) return resposta(401, { erro: 'Sessão necessária.' })
  if (!mesmaOrigem(request.headers)) return resposta(403, { erro: 'Origem recusada.' })
  // a permissão e o acesso à ideia antes de ler o corpo: ninguém sem eles faz o servidor descompactar nada (I3)
  if (!autorizar(sessao.sujeito, 'configuracoes.gerenciar')) {
    return resposta(403, { erro: 'Sem permissão.' })
  }
  const { id } = await contexto.params
  if (!UUID.test(id) || !(await ideiaAceitaPacoteDe(sessao.sujeito, id))) {
    return resposta(404, { erro: 'Ideia não encontrada.' })
  }
  const tipo = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (tipo !== 'multipart/form-data') return resposta(415, { erro: 'Envie um zip ou arquivos.' })
  // sem o tamanho (envio em pedaços), o teto do corpo não vale: recusa antes de ler
  const tamanho = request.headers.get('content-length')
  if (tamanho === null || !/^\d+$/.test(tamanho)) {
    return resposta(411, { erro: 'Envie o tamanho do arquivo.' })
  }
  const declarado = Number(tamanho)
  if (declarado > LIMITES_DO_PACOTE.bytesTotais + FOLGA_DO_CORPO) {
    return resposta(413, { motivo: 'grande_demais' })
  }
  let arquivos: File[]
  try {
    const form = await request.formData()
    arquivos = [...form.getAll('arquivos'), ...form.getAll('arquivo')].filter(
      (v): v is File => typeof v !== 'string',
    )
  } catch {
    return resposta(400, { erro: 'Envio inválido.' })
  }
  if (arquivos.length === 0) return resposta(422, { motivo: 'vazio', naoEntraram: [] })
  if (arquivos.length > LIMITES_DO_PACOTE.arquivos) {
    return resposta(413, { motivo: 'arquivos_demais' })
  }

  const eZip = arquivos.length === 1 && arquivos[0]!.name.toLowerCase().endsWith('.zip')
  let titulo: string
  let leitura: LeituraDoPacote
  if (eZip) {
    const zip = arquivos[0]!
    if (!MIMES_DO_ZIP.includes(zip.type.toLowerCase())) {
      return resposta(415, { erro: 'Esse arquivo não parece um zip.' })
    }
    if (zip.size > LIMITES_DO_PACOTE.bytesTotais) return resposta(413, { motivo: 'grande_demais' })
    titulo = zip.name.replace(/\.zip$/i, '')
    leitura = lerZip(new Uint8Array(await zip.arrayBuffer()))
  } else {
    titulo = `${arquivos.length} ${arquivos.length === 1 ? 'arquivo' : 'arquivos'}`
    leitura = lerArquivosSoltos(
      await Promise.all(
        arquivos.map(async (a) => ({ nome: a.name, bytes: new Uint8Array(await a.arrayBuffer()) })),
      ),
    )
  }
  if (!leitura.ok) return resposta(STATUS_DA_RECUSA[leitura.motivo], { motivo: leitura.motivo })
  // tudo recusado: não cria nada e devolve o que não entrou
  if (leitura.arquivos.length === 0) {
    return resposta(422, { motivo: 'vazio', naoEntraram: leitura.naoEntraram })
  }
  try {
    const r = await anexarPacote(sessao.sujeito, id, { titulo, leitura, substitui: eZip })
    return resposta(201, r)
  } catch (erro) {
    if (erro instanceof ErroDeAutorizacao) return resposta(403, { erro: 'Sem permissão.' })
    if (erro instanceof ErroDeDominio) return resposta(400, { erro: erro.message })
    throw erro
  }
}
