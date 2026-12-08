import errno
import io
import json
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

_isolamento = []


def setUpModule():
    """Nenhum teste lê a lista real `/etc/fabrica/contas-api` nem o stdin do terminal, a não ser que defina o seu."""
    pasta = tempfile.mkdtemp()
    nulo = os.open(os.devnull, os.O_RDONLY)
    _isolamento.extend([
        mock.patch.object(fa, "CONTAS_API", os.path.join(pasta, "nao-existe")),
        mock.patch.object(fa, "FD_ENTRADA", nulo),
    ])
    for remendo in _isolamento:
        remendo.start()
    _isolamento.append(nulo)


def tearDownModule():
    nulo = _isolamento.pop()
    for remendo in reversed(_isolamento):
        remendo.stop()
    _isolamento.clear()
    os.close(nulo)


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

    def _sessao(self, real, codigo: str, ideia: str = ID, estudio=None):
        programa = self.base / "programa.py"
        programa.write_text(codigo)
        import sys as _sys

        with mock.patch.object(fa, "PREFIXOS", {"claude": "/"}), mock.patch.object(
            fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(real))
        ), mock.patch.object(fa, "exigir_do_root"):
            return fa.principal(["sessao", ideia, _sys.executable, str(programa)], base=str(self.base),
                                estudio=str(estudio or self.base / "sem-estudio"))

    def test_sessao_grava_a_saida_na_pasta_montada_e_le_o_pacote(self):
        real = self.base / "real"
        (real / ".claude").mkdir(parents=True)
        (real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        estudio = self.base / "run-estudio"
        (estudio / "saida").mkdir(parents=True)
        (estudio / "_ESTUDIO_TURNO.json").write_text('{"ideia": {"titulo": "T"}}')
        # uma sessão antiga, com `saida/` de pasta comum, passa a apontar para a montada
        (self.base / f"sessao-{ID}" / "saida").mkdir(parents=True)
        grava = (
            "import json, os, pathlib\n"
            "pathlib.Path('saida/telas').mkdir()\n"
            "pathlib.Path('saida/telas/a.html').write_text('<p>x</p>')\n"
            "pathlib.Path('lido.txt').write_text(pathlib.Path('_ESTUDIO_TURNO.json').read_text())\n"
        )
        anterior = os.umask(0o077)  # a do auxiliar instalado
        try:
            self.assertEqual(self._sessao(real, grava, estudio=estudio), 0)
        finally:
            os.umask(anterior)
        pasta = self.base / f"sessao-{ID}"
        self.assertTrue((pasta / "saida").is_symlink())
        self.assertEqual((estudio / "saida" / "telas" / "a.html").read_text(), "<p>x</p>")
        # legível de fora da caixa (o atendente é outro usuário)
        self.assertEqual((estudio / "saida" / "telas" / "a.html").stat().st_mode & 0o044, 0o044)
        self.assertEqual((pasta / "lido.txt").read_text(), '{"ideia": {"titulo": "T"}}')

    def test_sessao_reaproveita_a_casa_da_ideia(self):
        real = self.base / "real"
        (real / ".claude").mkdir(parents=True)
        (real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        grava = (
            "import os, pathlib\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "(casa / '.claude' / 'sessao.jsonl').write_text('{}')\n"
            "pathlib.Path('saida/x.txt').write_text('x')\n"
        )
        le = (
            "import json, os, pathlib\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "pathlib.Path('visto.json').write_text(json.dumps({'casa': str(casa), 'cwd': os.getcwd(),"
            " 'sessao': (casa / '.claude' / 'sessao.jsonl').exists(), 'saida': os.path.exists('saida/x.txt')}))\n"
        )
        self.assertEqual(self._sessao(real, grava), 0)
        self.assertEqual(self._sessao(real, le), 0)
        visto = json.loads((self.base / f"sessao-{ID}" / "visto.json").read_text())
        self.assertEqual(visto["casa"], str(self.base / f"casa-sessao-{ID}"))
        self.assertTrue(visto["sessao"])
        self.assertTrue(visto["saida"])
        self.assertEqual(os.path.realpath(visto["cwd"]), os.path.realpath(self.base / f"sessao-{ID}"))

    def test_sessao_recusa_id_que_nao_e_uuid(self):
        for ruim in ("../x", "abc", f"{ID}/.."):
            with self.subTest(ruim=ruim), self.assertRaises(fa.Recusado):
                self._sessao(self.base / "real", "pass\n", ideia=ruim)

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


CHAVE_FALSA = "sk-ant-teste-" + "a" * 24


class ContaDeApiTest(unittest.TestCase):
    """A conta `api`: o usuário está em `/etc/fabrica/contas-api` (root:root, 0644); a chave vem na primeira linha da
    entrada padrão do `rodar`, vai só para `ANTHROPIC_API_KEY` do Claude e nunca é mostrada."""

    USUARIO = "fabrica-api"

    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())
        self.real = self.base / "real"
        self.real.mkdir()
        (self.base / ID).mkdir()
        self.lista = self.base / "contas-api"
        self.lista.write_text(f"outra\n{self.USUARIO}\n")
        self.abertos = []

    def tearDown(self):
        for fd in self.abertos:
            try:
                os.close(fd)
            except OSError:
                pass

    def _ambiente(self, uid=0, gid=0, modo=0o644, nlink=1, usuario=None):
        """Simula o `fstat` da lista (dono, grupo e modo que o teste não consegue criar de verdade)."""
        original = os.fstat

        def falso(fd):
            r = original(fd)
            try:
                alvo = os.stat(self.lista, follow_symlinks=False)
            except OSError:
                return r
            if (r.st_dev, r.st_ino) != (alvo.st_dev, alvo.st_ino):
                return r
            return os.stat_result((stat.S_IFMT(r.st_mode) | modo, r.st_ino, r.st_dev, nlink, uid, gid, r.st_size,
                                   int(r.st_atime), int(r.st_mtime), int(r.st_ctime)))

        nome = usuario or self.USUARIO
        info = mock.MagicMock(pw_dir=str(self.real), pw_name=nome, pw_gid=4242)
        info.__getitem__.return_value = nome  # o tarfile lê o nome do dono pelo índice
        return [
            mock.patch.object(fa, "CONTAS_API", str(self.lista)),
            mock.patch.object(fa.os, "fstat", side_effect=falso),
            mock.patch.object(fa.pwd, "getpwuid", return_value=info),
        ]

    def _com(self, remendos, funcao):
        for r in remendos:
            r.start()
        try:
            return funcao()
        finally:
            for r in reversed(remendos):
                r.stop()

    def _entrada(self, dados: bytes) -> int:
        """Um pipe já com `dados` e fechado na escrita; devolve a ponta de leitura (o `fd 0` do auxiliar)."""
        leitura, escrita = os.pipe()
        os.write(escrita, dados)
        os.close(escrita)
        self.abertos.append(leitura)
        return leitura

    def _conferir(self, executor="claude", **kw) -> tuple[dict, str]:
        saida = io.StringIO()

        def chamar():
            with mock.patch.object(fa.sys, "stdout", saida):
                self.assertEqual(fa.principal(["conferir", executor]), 0)

        self._com(self._ambiente(**kw), chamar)
        return __import__("json").loads(saida.getvalue()), saida.getvalue()

    def _sem_a_chave(self, erro):
        for texto in (str(erro), repr(erro), repr(erro.__cause__), repr(erro.__context__)):
            self.assertNotIn(CHAVE_FALSA, texto)
            self.assertNotIn("teste-", texto)

    # --- conta_de_api

    def test_usuario_da_lista_e_conta_de_api(self):
        self.assertIs(self._com(self._ambiente(), fa.conta_de_api), True)

    def test_usuario_fora_da_lista_nao_e_conta_de_api(self):
        self.assertIs(self._com(self._ambiente(usuario="fabrica"), fa.conta_de_api), False)

    def test_nome_parcial_nao_casa(self):
        self.lista.write_text("fabrica-api-2\nxfabrica-api\n")
        self.assertIs(self._com(self._ambiente(), fa.conta_de_api), False)

    def test_sem_arquivo_nao_e_conta_de_api(self):
        self.lista.unlink()
        self.assertIs(self._com(self._ambiente(), fa.conta_de_api), False)
        self.assertIs(self._conferir()[0]["api"], False)

    def _api_com_aviso(self, remendos) -> bool:
        """Revisão final (decisão 4): lista insegura vale como "fora da lista", com um aviso fixo no stderr."""
        erro = io.StringIO()
        with mock.patch.object(fa.sys, "stderr", erro):
            resultado = self._com(remendos, fa.conta_de_api)
        self.assertEqual(erro.getvalue(), "fabrica-agente: lista de contas de API insegura; ignorada\n")
        return resultado

    def test_lista_insegura_vale_como_fora_da_lista_com_aviso(self):
        casos = {
            "modo 0664": dict(modo=0o664),
            "modo 0600": dict(modo=0o600),
            "dono não-root": dict(uid=1000),
            "grupo não-root": dict(gid=1000),
            "com outro nome (hard link)": dict(nlink=2),
        }
        for nome, kw in casos.items():
            with self.subTest(nome):
                self.assertIs(self._api_com_aviso(self._ambiente(**kw)), False)
                with mock.patch.object(fa.sys, "stderr", io.StringIO()):
                    self.assertIs(self._conferir(**kw)[0]["api"], False)

    def test_atalho_para_a_lista_vale_como_fora_da_lista(self):
        verdadeiro = self.base / "outro"
        verdadeiro.write_text(f"{self.USUARIO}\n")
        self.lista.unlink()
        self.lista.symlink_to(verdadeiro)
        self.assertIs(self._api_com_aviso(self._ambiente()), False)

    def test_lista_ilegivel_ou_sem_pasta_nao_e_conta_de_api(self):
        for numero in (errno.EACCES, errno.ENOTDIR, errno.ENOENT):
            with self.subTest(erro=errno.errorcode[numero]):
                remendos = [*self._ambiente(), mock.patch.object(fa.os, "open", side_effect=OSError(numero, "x"))]
                self.assertIs(self._com(remendos, fa.conta_de_api), False)

    def test_eloop_continua_inseguro(self):
        remendos = [*self._ambiente(), mock.patch.object(fa.os, "open", side_effect=OSError(errno.ELOOP, "x"))]
        self.assertIs(self._api_com_aviso(remendos), False)

    def test_fifo_no_lugar_da_lista_vale_como_fora_sem_travar(self):
        self.lista.unlink()
        os.mkfifo(self.lista)
        self.assertIs(self._api_com_aviso(self._ambiente()), False)

    def test_usuario_root_ou_estranho_nao_e_conta_de_api(self):
        for nome in ("root", "../fabrica-api", "Fabrica"):
            with self.subTest(nome=nome):
                self.lista.write_text(f"{nome}\n")
                self.assertIs(self._com(self._ambiente(usuario=nome), fa.conta_de_api), False)

    def test_conferir_claude_mostra_api_so_para_o_claude(self):
        self.assertEqual(self._conferir()[0], {"login": False, "assinatura": False, "api": True})
        self.assertIs(self._conferir("codex")[0]["api"], False)
        self.assertIs(self._conferir(usuario="fabrica")[0]["api"], False)

    def test_nada_le_a_pasta_antiga_das_chaves(self):
        codigo = pathlib.Path(fa.__file__).read_text()
        self.assertNotIn("/etc/fabrica/chaves", codigo)
        self.assertFalse(hasattr(fa, "CHAVES"))
        self.assertFalse(hasattr(fa, "chave_de_api"))

    # --- ler_chave_da_entrada

    def _ler(self, dados: bytes):
        fd = self._entrada(dados)
        with mock.patch.object(fa, "FD_ENTRADA", fd):
            return fa.ler_chave_da_entrada(), fd

    def test_le_a_chave_e_deixa_o_resto_da_entrada(self):
        chave, fd = self._ler((CHAVE_FALSA + "\nresto").encode())
        self.assertEqual(chave, CHAVE_FALSA)
        self.assertEqual(os.read(fd, 100), b"resto")

    def test_chave_com_espaco_em_volta_e_aceita(self):
        self.assertEqual(self._ler(f"  {CHAVE_FALSA} \r\n".encode())[0], CHAVE_FALSA)

    def test_entrada_invalida_e_recusada_sem_mostrar_a_entrada(self):
        casos = {
            "sem quebra de linha em 300 bytes": b"sk-ant-" + b"a" * 400,
            "vazia": b"",
            "só a quebra": b"\n",
            "sem o prefixo": b"abcdefghijklmnopqrstuvwxyz0123456789\n",
            "curta": b"sk-ant-abc\n",
            "com espaço no meio": b"sk-ant-teste-aaaaaaaa aaaaaaaaaaaaaaaa\n",
            "caractere fora do formato": ("sk-ant-teste-" + "a" * 24 + "$(id)\n").encode(),
            "bytes inválidos": b"sk-ant-teste-\xff\xfe" + b"a" * 24 + b"\n",
            "sem quebra e curta": CHAVE_FALSA.encode(),
        }
        for nome, dados in casos.items():
            with self.subTest(nome):
                with self.assertRaises(fa.Recusado) as caso:
                    self._ler(dados)
                self.assertEqual(str(caso.exception), "chave de API inválida")
                self._sem_a_chave(caso.exception)
                self.assertNotIn("sk-ant", str(caso.exception))

    def test_le_so_o_necessario_da_entrada(self):
        """Uma linha de 299 bytes ainda cabe; o byte seguinte à quebra continua no pipe."""
        longa = "sk-ant-" + "a" * 292
        chave, fd = self._ler((longa + "\nX").encode())
        self.assertEqual(chave, longa)
        self.assertEqual(os.read(fd, 10), b"X")

    # --- rodar

    def _rodar(self, entrada: bytes, executor="claude", **kw) -> dict:
        programa = self.base / "falso.py"
        programa.write_text(
            "import json, os, pathlib, sys\n"
            "pathlib.Path('visto.json').write_text(json.dumps({'nomes': sorted(n for n in os.environ if not n.startswith('__CF_')),"
            " 'chave': os.environ.get('ANTHROPIC_API_KEY'), 'argv': sys.argv, 'entrada': sys.stdin.read()}))\n"
        )
        fd = self._entrada(entrada)

        def chamar():
            with mock.patch.object(fa, "PREFIXOS", {executor: "/"}), mock.patch.object(fa, "exigir_do_root"), \
                    mock.patch.object(fa, "FD_ENTRADA", fd):
                return fa.principal(["rodar", ID, sys.executable, str(programa)], base=str(self.base))

        self.assertEqual(self._com(self._ambiente(**kw), chamar), 0)
        return __import__("json").loads((self.base / ID / "visto.json").read_text())

    def _recusa(self, entrada: bytes = b"", executor="claude", **kw) -> fa.Recusado:
        fd = self._entrada(entrada)

        def chamar():
            with mock.patch.object(fa, "PREFIXOS", {executor: "/"}), mock.patch.object(fa, "exigir_do_root"), \
                    mock.patch.object(fa, "FD_ENTRADA", fd):
                fa.principal(["rodar", ID, sys.executable, "-c", "pass"], base=str(self.base))

        with self.assertRaises(fa.Recusado) as caso:
            self._com(self._ambiente(**kw), chamar)
        self._sem_a_chave(caso.exception)
        return caso.exception

    def test_rodar_poe_so_a_chave_da_entrada_no_ambiente_e_o_resto_vai_ao_processo(self):
        visto = self._rodar((CHAVE_FALSA + "\nprompt do turno").encode())
        self.assertEqual(visto["chave"], CHAVE_FALSA)
        self.assertEqual(visto["nomes"], ["ANTHROPIC_API_KEY", "HOME", "LANG", "PATH", "TMPDIR"])
        self.assertEqual(visto["entrada"], "prompt do turno")
        self.assertNotIn(CHAVE_FALSA, " ".join(visto["argv"]))

    def test_rodar_sem_resto_da_entrada_entrega_entrada_vazia(self):
        self.assertEqual(self._rodar((CHAVE_FALSA + "\n").encode())["entrada"], "")

    def test_chave_invalida_na_entrada_recusa_a_execucao(self):
        self.assertEqual(str(self._recusa(b"lixo\n")), "chave de API inválida")
        self.assertEqual(str(self._recusa(b"")), "chave de API inválida")

    def test_lista_insegura_deixa_a_conta_de_api_sem_assinatura_recusada(self):
        with mock.patch.object(fa.sys, "stderr", io.StringIO()):
            erro = self._recusa((CHAVE_FALSA + "\n").encode(), modo=0o664)
        self.assertIn("assinatura", str(erro))

    def test_lista_insegura_nao_atrapalha_a_conta_de_assinatura(self):
        (self.real / ".claude").mkdir()
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        aviso = io.StringIO()
        with mock.patch.object(fa.sys, "stderr", aviso):
            visto = self._rodar(b"prompt do turno", usuario="fabrica", modo=0o664)
        self.assertIsNone(visto["chave"])
        self.assertEqual(visto["entrada"], "prompt do turno")
        self.assertIn("lista de contas de API insegura; ignorada", aviso.getvalue())

    def test_usuario_da_lista_com_outro_executor_e_recusado(self):
        (self.real / ".codex").mkdir()
        (self.real / ".codex" / "auth.json").write_text('{"auth_mode": "chatgpt", "tokens": {"a": "b"}}')
        self._recusa((CHAVE_FALSA + "\n").encode(), executor="codex")

    def test_usuario_fora_da_lista_ignora_a_chave_e_segue_na_assinatura(self):
        (self.real / ".claude").mkdir()
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        entrada = (CHAVE_FALSA + "\nresto").encode()
        visto = self._rodar(entrada, usuario="fabrica")
        self.assertIsNone(visto["chave"])
        self.assertNotIn("ANTHROPIC_API_KEY", visto["nomes"])
        # a entrada não foi lida pelo auxiliar: o processo recebeu tudo
        self.assertEqual(visto["entrada"], CHAVE_FALSA + "\nresto")

    def test_usuario_fora_da_lista_sem_assinatura_e_recusado_como_hoje(self):
        erro = self._recusa((CHAVE_FALSA + "\n").encode(), usuario="fabrica")
        self.assertIn("assinatura", str(erro))

    # --- entregar

    def _entregar(self, **kw) -> bytes:
        saida = io.BytesIO()

        def chamar():
            with mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=saida)):
                return fa.principal(["entregar", ID], base=str(self.base))

        self.assertEqual(self._com(self._ambiente(**kw), chamar), 0)
        return saida.getvalue()

    def test_entregar_de_usuario_da_lista_entrega_arquivo_com_cara_de_chave(self):
        """A barreira da chave é do worker (bytes exatos); um arquivo de teste com `sk-ant-...` não barra a entrega."""
        (self.base / ID / "fixture.sh").write_text(f"export X={CHAVE_FALSA}\n")
        nomes = tarfile.open(fileobj=io.BytesIO(self._entregar())).getnames()
        self.assertEqual(nomes, ["fixture.sh"])

    def test_entregar_pacote_limpo_sai_como_sempre(self):
        (self.base / ID / "ok.txt").write_text("nada aqui")
        nomes = tarfile.open(fileobj=io.BytesIO(self._entregar())).getnames()
        self.assertEqual(nomes, ["ok.txt"])

    def test_entregar_fora_da_lista_nao_confere_o_conteudo(self):
        (self.base / ID / "ok.txt").write_text(CHAVE_FALSA)
        self.assertEqual(tarfile.open(fileobj=io.BytesIO(self._entregar(usuario="fabrica"))).getnames(), ["ok.txt"])

    # --- saída mascarada

    def _rodar_saida(self, codigo: str) -> tuple[list, bytes]:
        """Roda `codigo` como conta de API e devolve (escritas na saída padrão com o instante, saída de erro)."""
        programa = self.base / "falso.py"
        programa.write_text(codigo)
        escritas, erro = [], io.BytesIO()
        fd = self._entrada((CHAVE_FALSA + "\n").encode())

        class Saida:
            def write(self, dados):
                escritas.append((time.monotonic(), bytes(dados)))

            def flush(self):
                pass

        def chamar():
            with mock.patch.object(fa, "PREFIXOS", {"claude": "/"}), mock.patch.object(fa, "exigir_do_root"), \
                    mock.patch.object(fa, "FD_ENTRADA", fd), \
                    mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=Saida())), \
                    mock.patch.object(fa.sys, "stderr", mock.Mock(buffer=erro)):
                return fa.principal(["rodar", ID, sys.executable, str(programa)], base=str(self.base))

        self.assertEqual(self._com(self._ambiente(), chamar), 0)
        return escritas, erro.getvalue()

    def test_rodar_troca_o_valor_na_saida_e_no_erro(self):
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

    def test_rodar_repassa_a_saida_linha_a_linha(self):
        escritas, _ = self._rodar_saida(
            "import time\nprint('um', flush=True)\ntime.sleep(0.6)\nprint('dois', flush=True)\n"
        )
        self.assertEqual([d for _, d in escritas], [b"um\n", b"dois\n"])
        self.assertGreater(escritas[1][0] - escritas[0][0], 0.4)

    def test_rodar_nao_fica_preso_em_descendente_com_a_saida(self):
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


TOKEN_FALSO = "sk-ant-oat01-" + "t" * 40


class TokenDeLongaDuracaoTest(unittest.TestCase):
    """O token do `claude setup-token` na casa real: vale como assinatura, vai no ambiente e nada renova."""

    def setUp(self):
        self.base = pathlib.Path(tempfile.mkdtemp())
        self.real = self.base / "real"
        (self.real / ".claude").mkdir(parents=True)
        (self.base / ID).mkdir()

    def _casa_real(self):
        return mock.patch.object(fa.pwd, "getpwuid", return_value=mock.Mock(pw_dir=str(self.real), pw_name="fabrica"))

    def _token(self, valor=TOKEN_FALSO):
        (self.real / "claude-oauth-token").write_text(valor + "\n")

    def test_entregar_recusa_o_pacote_com_o_token_sem_escrever_nada(self):
        self._token()
        base = self.real.parent / "base-entrega"
        pasta = pathlib.Path(fa.pasta_da_execucao(str(base), ID))
        pasta.mkdir(parents=True)
        (pasta / "ambiente.txt").write_text(f"CLAUDE_CODE_OAUTH_TOKEN={TOKEN_FALSO}\n")
        saida = io.TextIOWrapper(io.BytesIO())
        ler = fa.token_do_claude  # a casa real do teste no lugar da casa do usuário
        casa = mock.patch.object(fa, "token_do_claude", lambda _: ler(str(self.real)))
        with casa, mock.patch.object(fa.sys, "stdout", saida):
            self.assertEqual(fa.principal(["entregar", ID], base=str(base)), fa.CODIGO_SEGREDO_NO_PACOTE)
            self.assertEqual(saida.buffer.getvalue(), b"")
            (pasta / "ambiente.txt").write_text("limpo\n")
            self.assertEqual(fa.principal(["entregar", ID], base=str(base)), 0)
        self.assertEqual(tarfile.open(fileobj=io.BytesIO(saida.buffer.getvalue())).getnames(), ["ambiente.txt"])

    def test_conferir_aceita_o_token_como_login_de_assinatura(self):
        self._token()
        with self._casa_real():
            self.assertEqual(fa.conferir("claude"), {"login": True, "assinatura": True, "api": False})
            self.assertIs(fa.conferir("codex")["login"], False)

    def test_chave_de_api_atalho_ou_lixo_no_lugar_do_token_nao_contam(self):
        alvo = self.base / "fora"
        alvo.write_text(TOKEN_FALSO)
        for preparar in (
            lambda: self._token("sk-ant-api03-" + "b" * 40),
            lambda: self._token("lixo"),
            lambda: self._token(TOKEN_FALSO + "x" * fa.MAX_TOKEN),
            lambda: (self.real / "claude-oauth-token").symlink_to(alvo),
        ):
            (self.real / "claude-oauth-token").unlink(missing_ok=True)
            preparar()
            with self.subTest(), self._casa_real():
                self.assertIsNone(fa.token_do_claude(str(self.real)))
                self.assertIs(fa.conferir("claude")["assinatura"], False)

    def _rodar(self, codigo: str):
        programa = self.base / "falso.py"
        programa.write_text(codigo)
        saida, erro = io.BytesIO(), io.BytesIO()
        with mock.patch.object(fa, "PREFIXOS", {"claude": "/"}), mock.patch.object(fa, "exigir_do_root"), \
                self._casa_real(), mock.patch.object(fa.sys, "stdout", mock.Mock(buffer=saida)), \
                mock.patch.object(fa.sys, "stderr", mock.Mock(buffer=erro)):
            codigo = fa.principal(["rodar", ID, sys.executable, str(programa)], base=str(self.base))
        self.assertEqual(codigo, 0)
        return saida.getvalue(), erro.getvalue()

    def test_rodar_poe_o_token_no_ambiente_sem_o_credentials_e_sem_renovar(self):
        self._token()
        velho = '{"claudeAiOauth": {"t": "velho"}}'
        (self.real / ".claude" / ".credentials.json").write_text(velho)
        saida, erro = self._rodar(
            "import json, os, pathlib, sys\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "pathlib.Path('visto.json').write_text(json.dumps({'token': os.environ.get('CLAUDE_CODE_OAUTH_TOKEN'),"
            " 'credencial': (casa / '.claude' / '.credentials.json').exists(),"
            " 'chave': os.environ.get('ANTHROPIC_API_KEY')}))\n"
            "(casa / '.claude' / '.credentials.json').write_text('{\"claudeAiOauth\": {\"t\": \"novo\"}}')\n"
            "print('{\"k\": \"' + os.environ['CLAUDE_CODE_OAUTH_TOKEN'] + '\"}', flush=True)\n"
            "print('erro ' + os.environ['CLAUDE_CODE_OAUTH_TOKEN'], file=sys.stderr, flush=True)\n"
        )
        visto = __import__("json").loads((self.base / ID / "visto.json").read_text())
        self.assertEqual(visto, {"token": TOKEN_FALSO, "credencial": False, "chave": None})
        # nada volta para a casa real: com o token não há renovação a guardar
        self.assertEqual((self.real / ".claude" / ".credentials.json").read_text(), velho)
        self.assertEqual(saida, b'{"k": "[chave]"}\n')
        self.assertEqual(erro, b"erro [chave]\n")

    def test_segunda_rodada_depois_do_token_tira_o_credentials_da_casa(self):
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "a"}}')
        self._rodar("pass\n")
        self.assertTrue((self.base / f"casa-{ID}" / ".claude" / ".credentials.json").exists())
        self._token()
        self._rodar("pass\n")
        self.assertFalse((self.base / f"casa-{ID}" / ".claude" / ".credentials.json").exists())

    def test_sem_token_segue_o_login_de_sempre(self):
        (self.real / ".claude" / ".credentials.json").write_text('{"claudeAiOauth": {"t": "velho"}}')
        self._rodar(
            "import os, pathlib\n"
            "assert 'CLAUDE_CODE_OAUTH_TOKEN' not in os.environ\n"
            "casa = pathlib.Path(os.environ['HOME'])\n"
            "(casa / '.claude' / '.credentials.json').write_text('{\"claudeAiOauth\": {\"t\": \"novo\"}}')\n"
        )
        self.assertIn("novo", (self.real / ".claude" / ".credentials.json").read_text())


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

