import io
import json
import pathlib
import plistlib
import tempfile
import unittest
from unittest import mock

import aparelho


class RequisitosTest(unittest.TestCase):
    def setUp(self):
        self.pasta = pathlib.Path(tempfile.mkdtemp())

    def test_diz_em_portugues_o_que_falta(self):
        falta = aparelho.conferir_requisitos(self.pasta, versao=(3, 12, 0), docker_ok=False)
        self.assertEqual(falta[:2], ["Python 3.13.4 ou mais novo", "o Docker ligado"])
        self.assertIn(f"o token do aparelho em {self.pasta / 'token'}", falta)
        self.assertIn(f"o token do GitHub em {self.pasta / 'github-token'}", falta)

    def test_token_aberto_para_outros_e_recusado_e_com_0600_passa(self):
        for nome in ("token", "github-token"):
            (self.pasta / nome).write_text("x")
            (self.pasta / nome).chmod(0o644)
        falta = aparelho.conferir_requisitos(self.pasta, versao=(3, 13, 4), docker_ok=True)
        self.assertEqual(len(falta), 2)
        self.assertTrue(all("chmod 600" in f for f in falta))
        for nome in ("token", "github-token"):
            (self.pasta / nome).chmod(0o600)
        self.assertEqual(aparelho.conferir_requisitos(self.pasta, versao=(3, 13, 4), docker_ok=True), [])


class ContasTest(unittest.TestCase):
    def test_so_entra_conta_com_login_e_de_executor_que_a_imagem_traz(self):
        contas = pathlib.Path(tempfile.mkdtemp())
        for conta, arquivo in (
            ("fabrica", ".claude/.credentials.json"),
            ("fabrica-codex", ".codex/auth.json"),
            ("fabrica-agy", ".gemini/antigravity-cli/antigravity-oauth-token"),
            ("Nome Ruim", ".claude/.credentials.json"),
        ):
            (contas / conta / arquivo).parent.mkdir(parents=True)
            (contas / conta / arquivo).write_text("{}")
        (contas / "fabrica-reserva").mkdir()  # sem login
        r = aparelho.contas_do_aparelho(contas, {"claude": "/opt/claude/claude-9", "codex": "/opt/codex/c/bin/codex", "agy": ""})
        self.assertEqual(list(r), ["fabrica", "fabrica-codex"])
        self.assertEqual(r["fabrica"], {"executor": "claude", "binario": "/opt/claude/claude-9", "modelos": ["opus", "sonnet", "haiku"]})

    def test_conta_so_com_o_token_de_longa_duracao_e_do_claude(self):
        contas = pathlib.Path(tempfile.mkdtemp())
        (contas / "fabrica").mkdir()
        (contas / "fabrica" / "claude-oauth-token").write_text("x")
        r = aparelho.contas_do_aparelho(contas, {"claude": "/opt/claude/claude-9", "codex": "/opt/codex/c/bin/codex"})
        self.assertEqual(r["fabrica"]["executor"], "claude")

    def test_pasta_das_contas_que_nao_existe_da_nenhuma(self):
        self.assertEqual(aparelho.contas_do_aparelho(pathlib.Path("/nao/existe"), {"claude": "x"}), {})


class ArquivosTest(unittest.TestCase):
    PASTA = pathlib.Path("/casa/dono/.fabrica")
    CONTAS = {"fabrica": {"executor": "claude", "binario": "/opt/claude/claude-9", "modelos": ["opus"]}}

    def test_env_do_worker_do_mac(self):
        env = dict(
            linha.split("=", 1) for linha in aparelho.env_do_worker(2, "https://flow.exemplo", self.PASTA, self.CONTAS, True).splitlines()
        )
        self.assertEqual(env["FABRICA_ISOLAMENTO"], "'caixa'")
        self.assertEqual(env["FABRICA_VAGA"], "'2'")
        self.assertEqual(env["FABRICA_RAIZ"], "'/casa/dono/.fabrica/w2'")
        self.assertEqual(env["FABRICA_VERIFICACOES_POR_MAQUINA"], "'2'")
        self.assertEqual(env["FABRICA_QA_TEMPORARIO"], "'0'")
        self.assertEqual(json.loads(env["FABRICA_CONTAS"].strip("'")), self.CONTAS)
        # os tokens ficam nos arquivos: o env só aponta para eles
        self.assertEqual(env["FABRICA_WORKER_TOKEN_ARQUIVO"], "'/casa/dono/.fabrica/token'")
        self.assertEqual(env["FABRICA_GITHUB_TOKEN_ARQUIVO"], "'/casa/dono/.fabrica/github-token'")

    def test_fora_do_mac_uma_verificacao_por_vez(self):
        env = aparelho.env_do_worker(1, "http://flow", self.PASTA, self.CONTAS, False)
        self.assertIn("FABRICA_VERIFICACOES_POR_MAQUINA='1'\n", env)

    def test_valor_com_aspas_e_recusado(self):
        with self.assertRaises(aparelho.Falta):
            aparelho.env_do_worker(1, "http://flow'; rm -rf ~", self.PASTA, self.CONTAS, True)

    def test_plist_roda_o_worker_com_o_mac_acordado_e_volta_sozinho(self):
        p = plistlib.loads(aparelho.plist(2, self.PASTA, "/usr/bin/python3", "/usr/local/bin:/usr/bin:/bin"))
        self.assertEqual(p["Label"], "tech.kuster.fabrica.worker-2")
        comando = p["ProgramArguments"][2]
        self.assertIn('. "/casa/dono/.fabrica/worker-2.env"', comando)
        self.assertIn("/usr/bin/caffeinate -is -w $$ &", comando)
        self.assertTrue(comando.endswith('worker/worker.py"'))
        self.assertIn('exec "/usr/bin/python3" -I -B', comando)
        self.assertTrue(p["KeepAlive"] and p["RunAtLoad"])
        self.assertEqual(p["EnvironmentVariables"]["HOME"], "/casa/dono")

    def test_unit_do_linux_le_o_env_de_cada_worker(self):
        u = aparelho.unit(self.PASTA, "/usr/bin/python3")
        self.assertIn("EnvironmentFile=/casa/dono/.fabrica/worker-%i.env", u)
        self.assertIn("ExecStart=/usr/bin/python3 -I -B ", u)


class NoturnoTest(unittest.TestCase):
    CFG = {"nome": "mac", "flow": "https://flow", "noite": 10, "dia": 2, "inicio": 23, "fim": 7}

    def test_janela_que_vira_o_dia(self):
        for hora, quantos in ((22, 2), (23, 10), (0, 10), (6, 10), (7, 2), (12, 2)):
            self.assertEqual(aparelho.workers_do_turno(hora, self.CFG), quantos, hora)

    def test_janela_dentro_do_mesmo_dia(self):
        cfg = {**self.CFG, "inicio": 1, "fim": 5}
        for hora, quantos in ((0, 2), (1, 10), (4, 10), (5, 2), (23, 2)):
            self.assertEqual(aparelho.workers_do_turno(hora, cfg), quantos, hora)

    def test_so_param_os_conteineres_que_nao_sao_da_fabrica(self):
        linhas = [
            "supabase_db_x\tpublic.ecr.aws/supabase/postgres:17",
            "serene_keller\tfabrica-agente",
            "outro\tfabrica-agente:latest",
            "fabrica-verif-abc\tnode:22-bookworm",
            "fabrica-verif-abc-postgres\tpostgres:16-alpine",
            "pg-447\tpostgres:16-alpine",
            "",
        ]
        self.assertEqual(aparelho.conteineres_de_fora(linhas), ["supabase_db_x", "pg-447"])

    def test_plist_chama_o_turno_nas_duas_viradas_e_ao_ligar(self):
        pasta = pathlib.Path("/Users/x/.fabrica")
        p = plistlib.loads(aparelho.plist_do_noturno(self.CFG, "/usr/bin/python3", "/bin", pasta))
        self.assertEqual(p["Label"], "tech.kuster.fabrica.noturno")
        self.assertEqual(p["ProgramArguments"][-1], "turno")
        self.assertEqual(p["StartCalendarInterval"], [{"Hour": 23, "Minute": 0}, {"Hour": 7, "Minute": 0}])
        self.assertTrue(p["RunAtLoad"])
        self.assertEqual(p["EnvironmentVariables"]["HOME"], "/Users/x")

    def test_teto_de_workers_e_o_das_vagas_do_worker(self):
        import config
        import fabrica_agente
        self.assertEqual(aparelho.MAX_WORKERS, 12)
        self.assertEqual(config.MAX_VAGAS, fabrica_agente.MAX_VAGAS)
        with self.assertRaises(aparelho.Falta):
            aparelho._conferir_pedido("mac", aparelho.MAX_WORKERS + 1)
        aparelho._conferir_pedido("mac", aparelho.MAX_WORKERS)

    def test_plist_tambem_confere_a_cada_dez_minutos(self):
        p = plistlib.loads(aparelho.plist_do_noturno(self.CFG, "/usr/bin/python3", "/bin", pathlib.Path("/u/.fabrica")))
        self.assertEqual(p["StartInterval"], 600)

    def test_ajuste_desliga_os_de_cima_livres_e_liga_os_que_faltam(self):
        self.assertEqual(aparelho.ajuste_do_turno([1, 2], 5, set()), ([], [3, 4, 5]))
        self.assertEqual(aparelho.ajuste_do_turno([1, 2, 3, 4, 5, 6], 2, set()), ([3, 4, 5, 6], []))
        # quem está trabalhando fica; a conferência seguinte o desliga
        self.assertEqual(aparelho.ajuste_do_turno([1, 2, 3, 4], 2, {4}), ([3], []))
        self.assertEqual(aparelho.ajuste_do_turno([2, 4], 3, set()), ([4], [1, 3]))
        self.assertEqual(aparelho.ajuste_do_turno([1, 2], 2, set()), ([], []))

    def test_noite_igual_ao_dia_ainda_e_noite_pela_janela(self):
        cfg = {**self.CFG, "noite": 4, "dia": 4}
        self.assertTrue(aparelho.eh_noite(23, cfg))
        self.assertFalse(aparelho.eh_noite(12, cfg))

    def test_ocupado_e_a_marca_que_o_worker_deixa_na_pasta(self):
        pasta = pathlib.Path(tempfile.mkdtemp())
        (pasta / "w3").mkdir()
        self.assertFalse(aparelho._ocupado(3, pasta))
        (pasta / "w3" / "ocupado").touch()
        self.assertTrue(aparelho._ocupado(3, pasta))
        self.assertFalse(aparelho._ocupado(4, pasta))


class ImagemTest(unittest.TestCase):
    def garantir(self, tem_imagem: bool, tem_usuario: bool, reconstruir=False, auxiliar=None):
        chamadas = []
        auxiliar = (aparelho.FABRICA / "worker" / "fabrica_agente.py").read_bytes() if auxiliar is None else auxiliar

        def rodar(*args, **_k):
            chamadas.append(args)
            if args[:3] == ("docker", "image", "inspect"):
                return ResultadoFalso(returncode=0 if tem_imagem else 1)
            if args[:5] == ("docker", "run", "--rm", "--entrypoint", "cat"):
                return ResultadoFalso(stdout=auxiliar)
            if args[:2] == ("docker", "run"):
                return ResultadoFalso(returncode=0 if tem_usuario else 1)
            return ResultadoFalso()

        with mock.patch.object(aparelho, "_rodar", rodar), mock.patch("builtins.print"):
            aparelho._garantir_imagem(reconstruir)
        return chamadas

    def construiu(self, chamadas):
        return any(c[:2] == ("docker", "build") for c in chamadas)

    def test_imagem_completa_fica_como_esta(self):
        chamadas = self.garantir(True, True)
        self.assertFalse(self.construiu(chamadas))
        self.assertIn(f"fabrica-{aparelho.MAX_WORKERS}", [c[-1] for c in chamadas if c[:2] == ("docker", "run")])

    def test_imagem_antiga_sem_o_usuario_da_ultima_vaga_e_reconstruida(self):
        self.assertTrue(self.construiu(self.garantir(True, False)))

    def test_imagem_com_o_auxiliar_antigo_e_reconstruida(self):
        """O token de longa duração mora no auxiliar: a caixa feita antes dele não o entenderia."""
        self.assertTrue(self.construiu(self.garantir(True, True, auxiliar=b"# auxiliar de antes do token\n")))

    def test_sem_imagem_ou_a_pedido_constroi(self):
        self.assertTrue(self.construiu(self.garantir(False, False)))
        self.assertTrue(self.construiu(self.garantir(True, True, reconstruir=True)))


class ResultadoFalso:
    def __init__(self, stdout="", returncode=0):
        self.stdout, self.returncode = stdout, returncode


class TurnoTest(unittest.TestCase):
    CFG = {"nome": "mac", "flow": "https://flow", "noite": 4, "dia": 1, "inicio": 23, "fim": 7,
           "pararConteineres": True}

    def setUp(self):
        self.casa = pathlib.Path(tempfile.mkdtemp())
        self.pasta = self.casa / ".fabrica"
        self.pasta.mkdir()
        (self.pasta / "noturno.json").write_text(json.dumps(self.CFG))
        self.chamadas = []
        self.em_execucao = "supabase_db\tsupabase/postgres:17\nserene\tfabrica-agente\n"
        for alvo, valor in (
            ("base", lambda home=None: self.pasta),
            ("_rodar", self.rodar),
            ("_ligados", lambda mac: self.ligados),
            ("_ocupado", lambda n, pasta: n in self.ocupados),
            ("_parar_worker", lambda n, mac: self.chamadas.append(("parar", n))),
            ("_ligar_worker", lambda n, *a: self.ligar(n)),
            ("_preparar", lambda reconstruir: (self.pasta, True, {}, "/bin")),
        ):
            p = mock.patch.object(aparelho, alvo, valor)
            p.start()
            self.addCleanup(p.stop)
        self.ligados, self.ocupados, self.falha_ao_ligar = [1], set(), False

    def rodar(self, *args, **_k):
        self.chamadas.append(args)
        return ResultadoFalso(self.em_execucao if args[:2] == ("docker", "ps") else "")

    def ligar(self, n):
        if self.falha_ao_ligar:
            raise aparelho.Falta(f"o worker {n} não ligou")
        self.chamadas.append(("ligar", n))

    def hora(self, hora):
        import datetime
        return datetime.datetime(2026, 12, 7, hora, 5)

    def test_de_noite_para_os_de_fora_anota_e_liga_os_que_faltam(self):
        self.assertEqual(aparelho.turno(None, self.hora(23)), 0)
        self.assertIn(("docker", "stop", "supabase_db"), self.chamadas)
        self.assertEqual(json.loads((self.pasta / "noturno-parados.json").read_text()), ["supabase_db"])
        self.assertEqual([c for c in self.chamadas if c[0] == "ligar"], [("ligar", 2), ("ligar", 3), ("ligar", 4)])

    def test_segunda_conferencia_da_noite_nao_perde_o_que_ja_anotou(self):
        aparelho.turno(None, self.hora(23))
        self.em_execucao = "novo\tredis:7\n"
        self.ligados = [1, 2, 3, 4]
        aparelho.turno(None, self.hora(2))
        self.assertEqual(json.loads((self.pasta / "noturno-parados.json").read_text()), ["novo", "supabase_db"])

    def test_de_dia_desliga_os_livres_poupa_o_ocupado_e_devolve_os_conteineres(self):
        (self.pasta / "noturno-parados.json").write_text(json.dumps(["supabase_db"]))
        self.ligados, self.ocupados = [1, 2, 3, 4], {3}
        aparelho.turno(None, self.hora(7))
        self.assertEqual([c for c in self.chamadas if c[0] == "parar"], [("parar", 2), ("parar", 4)])
        self.assertIn(("docker", "start", "supabase_db"), self.chamadas)
        self.assertFalse((self.pasta / "noturno-parados.json").exists())
        self.assertNotIn(("docker", "stop", "supabase_db"), self.chamadas)

    def test_de_dia_os_conteineres_voltam_mesmo_se_ligar_um_worker_falhar(self):
        (self.pasta / "noturno-parados.json").write_text(json.dumps(["supabase_db"]))
        self.ligados, self.falha_ao_ligar = [], True
        with self.assertRaises(aparelho.Falta):
            aparelho.turno(None, self.hora(12))
        self.assertIn(("docker", "start", "supabase_db"), self.chamadas)

    def test_noite_igual_ao_dia_tambem_para_os_de_fora(self):
        (self.pasta / "noturno.json").write_text(json.dumps({**self.CFG, "noite": 1, "dia": 1}))
        aparelho.turno(None, self.hora(23))
        self.assertIn(("docker", "stop", "supabase_db"), self.chamadas)

    def test_sem_o_modo_ligado_o_turno_diz_o_que_fazer(self):
        (self.pasta / "noturno.json").unlink()
        with self.assertRaises(aparelho.Falta):
            aparelho.turno(None, self.hora(23))

    def test_desligar_devolve_os_conteineres_e_apaga_a_configuracao(self):
        (self.pasta / "noturno-parados.json").write_text(json.dumps(["supabase_db"]))
        servicos = self.casa / "LaunchAgents"
        servicos.mkdir()
        (servicos / "tech.kuster.fabrica.noturno.plist").write_bytes(b"x")
        args = mock.Mock(desligar=True)
        with mock.patch.object(aparelho, "_servicos_do_mac", lambda: servicos), \
                mock.patch.object(aparelho.sys, "platform", "darwin"):
            self.assertEqual(aparelho.noturno(args), 0)
        self.assertIn(("docker", "start", "supabase_db"), self.chamadas)
        self.assertFalse((self.pasta / "noturno.json").exists())
        self.assertFalse((servicos / "tech.kuster.fabrica.noturno.plist").exists())
        self.assertTrue(any(c[:2] == ("launchctl", "bootout") for c in self.chamadas))


if __name__ == "__main__":
    unittest.main()


TOKEN_FALSO = "sk-ant-oat01-" + "a" * 40


class EntradaFalsa(io.StringIO):
    def isatty(self):
        return False


class TokenTest(unittest.TestCase):
    """O token de longa duração do `claude setup-token`: lido sem eco, gravado 0600, nunca mostrado."""

    def test_le_o_token_da_entrada_que_nao_e_terminal(self):
        self.assertEqual(aparelho.ler_token(EntradaFalsa(f"  {TOKEN_FALSO}\n")), TOKEN_FALSO)

    def test_no_terminal_le_sem_eco(self):
        terminal = mock.Mock(isatty=lambda: True)
        with mock.patch.object(aparelho.getpass, "getpass", return_value=TOKEN_FALSO) as sem_eco:
            self.assertEqual(aparelho.ler_token(terminal), TOKEN_FALSO)
        sem_eco.assert_called_once()
        terminal.readline.assert_not_called()

    def test_chave_de_api_ou_lixo_e_recusado_sem_mostrar_o_que_veio(self):
        for ruim in ("sk-ant-api03-" + "b" * 40, "lixo", "", TOKEN_FALSO + " outro"):
            with self.subTest(ruim=ruim[:12]), self.assertRaises(aparelho.Falta) as caso:
                aparelho.ler_token(EntradaFalsa(ruim + "\n"))
            if ruim:
                self.assertNotIn(ruim, str(caso.exception))

    def test_grava_0600_e_troca_o_anterior(self):
        casa = pathlib.Path(tempfile.mkdtemp()) / "contas" / "fabrica"
        destino = aparelho.gravar_token(casa, TOKEN_FALSO)
        self.assertEqual(destino, casa / "claude-oauth-token")
        self.assertEqual(destino.stat().st_mode & 0o777, 0o600)
        self.assertEqual(destino.read_text(), TOKEN_FALSO + "\n")
        aparelho.gravar_token(casa, TOKEN_FALSO.replace("a", "c"))
        self.assertEqual(destino.read_text().strip(), TOKEN_FALSO.replace("a", "c"))
        self.assertEqual(sorted(p.name for p in casa.iterdir()), ["claude-oauth-token"])

    def test_entrar_com_token_grava_e_confere_sem_abrir_o_login(self):
        home = pathlib.Path(tempfile.mkdtemp())
        chamadas = []

        def rodar(*args, **_k):
            chamadas.append(args)
            return ResultadoFalso(stdout='{"login": true, "assinatura": true, "api": false}')

        with mock.patch.object(aparelho, "base", lambda: home / ".fabrica"), \
                mock.patch.object(aparelho, "_garantir_imagem"), \
                mock.patch.object(aparelho, "_binarios", return_value={"claude": "/opt/claude/claude-9"}), \
                mock.patch.object(aparelho, "_rodar", rodar), \
                mock.patch.object(aparelho, "ler_token", return_value=TOKEN_FALSO), \
                mock.patch("builtins.print") as impresso:
            self.assertEqual(aparelho.principal(["entrar", "fabrica", "claude", "--token"]), 0)
        arquivo = home / ".fabrica" / "contas" / "fabrica" / "claude-oauth-token"
        self.assertEqual(arquivo.read_text().strip(), TOKEN_FALSO)
        self.assertEqual(len(chamadas), 1)
        self.assertEqual(chamadas[0][-2:], ("conferir", "claude"))
        self.assertNotIn("-it", chamadas[0])
        self.assertNotIn(TOKEN_FALSO, " ".join(str(c) for c in impresso.call_args_list) + " ".join(chamadas[0]))

    def test_token_so_no_claude(self):
        with mock.patch("sys.stderr", io.StringIO()) as erro:
            self.assertEqual(aparelho.principal(["entrar", "fabrica-codex", "codex", "--token"]), 1)
        self.assertIn("só do Claude", erro.getvalue())
