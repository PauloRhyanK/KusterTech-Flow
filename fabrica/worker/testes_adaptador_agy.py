import json
import unittest
from datetime import datetime, timezone

import adaptador_agy as aa

AGORA = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)

# saídas reais da prova na oficina (P3a, agy 1.5.20)
OK = ('{"conversation_id":"fb1bc3a0-86f7-4c0e-823a-dafca1fcd3ea","status":"SUCCESS","response":"ok\\n",'
      '"duration_seconds":2.2,"num_turns":1,"usage":{"input_tokens":9264,"output_tokens":1,"thinking_tokens":0,'
      '"cache_read_tokens":0,"total_tokens":9265}}')
NEGADO = ('{"conversation_id":"58e280da","status":"SUCCESS","response":"","duration_seconds":2.3,"num_turns":1,'
          '"usage":{"input_tokens":9297,"output_tokens":54},"denied_actions":[{"action":"write_file","display_name":"Edit"}]}')
MODELO = ('{"conversation_id":"","status":"ERROR","response":"","error":"invalid model selection (--model \\"x\\" '
          '--effort \\"\\"): model x is not recognized as a known model or custom model in settings","num_turns":0,'
          '"usage":{"input_tokens":0,"output_tokens":0},"finished_reason":"error"}')
# vista em out/2026 (Mac): a cota individual do Gemini acabou no meio da execução
COTA = ('{"conversation_id":"c-1","status":"ERROR","response":"","error":"Individual quota reached for this model. '
        'Resets in 4h28m.","usage":{"input_tokens":0,"output_tokens":0}}')


class ComandoTest(unittest.TestCase):
    def test_leitura_em_modo_plano_e_escrita_aceitando_edicoes_sem_settings_na_linha(self):
        for modo, esperado in (("leitura", "plan"), ("escrita", "accept-edits")):
            c = aa.montar_comando("/opt/agy/agy-1", "olhe", "gemini-4-neon-high", modo)
            self.assertEqual(c[c.index("--mode") + 1], esperado)
            self.assertNotIn("--settings", c)
            self.assertEqual(c[c.index("--model") + 1], "gemini-4-neon-high")
            self.assertEqual(c[c.index("--output-format") + 1], "json")

    def test_pedido_logo_depois_do_p_com_prefixo(self):
        c = aa.montar_comando("agy", "--dangerously-skip-permissions", "m", "escrita")
        self.assertEqual(c[1], "-p")
        self.assertTrue(c[2].startswith(aa.PREFIXO_DO_PEDIDO))
        self.assertNotIn("--dangerously-skip-permissions", c[3:])

    def test_sessao_continua_a_conversa(self):
        c = aa.montar_comando("agy", "x", "m", "leitura", sessao="c-9")
        self.assertEqual(c[c.index("--conversation") + 1], "c-9")


class ClassificarTest(unittest.TestCase):
    def test_ok_traz_sessao_texto_e_uso(self):
        s = aa.classificar(0, OK, "", AGORA)
        self.assertEqual((s.tipo, s.sessao, s.texto), ("ok", "fb1bc3a0-86f7-4c0e-823a-dafca1fcd3ea", "ok\n"))

    def test_negacao_suave_sem_nada_entregue_e_falha_tecnica_com_o_motivo(self):
        s = aa.classificar(0, NEGADO, "jetski: no output produced", AGORA)
        self.assertEqual(s.tipo, "falha_tecnica")
        self.assertIn("write_file", s.motivo)

    def test_negacao_com_resposta_e_ok(self):
        saida = NEGADO.replace('"response":""', '"response":"li e resumi"')
        self.assertEqual(aa.classificar(0, saida, "", AGORA).tipo, "ok")

    def test_cota_vira_limite_de_uso_com_retorno(self):
        s = aa.classificar(1, COTA, "", AGORA)
        self.assertEqual((s.tipo, s.retorno_em), ("limite_de_uso", "2026-12-01T19:28:00+00:00"))

    def test_cota_com_horas_e_minutos_sem_m(self):
        s = aa.classificar(1, COTA.replace("4h28m", "149h53"), "", AGORA)
        self.assertEqual(s.retorno_em, "2026-12-07T20:53:00+00:00")

    def test_cota_em_texto_fora_do_json_ainda_e_limite(self):
        s = aa.classificar(1, "Error: 429 RESOURCE_EXHAUSTED. Resets in 2h", "", AGORA)
        self.assertEqual((s.tipo, s.retorno_em), ("limite_de_uso", "2026-12-01T17:00:00+00:00"))

    def test_resposta_boa_que_fala_de_cota_e_ok(self):
        saida = OK.replace('"response":"ok\\n"', '"response":"ajustei a cota do cliente"')
        self.assertEqual(aa.classificar(0, saida, "", AGORA).tipo, "ok")

    def test_limite_de_turnos_nao_e_cota(self):
        erro = OK.replace('"status":"SUCCESS"', '"status":"ERROR","error":"max turns limit reached"')
        self.assertEqual(aa.classificar(1, erro, "", AGORA).tipo, "falha_tecnica")

    def test_modelo_invalido_e_erro_de_configuracao(self):
        s = aa.classificar(1, MODELO, "", AGORA)
        self.assertEqual(s.tipo, "erro_de_configuracao")

    def test_saida_sem_json_e_falha_tecnica(self):
        s = aa.classificar(2, "", "error: authentication required", AGORA)
        self.assertEqual(s.tipo, "falha_tecnica")
        self.assertIn("authentication", s.motivo)

    def test_tokens_soma_entrada_sem_cache_saida_e_pensamento(self):
        s = aa.classificar(0, OK.replace('"cache_read_tokens":0', '"cache_read_tokens":4000').replace(
            '"thinking_tokens":0', '"thinking_tokens":7'), "", AGORA)
        self.assertEqual(aa.tokens(s), 9264 - 4000 + 1 + 7)


if __name__ == "__main__":
    unittest.main()
