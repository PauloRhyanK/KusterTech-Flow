import unittest
from unittest import mock
from datetime import datetime, timezone

import adaptador_codex as ac

AGORA = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)

# saídas reais da prova na oficina (P3a, codex 0.172.0)
OK = "\n".join([
    '{"type":"thread.started","thread_id":"01a22bda-fb6a-7311-914c-26bbcb6e5438"}',
    '{"type":"turn.started"}',
    '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"ok"}}',
    '{"type":"turn.completed","usage":{"input_tokens":14125,"cached_input_tokens":11648,'
    '"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0}}',
])
MODELO_INVALIDO = "\n".join([
    '{"type":"thread.started","thread_id":"01a22bda-4bd1-7da3-8a02-5625c38b3fe5"}',
    '{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Model metadata for `x` not found. '
    'Defaulting to fallback metadata; this can degrade performance and cause issues."}}',
    '{"type":"turn.started"}',
    '{"type":"error","message":"The \'x\' model is not supported when using Codex with a ChatGPT account."}',
    '{"type":"turn.failed","error":{"message":"The \'x\' model is not supported when using Codex with a ChatGPT account."}}',
])
# mensagem de cota não observada ao vivo na P3a: formato da documentação do Codex
COTA = "\n".join([
    '{"type":"thread.started","thread_id":"t-1"}',
    '{"type":"turn.started"}',
    '{"type":"error","message":"You\'ve hit your usage limit. Upgrade to Pro or try again in 2 hours 30 minutes."}',
    '{"type":"turn.failed","error":{"message":"You\'ve hit your usage limit. Upgrade to Pro or try again in 2 hours 30 minutes."}}',
])


class ComandoTest(unittest.TestCase):
    def test_escrita_sem_rede_tira_network_access_e_a_busca(self):
        c = ac.montar_comando("/opt/codex/codex-1/bin/codex", "desenhe", "gpt-6.2-sol", "escrita", rede=False)
        self.assertEqual(c[c.index("--sandbox") + 1], "workspace-write")
        self.assertNotIn("sandbox_workspace_write.network_access=true", c)
        self.assertIn('web_search="disabled"', c)
        self.assertNotIn("--search", c)
        self.assertLess(c.index('web_search="disabled"'), c.index("--"))

    def test_escrita_sem_rede_tira_tmp_e_tmpdir_das_pastas_graváveis(self):
        c = ac.montar_comando("/opt/codex/codex-1/bin/codex", "desenhe", "gpt-6.2-sol", "escrita", rede=False)
        self.assertIn("sandbox_workspace_write.exclude_slash_tmp=true", c)
        self.assertIn("sandbox_workspace_write.exclude_tmpdir_env_var=true", c)
        etapa = ac.montar_comando("/opt/codex/codex-1/bin/codex", "faça", "gpt-6.2-sol", "escrita")
        self.assertNotIn("sandbox_workspace_write.exclude_slash_tmp=true", etapa)

    def test_leitura_sem_rede_desliga_a_busca(self):
        c = ac.montar_comando("/opt/codex/codex-1/bin/codex", "olhe", "gpt-6.2-sol", "leitura", rede=False)
        self.assertEqual(c[c.index("--sandbox") + 1], "read-only")
        self.assertIn('web_search="disabled"', c)

    def test_padrao_continua_com_rede_na_escrita_da_etapa(self):
        c = ac.montar_comando("/opt/codex/codex-1/bin/codex", "faça", "gpt-6.2-sol", "escrita")
        self.assertIn("sandbox_workspace_write.network_access=true", c)
        self.assertNotIn('web_search="disabled"', c)

    def test_leitura_usa_sandbox_read_only(self):
        c = ac.montar_comando("/opt/codex/codex-1/bin/codex", "olhe", "gpt-6.2-sol", "leitura")
        self.assertEqual(c[:2], ["/opt/codex/codex-1/bin/codex", "exec"])
        self.assertEqual(c[c.index("--sandbox") + 1], "read-only")
        self.assertEqual(c[c.index("--model") + 1], "gpt-6.2-sol")
        self.assertIn("--json", c)

    def test_escrita_usa_workspace_write_com_rede(self):
        c = ac.montar_comando("codex", "faça", "gpt-6.2-sol", "escrita")
        self.assertEqual(c[c.index("--sandbox") + 1], "workspace-write")
        self.assertIn("sandbox_workspace_write.network_access=true", c)

    def test_pedido_comecando_com_traco_traco_nao_vira_opcao(self):
        c = ac.montar_comando("codex", "--dangerously-bypass-approvals-and-sandbox", "m", "escrita")
        self.assertEqual(c[-2], "--")
        self.assertTrue(c[-1].startswith(ac.PREFIXO_DO_PEDIDO))
        self.assertEqual(c.count("--dangerously-bypass-approvals-and-sandbox"), 0)

    def test_modo_desconhecido(self):
        with self.assertRaises(ValueError):
            ac.montar_comando("codex", "x", "m", "outro")


class ClassificarTest(unittest.TestCase):
    def test_ok_traz_sessao_texto_e_uso(self):
        s = ac.classificar(0, OK, "Reading additional input from stdin...", AGORA)
        self.assertEqual((s.tipo, s.sessao, s.texto), ("ok", "01a22bda-fb6a-7311-914c-26bbcb6e5438", "ok"))
        self.assertEqual(s.uso["output_tokens"], 5)

    def test_cota_vira_limite_de_uso_com_retorno(self):
        s = ac.classificar(1, COTA, "", AGORA)
        self.assertEqual(s.tipo, "limite_de_uso")
        self.assertEqual(s.retorno_em, "2026-12-01T17:30:00+00:00")

    def test_cota_com_hora_local_de_volta(self):
        # formato não visto ao vivo (P3a): hora local da oficina; aqui, fuso UTC-3
        from datetime import timedelta
        fuso = timezone(timedelta(hours=-3))
        texto = "You've hit your usage limit. Try again at 4:20 PM."
        self.assertEqual(ac.retorno(texto, AGORA, fuso), "2026-12-01T16:20:00-03:00")
        texto = "You've hit your usage limit. Try again at Dec 2nd, 2026 9:05 AM."
        self.assertEqual(ac.retorno(texto, AGORA, fuso), "2026-12-02T09:05:00-03:00")
        # 8:00 já passou hoje (12:00 local): é amanhã
        self.assertEqual(ac.retorno("try again at 8:00 AM", AGORA, fuso), "2026-12-02T08:00:00-03:00")

    def test_turno_concluido_e_depois_falho_nao_e_ok(self):
        saida = OK + '\n{"type":"turn.failed","error":{"message":"stream disconnected"}}'
        self.assertEqual(ac.classificar(0, saida, "", AGORA).tipo, "falha_tecnica")

    def test_cota_sem_horario_ainda_e_limite(self):
        s = ac.classificar(1, '{"type":"turn.failed","error":{"message":"429 Too Many Requests"}}', "", AGORA)
        self.assertEqual((s.tipo, s.retorno_em), ("limite_de_uso", None))

    def test_modelo_invalido_e_erro_de_configuracao(self):
        s = ac.classificar(1, MODELO_INVALIDO, "", AGORA)
        self.assertEqual(s.tipo, "erro_de_configuracao")
        self.assertIn("not supported", s.motivo)

    def test_saida_sem_evento_final_e_falha_tecnica(self):
        s = ac.classificar(1, '{"type":"thread.started","thread_id":"t"}\nlixo', "", AGORA)
        self.assertEqual(s.tipo, "falha_tecnica")
        self.assertIn("sem resultado", s.motivo)

    def test_texto_bom_que_fala_de_limite_nao_vira_limite(self):
        saida = OK.replace('"text":"ok"', '"text":"corrigi o rate limit do login"')
        self.assertEqual(ac.classificar(0, saida, "", AGORA).tipo, "ok")

    def test_tokens_soma_entrada_sem_cache_e_saida(self):
        self.assertEqual(ac.tokens(ac.classificar(0, OK, "", AGORA)), 14125 - 11648 + 5)


if __name__ == "__main__":
    unittest.main()


class BuscaDesligadaTest(unittest.TestCase):
    """Revisão do #384: o Codex de /opt precisa aceitar `web_search="disabled"` para rodar o Estúdio."""

    def test_versao_no_caminho_de_opt(self):
        self.assertIsNone(ac.motivo_sem_busca_desligada("/opt/codex/codex-0.172.0/bin/codex"))
        self.assertIsNone(ac.motivo_sem_busca_desligada("/opt/codex/codex-1.0.3/bin/codex"))
        motivo = ac.motivo_sem_busca_desligada("/opt/codex/codex-0.40.0/bin/codex")
        self.assertIn("0.40.0", motivo)
        self.assertIn("web_search", motivo)

    def test_sem_versao_no_caminho_pergunta_ao_binario(self):
        chamadas = []

        def rodar(cmd, **kw):
            chamadas.append(cmd)
            return mock.Mock(returncode=0, stdout="codex-cli 0.180.1\n", stderr="")

        self.assertIsNone(ac.motivo_sem_busca_desligada("/usr/local/bin/codex", rodar=rodar))
        self.assertEqual(chamadas, [["/usr/local/bin/codex", "--version"]])

    def test_versao_desconhecida_deixa_o_codex_fora_com_motivo(self):
        def rodar(cmd, **kw):
            raise OSError("não roda")

        self.assertIn("versão", ac.motivo_sem_busca_desligada("/usr/local/bin/codex", rodar=rodar))
