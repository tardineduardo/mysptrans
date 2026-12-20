"""Cobertura ampliada, com respostas sintéticas; nenhuma chamada à SPTrans."""
import csv
import gzip
import hashlib
import io
import json
import tempfile
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import sptrans_qualidade as probe
import sptrans_endpoints as endpoints
import test_sptrans_qualidade as fixtures
from test_sptrans_qualidade import FakeHandler, global_payload


def kmz():
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("doc.kml", '<kml xmlns="http://www.opengis.net/kml/2.2"><Document/></kml>')
    return data.getvalue()


def sample(endpoint, params):
    if endpoint in endpoints.KMZ_PATHS:
        return kmz()
    if endpoint.startswith("/Linha/"):
        return [{"cl": 102, "lt": "8000", "sl": params.get("sentido", 1)}]
    if endpoint.startswith("/Parada/"):
        return [{"cp": 202, "np": "Teste"}]
    if endpoint == "/Corredor":
        return [{"cc": 8, "nc": "Teste"}]
    if endpoint == "/Empresa":
        return [{"hr": "09:00", "e": [{"a": 1, "e": [{"a": 1, "c": 999, "n": "Teste"}]}]}]
    if endpoint == "/Previsao/Linha":
        return {"hr": "09:00", "ps": [{"cp": 202, "vs": []}]}
    if endpoint in ("/Previsao", "/Previsao/Parada"):
        return {"hr": "09:00", "p": {"cp": 202, "l": [{"cl": 102, "vs": []}]}}
    if endpoint == "/Posicao/Linha":
        return {"hr": "09:00", "vs": []}
    if endpoint == "/Login/Autenticar":
        return True
    return global_payload()


class Clock:
    now = 1000.0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += max(0, seconds)


class EndpointTests(unittest.TestCase):
    def test_schema_separates_catalog_forecast_and_kmz_from_positions(self):
        for endpoint in endpoints.ENDPOINTS:
            payload = sample(endpoint, {})
            body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
            quality = probe.inspect_body(body, endpoint)[0]["quality"]
            self.assertIn(quality, endpoints.VALID_QUALITIES, endpoint)
        for endpoint, payload in (("/Empresa", {"error": "denied"}),
                                  ("/Corredor", [{}]), ("/Previsao/Linha", {"hr": "09:00"}),
                                  ("/Previsao", {"hr": "09:00", "p": {"cp": 1, "l": [{}]}})):
            self.assertEqual(probe.inspect_body(json.dumps(payload).encode(), endpoint)[0]["quality"], "invalid_schema")
        self.assertEqual(probe.inspect_body(b"<html>error</html>", "/KMZ")[0]["quality"], "invalid_kmz")
        self.assertEqual(probe.inspect_body(b"null", "/KMZ")[0]["quality"], "null")
        self.assertEqual(probe.inspect_body(kmz(), "/KMZ", complete=False)[0]["quality"], "incomplete_body")

    def run_collect(self, root, overrides=None, minutes="3", auto="0"):
        clock = Clock()
        overrides = overrides or {}
        starts = []
        class LocalClient(probe.Client):
            def fetch(self, endpoint, params=None, role="snapshot", cycle=None, retry_of=None):
                self.wait_until(max(self.next_start, self.cooldown))
                start = clock.now
                self.next_start = start + 1
                params = dict(params or {})
                status, payload = overrides.get(endpoint, (200, sample(endpoint, params)))
                body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
                check, obj, vehicles = probe.inspect_body(body, endpoint, status)
                starts.append((endpoint, start))
                ts = probe.stamp(datetime(2026, 11, 7, 12, tzinfo=timezone.utc) + timedelta(seconds=start - 1000))
                record = self.store.save({
                    "started_at": ts, "finished_at": ts, "endpoint": endpoint,
                    "params": {"token": "[REDACTED]"} if endpoint == "/Login/Autenticar" else params,
                    "method": "POST" if endpoint == "/Login/Autenticar" else "GET", "role": role,
                    "cycle": cycle, "retry_of": retry_of, "status": status, "headers": {},
                    "body_complete": True, "latency_s": .1, "wire_bytes": len(body), "decoded_bytes": len(body),
                    "decoded_sha256": hashlib.sha256(body).hexdigest(), **check,
                }, body)
                clock.now += .1
                return record, obj, vehicles
        args = probe.parser().parse_args(["coletar", "--todos-endpoints", "--minutos", minutes,
                                         "--auto-linhas", auto, "--saida", str(root)])
        with patch.dict("os.environ", {"SPTRANS_TOKEN": "a" * 64}), patch.object(probe, "Client", LocalClient), \
             patch("time.monotonic", clock.monotonic), patch("time.sleep", clock.sleep):
            folder, code = probe.collect(args)
        self.assertEqual(code, 0)
        rows = [json.loads(x) for x in (folder / "requests.jsonl").read_text().splitlines()]
        return folder, rows, starts

    def test_full_collection_covers_all_paths_and_variants_with_exact_bodies(self):
        with tempfile.TemporaryDirectory() as root:
            folder, rows, starts = self.run_collect(root)
            self.assertEqual(set(r["endpoint"] for r in rows), set(endpoints.ENDPOINTS))
            self.assertEqual({r["params"]["sentido"] for r in rows if r["endpoint"] == "/Linha/BuscarLinhaSentido"}, {1, 2})
            garages = [r for r in rows if r["endpoint"] == "/Posicao/Garagem"]
            self.assertTrue(any("codigoLinha" in r["params"] for r in garages))
            self.assertTrue(any("codigoLinha" not in r["params"] for r in garages))
            paired = [r for r in rows if r["endpoint"] == "/Previsao"]
            self.assertTrue(all(r["params"] == {"codigoLinha": "102", "codigoParada": "202"} for r in paired))
            self.assertEqual(sum(r["endpoint"] == "/Linha/Buscar" for r in rows), 1)
            self.assertGreater(sum(r["endpoint"] == "/Previsao/Linha" for r in rows), 1)
            self.assertTrue(all(b[1] - a[1] >= .999 for a, b in zip(starts, starts[1:])))
            primary = [when for endpoint, when in starts if endpoint == "/Posicao"]
            self.assertTrue(all(abs(b-a-15) < .001 for a,b in zip(primary[1:], primary[2:])))
            for row in rows:
                self.assertIsNotNone(probe.read_body(folder, row))
            binary = next(r for r in rows if r["endpoint"] == "/KMZ")
            exported = folder / "mapa.kmz"
            self.assertEqual(probe.main(["resposta", str(folder), str(binary["id"]), "--salvar", str(exported)]), 0)
            self.assertEqual(exported.read_bytes(), probe.read_body(folder, binary))
            with zipfile.ZipFile(exported) as archive:
                self.assertIn("doc.kml", archive.namelist())
            summary = probe.analyze(folder)
            self.assertEqual(len(summary["endpoint_coverage"]), 23)
            self.assertTrue(all(r["valid_responses"] > 0 for r in summary["endpoint_coverage"]))
            with (folder / "analise/requisicoes.csv").open(encoding="utf-8-sig") as stream:
                self.assertEqual(len(list(csv.DictReader(stream))), len(rows))
            self.assertNotIn("a" * 64, (folder / "requests.jsonl").read_text())

    def test_denied_catalog_and_null_forecast_are_saved_without_invented_ids(self):
        with tempfile.TemporaryDirectory() as root:
            folder, rows, _ = self.run_collect(root, {"/Empresa": (403, b"Forbidden"), "/Previsao/Linha": (200, None)})
            self.assertFalse(any(r["endpoint"] == "/Posicao/Garagem" for r in rows))
            company = [r for r in rows if r["endpoint"] == "/Empresa"]
            self.assertEqual(len(company), 1)
            self.assertEqual(probe.read_body(folder, company[0]), b"Forbidden")
            summary = probe.analyze(folder)
            by_path = {r["endpoint"]: r for r in summary["endpoint_coverage"]}
            self.assertEqual(by_path["/Empresa"]["valid_responses"], 0)
            self.assertTrue(by_path["/Posicao/Garagem"]["pending_variants"])
            self.assertGreater(by_path["/Previsao/Linha"]["saved_bodies"], 0)
            self.assertEqual(by_path["/Previsao/Linha"]["valid_responses"], 0)
            self.assertGreater(summary["quality_scheduled_global"]["ok"], 1)

    def test_stop_line_pair_discovered_from_forecast_when_line_stop_catalog_empty(self):
        with tempfile.TemporaryDirectory() as root:
            folder, rows, _ = self.run_collect(root, {"/Parada/BuscarParadasPorLinha": (200, [])})
            self.assertTrue(any(r["endpoint"] == "/Previsao" for r in rows))
            manifest = json.loads((folder / "manifest.json").read_text())
            source = manifest["endpoint_survey"]["context_sources"]["pair_line"]
            self.assertEqual(next(r["endpoint"] for r in rows if r["id"] == source), "/Previsao/Linha")

    def test_auxiliary_positions_do_not_break_comparison_analysis(self):
        with tempfile.TemporaryDirectory() as root:
            folder, rows, _ = self.run_collect(root, auto="1")
            summary = probe.analyze(folder)
            self.assertEqual(summary["comparison_count"], 3)
            self.assertEqual(summary["comparison_inconclusive"], 0)

    def test_short_run_reports_endpoints_not_yet_attempted(self):
        with tempfile.TemporaryDirectory() as root:
            folder, rows, _ = self.run_collect(root, minutes="0.05")
            summary = probe.analyze(folder)
            self.assertEqual(len(summary["endpoint_coverage"]), 23)
            self.assertTrue(any(r["attempts"] == 0 for r in summary["endpoint_coverage"]))
            self.assertTrue(any(r["pending_variants"] for r in summary["endpoint_coverage"]))


class ExtraTransportTests(unittest.TestCase):
    setUp = fixtures.TransportTests.setUp
    tearDown = fixtures.TransportTests.tearDown

    def test_kmz_gzip_and_access_error_are_preserved(self):
        raw = kmz()
        wire = gzip.compress(raw)
        FakeHandler.queue = [(200, wire, {"Content-Encoding": "gzip"}), (403, b"<html>Forbidden</html>", {})]
        record, _, _ = self.client.get("/KMZ/Corredor/CB", required=False)
        self.assertEqual(record["quality"], "kmz_container_ok")
        self.assertEqual(probe.read_body(self.folder, record), raw)
        record, _, _ = self.client.get("/Empresa", required=False)
        self.assertEqual(record["quality"], "http_error")
        self.assertEqual(probe.read_body(self.folder, record), b"<html>Forbidden</html>")

    def test_401_on_optional_endpoint_does_not_abort_after_successful_reauth(self):
        FakeHandler.queue = [(401, b"denied", {}), (200, b"true", {}), (401, b"denied", {}),
                            (200, json.dumps(global_payload()).encode(), {})]
        record, _, _ = self.client.get("/Empresa", required=False)
        self.assertEqual(record["status"], 401)
        self.assertIsNotNone(record["retry_of"])
        record, _, _ = self.client.get("/Posicao")
        self.assertEqual(record["quality"], "ok")

if __name__ == "__main__":
    unittest.main(verbosity=2)
