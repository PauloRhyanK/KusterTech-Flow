import { ErroDeModoConsulta, modoConsulta } from '@/lib/modo-consulta'

export type Papel = 'ADMIN' | 'APROVADOR' | 'TESTADOR' | 'LEITOR'

export type Acao =
  | 'usuarios.gerenciar'
  | 'configuracoes.gerenciar'
  | 'sistemas.gerenciar'
  | 'clientes.ler'
  | 'clientes.gerenciar'
  | 'projetos.ler'
  | 'projetos.gerenciar'
  | 'homologacao.disponibilizar'
  | 'homologacao.comentar'
  | 'homologacao.solicitar_correcao'
  | 'homologacao.aprovar'
  | 'homologacao.triar'
  | 'publicacao.autorizar'
  | 'infraestrutura.ler'
  | 'infraestrutura.gerenciar'
  | 'desenvolvimento.ler'
  | 'conhecimento.ler'
  | 'conhecimento.curar'
  | 'conhecimento.importar'

export interface PapelAtribuido {
  papel: Papel
  clienteId: string | null
}

export interface Sujeito {
  usuarioId: string
  papeis: readonly PapelAtribuido[]
}

export interface Escopo {
  clienteId?: string
}

export const TODAS_AS_ACOES: readonly Acao[] = [
  'usuarios.gerenciar',
  'configuracoes.gerenciar',
  'sistemas.gerenciar',
  'clientes.ler',
  'clientes.gerenciar',
  'projetos.ler',
  'projetos.gerenciar',
  'homologacao.disponibilizar',
  'homologacao.comentar',
  'homologacao.solicitar_correcao',
  'homologacao.aprovar',
  'homologacao.triar',
  'publicacao.autorizar',
  'infraestrutura.ler',
  'infraestrutura.gerenciar',
  'desenvolvimento.ler',
  'conhecimento.ler',
  'conhecimento.curar',
  'conhecimento.importar',
]

export const ACOES_COM_CLIENTE_OBRIGATORIO: readonly Acao[] = [
  'homologacao.disponibilizar',
  'homologacao.comentar',
  'homologacao.solicitar_correcao',
  'homologacao.aprovar',
]

export const PERMISSOES: Record<Papel, readonly Acao[]> = {
  ADMIN: TODAS_AS_ACOES,
  APROVADOR: [
    'clientes.ler',
    'projetos.ler',
    'homologacao.comentar',
    'homologacao.solicitar_correcao',
    'homologacao.aprovar',
    'conhecimento.ler',
  ],
  TESTADOR: [
    'clientes.ler',
    'projetos.ler',
    'homologacao.comentar',
    'homologacao.solicitar_correcao',
    'conhecimento.ler',
  ],
  // só leitura: o QA da Fábrica abre as telas sem poder mudar nada
  LEITOR: ['clientes.ler', 'projetos.ler', 'infraestrutura.ler', 'desenvolvimento.ler'],
}

export function autorizar(sujeito: Sujeito, acao: Acao, escopo?: Escopo): boolean {
  const exigeCliente = ACOES_COM_CLIENTE_OBRIGATORIO.includes(acao)
  const clienteAlvo = escopo?.clienteId

  return sujeito.papeis.some((atribuicao) => {
    if (!PERMISSOES[atribuicao.papel].includes(acao)) {
      return false
    }

    if (atribuicao.papel === 'ADMIN') {
      return true
    }

    if (exigeCliente && !clienteAlvo) {
      return false
    }

    if (clienteAlvo !== undefined) {
      return atribuicao.clienteId === null || atribuicao.clienteId === clienteAlvo
    }

    return true
  })
}

export class ErroDeAutorizacao extends Error {
  readonly acao: Acao
  readonly escopo?: Escopo

  constructor(acao: Acao, escopo?: Escopo) {
    super(
      escopo?.clienteId
        ? `Acesso negado para a ação "${acao}" no cliente "${escopo.clienteId}".`
        : `Acesso negado para a ação "${acao}".`,
    )
    this.name = 'ErroDeAutorizacao'
    this.acao = acao
    this.escopo = escopo
  }
}

/** O que ainda pode gravar no modo consulta (D101); as ações `.ler` nunca gravam. */
const ESCRITAS_EM_CONSULTA: ReadonlySet<Acao> = new Set(['sistemas.gerenciar'])

/** Permissão para gravar (ou para uma ação `.ler`): no modo consulta, recusa o que não está liberado. */
export function exigirPermissao(sujeito: Sujeito, acao: Acao, escopo?: Escopo): void {
  exigirPermissaoParaVer(sujeito, acao, escopo)
  if (!acao.endsWith('.ler') && !ESCRITAS_EM_CONSULTA.has(acao) && modoConsulta()) {
    throw new ErroDeModoConsulta()
  }
}

/** Para leituras que só quem gerencia pode ver: confere o papel e continua valendo no modo consulta. */
export function exigirPermissaoParaVer(sujeito: Sujeito, acao: Acao, escopo?: Escopo): void {
  if (!autorizar(sujeito, acao, escopo)) {
    throw new ErroDeAutorizacao(acao, escopo)
  }
}
