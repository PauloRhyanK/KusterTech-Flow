"""Contrato da config `qa` (teste no navegador em ambiente temporário) em `.fabrica/config.json`."""

import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import verificacao  # noqa: E402

MINIMA = {"imagem": "node:22-bookworm", "subir": "pnpm start -p 3000", "porta": 3000}


def completa(**extra):
    return {
        "imagem": "node:22-bookworm",
        "preparo": "pnpm install --frozen-lockfile && pnpm build",
        "subir": "pnpm start -p 3000",
        "porta": 3000,
        "servicos": [
            {"nome": "postgres", "imagem": "postgres:16-alpine", "env": {"POSTGRES_PASSWORD": "teste"}, "porta": 5432}
        ],
        "semente": "pnpm db:migrate",
        "usuario": {"email": "qa@flow.test", "senha": "senha-falsa-123"},
        "env": {"DATABASE_URL": "postgresql://postgres:teste@postgres:5432/qa", "AUTH_SECRET": "falso"},
        **extra,
    }


class TestesValidarQa(unittest.TestCase):
    def invalida(self, qa, campo):
        with self.assertRaises(verificacao.ConfigDeQaInvalida) as erro:
            verificacao.validar_qa(qa)
        self.assertEqual(str(erro.exception), campo)

    def test_minima_ganha_os_padroes(self):
        qa = verificacao.validar_qa(dict(MINIMA))
        self.assertEqual(qa["preparo"], "")
        self.assertEqual(qa["semente"], "")
        self.assertEqual(qa["servicos"], [])
        self.assertEqual(qa["env"], {})
        self.assertIsNone(qa["usuario"])
        self.assertEqual(qa["memoria"], "3g")
        self.assertEqual(qa["cpus"], "2")
        self.assertEqual(qa["shell"], "bash")
        self.assertEqual(
            qa["login"], {"rota": "/entrar", "campoEmail": "E-mail", "campoSenha": "Senha", "botao": "Entrar"}
        )

    def test_completa_passa_e_aceita_variavel_falsa_com_nome_de_segredo(self):
        qa = verificacao.validar_qa(completa())
        self.assertEqual(qa["porta"], 3000)
        self.assertEqual(qa["servicos"][0]["porta"], 5432)
        self.assertEqual(qa["usuario"], {"email": "qa@flow.test", "senha": "senha-falsa-123"})
        self.assertEqual(qa["env"]["AUTH_SECRET"], "falso")

    def test_login_proprio_do_projeto(self):
        login = {"rota": "/login", "campoEmail": "Email", "campoSenha": "Password", "botao": "Sign in"}
        self.assertEqual(verificacao.validar_qa(completa(login=login))["login"], login)
        self.invalida(completa(login={"rota": "login"}), "login.rota")
        self.invalida(completa(login={"rota": "/"}), "login.rota")
        self.invalida(completa(login={"rota": "/x", "outro": "y"}), "login")

    def test_obrigatorios(self):
        self.invalida("nada", "qa")
        for campo in ("imagem", "subir", "porta"):
            qa = dict(MINIMA)
            del qa[campo]
            self.invalida(qa, campo)
        self.invalida({**MINIMA, "subir": "  "}, "subir")

    def test_campo_desconhecido_e_tipos_errados(self):
        self.invalida({**MINIMA, "rede": "host"}, "rede")
        self.invalida({**MINIMA, "porta": 0}, "porta")
        self.invalida({**MINIMA, "porta": 70000}, "porta")
        self.invalida({**MINIMA, "porta": True}, "porta")
        self.invalida({**MINIMA, "imagem": "Maiúscula"}, "imagem")
        self.invalida({**MINIMA, "semente": 3}, "semente")
        self.invalida({**MINIMA, "preparo": "a\0b"}, "preparo")
        self.invalida({**MINIMA, "memoria": "muita"}, "memoria")
        self.invalida({**MINIMA, "shell": "zsh"}, "shell")

    def test_env_nunca_leva_credencial_da_fabrica(self):
        for chave in ("GH_TOKEN", "GITHUB_TOKEN", "ANTHROPIC_API_KEY", "WARREN_X"):
            self.invalida({**MINIMA, "env": {chave: "x"}}, "env.%s" % chave)
        self.invalida({**MINIMA, "env": {"minuscula": "x"}}, "env.minuscula")

    def test_servicos(self):
        self.invalida(completa(servicos=[{"nome": "pg", "imagem": "postgres:16", "porta": "5432"}]), "servicos[0].porta")
        self.invalida(completa(servicos=[{"nome": "app", "imagem": "postgres:16"}]), "servicos[0].nome")
        dois = [{"nome": "pg", "imagem": "postgres:16"}, {"nome": "pg", "imagem": "redis:7"}]
        self.invalida(completa(servicos=dois), "servicos[1].nome")
        self.assertIsNone(verificacao.validar_qa(completa(servicos=[{"nome": "pg", "imagem": "postgres:16"}]))["servicos"][0]["porta"])

    def test_usuario_so_com_email_de_dominio_de_teste(self):
        for email in ("qa@flow.test", "a@b.invalid", "x@example.com", "y@app.localhost", "z@algo.example"):
            self.assertEqual(verificacao.validar_qa(completa(usuario={"email": email, "senha": "s"}))["usuario"]["email"], email)
        for email in ("paulo@gmail.com", "qa@kustertech.com.br", "sem-arroba", "a@test"):
            self.invalida(completa(usuario={"email": email, "senha": "s"}), "usuario.email")
        self.invalida(completa(usuario={"email": "qa@flow.test", "senha": ""}), "usuario.senha")
        self.invalida(completa(usuario={"email": "qa@flow.test"}), "usuario.senha")
        self.invalida(completa(usuario={"email": "qa@flow.test", "senha": "s", "papel": "admin"}), "usuario")


if __name__ == "__main__":
    unittest.main()
