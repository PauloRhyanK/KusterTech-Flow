import { describe, expect, test } from 'vitest'
import { filtrarDadosPessoais as f } from './filtro'

describe('filtrarDadosPessoais', () => {
  test.each([
    ['Meu e-mail é ana.lima+x@exemplo.com.br, me escreva', 'ana.lima'],
    ['fale com ana@exemplo.com', 'ana@'],
    ['a\u200bna@exemplo.com', 'exemplo.com'],
  ])('e-mail: %s', (texto, some) => {
    expect(f(texto)).toContain('[e-mail]')
    expect(f(texto)).not.toContain(some)
  })

  test.each([
    'me liga (11) 98765-4321',
    'me liga 11 98765 4321',
    'me liga 11987654321',
    'me liga +55 11 98765-4321',
    'me liga 55 11 3456-7890',
    'me liga 98765-4321',
    'me liga 987654321',
    'me liga 3456-7890',
    'me liga (011) 3456.7890',
    'me liga +351 912 345 678',
    'me liga ９８７６５-４３２１',
  ])('telefone: %s', (texto) => {
    expect(f(texto)).toMatch(/^me liga \[(telefone|documento)\]$/)
  })

  test.each([
    ['cliente 123.456.789-09 sumiu', '456'],
    ['cliente 12345678909 sumiu', '456'],
    ['empresa 12.345.678/0001-95', '0001'],
    ['empresa 12345678000195', '0001'],
    ['empresa 12.ABC.345/01DE-35', 'ABC'],
    ['RG 12.345.678-9', '345'],
    ['rg nº 1234567', '1234567'],
    ['CNH: 01234567890', '0123'],
    ['passaporte FZ123456', 'FZ123'],
    ['cartão 4111 1111 1111 1111', '4111'],
  ])('documento: %s', (texto, some) => {
    expect(f(texto)).toContain('[documento]')
    expect(f(texto)).not.toContain(some)
  })

  test.each([
    ['minha senha: abacaxi', 'abacaxi'],
    ['Senha = "Abc@12"', 'Abc'],
    ['a senha é abacaxi', 'abacaxi'],
    ['usei a senha abc123 e nada', 'abc123'],
    ['token=xyz', 'xyz'],
    ['chave de acesso: 99', '99'],
    ['Authorization: Bearer abc.def', 'def'],
    ['ghp_abcdefghijklmnop123456', 'ghp_'],
    ['sk-ant-abcdefgh12345678', 'abcdefgh'],
    ['AKIAIOSFODNN7EXAMPLE', 'AKIA'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF', 'eyJ'],
    ['a1b2c3d4e5f6a7b8c9d0e1f2', 'a1b2'],
    ['pix 0f8fad5b-d9cb-469f-a165-70867728950e', '0f8fad5b'],
    ['postgres://ana:segredissimo@banco/x', 'segredissimo'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----', 'MIIE'],
    ['abra https://app.exemplo.com/pedidos?cpf=1&token=abc', 'token'],
  ])('segredo: %s', (texto, some) => {
    expect(f(texto)).not.toContain(some)
  })

  test.each([
    ['minha senha do sistema é abacaxi', 'abacaxi'],
    ['a senha dela é abacaxi', 'abacaxi'],
    ['a senha dela eh abacaxi', 'abacaxi'],
    ['senha provisoria: abacaxi', 'abacaxi'],
    ['senha provisória do portal novo = abacaxi', 'abacaxi'],
    ['telefone 3456 7890', '7890'],
    ['o telefone dela é 3456 7890.', '7890'],
    ['Celular: 34567890', '7890'],
    ['abra https://app.exemplo.com/reset/Abacaxi', 'Abacaxi'],
    ['abra https://app.exemplo.com/redefinir-senha/abacaxi/ok', 'abacaxi'],
    ['entre em https://app.exemplo.com/convite/abacaxi', 'abacaxi'],
    ['entre em app.exemplo.com/invite/abacaxi', 'abacaxi'],
    ['use https://app.exemplo.com/v1/token/abacaxi?x=1', 'abacaxi'],
    ['use https://app.exemplo.com/token-ab12', 'ab12'],
    ['use http://localhost:3000/reset-password/abacaxi', 'abacaxi'],
  ])('segredo dito em frase ou em link: %s', (texto, some) => {
    expect(f(texto)).not.toContain(some)
    expect(f(texto)).toMatch(/\[(segredo|telefone)\]/)
  })

  test('nenhuma regra fica lenta com texto repetido de propósito', () => {
    for (const pedaco of [
      'senha ',
      'senha a ',
      'senha a b c d e f g ',
      'senha' + ' '.repeat(50),
      'telefone a ',
      'telefone ' + '1 '.repeat(20),
      'https://',
      'a.bc/reset',
      'a.bc/',
      '/',
      'reset',
    ]) {
      const inicio = performance.now()
      f(pedaco.repeat(Math.ceil(10_000 / pedaco.length)))
      expect(performance.now() - inicio, pedaco).toBeLessThan(500)
    }
  })

  test('texto enorme não prende o worker nem deixa um segredo cortado no fim', () => {
    const inicio = performance.now()
    expect(f('a'.repeat(500_000))).toBe('')
    expect(f('a.'.repeat(250_000))).toBe('')
    expect(f(`${'oi '.repeat(3331)}ghp_abcdefghijklmnop123456`)).not.toContain('ghp')
    expect(performance.now() - inicio).toBeLessThan(5_000)
  })

  test.each([
    'A tela de pedidos não abre desde 26/11/2026 às 16:38.',
    'A senha não funciona e o token expirou.',
    'O pedido 12345 de R$ 1.234.567,89 sumiu na versão 2.13.4.',
    'Erro 500 em https://app.exemplo.com/pedidos/42',
    'O relatorio-financeiro-2026 abriu vazio.',
    'Esqueci a senha. O link é outro.',
    'O telefone não aparece na lista de 2026.',
    'Abri https://app.exemplo.com/configuracoes/tokens e deu erro.',
    'Quero exportar 1500 linhas para Excel.',
  ])('texto comum passa igual: %s', (texto) => {
    expect(f(texto)).toBe(texto)
  })
})
