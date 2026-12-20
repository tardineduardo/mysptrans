"""Testes do ensaio com respostas sintéticas e relógio controlado, sem token real."""
import contextlib
import csv
import hashlib
import io
import json
import tempfile
import unittest
from collections import defaultdict
from concurrent.futures import Future
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import coletar_olho_vivo as coleta
from diagnosticar_olho_vivo import diagnosticar
from plano_olho_vivo import ALVOS, GARAGEM, GERAL, LINHA, LOGIN, Plano, Tarefa
from sptrans_endpoints import ENDPOINTS, KMZ_PATHS

EMPRESAS = {"e": [{"e": [{"c": 13, "n": "Sambaíba Transportes Urbanos Ltda."},
                         {"c": 14, "n": "Norte Buss Transportes S.A."},
                         {"c": 15, "n": "SPTrans"},
                         {"c": 16, "n": "Outra"}]}]}
BUFFER = io.BytesIO()
with ZipFile(BUFFER, "w") as z:
    z.writestr("doc.kml", "<kml/>")
KMZ = BUFFER.getvalue()


def exemplo(t):
    ep, p = t.endpoint, t.params
    if ep == LOGIN:
        return b"true"
    if ep == "/Empresa":
        return EMPRESAS
    if ep == "/Corredor":
        return [{"cc": 2, "nc": "Teste"}, {"cc": 8, "nc": "M'Boi Mirim"}]
    if ep in KMZ_PATHS:
        return KMZ
    if ep.startswith("/Linha/"):
        return [{"lt": t.linha.split("-")[0], "tl": 10, "cl": cl, "sl": i}
                for i,(cl,cp) in enumerate(ALVOS[t.linha], 1) if p.get("sentido", i) == i]
    if ep.startswith("/Parada/"):
        return [{"cp": 1234, "np": "Válida"}]
    if ep == "/Previsao/Linha":
        return {"hr": "12:30", "ps": [{"cp": 1234, "vs": []}]}
    if ep.startswith("/Previsao"):
        return {"hr": "12:30", "p": {"cp": p["codigoParada"], "l": []}}
    v = {"p": 101, "py": -23.6, "px": -46.7, "ta": "2026-12-20T15:30:01Z"}
    if ep == LINHA:
        return {"hr": "12:30", "vs": [v]}
    if ep == GARAGEM:
        v["px"] = -46.72
    return {"hr": "12:30", "l": [{"cl": 689, "qv": 1, "vs": [v]}]}


class Relogio:
    t = 0

    def monotonic(self):
        return self.t

    def sleep(self, delta):
        self.t += delta


class Imediato(contextlib.nullcontext):
    def __init__(self, max_workers):
        super().__init__(self)

    def submit(self, f, *args):
        tarefa = Future()
        tarefa.set_result(f(*args))
        return tarefa


class TestOlhoVivo(unittest.TestCase):
    def test_cruzamento_por_par_sentido_e_ciclo(self):
        with tempfile.TemporaryDirectory() as temp, contextlib.redirect_stdout(io.StringIO()):
            pasta = Path(temp)/"coleta"
            reg = coleta.Registro(pasta)
            (pasta/"plano.json").write_text("{}")
            plano = Plano()
            tarefas = [t for t in plano.ciclo(0) if t.endpoint.startswith("/Previsao")
                       and t.linha == "701A-10"]
            cl, cp = 689, 380003745
            vs = [{"p": "123", "t": "17:32"}]
            def salvar(i, t, dados):
                corpo = json.dumps(dict(hr="17:32", **dados)).encode()
                meta = {"http": 200, "headers": {}}
                coleta.interpretar(t, meta, corpo)
                reg.gravar(i, t, meta, corpo)

            por_linha, par, por_parada = tarefas
            esperado = {"p": {"cp": cp, "l": [{"cl": str(cl), "vs": vs}]}}
            salvar(1, por_parada, {"p": {"cp": cp, "l": [{"c": "1018-10", "cl": 832, "vs": vs}]}})
            salvar(1, por_linha, {"ps": [{"cp": 222, "vs": vs}]})
            salvar(1, par, {"p": None})
            salvar(2, por_linha, {"ps": []})
            salvar(2, por_parada, esperado)
            salvar(2, par, esperado)
            salvar(3, por_linha, {"ps": [{"cp": str(cp), "vs": vs}]})
            salvar(3, par, {"p": {"cp": 222, "l": [{"cl": cl, "vs": vs}]}})
            salvar(3, por_parada, {"p": {"cp": cp, "l": [{"cl": cl, "vs": []}]}})
            salvar(4, por_linha, {"ps": []})
            salvar(5, par, esperado)
            salvar(5, por_parada, esperado)
            salvar(6, por_linha, {"ps": [{"cp": 222, "vs": []}]})
            salvar(6, par, {"p": None})
            salvar(6, por_parada, {"p": {"cp": cp, "l": [
                {"c": "701A-10", "sl": 2, "cl": 33457, "vs": vs},
                {"c": "1018-10", "sl": 1, "cl": 832, "vs": []}]}})
            reg.encerrar("concluido", plano)
            for origem in (pasta, reg.compactar()):
                with contextlib.redirect_stdout(io.StringIO()) as out:
                    diagnosticar(origem, previsoes=True)
                linhas = out.getvalue()
                self.assertIn("excluídos: 2", linhas)
                self.assertIn("só outras paradas | outra linha | p = null", linhas)
                self.assertIn("vazio | sentido oposto | p = null", linhas)
                self.assertIn("vazio | par com previsão | par com previsão | prefixo em comum", linhas)
                self.assertIn("par com previsão | par sem veículos | cp divergente", linhas)

    def test_utf8_em_kmz_mantem_validacao_do_conteiner(self):
        for ep in KMZ_PATHS:
            for dados, esperado in [(KMZ, "kmz_container_ok"), (b"PKinvalido", "invalid_kmz"),
                                    (b"null", "null"), (b"<html>erro</html>", "invalid_kmz")]:
                m = {"http": 200, "headers": {"content-encoding": "UTF8"}}
                coleta.interpretar(Tarefa(ep), m, dados)
                self.assertEqual(m["estado"], esperado)
        with self.assertRaises(ValueError):
            coleta.decode_wire(b"{}", {"content-encoding": "UTF8"}, GERAL)

    def test_diagnostico_sem_alterar_indice_ou_zip(self):
        with tempfile.TemporaryDirectory() as temp, contextlib.redirect_stdout(io.StringIO()):
            pasta = Path(temp)/"coleta"
            reg = coleta.Registro(pasta)
            (pasta/"plano.json").write_text("{}")
            reg.gravar(1, Tarefa("/KMZ"), {"http": 200, "estado": "erro_leitura",
                                           "headers": {"content-encoding": "UTF8"}}, KMZ)
            reg.gravar(1, Tarefa(GARAGEM, {"codigoEmpresa": 600}),
                       {"http": 500, "estado": "http_error"}, b"nao_exibir")
            for p in [None, {"cp": 1}, {"cp": 1, "l": None}]:
                reg.gravar(2, Tarefa("/Previsao"), {"http": 200, "estado": "invalid_schema"},
                           json.dumps({"hr": "17:41", "p": p}).encode())
            reg.gravar(3, Tarefa(GERAL), {"http": 200, "estado": "empty"}, b"{}")
            reg.encerrar("concluido", Plano())
            zipado = reg.compactar()
            indice = pasta/"capturas.jsonl"
            antes = indice.read_bytes()
            for origem in (pasta, zipado):
                with contextlib.redirect_stdout(io.StringIO()) as s:
                    diagnosticar(origem, 2)
                for texto in ("erro_leitura -> kmz_container_ok", "empresa=600 | 1× HTTP 500",
                              "p = null", "p.l ausente", "p.l = null"):
                    self.assertIn(texto, s.getvalue())
                self.assertNotIn("nao_exibir", s.getvalue())
                self.assertNotIn("empty", s.getvalue())
            self.assertEqual(antes, indice.read_bytes())
            with indice.open("ab") as f:
                f.write(b'{"ciclo":4')
            next((pasta/"bodies").glob("*/*.kmz")).write_bytes(b"alterado")
            with contextlib.redirect_stdout(io.StringIO()) as s:
                diagnosticar(pasta)
            self.assertIn("hash divergente", s.getvalue())
            self.assertIn("Linhas incompletas ignoradas: 1", s.getvalue())

    def test_alvos_candidatos_e_sobrescrita(self):
        plano = Plano()
        plano.atualizar(Tarefa("/Empresa"), EMPRESAS)
        self.assertEqual(plano.empresas, {"701A-10":[13],"1018-10":[14],"6022-10":[15]})
        outros = [{"e": [{"e": [{"c":77, "n":"Transwolff"}, {"c":88, "n":"Sancetur"}]}]}]
        plano.atualizar(Tarefa("/Empresa"), outros)
        self.assertEqual(plano.empresas["6022-10"], [77,88])
        plano = Plano({"6022-10":[66]})
        plano.atualizar(Tarefa("/Empresa"), outros)
        self.assertEqual(plano.empresas["6022-10"], [66])
        self.assertTrue(any(t.pendencia=="sem_empresa" for t in plano.ciclo(0)))
        self.assertFalse(any(t.params.get("codigoEmpresa")==16 for t in plano.ciclo(0)))

    def test_linha_exata_e_sentido(self):
        p = Plano()
        consulta = Tarefa("/Linha/Buscar", linha="701A-10")
        p.atualizar(consulta, [{"lt":"701A","tl":21,"sl":1,"cl":99},
                               {"lt":"701A","tl":10,"sl":2,"cl":250}])
        self.assertEqual([a["cl"] for a in p.refs["701A-10"]],[689,250])
        self.assertEqual(p.refs["6022-10"][1]["cp"],4203874)
        p.atualizar(consulta, None)
        self.assertEqual(p.refs["701A-10"][1]["cl"],250)

    def rodar(self, minutos, falhas=None):
        raiz = tempfile.TemporaryDirectory()
        self.addCleanup(raiz.cleanup)
        pasta = Path(raiz.name)/"teste"
        reg = coleta.Registro(pasta)
        plano = Plano()
        c = coleta.Coletor(plano, reg, "segredo_teste")
        relogio = Relogio()
        pedidos = defaultdict(list)

        def simular(sessao, t, token, limite):
            chave = (t.endpoint, tuple(sorted(t.params.items())))
            pedidos[chave].append(relogio.t)
            if falhas:
                r = falhas(t, len(pedidos[chave]))
                if r:
                    return r
            obj = exemplo(t)
            corpo = obj if isinstance(obj,bytes) else json.dumps(obj).encode()
            return {"http":200,"headers":{},"inicio_utc":"2026-12-20T15:30:01Z"},corpo

        with patch.object(coleta,"time",relogio), patch.object(coleta,"consultar",simular), \
             patch.object(coleta,"ThreadPoolExecutor",Imediato), contextlib.redirect_stdout(io.StringIO()):
            c.executar(minutos)
            reg.encerrar("concluido",plano)
            zipado = reg.compactar()
        return pasta, zipado, pedidos, relogio.t

    def test_hora_inteira_e_integridade(self):
        pasta, zipado, pedidos, duracao = self.rodar(60)
        self.assertEqual({k[0] for k in pedidos}, set(ENDPOINTS))
        self.assertEqual(sum(map(len,pedidos.values())),6726)
        self.assertAlmostEqual(duracao-pedidos[GERAL,()][0],3600)
        for (ep,keys),tempos in pedidos.items():
            if ep == LOGIN:
                self.assertEqual(len(tempos),1)
                continue
            if ep in ("/Empresa","/Corredor","/Linha/Buscar"):
                tempos=tempos[1:]
            periodo = 60
            if ep in (LINHA,GERAL) or (ep==GARAGEM and len(keys)==1):
                periodo=15
            elif ep.startswith("/Previsao"):
                periodo=30
            self.assertEqual(len(tempos),3600//periodo)
            self.assertTrue(all(abs(b-a-periodo)<0.01 for a,b in zip(tempos,tempos[1:])))
        with ZipFile(zipado) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(json.loads(z.read("resumo.json"))["sem_resposta_validada"],[])
            for arq in z.namelist():
                self.assertNotIn(b"segredo_teste",z.read(arq))
            indices = list(map(json.loads,z.read("capturas.jsonl").splitlines()))
            self.assertEqual(len(indices),6726)
            self.assertNotIn("arquivo",indices[0])
            for r in indices[1:]:
                self.assertEqual(r["sha256"], hashlib.sha256(z.read(r["arquivo"])).hexdigest())
            cruzamento=list(csv.DictReader(io.StringIO(z.read("cruzamento.csv").decode())))
            self.assertEqual(len(cruzamento),1440)
            self.assertEqual(cruzamento[0]["coordenadas_diferentes_mesmo_ta"],"1")

    def test_recusa_isolada_e_compressao_invalida(self):
        def falhas(t, n):
            if t.endpoint == GARAGEM and t.params == {"codigoEmpresa": 13} and n == 1:
                return {"http": 403, "headers": {}}, b"recusado"
            if t.endpoint == GERAL and n == 1:
                return {"http": 200, "headers": {"content-encoding": "gzip"}}, \
                       bytes.fromhex("1f8b0800000000000000ff000000000000000000")

        pasta, _, pedidos, _ = self.rodar(1, falhas)
        self.assertEqual(len(pedidos[GARAGEM, (("codigoEmpresa", 13),)]), 1)
        self.assertEqual(len(pedidos[GARAGEM, (("codigoEmpresa", 14),)]), 4)
        self.assertIn("erro_leitura", (pasta/"capturas.jsonl").read_text())

    def test_falhas_nao_viram_zero(self):
        def falhas(t,n):
            if t.endpoint == GERAL and n == 1:
                return {"http":200,"headers":{}},b"null"
            if t.endpoint == GERAL and n == 2:
                return {"http":401,"headers":{}},b"erro"
            if t.endpoint == GERAL and n == 3:
                return {"http":429,"headers":{"retry-after":"32"}},b"limite"
            if t.endpoint==GERAL and n==4:
                return {"http":None,"estado":"TimeoutError"},None

        pasta,_,pedidos,_ = self.rodar(2, falhas)
        self.assertEqual(len(pedidos[LOGIN,()]),2)
        self.assertGreaterEqual(pedidos[GERAL,()][3]-pedidos[GERAL,()][2],32)
        self.assertIn("pausa_http",(pasta/"capturas.jsonl").read_text())
        with (pasta/"cruzamento.csv").open() as stream:
            self.assertEqual(next(csv.DictReader(stream))["rede"],"")


if __name__=="__main__":
    unittest.main()
