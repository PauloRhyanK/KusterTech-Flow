import os
import tempfile
import threading
import time
import unittest
from unittest import mock

import vaga


class TestesDaVaga(unittest.TestCase):
    def setUp(self):
        self.pasta = tempfile.mkdtemp()

    def test_segunda_espera_a_primeira_soltar(self):
        ordem = []
        primeira_entrou = threading.Event()

        def primeira():
            with vaga.vaga_de_verificacao(pasta=self.pasta, vagas=1, espera_s=0.05):
                ordem.append("a entra")
                primeira_entrou.set()
                time.sleep(0.3)
                ordem.append("a sai")

        def segunda():
            primeira_entrou.wait()
            with vaga.vaga_de_verificacao(pasta=self.pasta, vagas=1, espera_s=0.05):
                ordem.append("b entra")

        t1, t2 = threading.Thread(target=primeira), threading.Thread(target=segunda)
        t1.start(); t2.start(); t1.join(); t2.join()
        self.assertEqual(ordem, ["a entra", "a sai", "b entra"])

    def test_duas_vagas_rodam_juntas(self):
        with vaga.vaga_de_verificacao(pasta=self.pasta, vagas=2, espera_s=0.05):
            entrou = []
            t = threading.Thread(target=lambda: entrou.append(
                vaga.vaga_de_verificacao(pasta=self.pasta, vagas=2, espera_s=0.05).__enter__() or True))
            t.start(); t.join(timeout=2)
            self.assertEqual(entrou, [True])

    def test_cancelar_enquanto_espera_levanta_vaga_cancelada(self):
        cancelar = threading.Event()
        with vaga.vaga_de_verificacao(pasta=self.pasta, vagas=1, espera_s=0.05):
            erros = []

            def espera():
                try:
                    with vaga.vaga_de_verificacao(cancelar, pasta=self.pasta, vagas=1, espera_s=0.05):
                        pass
                except vaga.VagaCancelada:
                    erros.append("cancelada")

            t = threading.Thread(target=espera)
            t.start(); time.sleep(0.15); cancelar.set(); t.join(timeout=2)
            self.assertEqual(erros, ["cancelada"])

    def test_pasta_e_vagas_vem_do_ambiente(self):
        with mock.patch.dict(os.environ, {"FABRICA_TRAVA_DA_VERIFICACAO": self.pasta,
                                          "FABRICA_VERIFICACOES_POR_MAQUINA": "3"}):
            self.assertEqual(vaga.configuracao(), (self.pasta, 3))
        with mock.patch.dict(os.environ, {"FABRICA_VERIFICACOES_POR_MAQUINA": "zero"}):
            self.assertEqual(vaga.configuracao()[1], 1)


if __name__ == "__main__":
    unittest.main()
