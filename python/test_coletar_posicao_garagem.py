"""Testes sem acesso à SPTrans. O relógio avança sem esperar uma hora."""
import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import coletar_posicao_garagem as coleta


class Relogio:
    def __init__(self):
        self.tempo = 0

    def monotonic(self):
        return self.tempo

    def sleep(self, segundos):
        self.tempo += segundos


class TestColeta(unittest.TestCase):
    def setUp(self):
        raiz = tempfile.TemporaryDirectory()
        self.addCleanup(raiz.cleanup)
        self.destino = Path(raiz.name)
        self.relogio = Relogio()
        self.corpo = b'{"hr":"12:00", "l":[{"vs":[{"p":123}]}]}\n'

    def rodar(self, consultar, ciclos=240):
        with patch.object(coleta, "time", self.relogio), patch.object(coleta, "CICLOS", ciclos), \
                patch.object(coleta, "requisicao", consultar), redirect_stdout(io.StringIO()):
            resultado = coleta.coletar(None, "secreto", 42, self.destino)
        with ZipFile(next(self.destino.glob("*.zip"))) as pacote:
            self.assertIsNone(pacote.testzip())
            dados = pacote.read("capturas.jsonl")
            self.assertNotIn(b"secreto", dados)
            registros = [json.loads(linha) for linha in dados.splitlines()]
            arquivos = {n: pacote.read(n) for n in pacote.namelist() if n.endswith("/body")}
            self.assertEqual(len(arquivos) + 1, len(pacote.namelist()))
        return resultado, registros, arquivos

    def test_hora_completa(self):
        self.assertEqual((coleta.INTERVALO, coleta.CICLOS), (15, 240))
        chamadas = {"/Posicao": [], "/Posicao/Garagem?codigoEmpresa=42": []}

        def consultar(sessao, caminho):
            chamadas[caminho].append(self.relogio.tempo)
            return 200, {}, self.corpo

        (self.destino / "antigo").write_text("fora do zip")
        resultado, registros, arquivos = self.rodar(consultar)
        self.assertEqual(resultado, 0)
        self.assertEqual(self.relogio.tempo, 3600)
        for tempos in chamadas.values():
            self.assertEqual(tempos, list(range(0, 3600, 15)))
        self.assertEqual(len(arquivos), 480)
        self.assertEqual(len(registros), 240)
        for ciclo, registro in enumerate(registros, 1):
            self.assertEqual(registro["ciclo"], ciclo)
            self.assertEqual(registro["codigoEmpresa"], 42)
            self.assertEqual(len(registro["respostas"]), 2)
            for info in registro["respostas"]:
                self.assertEqual(arquivos[info["arquivo"]], self.corpo)
                self.assertEqual(hashlib.sha256(self.corpo).hexdigest(), info["sha256"])

    def test_falha_isolada_nulo_vazio_e_renovacao(self):
        logins = []

        def consultar(sessao, caminho, dados=None):
            if caminho.startswith("/Login/"):
                logins.append(dados)
                return 200, {}, b"true"
            if caminho == "/Posicao":
                return 200, {}, self.corpo
            if self.relogio.tempo == 0:
                raise TimeoutError
            if self.relogio.tempo == 15:
                return 200, {}, b"null"
            if self.relogio.tempo == 30:
                return 401, {}, b"expirou"
            return 200, {}, b'{"l":[]}'

        resultado, registros, arquivos = self.rodar(consultar, 4)
        self.assertEqual(resultado, 0)
        self.assertEqual(logins, [b""])
        self.assertEqual(len(arquivos), 7)
        self.assertEqual([r["respostas"][1]["estado"] for r in registros],
                         ["TimeoutError", "null", "erro_http", "vazio"])
        self.assertIn(b"null", arquivos.values())
        self.assertIn(b"expirou", arquivos.values())

    def test_pausa_http(self):
        def consultar(sessao, caminho):
            if caminho == "/Posicao" and self.relogio.tempo == 0:
                return 429, {"Retry-After": "30"}, b"aguarde"
            return 200, {}, self.corpo

        _, registros, _ = self.rodar(consultar, 3)
        self.assertEqual(registros[1]["estado"], "pausa_http")
        self.assertEqual(len(registros[2]["respostas"]), 2)

    def test_nao_repete_ciclos_perdidos(self):
        def consultar(sessao, caminho):
            if self.relogio.tempo == 0:
                self.relogio.tempo = 35
            return 200, {}, self.corpo

        _, registros, arquivos = self.rodar(consultar, 4)
        self.assertEqual(registros[1]["estado"], "atraso")
        self.assertEqual(len(arquivos), 6)
        self.assertEqual(self.relogio.tempo, 60)

    def test_ctrl_c_preserva_ciclos_anteriores(self):
        def consultar(sessao, caminho):
            if self.relogio.tempo > 0:
                raise KeyboardInterrupt
            return 200, {}, self.corpo

        resultado, registros, arquivos = self.rodar(consultar, 4)
        self.assertEqual(resultado, 130)
        self.assertEqual(len(registros), 1)
        self.assertEqual(len(arquivos), 2)

    def test_catalogo_e_codigo(self):
        item = {"e": [{"e": [{"c": 42, "n": "Empresa teste"}]}]}
        for obj in (item, [item]):
            with patch.object(coleta, "requisicao", return_value=(200, {}, json.dumps(obj))), \
                    patch("builtins.input", side_effect=["errado", "555", "42"]), \
                    redirect_stdout(io.StringIO()):
                self.assertEqual(coleta.escolher_empresa(None), 42)


if __name__ == "__main__":
    unittest.main()
