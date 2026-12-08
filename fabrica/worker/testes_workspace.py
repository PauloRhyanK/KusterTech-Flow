import pathlib
import subprocess
import tempfile
import unittest
from unittest import mock

import workspace

EX1 = "11111111-aaaa-4bbb-8ccc-000000000001"
EX2 = "11111111-aaaa-4bbb-8ccc-000000000002"


def git(*args, cwd):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        base = pathlib.Path(tempfile.mkdtemp())
        self.remoto = base / "remoto.git"
        git("init", "-q", "--bare", "-b", "main", str(self.remoto), cwd=base)
        semente = base / "semente"
        git("clone", "-q", str(self.remoto), str(semente), cwd=base)
        (semente / "LEIA.md").write_text("oi\n")
        (semente / "velho.txt").write_text("v\n")
        git("add", "LEIA.md", "velho.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "inicio", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        self.ws = workspace.Workspace(base / "raiz")
        self.url = str(self.remoto)

    def preparar(self, execucao=EX1):
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", execucao)
        self.ws.levar_ao_agente(c)
        return c

    def agente(self, c):
        return self.ws.agente.pasta(c.execucao_id)

    def test_agente_recebe_so_os_arquivos_sem_git(self):
        c = self.preparar()
        self.assertTrue((self.agente(c) / "LEIA.md").exists())
        self.assertFalse((self.agente(c) / ".git").exists())
        self.assertFalse(self.ws.tem_mudancas(c))

    def test_entrega_leva_criados_alterados_e_removidos(self):
        c = self.preparar()
        (self.agente(c) / "novo.txt").write_text("x\n")
        (self.agente(c) / "LEIA.md").write_text("mudou\n")
        (self.agente(c) / "velho.txt").unlink()
        self.assertTrue(self.ws.tem_mudancas(c))
        sha = self.ws.entregar(c, "fabrica/abc", "feat: novo", self.url)
        self.assertEqual(git("rev-parse", "fabrica/abc", cwd=self.remoto), sha)
        arquivos = git("ls-tree", "-r", "--name-only", "fabrica/abc", cwd=self.remoto).split()
        self.assertEqual(sorted(arquivos), ["LEIA.md", "novo.txt"])
        self.assertEqual(git("log", "-1", "--format=%an", "fabrica/abc", cwd=self.remoto), "Fábrica KusterTech")

    def test_arquivos_mudados_inclui_novo_apagado_e_renomeado(self):
        (self.remoto.parent / "semente" / "a.txt").write_text("a\n")
        semente = self.remoto.parent / "semente"
        git("add", "a.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        c = self.preparar()
        (self.agente(c) / "novo.txt").write_text("x\n")
        (self.agente(c) / "velho.txt").unlink()
        (self.agente(c) / "b").mkdir()
        (self.agente(c) / "a.txt").rename(self.agente(c) / "b" / "ç d.txt")
        self.assertTrue(self.ws.tem_mudancas(c))
        self.assertEqual(
            set(self.ws.arquivos_mudados(c, "main")), {"novo.txt", "velho.txt", "a.txt", "b/ç d.txt"}
        )

    def test_commit_local_e_desfazer(self):
        c = self.preparar()
        antes = self.ws.head(c)
        (self.agente(c) / "novo.txt").write_text("x\n")
        self.assertTrue(self.ws.tem_mudancas(c))
        sha = self.ws.commitar_local(c, "teste")
        self.assertEqual(self.ws.head(c), sha)
        self.assertNotEqual(sha, antes)
        self.ws.desfazer_commit_local(c)
        self.assertEqual(self.ws.head(c), antes)
        self.assertEqual(self.ws.arquivos_mudados(c, "main"), ["novo.txt"])
        self.assertEqual(git("branch", "--list", "fabrica/abc", cwd=self.remoto), "")  # nada saiu da máquina

    def test_branch_sem_pr_com_a_base_andando_so_lista_o_que_a_etapa_mudou(self):
        semente = self.remoto.parent / "semente"
        git("checkout", "-qb", "fabrica/abc", cwd=semente)
        (semente / "etapa.txt").write_text("e\n")
        git("add", "etapa.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "etapa", cwd=semente)
        git("push", "-q", "origin", "fabrica/abc", cwd=semente)
        git("checkout", "-q", "main", cwd=semente)
        (semente / "base.txt").write_text("b\n")
        git("add", "base.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        c = self.preparar()  # a branch existe (sobrou de um push sem PR); não há merge da base
        (self.agente(c) / "etapa.txt").write_text("mudou\n")
        self.assertTrue(self.ws.tem_mudancas(c))
        self.assertEqual(self.ws.arquivos_mudados(c, "main"), ["etapa.txt"])

    def test_desfazer_commit_local_mantem_o_merge_da_base(self):
        semente = self.remoto.parent / "semente"
        git("checkout", "-qb", "fabrica/abc", cwd=semente)
        (semente / "etapa.txt").write_text("e\n")
        git("add", "etapa.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "etapa", cwd=semente)
        git("push", "-q", "origin", "fabrica/abc", cwd=semente)
        git("checkout", "-q", "main", cwd=semente)
        (semente / "base.txt").write_text("b\n")
        git("add", "base.txt", cwd=semente)
        git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base", cwd=semente)
        git("push", "-q", "origin", "main", cwd=semente)
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        self.assertEqual(self.ws.juntar_base(c, "main"), [])
        self.ws.levar_ao_agente(c)
        (self.agente(c) / "etapa.txt").write_text("mudou\n")
        self.assertTrue(self.ws.tem_mudancas(c))
        self.ws.commitar_local(c, "checagem")
        self.ws.desfazer_commit_local(c)
        self.assertNotIn("base.txt", self.ws.arquivos_mudados(c, "main"))  # o que veio da base não vira mudança da etapa
        sha = self.ws.entregar(c, "fabrica/abc", "entrega", self.url)
        pais = git("rev-list", "--parents", "-n1", sha, cwd=self.remoto).split()
        self.assertEqual(len(pais), 3)  # a entrega continua sendo o merge com a base

    def test_repositorio_aninhado_criado_pelo_agente_nao_entra(self):
        c = self.preparar()
        (self.agente(c) / "sub" / ".git").mkdir(parents=True)
        (self.agente(c) / "sub" / ".git" / "config").write_text("[core]\n")
        (self.agente(c) / "sub" / "a.txt").write_text("a\n")
        self.ws.tem_mudancas(c)
        self.ws.entregar(c, "fabrica/abc", "sub", self.url)
        arquivos = git("ls-tree", "-r", "--name-only", "fabrica/abc", cwd=self.remoto).split()
        self.assertIn("sub/a.txt", arquivos)
        self.assertNotIn("sub/.git/config", arquivos)

    def test_atalho_para_fora_plantado_pelo_agente_nao_entra(self):
        c = self.preparar()
        segredo = self.ws.raiz / "segredo"
        segredo.write_text("token")
        (self.agente(c) / "vaza").symlink_to(segredo)
        with self.assertRaises(Exception):
            self.ws.tem_mudancas(c)
        self.assertFalse((c.limpa / "vaza").exists())

    def test_pacote_do_agente_com_git_e_recusado_e_a_limpa_continua_intacta(self):
        import io
        import tarfile

        c = self.preparar()
        pacote = io.BytesIO()
        with tarfile.open(fileobj=pacote, mode="w") as tar:
            dados = b"gitdir: /tmp/maligno"
            info = tarfile.TarInfo(".git")
            info.size = len(dados)
            tar.addfile(info, io.BytesIO(dados))
        self.ws.agente.entregar = lambda _id: pacote.getvalue()
        with self.assertRaises(Exception):
            self.ws.tem_mudancas(c)
        self.assertEqual(self.ws.head(c), git("rev-parse", "main", cwd=self.remoto))

    def test_hooks_nao_rodam_na_entrega(self):
        c = self.preparar()
        hooks = pathlib.Path(git("rev-parse", "--git-common-dir", cwd=c.limpa))
        if not hooks.is_absolute():
            hooks = c.limpa / hooks
        marca = c.limpa.parent / "hook-rodou"
        for nome in ("pre-commit", "pre-push", "post-commit"):
            h = hooks / "hooks" / nome
            h.parent.mkdir(parents=True, exist_ok=True)
            h.write_text(f"#!/bin/sh\ntouch {marca}\n")
            h.chmod(0o755)
        (self.agente(c) / "n.txt").write_text("n\n")
        self.ws.tem_mudancas(c)
        self.ws.entregar(c, "fabrica/abc", "n", self.url)
        self.assertFalse(marca.exists())

    def test_branch_existente_continua_de_onde_parou(self):
        c = self.preparar()
        (self.agente(c) / "a.txt").write_text("a\n")
        self.ws.tem_mudancas(c)
        self.ws.entregar(c, "fabrica/abc", "a", self.url)
        self.ws.limpar(c)
        c2 = self.preparar(EX2)
        self.assertTrue((self.agente(c2) / "a.txt").exists())

    def _divergir(self, no_branch: dict, na_base: dict):
        """Branch `fabrica/abc` com `no_branch` e a base `main` andando com `na_base`, as duas no remoto."""
        trabalho = pathlib.Path(tempfile.mkdtemp()) / "t"
        git("clone", "-q", str(self.remoto), str(trabalho), cwd=trabalho.parent)
        cfg = ["-c", "user.name=t", "-c", "user.email=t@t"]
        git("checkout", "-qb", "fabrica/abc", cwd=trabalho)
        for nome, texto in no_branch.items():
            (trabalho / nome).write_text(texto)
        git("add", "-A", cwd=trabalho)
        git(*cfg, "commit", "-qm", "branch", cwd=trabalho)
        git("push", "-q", "origin", "fabrica/abc", cwd=trabalho)
        git("checkout", "-q", "main", cwd=trabalho)
        if not na_base:
            return
        for nome, texto in na_base.items():
            (trabalho / nome).write_text(texto)
        git("add", "-A", cwd=trabalho)
        git(*cfg, "commit", "-qm", "base", cwd=trabalho)
        git("push", "-q", "origin", "main", cwd=trabalho)

    def _base_no_branch(self) -> bool:
        return subprocess.run(
            ["git", "merge-base", "--is-ancestor", "main", "fabrica/abc"], cwd=self.remoto
        ).returncode == 0

    def test_juntar_base_sem_conflito_entra_na_entrega(self):
        self._divergir({"etapa.txt": "e\n"}, {"base.txt": "b\n"})
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        self.assertEqual(self.ws.juntar_base(c, "main"), [])
        self.ws.levar_ao_agente(c)
        self.assertTrue((self.agente(c) / "base.txt").exists())
        self.assertTrue(self.ws.tem_mudancas(c))  # a base juntada, mesmo sem o agente mudar nada
        self.ws.entregar(c, "fabrica/abc", "fabrica: atualiza com a base", self.url)
        self.assertTrue(self._base_no_branch())
        self.assertEqual(self.ws.arquivos_do_diff(c, "main"), ["etapa.txt"])

    def test_juntar_base_com_conflito_entrega_os_marcadores_e_aceita_a_resolucao(self):
        self._divergir({"LEIA.md": "do branch\n"}, {"LEIA.md": "da base\n"})
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        self.assertEqual(self.ws.juntar_base(c, "main"), ["LEIA.md"])
        self.ws.levar_ao_agente(c)
        self.assertIn("<<<<<<<", (self.agente(c) / "LEIA.md").read_text())
        (self.agente(c) / "LEIA.md").write_text("da base e do branch\n")
        self.assertTrue(self.ws.tem_mudancas(c))
        self.assertEqual(self.ws.conflitos_restantes(c, ["LEIA.md"]), [])
        self.ws.entregar(c, "fabrica/abc", "fabrica: resolve o conflito", self.url)
        self.assertTrue(self._base_no_branch())
        self.assertEqual(git("show", "fabrica/abc:LEIA.md", cwd=self.remoto), "da base e do branch")

    def test_conflito_em_arquivo_com_acento_e_apontado_pelo_nome_real(self):
        self._divergir({"ação.md": "do branch\n"}, {"ação.md": "da base\n"})
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        conflitos = self.ws.juntar_base(c, "main")
        self.assertEqual(conflitos, ["ação.md"])
        self.ws.levar_ao_agente(c)
        self.assertTrue(self.ws.tem_mudancas(c))
        self.assertEqual(self.ws.conflitos_restantes(c, conflitos), ["ação.md"])

    def test_conflito_sem_resolver_e_apontado(self):
        self._divergir({"LEIA.md": "do branch\n"}, {"LEIA.md": "da base\n"})
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        conflitos = self.ws.juntar_base(c, "main")
        self.ws.levar_ao_agente(c)
        self.assertTrue(self.ws.tem_mudancas(c))
        self.assertEqual(self.ws.conflitos_restantes(c, conflitos), ["LEIA.md"])

    def test_juntar_base_numa_maquina_sem_identidade_do_git(self):
        # a oficina não tem user.name/email e o git recusa adivinhar: o merge tem que levar o AUTOR, como o commit
        self._divergir({"etapa.txt": "e\n"}, {"base.txt": "b\n"})
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        git("config", "user.useConfigOnly", "true", cwd=self.ws._espelho("dono/repo"))
        self.assertEqual(self.ws.juntar_base(c, "main"), [])

    def test_juntar_base_ja_em_dia_nao_muda_nada(self):
        self._divergir({"etapa.txt": "e\n"}, {})
        c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1)
        self.assertEqual(self.ws.juntar_base(c, "main"), [])
        self.ws.levar_ao_agente(c)
        self.assertFalse(self.ws.tem_mudancas(c))

    def test_limpar_e_limpar_tudo(self):
        c = self.preparar()
        self.ws.limpar(c)
        self.assertFalse(self.agente(c).exists() or c.limpa.exists())
        c = self.preparar(EX2)
        self.ws.limpar_tudo()
        self.assertFalse(self.agente(c).exists() or c.limpa.exists())

    def test_preparar_de_novo_a_mesma_execucao_recomeca_limpo(self):
        c = self.preparar()
        (self.agente(c) / "lixo.txt").write_text("x")
        c = self.preparar()
        self.assertFalse((self.agente(c) / "lixo.txt").exists())

    def test_id_invalido_e_recusado(self):
        with self.assertRaises(Exception):
            self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", "../../x")

    def test_credencial_nao_vai_em_argumento_nem_fica_em_arquivo(self):
        chamadas = []
        original = subprocess.run

        def espiar(args, *a, **k):
            chamadas.append((list(args), dict(k.get("env") or {})))
            return original(args, *a, **k)

        cab = workspace.cabecalho_do_token("segredo123")
        with mock.patch.object(workspace.subprocess, "run", espiar):
            c = self.ws.preparar(self.url, "dono/repo", "fabrica/abc", "main", EX1, cab)
            self.ws.levar_ao_agente(c)
            (self.agente(c) / "n.txt").write_text("n")
            self.ws.tem_mudancas(c)
            self.ws.entregar(c, "fabrica/abc", "n", self.url, cab)
        segredo = cab.split()[-1]
        self.assertFalse(any(segredo in " ".join(args) for args, _ in chamadas))
        self.assertTrue(any(segredo in env.get("GIT_CONFIG_VALUE_0", "") for _, env in chamadas))
        for arquivo in self.ws.raiz.rglob("*"):
            if arquivo.is_file():
                self.assertNotIn(segredo.encode(), arquivo.read_bytes(), str(arquivo))

    def test_git_tem_prazo(self):
        with mock.patch.object(workspace.subprocess, "run", side_effect=subprocess.TimeoutExpired("git", 1)):
            with self.assertRaises(workspace.ErroDeGit):
                self.preparar()


class AgenteEmCaixaTest(unittest.TestCase):
    def setUp(self):
        self.agente = workspace.AgenteEmCaixa("fabrica-reserva", "/casa/contas", "fabrica-agente", "/raiz/w2", vaga=2)

    def test_cada_chamada_e_um_docker_run_so_com_o_volume_e_o_login_da_conta(self):
        chamadas = []

        def espiar(args, *a, **k):
            chamadas.append(list(args))
            return subprocess.CompletedProcess(args, 0, b'{"login": true, "assinatura": true}', b"")

        with mock.patch.object(workspace.subprocess, "run", espiar):
            self.agente.conferir("claude")
        comando = chamadas[0]
        self.assertEqual(comando[:2], ["docker", "run"])
        self.assertEqual(comando[-4:], ["fabrica-agente", "/usr/local/sbin/fabrica-agente", "conferir", "claude"])
        self.assertEqual(comando[comando.index("--user") + 1], "fabrica-2")
        montagens = [comando[i + 1] for i, a in enumerate(comando) if a == "-v"]
        self.assertEqual(montagens, [
            f"{self.agente.volume}:/srv/fabrica-agente-fabrica-2",
            "/casa/contas/fabrica-reserva:/home/fabrica-2",
        ])
        # nada do aparelho além disso: sem privilégio, sem o socket do Docker, sem rede do host
        for proibido in ("--privileged", "--network", "--pid", "--cap-add"):
            self.assertNotIn(proibido, comando)
        self.assertNotIn("docker.sock", " ".join(comando))
        self.assertEqual(comando[comando.index("--cap-drop") + 1], "ALL")
        self.assertIn("no-new-privileges", comando)

    def test_montagem_extra_vira_v_com_modo(self):
        comando = self.agente._prefixo(montagens=(("/run/e/s.sock", "/run/estudio/ferramentas.sock", "rw"),
                                                  ("/x/saida", "/run/estudio/saida", "ro")))
        montagens = [comando[i + 1] for i, a in enumerate(comando) if a == "-v"]
        self.assertEqual(montagens[2:], ["/run/e/s.sock:/run/estudio/ferramentas.sock:rw", "/x/saida:/run/estudio/saida:ro"])
        self.assertLess(comando.index("-v", len(comando) - 12), comando.index("fabrica-agente"))

    def test_montagem_fora_de_run_estudio_e_recusada(self):
        for destino, modo in (("/etc", "ro"), ("/run/estudio/../etc", "ro"), ("/run/estudio", "ro"),
                              ("/run/estudio/a:b", "ro"), ("/run/estudio/a", "rwx")):
            with self.subTest(destino=destino), self.assertRaises(ValueError):
                self.agente._prefixo(montagens=(("/x", destino, modo),))

    def test_comando_da_sessao_usa_o_subcomando_sessao(self):
        ideia = "22222222-2222-4222-8222-222222222222"
        comando, cwd = self.agente.comando_da_sessao(ideia, ["/opt/claude/claude-2", "-p"],
                                                     (("/x", "/run/estudio/ferramentas.sock", "rw"),))
        self.assertEqual(comando[-4:], ["sessao", ideia, "/opt/claude/claude-2", "-p"])
        self.assertIn("/x:/run/estudio/ferramentas.sock:rw", comando)
        self.assertEqual(cwd, "/")
        with self.assertRaises(ValueError):
            self.agente.comando_da_sessao("../x", ["/opt/claude/claude-2"], ())

    def test_o_comando_do_executor_passa_pela_caixa(self):
        comando, cwd = self.agente.comando("11111111-1111-4111-8111-111111111111", ["/opt/claude/claude-2", "-p"])
        self.assertEqual(cwd, "/")
        self.assertEqual(comando[-4:], ["rodar", "11111111-1111-4111-8111-111111111111", "/opt/claude/claude-2", "-p"])
        self.assertEqual(comando[:2], ["docker", "run"])
        # só a caixa do executor leva o rótulo que o `matar` procura
        self.assertEqual(comando[comando.index("--label") + 1], "fabrica.agente=/raiz/w2")
        self.assertNotIn("--label", self.agente._prefixo())

    def test_workers_diferentes_tem_volume_e_rotulo_proprios_e_a_mesma_pasta_de_login(self):
        outro = workspace.AgenteEmCaixa("fabrica-reserva", "/casa/contas", "fabrica-agente", "/raiz/w1", vaga=1)
        self.assertNotEqual(outro.volume, self.agente.volume)
        self.assertNotEqual(outro.rotulo, self.agente.rotulo)
        self.assertEqual(outro.casa, self.agente.casa)

    def test_matar_derruba_so_as_caixas_deste_worker(self):
        chamadas = []

        def espiar(args, *a, **k):
            chamadas.append(list(args))
            return subprocess.CompletedProcess(args, 0, "abc\ndef\n" if args[1] == "ps" else "", "")

        with mock.patch.object(workspace.subprocess, "run", espiar):
            self.agente.matar()
        self.assertEqual(chamadas, [
            ["docker", "ps", "-q", "--filter", "label=fabrica.agente=/raiz/w2"],
            ["docker", "kill", "abc", "def"],
        ])

    def test_token_da_conta_vem_da_pasta_dela(self):
        valor = "sk-ant-oat01-" + "t" * 40
        with tempfile.TemporaryDirectory() as contas:
            agente = workspace.AgenteEmCaixa("fabrica", contas, "fabrica-agente", "/raiz")
            self.assertIsNone(agente.token())
            agente.casa.mkdir()
            (agente.casa / "claude-oauth-token").write_text(valor + "\n")
            self.assertEqual(agente.token(), valor)

    def test_vaga_ate_o_teto_do_aparelho(self):
        agente = workspace.AgenteEmCaixa("fabrica", "/casa/contas", "fabrica-agente", "/raiz", vaga=12)
        self.assertEqual(agente.usuario, "fabrica-12")

    def test_conta_ou_vaga_invalida_e_recusada(self):
        for conta, vaga in (("../x", 1), ("root; rm", 1), ("fabrica", 0), ("fabrica", 13)):
            with self.assertRaises(ValueError):
                workspace.AgenteEmCaixa(conta, "/casa/contas", "fabrica-agente", "/raiz", vaga=vaga)


class AgenteIsoladoTest(unittest.TestCase):
    def setUp(self):
        self.chamadas = []
        self.agente = workspace.AgenteIsolado("fabrica", auxiliar="/usr/local/sbin/fabrica-agente")

    def espiar(self, args, *a, **k):
        self.chamadas.append((list(args), k.get("input")))
        return subprocess.CompletedProcess(args, 0, b"PACOTE", b"")

    def test_conferir_pede_ao_auxiliar_da_conta_e_le_so_os_booleanos(self):
        def responder(args, *a, **k):
            self.chamadas.append(list(args))
            return subprocess.CompletedProcess(args, 0, b'{"login": true, "assinatura": "sim", "x": 1}', b"")

        reserva = workspace.AgenteIsolado("fabrica-reserva", auxiliar="/usr/local/sbin/fabrica-agente")
        with mock.patch.object(workspace.subprocess, "run", responder):
            self.assertEqual(reserva.conferir("claude"), {"login": True, "assinatura": False, "api": False})
        self.assertEqual(
            self.chamadas, [["sudo", "-n", "-u", "fabrica-reserva", "/usr/local/sbin/fabrica-agente", "conferir", "claude"]]
        )

    def test_conferir_repassa_o_api_do_auxiliar(self):
        """Revisão final C1: sem o `api`, a conta da chave nunca seria declarada no agente isolado."""
        def responder(args, *a, **k):
            return subprocess.CompletedProcess(args, 0, b'{"login": false, "assinatura": false, "api": true}', b"")

        conta_api = workspace.AgenteIsolado("fabrica-api", auxiliar="/usr/local/sbin/fabrica-agente")
        with mock.patch.object(workspace.subprocess, "run", responder):
            self.assertEqual(conta_api.conferir("claude"), {"login": False, "assinatura": False, "api": True})

    def test_tudo_passa_pelo_auxiliar_via_sudo(self):
        with mock.patch.object(workspace.subprocess, "run", self.espiar):
            self.agente.receber(EX1, b"tar")
            self.assertEqual(self.agente.entregar(EX1), b"PACOTE")
            self.agente.limpar(EX1)
            self.agente.matar()
        prefixo = ["sudo", "-n", "-u", "fabrica", "/usr/local/sbin/fabrica-agente"]
        self.assertEqual(
            self.chamadas,
            [
                ([*prefixo, "preparar", EX1], b"tar"),
                ([*prefixo, "entregar", EX1], b""),
                ([*prefixo, "limpar", EX1], b""),
                ([*prefixo, "matar"], b""),
            ],
        )

    def test_comando_roda_pelo_auxiliar_fora_da_pasta(self):
        cmd, cwd = self.agente.comando(EX1, ["/opt/claude/claude-2", "-p", "x"])
        self.assertEqual(cmd[:7], ["sudo", "-n", "-u", "fabrica", "/usr/local/sbin/fabrica-agente", "rodar", EX1])
        self.assertEqual(cwd, "/")

    def test_auxiliar_que_achou_o_token_no_pacote_vira_chave_no_pacote(self):
        codigo = workspace.fabrica_agente.CODIGO_SEGREDO_NO_PACOTE
        with mock.patch.object(workspace.subprocess, "run", return_value=subprocess.CompletedProcess([], codigo, b"", b"")):
            with self.assertRaises(workspace.ChaveNoPacote):
                self.agente.entregar(EX1)

    def test_falha_do_auxiliar_vira_erro_sem_detalhe(self):
        with mock.patch.object(
            workspace.subprocess, "run", return_value=subprocess.CompletedProcess([], 2, b"", b"segredo")
        ):
            with self.assertRaises(workspace.ErroDoAgente) as ctx:
                self.agente.entregar(EX1)
        self.assertNotIn("segredo", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
