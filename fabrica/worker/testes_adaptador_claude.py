import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
from datetime import datetime, timezone

import adaptador_claude as ad

FALSO = str(pathlib.Path(__file__).resolve().parent / "claude_falso.py")


class MontarComandoTest(unittest.TestCase):
    def test_pedido_vem_logo_depois_de_p_e_modelo_e_explicito(self):
        c = ad.montar_comando("claude", "faça x", "sonnet", "escrita")
        self.assertEqual(c[:3], ["claude", "-p", "Pedido da Fábrica:\nfaça x"])
        self.assertEqual(c[c.index("--model") + 1], "sonnet")
        self.assertEqual(c[c.index("--output-format") + 1], "stream-json")

    def test_max_custo_usd_so_entra_quando_informado(self):
        com = ad.montar_comando("claude", "x", "opus", "escrita", max_custo_usd=40.0)
        self.assertEqual(com[com.index("--max-budget-usd") + 1], "40.0")
        self.assertEqual(com[:3], ["claude", "-p", "Pedido da Fábrica:\nx"])
        self.assertNotIn("--max-budget-usd", ad.montar_comando("claude", "x", "opus", "escrita", max_custo_usd=None))
        self.assertNotIn("--max-budget-usd", ad.montar_comando("claude", "x", "opus", "leitura"))

    def test_pedido_que_parece_opcao_nao_vira_opcao(self):
        c = ad.montar_comando("claude", "--settings=/tmp/x.json", "m", "escrita")
        self.assertFalse(c[2].startswith("-"))

    def test_leitura_nega_escrita_e_escrita_permite_o_necessario(self):
        leitura = ad.montar_comando("claude", "x", "opus", "leitura")
        self.assertEqual(leitura[leitura.index("--permission-mode") + 1], "plan")
        negadas = leitura[leitura.index("--disallowedTools") + 1 :]
        for f in ("Edit", "Write", "NotebookEdit", "Bash"):
            self.assertIn(f, negadas)
        escrita = ad.montar_comando("claude", "x", "sonnet", "escrita")
        self.assertEqual(escrita[escrita.index("--permission-mode") + 1], "acceptEdits")
        self.assertIn("Bash", escrita[escrita.index("--allowedTools") + 1 :])

    def test_bloquear_acrescenta_web_search_e_web_fetch_ao_disallowed(self):
        c = ad.montar_comando("claude", "x", "opus", "leitura", bloquear=ad.FERRAMENTAS_DA_WEB)
        negadas = c[c.index("--disallowedTools") + 1 :]
        for f in ("Edit", "WebSearch", "WebFetch"):
            self.assertIn(f, negadas)
        self.assertNotIn("WebSearch", ad.montar_comando("claude", "x", "opus", "leitura"))

    def test_isolar_ignora_configuracao_e_mcp_do_repositorio_e_da_conta(self):
        c = ad.montar_comando("claude", "x", "opus", "leitura", isolar=True)
        self.assertEqual(c[c.index("--setting-sources") + 1], "")
        self.assertIn("--strict-mcp-config", c)
        self.assertNotIn("--mcp-config", c)
        self.assertNotIn("--setting-sources", ad.montar_comando("claude", "x", "opus", "leitura"))

    def test_permitir_e_mcp_config_proprio(self):
        c = ad.montar_comando(
            "claude", "x", "opus", "leitura", isolar=True, permitir=("WebSearch", "mcp__navegador"),
            mcp_config='{"mcpServers": {}}',
        )
        self.assertEqual(c[c.index("--mcp-config") + 1], '{"mcpServers": {}}')
        permitidas = c[c.index("--allowedTools") + 1 :]
        self.assertIn("WebSearch", permitidas)
        self.assertIn("mcp__navegador", permitidas)

    def test_resume_so_com_sessao(self):
        self.assertNotIn("--resume", ad.montar_comando("claude", "x", "m", "escrita"))
        c = ad.montar_comando("claude", "x", "m", "escrita", sessao="s1")
        self.assertEqual(c[c.index("--resume") + 1], "s1")

    def test_modo_desconhecido_e_recusado(self):
        with self.assertRaises(ValueError):
            ad.montar_comando("claude", "x", "m", "tudo")


class AmbienteTest(unittest.TestCase):
    def test_tira_credenciais_e_variaveis_da_fabrica(self):
        base = {
            "PATH": "/bin", "HOME": "/h", "LANG": "C", "GITHUB_TOKEN": "t", "GH_TOKEN": "t",
            "FABRICA_WORKER_TOKEN": "t", "AWS_SECRET": "t", "CLAUDE_CONFIG_DIR": "/c",
        }
        self.assertEqual(
            ad.ambiente_do_agente(base),
            {"PATH": "/bin", "HOME": "/h", "LANG": "C", "CLAUDE_CONFIG_DIR": "/c"},
        )


def _linha(evento: dict) -> str:
    return json.dumps(evento)


def _uso(id_, nome):
    return _linha({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": id_, "name": nome, "input": {}}]}})


def _retorno(id_, erro=False):
    return _linha({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": id_, "is_error": erro}]}})


class FerramentasUsadasTest(unittest.TestCase):
    def test_adaptador_conta_web_search_e_o_navegador_no_stream(self):
        saida = "\n".join([
            _uso("a", "WebSearch"), _retorno("a"),
            _uso("b", "WebSearch"), _retorno("b"),
            _uso("c", "mcp__playwright__browser_navigate"), _retorno("c"),
            _uso("d", "WebFetch"), _retorno("d"),
            _uso("e", "Read"), _retorno("e"),
            "linha que não é json",
        ])
        self.assertEqual(
            ad.ferramentas_usadas(saida),
            {"WebSearch": 2, "mcp__playwright__browser_navigate": 1, "WebFetch": 1},
        )

    def test_uso_negado_ou_com_erro_nao_conta(self):
        saida = "\n".join([_uso("a", "WebSearch"), _retorno("a", erro=True), _uso("b", "WebFetch"), _retorno("b")])
        self.assertEqual(ad.ferramentas_usadas(saida), {"WebFetch": 1})

    def test_contagem_limitada_e_evento_torto_ignorado(self):
        saida = "\n".join(
            [_uso(f"x{i}", "WebSearch") for i in range(80)]
            + [_linha({"type": "assistant", "message": "texto"}), _linha({"type": "assistant", "message": {"content": [1]}})]
        )
        self.assertEqual(ad.ferramentas_usadas(saida), {"WebSearch": ad.MAX_USOS_POR_FERRAMENTA})

    def test_classificar_guarda_as_ferramentas_usadas(self):
        saida = "\n".join([
            _uso("a", "WebSearch"), _retorno("a"),
            _linha({"type": "result", "is_error": False, "result": "ok", "session_id": "s"}),
        ])
        s = ad.classificar(0, saida, "", datetime(2026, 12, 1, tzinfo=timezone.utc))
        self.assertEqual(s.ferramentas, {"WebSearch": 1})


class RodarTest(unittest.TestCase):
    def setUp(self):
        self.cwd = tempfile.mkdtemp()
        self.agora = datetime(2026, 11, 28, 12, 0, tzinfo=timezone.utc)

    def rodar(self, pedido, prazo_s=30, cancelar=None, ambiente=None):
        comando = [sys.executable, FALSO, *ad.montar_comando("claude", pedido, "m", "escrita")[1:]]
        return ad.rodar(
            comando, self.cwd, ambiente or {"PATH": os.environ["PATH"]}, prazo_s,
            cancelar or threading.Event(), agora=lambda: self.agora,
        )

    def test_ok_traz_sessao_uso_e_custo(self):
        s = self.rodar("tudo certo")
        self.assertEqual(s.tipo, "ok")
        self.assertEqual(s.sessao, "sessao-falsa-1")
        self.assertEqual(s.uso, {"input_tokens": 10, "output_tokens": 5})
        self.assertEqual(s.custo_usd, 0.0123)
        self.assertTrue(s.texto.startswith("pronto"))

    def _leitor(self, tamanho_extra=False):
        # lê a primeira linha da entrada (a chave) e depois o resto; imprime os tamanhos como o `result` do Claude
        codigo = (
            "import sys,json;l=sys.stdin.buffer.readline();r=sys.stdin.buffer.read();"
            "print(json.dumps({'type':'result','is_error':False,'result':f'{len(l)}:{len(r)}','session_id':'s'}))"
        )
        return [sys.executable, "-c", codigo]

    def test_segredo_vai_pelo_pipe_e_nao_por_argumento_ambiente_nem_arquivo(self):
        chave = "sk-ant-teste-" + "a" * 24
        escritos, chamadas = [], []

        class Espia:
            def __init__(self, f):
                self.f = f

            def write(self, dados):
                escritos.append(dados)
                return self.f.write(dados)

            def __getattr__(self, nome):
                return getattr(self.f, nome)

            def __enter__(self):
                self.f.__enter__()
                return self

            def __exit__(self, *a):
                return self.f.__exit__(*a)

        original_tf, original_popen = tempfile.TemporaryFile, subprocess.Popen

        def popen(*a, **kw):
            chamadas.append((a, kw))
            return original_popen(*a, **kw)

        with mock.patch.object(ad.tempfile, "TemporaryFile", lambda *a, **kw: Espia(original_tf(*a, **kw))), \
                mock.patch.object(ad.subprocess, "Popen", popen):
            s = ad.rodar(self._leitor(), self.cwd, {"PATH": os.environ["PATH"]}, 30, threading.Event(),
                         agora=lambda: self.agora, segredo=chave, entrada="pedido")
        self.assertEqual((s.tipo, s.texto), ("ok", f"{len(chave) + 1}:{len('pedido')}"))
        (args, kw), = chamadas
        self.assertNotIn(chave, " ".join(args[0]))
        self.assertNotIn(chave, "".join(f"{k}={v}" for k, v in kw["env"].items()))
        self.assertNotIn(chave, "".join(escritos))
        self.assertNotIn("pedido", "".join(escritos))

    def test_segredo_com_entrada_de_1_mb_chega_inteiro_sem_travar(self):
        chave = "sk-ant-teste-" + "a" * 24
        grande = "x" * 1_000_000
        t0 = time.monotonic()
        s = ad.rodar(self._leitor(), self.cwd, {"PATH": os.environ["PATH"]}, 10, threading.Event(),
                     agora=lambda: self.agora, segredo=chave, entrada=grande)
        self.assertLess(time.monotonic() - t0, 10)
        self.assertEqual(s.texto, f"{len(chave) + 1}:{len(grande)}")

    def test_filho_que_sai_sem_ler_a_entrada_nao_trava_a_thread_escritora(self):
        antes = threading.active_count()
        s = ad.rodar([sys.executable, "-c", "pass"], self.cwd, {"PATH": os.environ["PATH"]}, 10, threading.Event(),
                     agora=lambda: self.agora, segredo="sk-ant-teste-" + "a" * 24, entrada="y" * 5_000_000)
        self.assertEqual(s.tipo, "falha_tecnica")
        self.assertLessEqual(threading.active_count(), antes)

    def test_segredo_com_cancelamento_e_prazo_encerra_a_escritora(self):
        antes = threading.active_count()
        cancelar = threading.Event()
        cancelar.set()
        dorme = [sys.executable, "-c", "import time;time.sleep(60)"]
        s = ad.rodar(dorme, self.cwd, {"PATH": os.environ["PATH"]}, 10, cancelar, agora=lambda: self.agora,
                     segredo="sk-ant-teste-" + "a" * 24, entrada="y" * 5_000_000)
        self.assertEqual(s.tipo, "cancelada")
        s = ad.rodar(dorme, self.cwd, {"PATH": os.environ["PATH"]}, 1, threading.Event(), agora=lambda: self.agora,
                     segredo="sk-ant-teste-" + "a" * 24, entrada="y" * 5_000_000)
        self.assertEqual(s.tipo, "falha_tecnica")
        self.assertLessEqual(threading.active_count(), antes)

    def test_chave_cortada_pelo_fim_do_erro_nao_deixa_pedaco(self):
        chave = "sk-ant-" + "Zq9_" * 8
        # o erro tem mais de 2000 caracteres e o corte dos últimos 2000 cairia 10 caracteres dentro da chave (sobram 29 dela)
        codigo = f"import sys,json;print(json.dumps({{'type':'result','is_error':True,'result':''}}));sys.stderr.write('e'*5+{chave!r}+'f'*(2000-29));sys.exit(1)"
        s = ad.rodar([sys.executable, "-c", codigo], self.cwd, {"PATH": os.environ["PATH"]}, 10, threading.Event(),
                     agora=lambda: self.agora, segredo=chave)
        visto = json.dumps(s.__dict__)
        for i in range(len(chave) - 19):  # nenhum trecho de 20+ caracteres da chave, de onde começar
            self.assertNotIn(chave[i:i + 20], visto)

    def test_ao_encerrar_roda_uma_vez_e_antes_de_esperar_a_escritora(self):
        ordem = []
        s = ad.rodar([sys.executable, "-c", "pass"], self.cwd, {"PATH": os.environ["PATH"]}, 10, threading.Event(),
                     agora=lambda: self.agora, segredo="sk-ant-teste-" + "a" * 24, entrada="y" * 5_000_000,
                     ao_encerrar=lambda: ordem.append("encerrou"))
        self.assertEqual(ordem, ["encerrou"])
        self.assertEqual(s.tipo, "falha_tecnica")

    def test_escreve_no_workspace(self):
        self.assertEqual(self.rodar("ESCREVE").tipo, "ok")
        self.assertTrue((pathlib.Path(self.cwd) / "feito.txt").exists())

    def test_limite_de_uso_com_retorno(self):
        s = self.rodar("LIMITE")
        self.assertEqual(s.tipo, "limite_de_uso")
        self.assertEqual(s.retorno_em, "2026-11-28T14:00:00+00:00")

    def test_credito_acabado_da_chave_de_api_e_limite_de_uso(self):
        for texto in ("Credit balance is too low", '{"type":"insufficient_quota"}'):
            with self.subTest(texto=texto):
                s = ad.classificar(1, json.dumps({"type": "result", "is_error": True, "result": texto}), "", self.agora)
                self.assertEqual(s.tipo, "limite_de_uso")

    def test_orcamento_estourado_e_falha_tecnica_com_custo_e_nunca_limite_de_uso(self):
        # suposição: a CLI encerra com subtype `error_max_budget_usd` (sem referência no repositório)
        saida = json.dumps({"type": "result", "subtype": "error_max_budget_usd", "is_error": True, "result": "",
                            "total_cost_usd": 3.2})
        s = ad.classificar(1, saida, "", self.agora)
        self.assertEqual((s.tipo, s.motivo, s.custo_usd), ("falha_tecnica", "orçamento da chave esgotado", 3.2))
        for texto in ("Reached maximum budget ($40.00)", "exceeded --max-budget-usd"):
            with self.subTest(texto=texto):
                s = ad.classificar(1, json.dumps({"type": "result", "is_error": True, "result": texto}), "", self.agora)
                self.assertEqual((s.tipo, s.motivo), ("falha_tecnica", "orçamento da chave esgotado"))
                self.assertIsNone(ad._LIMITE.search(texto))

    def test_resultado_ok_que_fala_de_rate_limit_continua_ok(self):
        s = ad.classificar(0, '{"type":"result","is_error":false,"result":"adicionei rate limit 429 e selected model"}', "", self.agora)
        self.assertEqual(s.tipo, "ok")

    def test_saida_com_bytes_invalidos_nao_quebra(self):
        s = ad.classificar(0, '{"type":"result","is_error":false,"result":"ok \udcff"}', "", self.agora)
        self.assertEqual(s.tipo, "ok")

    def test_modelo_invalido_e_erro_de_configuracao(self):
        s = self.rodar("MODELO")
        self.assertEqual(s.tipo, "erro_de_configuracao")
        self.assertIn("selected model", s.motivo)

    def test_saida_sem_resultado_e_falha_tecnica(self):
        s = self.rodar("QUEBRA")
        self.assertEqual(s.tipo, "falha_tecnica")
        self.assertIn("código 3", s.motivo)

    def test_prazo_estourado_e_falha_tecnica_sem_processo_sobrando(self):
        inicio = time.monotonic()
        s = self.rodar("DEMORA", prazo_s=1)
        self.assertEqual((s.tipo, s.motivo), ("falha_tecnica", "prazo de 1 s estourado"))
        self.assertLess(time.monotonic() - inicio, 15)
        self.assertEqual(subprocess.run(["pgrep", "-f", "DEMORA"], capture_output=True).stdout, b"")

    def test_ao_encerrar_roda_depois_do_cancelamento_e_do_fim(self):
        chamado = []
        comando = [sys.executable, FALSO, *ad.montar_comando("claude", "tudo certo", "m", "escrita")[1:]]
        ad.rodar(comando, self.cwd, {"PATH": os.environ["PATH"]}, 30, threading.Event(), ao_encerrar=lambda: chamado.append(1))
        self.assertEqual(chamado, [1])

    def test_cancelamento(self):
        cancelar = threading.Event()
        threading.Timer(1, cancelar.set).start()
        s = self.rodar("DEMORA", cancelar=cancelar)
        self.assertEqual(s.tipo, "cancelada")
        self.assertEqual(subprocess.run(["pgrep", "-f", "DEMORA"], capture_output=True).stdout, b"")

    def test_ambiente_do_processo_e_so_o_que_foi_passado(self):
        s = self.rodar("AMBIENTE", ambiente={"PATH": os.environ["PATH"], "HOME": self.cwd})
        nomes = json.loads(s.texto)
        self.assertNotIn("GITHUB_TOKEN", nomes)
        self.assertTrue(set(nomes) <= {"PATH", "HOME", "LC_CTYPE", "PWD", "__CF_USER_TEXT_ENCODING", "SHLVL", "_"})


if __name__ == "__main__":
    unittest.main()
