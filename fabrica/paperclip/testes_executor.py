import hmac
import json
import signal
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import executor
from executor import executar_reserva, pacote_da_tarefa


DEMANDA = "75b039aa-ed44-4d46-ac17-7897b82b4a70"
TAREFA = "975dbfee-1067-4036-b351-5380434672b7"
EMPRESA = "83ad3c55-8aff-4140-9f43-7b0fcd5e22ca"
CHAVE = bytes([1]) * 32


class ExecutorPaperclipTest(unittest.TestCase):
    def test_guardiao_mata_a_sessao_quando_o_consumidor_desaparece(self):
        with subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("executor.py")), "--guardiao",
             sys.executable, "-c", 'import time; print("iniciou", flush=True); time.sleep(60)'],
            start_new_session=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        ) as guardiao:
            try:
                self.assertEqual(guardiao.stdout.readline().strip(), "iniciou")
                guardiao.stdin.close()
                self.assertEqual(guardiao.wait(timeout=5), -signal.SIGKILL)
            finally:
                if guardiao.poll() is None:
                    guardiao.kill()

    def test_guardiao_preserva_sucesso_do_filho_com_consumidor_vivo(self):
        with subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("executor.py")), "--guardiao",
             sys.executable, "-c", "pass"],
            start_new_session=True, stdin=subprocess.PIPE, stderr=subprocess.PIPE,
        ) as guardiao:
            try:
                self.assertEqual(guardiao.wait(timeout=5), 0, guardiao.stderr.read())
            finally:
                if guardiao.poll() is None:
                    guardiao.kill()

    def test_aceita_somente_pacote_coerente_de_repositorio_permitido(self):
        mensagem = json.dumps({
            "protocolo": "flow.paperclip.v1", "demanda": DEMANDA, "empresa": EMPRESA,
            "canal": "flow", "repositorio": "Time/Produto", "escopo": "rodar o teste",
        })
        issue = {
            "id": TAREFA, "companyId": EMPRESA, "channel": "flow",
            "kvLabels": {"flow.demanda": DEMANDA, "flow.ready": "true"},
            "description": json.dumps({
                "mensagem": mensagem, "assinatura": hmac.digest(CHAVE, mensagem.encode(), "sha256").hex(),
            }),
        }
        repos = {"time/produto": Path(".")}
        self.assertEqual(pacote_da_tarefa(issue, EMPRESA, "flow", repos, CHAVE)["demanda"], DEMANDA)
        with self.assertRaises(ValueError):
            pacote_da_tarefa(issue, EMPRESA, "outro", repos, CHAVE)
        with self.assertRaises(ValueError):
            pacote_da_tarefa(issue, EMPRESA, "flow", {}, CHAVE)
        with self.assertRaises(ValueError):
            pacote_da_tarefa(issue, EMPRESA, "flow", repos, bytes(32))

    def _renovacoes(self, respostas, relogio):
        """Roda uma reserva em que `rodar` renova uma vez; devolve o que a renovação respondeu."""
        visto = []
        api = Mock(side_effect=respostas)
        claim = {"issue": {"id": TAREFA}, "claimEpoch": 3, "claimToken": "teste"}
        with patch.object(executor.time, "monotonic", side_effect=relogio):
            executar_reserva(api, claim, lambda renovar: visto.append(renovar()), CHAVE)
        return visto

    def test_uma_renovacao_lenta_nao_perde_a_reserva_que_ainda_vale(self):
        for status in (0, 503):
            with self.subTest(status=status):
                respostas = [(200, None), (status, None), (200, None), (200, None)]
                self.assertEqual(self._renovacoes(respostas, iter([0, 1, 5, 9, 10, 11, 12])), [True])

    def test_falha_de_rede_alem_da_validade_perde_a_reserva(self):
        respostas = [(200, None), (0, None)]
        self.assertEqual(self._renovacoes(respostas, iter([0, 0, 25, 26, 27])), [False])

    def test_falhas_seguidas_nao_estendem_a_validade(self):
        visto = []
        api = Mock(side_effect=[(200, None), (503, None), (503, None)])
        claim = {"issue": {"id": TAREFA}, "claimEpoch": 3, "claimToken": "teste"}
        with patch.object(executor.time, "monotonic", side_effect=iter([0, 1, 5, 6, 24, 25])):
            executar_reserva(api, claim, lambda renovar: visto.extend([renovar(), renovar()]), CHAVE)
        self.assertEqual(visto, [True, False])

    def test_conexao_derrubada_conta_como_falha_de_rede(self):
        with patch.object(executor, "build_opener") as abridor:
            abridor.return_value.open.side_effect = ConnectionResetError()
            self.assertEqual(executor.cliente("https://paperclip.local", "x")("/a", {}), (0, None))

    def test_perda_da_reserva_na_ultima_renovacao_impede_resultado(self):
        api = Mock(side_effect=[(200, None), (409, None)])
        rodar = Mock(return_value={"resumo": "ok"})
        claim = {"issue": {"id": TAREFA}, "claimEpoch": 3, "claimToken": "teste"}
        self.assertFalse(executar_reserva(api, claim, rodar, CHAVE))
        self.assertEqual([chamada.args[0].split("/")[-1] for chamada in api.call_args_list], ["renew", "renew"])

    def test_conclusao_usa_somente_a_reserva_do_paperclip(self):
        api = Mock(return_value=(200, None))
        claim = {"issue": {"id": TAREFA}, "claimEpoch": 3, "claimToken": "teste"}
        self.assertTrue(executar_reserva(api, claim, lambda renovar: {"resumo": "ok"}, CHAVE))
        rota, dados = api.call_args.args
        self.assertEqual(rota, f"/issues/{TAREFA}/claim/complete")
        self.assertEqual(dados["claimEpoch"], 3)

    def test_perfil_le_o_codex_do_projeto_sem_permitir_escrita(self):
        # ".codex" é pasta protegida pelo Codex: negar quebra o sandbox (bwrap) antes da sessão abrir.
        perfil = " ".join(executor.perfil_de_permissoes("/repo/.git"))
        self.assertIn('".codex"="read"', perfil)
        self.assertNotIn('".codex"="deny"', perfil)
        self.assertIn('"~/.codex"="deny"', perfil)

    def test_copia_as_dependencias_do_checkout_de_referencia(self):
        with tempfile.TemporaryDirectory() as raiz:
            origem, destino = Path(raiz, "origem"), Path(raiz, "destino")
            for pasta in ("node_modules/a", "front/node_modules/b", "solta/node_modules/c"):
                (origem / pasta).mkdir(parents=True)
            (origem / "front/node_modules/b/x.js").write_text("x")
            (destino / "front").mkdir(parents=True)
            renovar = Mock(return_value=True)
            copiadas = []
            self.assertTrue(executor.copiar_dependencias(origem, destino, renovar, copiadas))
            self.assertEqual(renovar.call_count, len(copiadas))
            self.assertEqual(sorted(copiadas), [destino / "front/node_modules", destino / "node_modules"])
            self.assertEqual((destino / "front/node_modules/b/x.js").read_text(), "x")
            self.assertTrue((destino / "node_modules/a").is_dir())
            self.assertFalse((destino / "solta").exists())

    def test_copia_interrompida_pela_perda_da_reserva(self):
        with tempfile.TemporaryDirectory() as raiz:
            origem, destino = Path(raiz, "origem"), Path(raiz, "destino")
            (origem / "node_modules").mkdir(parents=True)
            destino.mkdir()
            copiadas = []
            self.assertFalse(executor.copiar_dependencias(origem, destino, lambda: False, copiadas))
            self.assertFalse((destino / "node_modules").exists())

    def test_apaga_as_dependencias_copiadas_mesmo_quando_a_execucao_falha(self):
        def copiar(origem, destino, renovar, copiadas):
            alvo = destino / "node_modules"
            alvo.mkdir(parents=True)
            copiadas.append(alvo)
            return True

        with patch.object(executor, "copiar_dependencias", side_effect=copiar), \
                patch.object(executor.shutil, "rmtree") as apagar:
            with self.assertRaisesRegex(ValueError, "commit"):
                self._rodar(alterados=["src/a.ts"], commit=b"outro")
        self.assertIn("node_modules", [Path(c.args[0]).name for c in apagar.call_args_list])

    def _rodar(self, alterados=(), commit=b"base", vinculos=(200,), renovar=None):
        """Roda `rodar_tarefa` com git, Codex e Flow simulados; devolve (resultado, conferir)."""
        def git(pasta, *args):
            if args[:2] == ("rev-parse", "--verify"):
                return b"base\n"
            if args[:2] == ("rev-parse", "HEAD"):
                return commit + b"\n"
            if args[:2] == ("diff", "--name-only"):
                return b"".join(a.encode() + b"\0" for a in alterados)
            return b""

        conferir = Mock(side_effect=[(status, None) for status in vinculos])
        issue = {"id": TAREFA, "createdAt": "2026-12-13T10:00:00+00:00"}
        pacote = {"demanda": DEMANDA, "repositorio": "time/produto", "escopo": "x"}
        with tempfile.TemporaryDirectory() as estado:
            args = SimpleNamespace(empresa=EMPRESA, canal="flow", chave_pacote=CHAVE,
                                   flow_url="http://flow.local", estado=Path(estado), ecc_tdd=None)
            with patch.object(executor, "pacote_da_tarefa", return_value=pacote), \
                    patch.object(executor, "cliente", return_value=conferir), \
                    patch.object(executor, "git", side_effect=git), \
                    patch.object(executor, "codex",
                                 return_value=({"resumo": "ok", "evidencias": []}, {"segundos": 1})), \
                    patch.object(executor.time, "sleep"):
                resultado = executor.rodar_tarefa(
                    issue, 1, renovar or (lambda: True), args, {"time/produto": Path(".")})
        return resultado, conferir

    def test_aceita_diff_pequeno_e_devolve_evidencias(self):
        resultado, _ = self._rodar(alterados=["src/a.ts"])
        self.assertEqual(resultado["resumo"], "ok")
        self.assertIn("git diff --check HEAD passou", resultado["evidencias"])

    def test_recusa_arquivos_protegidos(self):
        for caminho in (".env", ".env.local", "pasta/.git/config", ".fabrica/x", ".claude/x",
                        ".warren/x", ".agents/x", "chaves/id.pem", "a/b.key", "c.p12"):
            with self.subTest(caminho=caminho), self.assertRaisesRegex(ValueError, "protegido"):
                self._rodar(alterados=[caminho])

    def test_recusa_diff_com_mais_de_80_arquivos(self):
        self._rodar(alterados=[f"src/{i}.ts" for i in range(80)])
        with self.assertRaisesRegex(ValueError, "escopo"):
            self._rodar(alterados=[f"src/{i}.ts" for i in range(81)])

    def test_recusa_commit_alterado_pela_execucao(self):
        with self.assertRaisesRegex(ValueError, "commit"):
            self._rodar(alterados=["src/a.ts"], commit=b"outro")

    def test_espera_o_vinculo_com_409_e_segue_quando_confirmado(self):
        resultado, conferir = self._rodar(vinculos=(409, 409, 200))
        self.assertEqual(conferir.call_count, 3)
        self.assertIsNotNone(resultado)

    def test_vinculo_que_segue_em_409_recusa_a_tarefa(self):
        with self.assertRaisesRegex(ValueError, "vincula"):
            self._rodar(vinculos=(409, 409, 409))

    def test_vinculo_nao_confirmado_recusa_a_tarefa(self):
        with self.assertRaisesRegex(ValueError, "vincula"):
            self._rodar(vinculos=(404,))

    def test_perda_da_reserva_durante_a_espera_do_vinculo_abandona_sem_resultado(self):
        resultado, conferir = self._rodar(vinculos=(409, 409), renovar=lambda: False)
        self.assertIsNone(resultado)
        self.assertEqual(conferir.call_count, 1)


if __name__ == "__main__":
    unittest.main()
