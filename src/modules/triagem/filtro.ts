// Filtro do texto que sai do Flow para a tarefa do painel (D102): troca e-mail, telefone, documento e o que parece
// segredo. Prefere esconder demais a deixar passar. Reduz o risco, não o elimina: por isso autor, contato e anexos
// nem entram no texto.

const INVISIVEIS = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g

const PALAVRA_DE_SEGREDO =
  'senhas?|password|passwd|pwd|tokens?|secrets?|segredos?|api[ _-]?key|chave (?:de |da )?(?:acesso|api|pix)|authorization|pin|c[oó]digo de (?:acesso|verifica[cç][aã]o|seguran[cç]a)'

/** Até seis palavras entre o nome e o valor: `senha do sistema é x`, `telefone dela é x`. */
const MEIO = '(?:\\s+[\\p{L}\\d]{1,20}){0,6}?'

const REGRAS: readonly [RegExp, string][] = [
  // Segredos com forma conhecida.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    '[segredo]',
  ],
  [/\beyJ[\w-]{8,}(?:\.[\w-]*){1,2}/g, '[segredo]'],
  [
    /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[a-z]|pcp|whsec|npm|hf)[_-][\w-]{8,}/g,
    '[segredo]',
  ],
  [/\bA(?:KIA|SIA)[A-Z0-9]{12,}\b/g, '[segredo]'],
  [/\bAIza[\w-]{20,}/g, '[segredo]'],
  [/\bBearer\s+\S+/gi, '[segredo]'],
  // Endereço com usuário e senha, e tudo depois de `?` ou `#` (é onde vão tokens e dados da pessoa).
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@]{1,300}@/gi, '$1[segredo]@'],
  [/\b(https?:\/\/[^\s?#]+)[?#]\S+/gi, '$1'],
  // `senha: x`, `token = x`, `a senha é x`, `a senha do sistema é x`.
  [
    new RegExp(
      `(?<![\\p{L}\\d_])(${PALAVRA_DE_SEGREDO})(${MEIO}\\s*(?:[:=]|\\sé\\s|\\seh\\s)\\s*)\\S+`,
      'giu',
    ),
    '$1$2[segredo]',
  ],
  // `senha abc123`: sem separador, só quando a palavra seguinte tem número.
  [
    new RegExp(`(?<![\\p{L}\\d_])(${PALAVRA_DE_SEGREDO})(\\s+)(?=\\S*\\d)\\S{4,}`, 'giu'),
    '$1$2[segredo]',
  ],
  [/[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,190}\.[\p{L}\d-]{2,}/gu, '[e-mail]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[segredo]'],
  // Telefone internacional, antes dos documentos: os dígitos dele também cabem num CPF.
  [/\+\d[\d\s().-]{7,}\d/g, '[telefone]'],
  // Documentos: com o nome antes, CNPJ (também com letras), CPF, RG e sequências do tamanho de cartão.
  [
    /(?<![\p{L}\d])(cpf|cnpj|rg|cnh|passaporte|pis|nis|sus|t[ií]tulo de eleitor)([^\p{L}\d\n]{0,5}(?:n[ºo°.]*\s*|[ée]\s+)?)(?=[A-Z\d.\-/ ]*\d)[A-Z\d][A-Z\d.\-/]{4,}/giu,
    '$1$2[documento]',
  ],
  [/\b[A-Z\d]{2}\.?[A-Z\d]{3}\.?[A-Z\d]{3}\/[A-Z\d]{4}-?\d{2}\b/g, '[documento]'],
  [/(?<!\d)\d(?:[ .-]?\d){12,18}(?!\d)/g, '[documento]'],
  [/(?<!\d)\d{3}[. ]?\d{3}[. ]?\d{3}[-. ]?\d{2}(?!\d)/g, '[documento]'],
  [/(?<!\d)\d{1,2}\.\d{3}\.\d{3}-[\dXx](?![\p{L}\d])/gu, '[documento]'],
  // Telefone de oito dígitos separado por espaço ou sem separador: só com o nome antes, para não esconder outro número.
  [
    new RegExp(
      `(?<![\\p{L}\\d_])((?:telefones?|tel|fones?|celular(?:es)?|cel|whats(?:app)?|zap|contato)\\.?${MEIO}[^\\p{L}\\d\\n]{0,5})\\d{4}[ .-]?\\d{4}(?!\\d)`,
      'giu',
    ),
    '$1[telefone]',
  ],
  // Telefones: com DDD e sem DDD (este só com separador ou com o 9 na frente).
  [/(?<!\d)(?:55[\s.-]?)?\(?0?\d{2}\)?[\s.-]*9?[\s.-]?\d{4}[\s.-]?\d{4}(?!\d)/g, '[telefone]'],
  [/(?<!\d)9[\s.-]?\d{4}[\s.-]?\d{4}(?!\d)/g, '[telefone]'],
  [/(?<![\d/])\d{4}-\d{4}(?![\d/])/g, '[telefone]'],
  // Sobra comprida que mistura letra e número: cara de chave.
  [/(?<![\w+/=])(?=[\w+=]*\d)(?=[\w+=]*[A-Za-z])[\w+=]{20,}(?![\w+=])/g, '[segredo]'],
  [/(?<![\w+/=])(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-z])(?=[\w+/=-]*[A-Z])[\w+/=-]{24,}/g, '[segredo]'],
]

const SITE = /[\p{L}\d]\.\p{L}{2,}|localhost/iu
const CAMINHO_SECRETO =
  /reset|redefin|recuper|convi[td]|invit|token|senha|passw|magic|verif|confirma|ativa[cçr]|activat|sign-?in|auth(?!or)/i

/** Link de trocar senha, de convite ou com token: o que vem depois desse trecho do endereço é a própria chave. */
function esconderLinkSecreto(palavra: string): string {
  if (!palavra.includes('/')) return palavra
  const partes = palavra.split('/')
  const site = partes.findIndex((p) => SITE.test(p))
  if (site < 0) return palavra
  const i = partes.findIndex((p, n) => n > site && CAMINHO_SECRETO.test(p.split(/[?#]/)[0]!))
  if (i < 0) return palavra
  const trecho = partes[i]!.split(/[?#]/)[0]!
  if (partes.slice(i + 1).some(Boolean)) {
    return [...partes.slice(0, i), trecho, '[segredo]'].join('/')
  }
  return /\d/.test(trecho) ? [...partes.slice(0, i), '[segredo]'].join('/') : palavra
}

const LIMITE_DA_ENTRADA = 10_000

/** O que passa do limite nem é lido: a tarefa leva no máximo um resumo, e texto enorme prenderia o worker. */
function limitar(texto: string): string {
  if (texto.length <= LIMITE_DA_ENTRADA) return texto
  // Sai também a última palavra, que pode ser um pedaço irreconhecível de segredo.
  return texto.slice(0, LIMITE_DA_ENTRADA).replace(/(?<!\S)\S*$/, '')
}

export function filtrarDadosPessoais(texto: string): string {
  let t = limitar(texto).normalize('NFKC').replace(INVISIVEIS, '')
  t = t.replace(/\S+/g, esconderLinkSecreto)
  for (const [regra, troca] of REGRAS) t = t.replace(regra, troca)
  return t
}
