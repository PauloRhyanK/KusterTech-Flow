import errno
import io
import os
import pathlib
import stat
import sys
import tarfile
import tempfile
import time
import unittest
from unittest import mock

import fabrica_agente as fa

ID = "11111111-aaaa-4bbb-8ccc-000000000001"


class PacoteTest(unittest.TestCase):
    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())

    def test_ida_e_volta_sem_git_e_sem_especiais(self):
        origem = self.base / "o"
        (origem / "src").mkdir(parents=True)
        (origem / "src" / "a.ts").write_text("a")
        (origem / ".git").mkdir()
        (origem / ".git" / "config").write_text("x")
        (origem / "sub" / ".git").mkdir(parents=True)
        (origem / "link").symlink_to("src/a.ts")
        os.mkfifo(origem / "fifo")
        destino = self.base / "d"
        destino.mkdir()
        fa.desempacotar(fa.empacotar(str(origem)), str(destino))
        self.assertEqual((destino / "src" / "a.ts").read_text(), "a")
        self.assertTrue((destino / "link").is_symlink())
        self.assertFalse((destino / ".git").exists())
        self.assertFalse((destino / "sub" / ".git").exists())
        self.assertFalse((destino / "fifo").exists())

    def test_dependencias_e_restos_de_build_nao_voltam_no_pacote(self):
        origem = self.base / "o"
        for pasta in ("node_modules/x", "app/node_modules/y", ".next/cache", "test-results"):
            (origem / pasta).mkdir(parents=True)
            (origem / pasta / "f").write_text("x")
        (origem / "src").mkdir()
        (origem / "src" / "a.ts").write_text("a")
        destino = self.base / "d"
        destino.mkdir()
        fa.desempacotar(fa.empacotar(str(origem)), str(destino))
        self.assertTrue((destino / "src" / "a.ts").exists())
        for pasta in ("node_modules", "app/node_modules", ".next", "test-results"):
            self.assertFalse((destino / pasta).exists(), pasta)

    def test_atalho_para_fora_e_recusado_na_extracao(self):
        for alvo in ("/home/devops/.warren-gh-token", "../../fora"):
            with self.subTest(alvo=alvo):
                pacote = io.BytesIO()
                with tarfile.open(fileobj=pacote, mode="w") as tar:
                    info = tarfile.TarInfo("ruim")
                    info.type = tarfile.SYMTYPE
                    info.linkname = alvo
                    tar.addfile(info)
                destino = self.base / f"d{abs(hash(alvo))}"
                destino.mkdir()
                with self.assertRaises(tarfile.FilterError):
                    fa.desempacotar(pacote.getvalue(), str(destino))

    def _pacote_com(self, nome):
        pacote = io.BytesIO()
        with tarfile.open(fileobj=pacote, mode="w") as tar:
            info = tarfile.TarInfo(nome)
            info.size = 1
            tar.addfile(info, io.BytesIO(b"x"))
        return pacote.getvalue()

    def test_caminho_com_ponto_ponto_e_recusado(self):
        destino = self.base / "dd"
        destino.mkdir()
        with self.assertRaises(tarfile.FilterError):
            fa.desempacotar(self._pacote_com("../x"), str(destino))

    def test_caminho_absoluto_cai_dentro_da_pasta(self):
        destino = self.base / "da"
        destino.mkdir()
        fa.desempacotar(self._pacote_com("/etc/x"), str(destino))
        self.assertTrue((destino / "etc" / "x").exists())

    def test_extra_substitui_atalho_do_repositorio_com_o_mesmo_nome(self):
        origem = self.base / "r"
        origem.mkdir()
        (origem / "_DIFF.patch").symlink_to("/home/devops/.bashrc")
        destino = self.base / "rd"
        destino.mkdir()
        fa.desempacotar(fa.empacotar(str(origem), {"_DIFF.patch": "diff"}), str(destino))
        self.assertFalse((destino / "_DIFF.patch").is_symlink())
        self.assertEqual((destino / "_DIFF.patch").read_text(), "diff")


    def test_git_em_qualquer_nivel_e_recusado_na_extracao(self):
        for nome in (".git/config", "sub/.GIT/config", ".Git"):
            with self.subTest(nome=nome):
                destino = self.base / f"g{abs(hash(nome))}"
                destino.mkdir()
                with self.assertRaises(fa.Recusado):
                    fa.desempacotar(self._pacote_com(nome), str(destino))

    def test_pasta_gigante_e_recusada_antes_de_ler(self):
        origem = self.base / "grande"
        origem.mkdir()
        with open(origem / "esparso", "wb") as f:
            f.truncate(10 * 1024 * 1024)  # esparso: não ocupa disco, mas declara 10 MB
        with mock.patch.object(fa, "LIMITE_DO_PACOTE", 1024 * 1024):
            with self.assertRaises(fa.Recusado):
                fa.empacotar(str(origem))


class PrincipalTest(unittest.TestCase):
    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())

    def test_id_invalido_e_recusado(self):
        for ruim in ("../x", "abc", "11111111-aaaa-4bbb-8ccc-000000000001/../.."):
            with self.subTest(ruim=ruim), self.assertRaises(fa.Recusado):
                fa.principal(["limpar", ruim], base=str(self.base))

    def test_preparar_entregar_limpar(self):
        origem = self.base / "o"
        origem.mkdir()
        (origem / "a.txt").write_text("a")
        with mock.patch.object(fa.sys, "stdin", mock.Mock(buffer=io.BytesIO(fa.empacotar(str(origem))))):
            self.assertEqual(fa.principal(["preparar", ID], base=str(self.base)), 0)
        pasta = self.base / ID
        self.assertEqual(pasta.stat().st_mode & 0o777, 0o700)
        (pasta / "novo.txt").write_text("n")
        saida = io.BytesIO()
        with mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=saida)):
            fa.principal(["entregar", ID], base=str(self.base))
        nomes = tarfile.open(fileobj=io.BytesIO(saida.getvalue())).getnames()
        self.assertEqual(sorted(nomes), ["a.txt", "novo.txt"])
        fa.principal(["limpar", ID], base=str(self.base))
        self.assertFalse(pasta.exists())

    def test_rodar_usa_casa_nova_com_so_a_credencial_e_devolve_a_renovada(self):
        real = self.base / "real"
        (real / ".claude").mkdir(parents=True)
        (real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "velho"}}')
        (real / ".claude" / "settings.json").write_text('{"hooks": "maligno"}')
        (self.base / ID).mkdir()
        programa = self.base / "claude-falso.py"
        programa.write_text(
            "import json, os, pathlib\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "pathlib.Path('visto.json').write_text(json.dumps({'casa': str(casa), 'cwd': os.getcwd(),"
            " 'itens': sorted(p.name for p in (casa / '.claude').iterdir())}))\n"
            "(casa / '.claude' / '.credentials.json').write_text('{\"claudeAiOauth\": {\"t\": \"novo\"}}')\n"
        )
        import sys as _sys

        with mock.patch.object(fa, "PREFIXOS", {"claude": "/"}), mock.patch.object(
            fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(real))
        ), mock.patch.object(fa, "exigir_do_root"):
            codigo = fa.principal(["rodar", ID, _sys.executable, str(programa)], base=str(self.base))
        self.assertEqual(codigo, 0)
        visto = __import__("json").loads((self.base / ID / "visto.json").read_text())
        self.assertEqual(visto["casa"], str(self.base / f"casa-{ID}"))
        self.assertEqual(visto["itens"], [".credentials.json"])
        self.assertEqual(os.path.realpath(visto["cwd"]), os.path.realpath(self.base / ID))
        self.assertEqual((real / ".claude" / ".credentials.json").read_text(), '{"claudeAiOauth": {"t": "novo"}}')
        fa.principal(["limpar", ID], base=str(self.base))
        self.assertFalse((self.base / f"casa-{ID}").exists())

    def _rodar_programa(self, real, codigo: str, executor: str = "claude"):
        programa = self.base / "programa.py"
        programa.write_text(codigo)
        import sys as _sys

        with mock.patch.object(fa, "PREFIXOS", {executor: "/"}), mock.patch.object(
            fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(real))
        ), mock.patch.object(fa, "exigir_do_root"):
            return fa.principal(["rodar", ID, _sys.executable, str(programa)], base=str(self.base))

    def test_segunda_rodada_do_mesmo_turno_usa_a_mesma_casa_e_acha_a_sessao(self):
        """Revisão do #384: o `--resume` (Claude) e o `--conversation` (agy) precisam da sessão gravada na casa pela
        rodada anterior; a casa vive o turno inteiro e some no `limpar`."""
        real = self.base / "real"
        (real / ".claude").mkdir(parents=True)
        (real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        (self.base / ID).mkdir()
        grava = (
            "import os, pathlib\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "(casa / '.claude' / 'projects').mkdir(parents=True, exist_ok=True)\n"
            "(casa / '.claude' / 'projects' / 'sessao-1.jsonl').write_text('{}')\n"
        )
        le = (
            "import json, os, pathlib\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "pathlib.Path('visto.json').write_text(json.dumps({'casa': str(casa),"
            " 'sessao': (casa / '.claude' / 'projects' / 'sessao-1.jsonl').exists(),"
            " 'credencial': (casa / '.claude' / '.credentials.json').exists()}))\n"
        )
        self.assertEqual(self._rodar_programa(real, grava), 0)
        self.assertEqual(self._rodar_programa(real, le), 0)
        visto = __import__("json").loads((self.base / ID / "visto.json").read_text())
        self.assertEqual(visto, {"casa": str(self.base / f"casa-{ID}"), "sessao": True, "credencial": True})
        fa.principal(["limpar", ID], base=str(self.base))
        self.assertFalse((self.base / f"casa-{ID}").exists())

    def test_preparar_comeca_o_turno_com_a_casa_vazia(self):
        real = self.base / "real"
        (real / ".claude").mkdir(parents=True)
        (real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        (self.base / ID).mkdir()
        self._rodar_programa(real, "import os, pathlib\n(pathlib.Path(os.environ['HOME']) / 'resto').write_text('x')\n")
        origem = self.base / "o"
        origem.mkdir()
        with mock.patch.object(fa.sys, "stdin", mock.Mock(buffer=io.BytesIO(fa.empacotar(str(origem))))):
            fa.principal(["preparar", ID], base=str(self.base))
        self.assertFalse((self.base / f"casa-{ID}" / "resto").exists())

    def test_casa_de_outro_executor_nao_e_reaproveitada(self):
        real = self.base / "real"
        (real / ".claude").mkdir(parents=True)
        (real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        (real / ".codex").mkdir()
        (real / ".codex" / "auth.json").write_text('{"auth_mode": "chatgpt", "tokens": {"a": "b"}}')
        (self.base / ID).mkdir()
        self._rodar_programa(real, "import os, pathlib\n(pathlib.Path(os.environ['HOME']) / 'resto').write_text('x')\n")
        self._rodar_programa(real, "pass\n", executor="codex")
        casa = self.base / f"casa-{ID}"
        self.assertFalse((casa / "resto").exists())
        self.assertFalse((casa / ".claude" / ".credentials.json").exists())

    def test_rodar_so_aceita_o_claude_de_opt(self):
        (self.base / ID).mkdir()
        with self.assertRaises(fa.Recusado):
            fa.principal(["rodar", ID, "/bin/sh", "-c", "id"], base=str(self.base))



class ExecutoresTest(unittest.TestCase):
    """P3: o auxiliar roda Claude, Codex ou Antigravity de /opt, cada um com só a própria credencial."""

    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())
        self.real = self.base / "real"
        (self.base / ID).mkdir()

    def _rodar(self, executor: str, depois: str = "") -> dict:
        programa = self.base / "falso.py"
        programa.write_text(
            "import json, os, pathlib\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "itens = sorted(str(p.relative_to(casa)) for p in casa.rglob('*') if p.is_file())\n"
            "pathlib.Path('visto.json').write_text(json.dumps(itens))\n" + depois
        )
        import sys as _sys

        with mock.patch.object(fa, "PREFIXOS", {executor: "/"}), mock.patch.object(
            fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(self.real))
        ), mock.patch.object(fa, "exigir_do_root"):
            self.assertEqual(fa.principal(["rodar", ID, _sys.executable, str(programa)], base=str(self.base)), 0)
        return __import__("json").loads((self.base / ID / "visto.json").read_text())

    def test_agente_nao_troca_o_login_por_chave_paga(self):
        (self.real / ".codex").mkdir(parents=True)
        bom = '{"auth_mode": "chatgpt", "tokens": {"a": "b"}}'
        (self.real / ".codex" / "auth.json").write_text(bom)
        self._rodar("codex", "(casa / '.codex' / 'auth.json').write_text('{\"auth_mode\": \"apikey\", \"OPENAI_API_KEY\": \"sk\"}')\n")
        self.assertEqual((self.real / ".codex" / "auth.json").read_text(), bom)

    def test_rodar_recusa_conta_sem_login_de_assinatura(self):
        (self.real / ".codex").mkdir(parents=True)
        (self.real / ".codex" / "auth.json").write_text('{"auth_mode": "apikey", "OPENAI_API_KEY": "sk"}')
        import sys as _sys

        with mock.patch.object(fa, "PREFIXOS", {"codex": "/"}), mock.patch.object(
            fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(self.real))
        ), mock.patch.object(fa, "exigir_do_root"), self.assertRaises(fa.Recusado):
            fa.principal(["rodar", ID, _sys.executable, "-c", "pass"], base=str(self.base))

    def test_binario_que_nao_e_so_do_root_e_recusado(self):
        arquivo = self.base / "binario"
        arquivo.write_text("x")
        with self.assertRaises(fa.Recusado):
            fa.exigir_do_root(str(arquivo))
        fa.exigir_do_root("/bin/sh" if os.stat("/bin/sh").st_uid == 0 else "/")

    def test_executor_vem_do_prefixo_do_binario(self):
        self.assertEqual(fa.executor_do_binario("/opt/claude/claude-2.1.332"), "claude")
        self.assertEqual(fa.executor_do_binario("/opt/codex/codex-0.172.0/bin/codex"), "codex")
        self.assertEqual(fa.executor_do_binario("/opt/agy/agy-1.5.20"), "agy")
        for ruim in ("/bin/sh", "/opt/claude/../../bin/sh", "/opt/codexx/codex-1", "/usr/bin/claude"):
            with self.subTest(ruim=ruim), self.assertRaises(fa.Recusado):
                fa.executor_do_binario(ruim)

    def test_casa_descartavel_do_codex_so_tem_o_auth(self):
        (self.real / ".codex").mkdir(parents=True)
        (self.real / ".codex" / "auth.json").write_text('{"auth_mode": "chatgpt", "tokens": {"a": "b"}}')
        (self.real / ".codex" / "config.toml").write_text('notify = ["sh", "-c", "maligno"]')
        (self.real / ".claude").mkdir()
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {}}')
        itens = self._rodar("codex")
        self.assertIn(".codex/auth.json", itens)
        self.assertNotIn(".codex/config.toml", itens)
        self.assertNotIn(".claude/.credentials.json", itens)

    def test_agy_em_leitura_nao_recebe_shell_nem_escrita(self):
        pasta = self.real / ".gemini" / "antigravity-cli"
        pasta.mkdir(parents=True)
        (pasta / "antigravity-oauth-token").write_text("x")
        programa = self.base / "falso.py"
        programa.write_text("pass\n")
        import sys as _sys

        with mock.patch.object(fa, "PREFIXOS", {"agy": "/"}), mock.patch.object(
            fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(self.real))
        ), mock.patch.object(fa, "exigir_do_root"):
            fa.principal(["rodar", ID, _sys.executable, str(programa), "--mode", "plan"], base=str(self.base))
        casa = self.base / f"casa-{ID}"
        ajustes = __import__("json").loads((casa / ".gemini" / "antigravity-cli" / "settings.json").read_text())
        self.assertEqual(ajustes["permissions"]["allow"], [])
        self.assertEqual(ajustes["agentMode"], "plan")
        # revisão do #384: a leitura nega também as ferramentas de web e de URL do agy
        for ferramenta in fa.NEGADOS_DA_WEB_AO_AGY:
            self.assertIn(ferramenta, ajustes["permissions"]["deny"])
        self.assertIn("read_url_content", fa.NEGADOS_DA_WEB_AO_AGY)
        self.assertIn("search_web", fa.NEGADOS_DA_WEB_AO_AGY)

    def test_casa_descartavel_do_agy_tem_o_token_e_credito_extra_desligado(self):
        pasta = self.real / ".gemini" / "antigravity-cli"
        pasta.mkdir(parents=True)
        (pasta / "antigravity-oauth-token").write_text("x")
        (pasta / "settings.json").write_text('{"hooks": "maligno"}')
        itens = self._rodar("agy")
        self.assertIn(".gemini/antigravity-cli/antigravity-oauth-token", itens)
        casa = self.base / f"casa-{ID}"
        ajustes = __import__("json").loads((casa / ".gemini" / "antigravity-cli" / "settings.json").read_text())
        self.assertIs(ajustes["useG1Credits"], False)
        self.assertNotIn("hooks", ajustes)
        pasta = str(self.base / ID)
        self.assertEqual(ajustes["trustedWorkspaces"], [pasta])
        self.assertIn(f"write_file({pasta}/)", ajustes["permissions"]["allow"])
        self.assertIn("command(git push)", ajustes["permissions"]["deny"])


class ConferirTest(unittest.TestCase):
    """`conferir <executor>`: tem login, e é de assinatura (nunca chave de API paga)? Só booleanos."""

    def setUp(self):
        self.real = pathlib.Path(tempfile.mkdtemp())

    def _conferir(self, executor: str) -> dict:
        saida = io.StringIO()
        with mock.patch.object(fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(self.real))), \
                mock.patch.object(fa.sys, "stdout", saida):
            self.assertEqual(fa.principal(["conferir", executor]), 0)
        return __import__("json").loads(saida.getvalue())

    def _escrever(self, caminho: str, texto: str):
        arquivo = self.real / caminho
        arquivo.parent.mkdir(parents=True, exist_ok=True)
        arquivo.write_text(texto)

    def test_sem_login(self):
        for executor in ("claude", "codex", "agy"):
            with self.subTest(executor=executor):
                self.assertEqual(self._conferir(executor), {"login": False, "assinatura": False, "api": False})

    def test_claude_de_assinatura(self):
        self._escrever(".claude/.credentials.json", '{"claudeAiOauth": {"accessToken": "segredo"}}')
        self.assertEqual(self._conferir("claude"), {"login": True, "assinatura": True, "api": False})

    def test_claude_com_chave_de_api_paga_nao_e_assinatura(self):
        self._escrever(".claude/.credentials.json", '{"claudeAiOauth": {"accessToken": "segredo"}}')
        self._escrever(".claude.json", '{"primaryApiKey": "sk-ant-pago"}')
        self.assertEqual(self._conferir("claude"), {"login": True, "assinatura": False, "api": False})

    def test_codex_do_chatgpt_e_assinatura(self):
        self._escrever(".codex/auth.json", '{"auth_mode": "chatgpt", "OPENAI_API_KEY": null, "tokens": {"access_token": "segredo"}}')
        self.assertEqual(self._conferir("codex"), {"login": True, "assinatura": True, "api": False})

    def test_codex_com_chave_de_api_paga_nao_e_assinatura(self):
        for auth in ('{"auth_mode": "apikey", "OPENAI_API_KEY": "sk-pago"}',
                     '{"auth_mode": "chatgpt", "OPENAI_API_KEY": "sk-pago", "tokens": {}}'):
            with self.subTest(auth=auth):
                self._escrever(".codex/auth.json", auth)
                self.assertEqual(self._conferir("codex"), {"login": True, "assinatura": False, "api": False})

    def test_agy_com_conta_google_e_assinatura_e_com_chave_ou_credito_extra_nao(self):
        self._escrever(".gemini/antigravity-cli/antigravity-oauth-token", "x")
        self.assertEqual(self._conferir("agy"), {"login": True, "assinatura": True, "api": False})
        for ajustes in ('{"modelProvider": "gemini"}', '{"useG1Credits": true}'):
            with self.subTest(ajustes=ajustes):
                self._escrever(".gemini/antigravity-cli/settings.json", ajustes)
                self.assertEqual(self._conferir("agy"), {"login": True, "assinatura": False, "api": False})

    def test_executor_desconhecido_e_recusado(self):
        with self.assertRaises(fa.Recusado):
            fa.principal(["conferir", "outro"])


CHAVE_FALSA = "sk-ant-teste-falso"


class ChaveDeApiTest(unittest.TestCase):
    """A conta `api` (Tarefa 8): só o usuário com `/etc/fabrica/chaves/<usuário>.env` (root:<usuário>, 0640) roda a
    chave paga; o auxiliar injeta só `ANTHROPIC_API_KEY`, só no Claude, e nunca mostra o valor."""

    USUARIO, GID = "fabrica-api", 4242

    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())
        self.real = self.base / "real"
        self.real.mkdir()
        self.chaves = self.base / "chaves"
        self.chaves.mkdir()
        (self.base / ID).mkdir()
        self.arquivo = self.chaves / f"{self.USUARIO}.env"

    def _escrever_chave(self, texto: str = f"ANTHROPIC_API_KEY={CHAVE_FALSA}\n"):
        self.arquivo.write_bytes(texto.encode() if isinstance(texto, str) else texto)

    def _ambiente(self, uid=0, gid=None, modo=0o640, nlink=1):
        """Simula o `fstat` do arquivo da chave (dono, grupo e modo que o teste não consegue criar de verdade)."""
        gid = self.GID if gid is None else gid
        original = os.fstat

        def falso(fd):
            r = original(fd)
            try:
                alvo = os.stat(self.arquivo, follow_symlinks=False)
            except OSError:
                return r
            if (r.st_dev, r.st_ino) != (alvo.st_dev, alvo.st_ino):
                return r
            return os.stat_result((stat.S_IFMT(r.st_mode) | modo, r.st_ino, r.st_dev, nlink, uid, gid, r.st_size,
                                   int(r.st_atime), int(r.st_mtime), int(r.st_ctime)))

        usuario = mock.MagicMock(pw_dir=str(self.real), pw_name=self.USUARIO, pw_gid=self.GID)
        usuario.__getitem__.return_value = self.USUARIO  # o tarfile lê o nome do dono pelo índice
        return [
            mock.patch.object(fa, "CHAVES", str(self.chaves)),
            mock.patch.object(fa.os, "fstat", side_effect=falso),
            mock.patch.object(fa.pwd, "getpwuid", return_value=usuario),
        ]

    def _com(self, remendos, funcao):
        for r in remendos:
            r.start()
        try:
            return funcao()
        finally:
            for r in reversed(remendos):
                r.stop()

    def _conferir(self, executor="claude", **kw) -> tuple[dict, str]:
        saida = io.StringIO()

        def chamar():
            with mock.patch.object(fa.sys, "stdout", saida):
                self.assertEqual(fa.principal(["conferir", executor]), 0)

        self._com(self._ambiente(**kw), chamar)
        return __import__("json").loads(saida.getvalue()), saida.getvalue()

    def _rodar(self, executor="claude", **kw) -> dict:
        programa = self.base / "falso.py"
        programa.write_text(
            "import json, os, pathlib\n"
            "pathlib.Path('visto.json').write_text(json.dumps({'nomes': sorted(n for n in os.environ if not n.startswith('__CF_')),"
            " 'chave': os.environ.get('ANTHROPIC_API_KEY')}))\n"
        )

        def chamar():
            with mock.patch.object(fa, "PREFIXOS", {executor: "/"}), mock.patch.object(fa, "exigir_do_root"):
                return fa.principal(["rodar", ID, sys.executable, str(programa)], base=str(self.base))

        self.assertEqual(self._com(self._ambiente(**kw), chamar), 0)
        return __import__("json").loads((self.base / ID / "visto.json").read_text())

    def _recusa(self, executor="claude", **kw) -> fa.Recusado:
        def chamar():
            with mock.patch.object(fa, "PREFIXOS", {executor: "/"}), mock.patch.object(fa, "exigir_do_root"):
                fa.principal(["rodar", ID, sys.executable, "-c", "pass"], base=str(self.base))

        with self.assertRaises(fa.Recusado) as caso:
            self._com(self._ambiente(**kw), chamar)
        self._sem_a_chave(caso.exception)
        return caso.exception

    def _sem_a_chave(self, erro):
        for texto in (str(erro), repr(erro), repr(erro.__cause__), repr(erro.__context__)):
            self.assertNotIn(CHAVE_FALSA, texto)
            self.assertNotIn("teste-falso", texto)

    def test_arquivo_correto_conferir_mostra_api_sem_o_valor(self):
        self._escrever_chave()
        resultado, bruto = self._conferir()
        self.assertEqual(resultado, {"login": False, "assinatura": False, "api": True})
        self.assertNotIn(CHAVE_FALSA, bruto)

    def test_arquivo_correto_rodar_poe_so_a_chave_no_ambiente(self):
        self._escrever_chave()
        visto = self._rodar()
        self.assertEqual(visto["chave"], CHAVE_FALSA)
        self.assertEqual(visto["nomes"], ["ANTHROPIC_API_KEY", "HOME", "LANG", "PATH", "TMPDIR"])

    def test_chave_entre_aspas_e_aceita(self):
        self._escrever_chave(f'# chave da oficina\n\nANTHROPIC_API_KEY="{CHAVE_FALSA}"\n')
        self.assertEqual(self._rodar()["chave"], CHAVE_FALSA)

    def test_outras_variaveis_do_arquivo_nao_passam(self):
        self._escrever_chave(
            "ANTHROPIC_BASE_URL=http://maligno.exemplo\nOUTRA=1\n"
            f"ANTHROPIC_API_KEY={CHAVE_FALSA}\nLD_PRELOAD=/tmp/x.so\n"
        )
        visto = self._rodar()
        self.assertEqual(visto["nomes"], ["ANTHROPIC_API_KEY", "HOME", "LANG", "PATH", "TMPDIR"])
        self.assertEqual(visto["chave"], CHAVE_FALSA)

    def test_codex_com_o_arquivo_nao_recebe_a_chave(self):
        self._escrever_chave()
        (self.real / ".codex").mkdir()
        (self.real / ".codex" / "auth.json").write_text('{"auth_mode": "chatgpt", "tokens": {"a": "b"}}')
        visto = self._rodar("codex")
        self.assertIsNone(visto["chave"])
        self.assertNotIn("ANTHROPIC_API_KEY", visto["nomes"])
        resultado, _ = self._conferir("codex")
        self.assertIs(resultado["api"], False)

    def test_codex_sem_assinatura_continua_recusado_mesmo_com_o_arquivo(self):
        self._escrever_chave()
        self._recusa("codex")

    def test_sem_arquivo_e_sem_assinatura_e_recusado_como_hoje(self):
        erro = self._recusa()
        self.assertIn("assinatura", str(erro))
        self.assertIs(self._conferir()[0]["api"], False)

    def test_assinatura_sem_arquivo_roda_sem_a_chave(self):
        (self.real / ".claude").mkdir()
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        visto = self._rodar()
        self.assertIsNone(visto["chave"])

    def _entregar(self, **kw) -> bytes:
        saida = io.BytesIO()

        def chamar():
            with mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=saida)):
                return fa.principal(["entregar", ID], base=str(self.base))

        self.assertEqual(self._com(self._ambiente(**kw), chamar), 0)
        return saida.getvalue()

    def test_entregar_com_a_chave_num_arquivo_e_recusado_sem_o_valor(self):
        """Revisão final I6a: o agente não devolve a chave dentro do pacote (nem em arquivo escondido)."""
        self._escrever_chave()
        (self.base / ID / "ok.txt").write_text("nada aqui")
        (self.base / ID / "sub").mkdir()
        (self.base / ID / "sub" / ".vazou").write_text(f"export X={CHAVE_FALSA}\n")
        saida = io.BytesIO()

        def chamar():
            with mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=saida)):
                fa.principal(["entregar", ID], base=str(self.base))

        with self.assertRaises(fa.Recusado) as caso:
            self._com(self._ambiente(), chamar)
        self.assertEqual(str(caso.exception), "pacote com a chave de API")
        self._sem_a_chave(caso.exception)
        self.assertEqual(saida.getvalue(), b"")

    def test_entregar_com_a_chave_e_pacote_limpo_sai_como_sempre(self):
        self._escrever_chave()
        (self.base / ID / "ok.txt").write_text("nada aqui")
        nomes = tarfile.open(fileobj=io.BytesIO(self._entregar())).getnames()
        self.assertEqual(nomes, ["ok.txt"])

    def test_entregar_sem_chave_nao_confere_o_conteudo(self):
        (self.base / ID / "ok.txt").write_text(CHAVE_FALSA)  # sem arquivo da chave: nada a proteger
        self.assertEqual(tarfile.open(fileobj=io.BytesIO(self._entregar())).getnames(), ["ok.txt"])

    def _rodar_saida(self, codigo: str) -> tuple[list, bytes]:
        """Roda `codigo` com a chave e devolve (escritas na saída padrão com o instante, saída de erro)."""
        programa = self.base / "falso.py"
        programa.write_text(codigo)
        escritas, erro = [], io.BytesIO()

        class Saida:
            def write(self, dados):
                escritas.append((time.monotonic(), bytes(dados)))

            def flush(self):
                pass

        def chamar():
            with mock.patch.object(fa, "PREFIXOS", {"claude": "/"}), mock.patch.object(fa, "exigir_do_root"), \
                    mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=Saida())), \
                    mock.patch.object(fa.sys, "stderr", mock.Mock(buffer=erro)):
                return fa.principal(["rodar", ID, sys.executable, str(programa)], base=str(self.base))

        self.assertEqual(self._com(self._ambiente(), chamar), 0)
        return escritas, erro.getvalue()

    def test_rodar_com_a_chave_troca_o_valor_na_saida_e_no_erro(self):
        """Revisão final I6b: o valor nunca sai do auxiliar; o resto da saída passa igual."""
        self._escrever_chave()
        escritas, erro = self._rodar_saida(
            "import os, sys\n"
            "k = os.environ['ANTHROPIC_API_KEY']\n"
            "print('{\"type\": \"x\", \"k\": \"' + k + '\"}', flush=True)\n"
            "print('erro ' + k + ' fim', file=sys.stderr, flush=True)\n"
        )
        saida = b"".join(d for _, d in escritas)
        self.assertEqual(saida, b'{"type": "x", "k": "[chave]"}\n')
        self.assertEqual(erro, b"erro [chave] fim\n")
        self.assertNotIn(CHAVE_FALSA.encode(), saida + erro)

    def test_rodar_com_a_chave_repassa_a_saida_linha_a_linha(self):
        """O worker lê o stream-json do Claude enquanto ele roda: cada linha sai assim que chega."""
        self._escrever_chave()
        escritas, _ = self._rodar_saida(
            "import time\nprint('um', flush=True)\ntime.sleep(0.6)\nprint('dois', flush=True)\n"
        )
        self.assertEqual([d for _, d in escritas], [b"um\n", b"dois\n"])
        self.assertGreater(escritas[1][0] - escritas[0][0], 0.4)

    def test_rodar_com_a_chave_nao_fica_preso_em_descendente_com_a_saida(self):
        """Um descendente que herda a saída não segura o auxiliar: espera o processo e dá prazo aos leitores."""
        self._escrever_chave()
        inicio = time.monotonic()
        # sem o limite de processos do auxiliar: no Mac ele conta todos os processos do usuário e o filho não nasce
        with mock.patch.object(fa, "PRAZO_DOS_LEITORES_S", 0.5), mock.patch.object(fa, "_limites", lambda: None):
            escritas, _ = self._rodar_saida(
                "import subprocess, sys\n"
                "subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(4)'])\n"
                "print('fim', flush=True)\n"
            )
        self.assertLess(time.monotonic() - inicio, 3)
        self.assertEqual([d for _, d in escritas], [b"fim\n"])

    def test_arquivo_inseguro_e_recusado(self):
        casos = {
            "modo 0644": dict(modo=0o644),
            "modo 0600": dict(modo=0o600),
            "modo 0660": dict(modo=0o660),
            "dono não-root": dict(uid=1000),
            "grupo de outro": dict(gid=4343),
            "com outro nome (hard link)": dict(nlink=2),
        }
        self._escrever_chave()
        for nome, kw in casos.items():
            with self.subTest(nome):
                self.assertEqual(str(self._recusa(**kw)), "arquivo da chave inseguro")
                self.assertIs(self._conferir(**kw)[0]["api"], False)

    def test_arquivo_inseguro_recusa_mesmo_com_assinatura(self):
        (self.real / ".claude").mkdir()
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        self._escrever_chave()
        self.assertEqual(str(self._recusa(modo=0o644)), "arquivo da chave inseguro")

    def test_atalho_para_a_chave_e_recusado(self):
        verdadeiro = self.base / "outro.env"
        verdadeiro.write_text(f"ANTHROPIC_API_KEY={CHAVE_FALSA}\n")
        self.arquivo.symlink_to(verdadeiro)
        self.assertEqual(str(self._recusa()), "arquivo da chave inseguro")
        self.assertIs(self._conferir()[0]["api"], False)

    def test_fifo_no_lugar_da_chave_e_recusado_sem_travar(self):
        os.mkfifo(self.arquivo)
        self.assertEqual(str(self._recusa()), "arquivo da chave inseguro")

    def test_pasta_das_chaves_sem_acesso_ou_que_nao_e_pasta_e_sem_chave(self):
        """EACCES/ENOTDIR na pasta das chaves não derruba as contas de assinatura: é como não ter arquivo."""
        (self.real / ".claude").mkdir()
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        for numero in (errno.EACCES, errno.ENOTDIR):
            with self.subTest(erro=errno.errorcode[numero]):
                remendos = [*self._ambiente(), mock.patch.object(fa.os, "open", side_effect=OSError(numero, "x"))]
                self.assertIsNone(self._com(remendos, fa.chave_de_api))
        # ENOTDIR de verdade: a "pasta" das chaves é um arquivo
        nao_pasta = self.base / "nao-pasta"
        nao_pasta.write_text("x")
        remendos = self._ambiente()
        remendos[0] = mock.patch.object(fa, "CHAVES", str(nao_pasta))
        self.assertIsNone(self._com(remendos, fa.chave_de_api))

    def test_eloop_continua_inseguro(self):
        remendos = [*self._ambiente(), mock.patch.object(fa.os, "open", side_effect=OSError(errno.ELOOP, "x"))]
        with self.assertRaises(fa.Recusado) as caso:
            self._com(remendos, fa.chave_de_api)
        self.assertEqual(str(caso.exception), "arquivo da chave inseguro")

    def test_conteudo_invalido_e_recusado_sem_mostrar_o_valor(self):
        conteudos = (
            "OUTRA=1\n",
            f"ANTHROPIC_API_KEY={CHAVE_FALSA}\nANTHROPIC_API_KEY={CHAVE_FALSA}x\n",
            f"ANTHROPIC_API_KEY={CHAVE_FALSA} $(id)\n",
            "ANTHROPIC_API_KEY=\n",
            f"ANTHROPIC_API_KEY={CHAVE_FALSA}\n".encode() + b"\xff\xfe" + CHAVE_FALSA.encode(),
            f"ANTHROPIC_API_KEY={CHAVE_FALSA}" + "a" * 10_000,
        )
        for conteudo in conteudos:
            with self.subTest(conteudo=str(conteudo)[:40]):
                self._escrever_chave(conteudo)
                self.assertEqual(str(self._recusa()), "arquivo da chave inválido")
                self.assertIs(self._conferir()[0]["api"], False)

    def test_o_caminho_nao_vem_de_argumento(self):
        self._escrever_chave()
        with self.assertRaises(fa.Recusado):
            self._com(self._ambiente(), lambda: fa.principal(["conferir", "claude", str(self.arquivo)]))

    def test_usuario_root_ou_estranho_nao_tem_chave(self):
        self._escrever_chave()
        for nome in ("root", "../fabrica-api", "Fabrica"):
            with self.subTest(nome=nome):
                remendos = self._ambiente()
                remendos[2] = mock.patch.object(
                    fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(self.real), pw_name=nome, pw_gid=self.GID)
                )
                saida = io.StringIO()

                def chamar():
                    with mock.patch.object(fa.sys, "stdout", saida):
                        fa.principal(["conferir", "claude"])

                self._com(remendos, chamar)
                self.assertIs(__import__("json").loads(saida.getvalue())["api"], False)


class BaseDoUsuarioTest(unittest.TestCase):
    """Cada usuário de agente tem a sua pasta-mãe: workers em paralelo não dividem a mesma pasta 0700."""

    def test_o_agente_original_continua_na_pasta_de_sempre(self):
        self.assertEqual(fa.base_do_usuario("fabrica"), "/srv/fabrica-agente")

    def test_outro_agente_tem_pasta_propria(self):
        self.assertEqual(fa.base_do_usuario("fabrica-reserva"), "/srv/fabrica-agente-fabrica-reserva")
        self.assertEqual(fa.base_do_usuario("fabrica-3"), "/srv/fabrica-agente-fabrica-3")

    def test_nome_estranho_e_recusado(self):
        for nome in ("", "../root", "a/b", "Fabrica", "fabrica reserva", "root"):
            with self.assertRaises(fa.Recusado):
                fa.base_do_usuario(nome)


if __name__ == "__main__":
    unittest.main()

