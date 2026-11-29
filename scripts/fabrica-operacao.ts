// Operação da Fábrica 2.0 pela linha de comando (enquanto não há tela): workers e planos aprovados.
//   worker-criar <nome> --email <admin>        mostra o token uma única vez (guarde num arquivo 0600)
//   worker-revogar <nome> --email <admin>
//   plano <arquivo.json> --email <admin>       { demandaId, conteudo, etapas[] } já aprovado pelo dono
//   conhecimento-importar <arquivo.json> --email <admin>   lista de itens do catálogo (cria ou atualiza)
//   conhecimento-listar <projeto|todos> --email <admin>     id, camada, situação, versão e título
//   conhecimento-confirmar <id> --email <admin>             proposta vira conhecimento confirmado
//   conhecimento-desatualizar <id> --email <admin>
//   qa-usuario-criar <email-do-qa> --email <admin>        usuário só de leitura do teste no navegador;
//                                                         mostra a senha uma única vez (arquivo 0600 do worker)
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const USO =
  'Uso: fabrica-operacao worker-criar <nome> | worker-revogar <nome> | plano <arquivo.json> | ' +
  'conhecimento-importar <arquivo.json> | conhecimento-listar <projeto|todos> | ' +
  'conhecimento-confirmar <id> | conhecimento-desatualizar <id> | qa-usuario-criar <email> --email <admin>'

async function principal(): Promise<void> {
  if (!process.env.DATABASE_URL && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile()
    } catch {
      // dentro do contêiner o ambiente já vem pronto
    }
  }
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' } },
  })
  const [comando, argumento] = positionals
  if (!comando || !argumento || !values.email?.trim()) {
    console.error(USO)
    process.exitCode = 1
    return
  }

  const { db } = await import('@/lib/db')
  try {
    const { normalizarEmail } = await import('@/modules/usuarios/service')
    const usuario = await db.usuario.findUnique({
      where: { email: normalizarEmail(values.email) },
      select: { id: true, papeis: { select: { papel: true, clienteId: true } } },
    })
    if (!usuario?.papeis.some((p) => p.papel === 'ADMIN' && p.clienteId === null)) {
      console.error('O e-mail informado não é de um administrador.')
      process.exitCode = 1
      return
    }
    const sujeito = { usuarioId: usuario.id, papeis: usuario.papeis }
    const servico = await import('@/modules/fabrica-operacao/service')

    if (comando === 'worker-criar') {
      const { token } = await servico.criarWorker(sujeito, argumento)
      // só o token vai para a saída padrão, para poder redirecionar direto para o arquivo
      process.stdout.write(`${token}\n`)
      console.error(`Worker "${argumento}" criado. O token não será mostrado de novo.`)
    } else if (comando === 'worker-revogar') {
      const w = await db.workerDaFabrica.findUnique({
        where: { nome: argumento },
        select: { id: true },
      })
      if (!w) throw new Error(`Worker "${argumento}" não existe.`)
      await servico.revogarWorker(sujeito, w.id)
      console.error(`Worker "${argumento}" revogado.`)
    } else if (comando === 'plano') {
      const dados = JSON.parse(readFileSync(argumento, 'utf8'))
      const { revisaoId } = await servico.registrarPlanoAprovado(sujeito, dados)
      console.error(`Plano registrado: revisão ${revisaoId}.`)
    } else if (comando === 'qa-usuario-criar') {
      const { randomBytes } = await import('node:crypto')
      const { criarUsuario } = await import('@/modules/usuarios/service')
      const senha = randomBytes(24).toString('base64url')
      await criarUsuario({
        email: argumento,
        nome: 'QA da Fábrica',
        senha,
        papeis: [{ papel: 'LEITOR', clienteId: null }],
      })
      // só a senha vai para a saída padrão, para redirecionar direto para o arquivo do worker
      process.stdout.write(`${senha}\n`)
      console.error(
        `Usuário de QA "${argumento}" criado (só leitura). A senha não será mostrada de novo.`,
      )
    } else if (comando === 'conhecimento-importar') {
      const conhecimento = await import('@/modules/conhecimento/service')
      const itens = JSON.parse(readFileSync(argumento, 'utf8'))
      if (!Array.isArray(itens)) throw new Error('O arquivo precisa ter uma lista de itens.')
      const r = await conhecimento.importarConhecimento(sujeito, itens)
      console.error(`Catálogo: ${r.criados} criados, ${r.atualizados} atualizados.`)
    } else if (comando === 'conhecimento-listar') {
      const itens = await db.itemDeConhecimento.findMany({
        where: argumento === 'todos' ? {} : { projeto: { nome: argumento } },
        orderBy: [{ camada: 'asc' }, { titulo: 'asc' }],
        select: { id: true, camada: true, situacao: true, versao: true, titulo: true },
      })
      for (const i of itens) {
        process.stdout.write(`${i.id}\t${i.camada}\t${i.situacao}\t${i.versao}\t${i.titulo}\n`)
      }
    } else if (comando === 'conhecimento-confirmar' || comando === 'conhecimento-desatualizar') {
      const conhecimento = await import('@/modules/conhecimento/service')
      const situacao = comando === 'conhecimento-confirmar' ? 'confirmado' : 'desatualizado'
      await conhecimento.marcarConhecimento(sujeito, argumento, situacao)
      console.error(`Item ${argumento}: ${situacao}.`)
    } else {
      console.error(USO)
      process.exitCode = 1
    }
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : 'Falha na operação.')
    process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}

await principal()
