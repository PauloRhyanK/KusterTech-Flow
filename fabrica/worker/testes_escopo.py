import unittest

from escopo import PROTEGIDOS_FIXOS, fora_do_escopo, protegidos_da_config, versao_do_package, versionamento_da_config


class TestesDoEscopo(unittest.TestCase):
    def test_dentro_dos_globs_passa(self):
        self.assertEqual(fora_do_escopo(["src/a/b.ts"], ["src/a/**"], []), [])

    def test_fora_dos_globs_volta(self):
        self.assertEqual(fora_do_escopo(["src/a/b.ts", "src/c.ts"], ["src/a/**"], []), ["src/c.ts"])

    def test_teste_ao_lado_e_acompanhante(self):
        self.assertEqual(
            fora_do_escopo(["src/x.ts", "src/x.spec.ts", "src/y.test.tsx"], ["src/x.ts", "src/y.tsx"], []), []
        )

    def test_teste_de_outra_pasta_nao_e_acompanhante(self):
        self.assertEqual(fora_do_escopo(["outra/x.spec.ts"], ["src/x.ts"], []), ["outra/x.spec.ts"])

    def test_teste_python_ao_lado(self):
        self.assertEqual(fora_do_escopo(["w/testes_escopo.py"], ["w/escopo.py"], []), [])

    def test_lockfile_so_com_package_json(self):
        self.assertEqual(fora_do_escopo(["pnpm-lock.yaml"], ["package.json"], []), [])
        self.assertEqual(fora_do_escopo(["pnpm-lock.yaml"], ["src/**"], []), ["pnpm-lock.yaml"])

    def test_protegido_vence_o_glob(self):
        protegidos = list(PROTEGIDOS_FIXOS)
        self.assertEqual(fora_do_escopo([".fabrica/config.json"], ["**"], protegidos), [".fabrica/config.json"])
        self.assertEqual(fora_do_escopo([".env.local"], ["**"], protegidos), [".env.local"])
        self.assertEqual(fora_do_escopo(["apps/x/.env"], ["**"], protegidos), ["apps/x/.env"])

    def test_protegidos_da_config(self):
        self.assertEqual(protegidos_da_config('{"protegidos": ["infra/**"]}'), ["infra/**"])
        self.assertEqual(protegidos_da_config('{"protegidos": ["ok", 3]}'), ["ok"])
        self.assertEqual(protegidos_da_config("não é json"), [])
        self.assertEqual(protegidos_da_config("[]"), [])
        self.assertEqual(protegidos_da_config(None), [])

    def test_nunca_vence_o_glob(self):
        self.assertEqual(fora_do_escopo(["CHANGELOG.md"], ["**"], [], ["CHANGELOG.md"]), ["CHANGELOG.md"])

    def test_sem_arquivos_so_protegidos(self):
        self.assertEqual(fora_do_escopo(["qualquer.ts", ".claude/x"], [], list(PROTEGIDOS_FIXOS)), [".claude/x"])

    def test_caminho_com_acento_e_espaco(self):
        self.assertEqual(fora_do_escopo(["docs/ação nova.md"], ["docs/**"], []), [])

    def test_sem_repetir_e_na_ordem(self):
        self.assertEqual(fora_do_escopo(["b", "a", "b"], ["src/**"], []), ["b", "a"])


class TestesDaVersao(unittest.TestCase):
    def test_versionamento_da_config(self):
        texto = '{"versionamento": {"arquivos": ["CHANGELOG.md", "versoes/**", 3], "campoDoPackage": true}}'
        self.assertEqual(versionamento_da_config(texto), (["CHANGELOG.md", "versoes/**"], True))
        self.assertEqual(versionamento_da_config('{"versionamento": "x"}'), ([], False))
        self.assertEqual(versionamento_da_config(None), ([], False))

    def test_versao_do_package(self):
        self.assertEqual(versao_do_package('{"version": "1.8.0"}'), "1.8.0")
        self.assertIsNone(versao_do_package('{"name": "x"}'))
        self.assertIsNone(versao_do_package("quebrado"))
        self.assertIsNone(versao_do_package(None))


if __name__ == "__main__":
    unittest.main()
