#!/usr/bin/env python3
"""Testes locais: nenhum acesso à SPTrans, nenhum token real."""
import csv
import gzip
import io
import json
import tempfile
import threading
import time
import unittest
import urllib.error
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

import sptrans_qualidade as probe


def bus(p=123, ta="2026-11-07T12:00:00Z", py=-23.55, px=-46.63):
    return {"p": p, "ta": ta, "py": py, "px": px}


def global_payload(vehicles=None):
    if vehicles is None:
        vehicles = [bus()]
    return {"hr": "09:00", "l": [{"cl": 101, "c": "DEMO-10", "qv": len(vehicles), "vs": vehicles}]}


def inspect(obj, endpoint="/Posicao", **kwargs):
    return probe.inspect_body(json.dumps(obj).encode(), endpoint, **kwargs)


class SchemaTests(unittest.TestCase):
    def test_four_byte_null_is_not_success(self):
        check, _, vehicles = probe.inspect_body(b"null", "/Posicao", 200)
        self.assertEqual(check["quality"], "null")
        self.assertEqual(vehicles, {})

    def test_invalid_json_and_http_error(self):
        self.assertEqual(probe.inspect_body(b"<html>error</html>", "/Posicao")[0]["quality"], "invalid_json")
        self.assertEqual(probe.inspect_body(b"null", "/Posicao", 503)[0]["quality"], "http_error")

    def test_empty_and_missing_are_different(self):
        self.assertEqual(inspect({"hr": "09:00", "l": []})[0]["quality"], "empty")
        self.assertEqual(inspect({"hr": "09:00"})[0]["quality"], "invalid_schema")
        self.assertEqual(inspect({"l": []})[0]["quality"], "invalid_schema")

    def test_auth_requires_true(self):
        self.assertEqual(inspect(True, "/Login/Autenticar")[0]["quality"], "auth_ok")
        self.assertEqual(inspect(False, "/Login/Autenticar")[0]["quality"], "auth_rejected")
        self.assertEqual(inspect("true", "/Login/Autenticar")[0]["quality"], "auth_rejected")

    def test_ids_normalized_and_timestamp_timezone_preserved(self):
        v = bus("00123", "2026-11-07T09:00:00-03:00")
        check, _, vehicles = inspect(global_payload([v]))
        self.assertEqual(check["quality"], "ok")
        self.assertEqual(vehicles[("101", "123")]["ta"], "2026-11-07T12:00:00.000+00:00")

    def test_invalid_timestamp_and_coordinates(self):
        for v in (bus(ta="2026-11-07T12:00:00"), bus(py=float("nan")), bus(py=91),
                  bus(px=-181), bus(p=True)):
            self.assertEqual(inspect(global_payload([v]))[0]["quality"], "schema_issues")

    def test_duplicates_and_count_mismatch(self):
        obj = global_payload([bus(), bus()])
        self.assertEqual(inspect(obj)[0]["issues"]["duplicate_vehicle_in_line"], 1)
        obj = global_payload()
        obj["l"][0]["qv"] = 3
        self.assertEqual(inspect(obj)[0]["issues"]["qv_mismatch"], 1)

    def test_partial_body_is_never_valid(self):
        self.assertEqual(inspect(global_payload(), complete=False)[0]["quality"], "incomplete_body")

    def test_auto_selection_is_fixed_ids_from_observed_data(self):
        obj = global_payload()
        obj["l"].extend([{"cl": 202, "vs": [bus(2), bus(3)]}, {"cl": 303, "vs": []}])
        self.assertEqual([x["cl"] for x in probe.choose_lines(obj, 2)], ["202", "101"])


class ComparisonTests(unittest.TestCase):
    def sample(self, payload, endpoint, request_id, quality=None):
        check, _, vehicles = inspect(payload, endpoint)
        record = {"id": request_id, "cycle": 1, "quality": quality or check["quality"],
                  "params": {"codigoLinha": "101"}, "started_at": "2026-11-07T12:00:0%dZ" % request_id}
        return record, vehicles

    def test_transient_vehicle_difference_is_not_persistent(self):
        before = self.sample(global_payload([bus(1)]), "/Posicao", 1)
        mid = self.sample({"hr": "09:00", "vs": [bus(1), bus(2)]}, "/Posicao/Linha", 2)
        after = self.sample(global_payload([bus(1), bus(2)]), "/Posicao", 3)
        result = probe.compare_samples(before, mid, after)
        self.assertEqual(result["only_line_both_globals_absent"], [])
        self.assertEqual(result["before_vs_line_symmetric_difference"], ["2"])
        self.assertEqual(result["bracket_start_gap_s"], 2)

    def test_persistent_vehicle_difference_is_flagged(self):
        general = self.sample(global_payload(), "/Posicao", 1)
        mid = self.sample({"hr": "09:00", "vs": [bus(), bus(456)]}, "/Posicao/Linha", 2)
        after = self.sample(global_payload(), "/Posicao", 3)
        self.assertEqual(probe.compare_samples(general, mid, after)["only_line_both_globals_absent"], ["456"])

    def test_coordinate_difference_only_at_same_timestamp(self):
        before = self.sample(global_payload(), "/Posicao", 1)
        mid = self.sample({"hr": "09:00", "vs": [bus(py=-23.56)]}, "/Posicao/Linha", 2)
        after = self.sample(global_payload(), "/Posicao", 3)
        self.assertEqual(probe.compare_samples(before, mid, after)["same_timestamp_coordinates_disagree"], 1)
        mid = self.sample({"hr": "09:00", "vs": [bus(py=-23.56, ta="2026-11-07T12:01:00Z")]},
                          "/Posicao/Linha", 2)
        self.assertEqual(probe.compare_samples(before, mid, after)["same_timestamp_coordinates_disagree"], 0)

    def test_null_makes_comparison_inconclusive(self):
        before = self.sample(None, "/Posicao", 1)
        mid = self.sample({"hr": "09:00", "vs": []}, "/Posicao/Linha", 2)
        after = self.sample(global_payload(), "/Posicao", 3)
        self.assertFalse(probe.compare_samples(before, mid, after)["conclusive_structure"])


class FakeHandler(BaseHTTPRequestHandler):
    queue = []
    seen = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        self.do_GET()

    def do_GET(self):
        type(self).seen.append({"path": self.path, "cookie": self.headers.get("Cookie")})
        code, body, headers = type(self).queue.pop(0)
        self.send_response(code)
        for key, value in headers.items():
            self.send_header(key, value)
        if "Content-Length" not in headers:
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class TransportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.folder = Path(self.temp.name) / "run"
        self.store = probe.Store(self.folder, {})
        FakeHandler.queue = []
        FakeHandler.seen = []
        self.server = HTTPServer(("127.0.0.1", 0), FakeHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = probe.Client("a" * 64, self.store, base="http://127.0.0.1:%d" % self.server.server_port)

    def tearDown(self):
        self.store.close("test")
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def test_gzip_body_exact_and_three_sizes(self):
        decoded = json.dumps(global_payload()).encode()
        wire = gzip.compress(decoded)
        FakeHandler.queue = [(200, wire, {"Content-Encoding": "gzip", "Set-Cookie": "private=secret"})]
        record, obj, _ = self.client.get("/Posicao")
        self.assertEqual(record["wire_bytes"], len(wire))
        self.assertEqual(record["decoded_bytes"], len(decoded))
        self.assertEqual(probe.read_body(self.folder, record), decoded)
        self.assertEqual(gzip.decompress((self.folder / record["body_file"]).read_bytes()), wire)
        self.assertNotIn("set-cookie", record["headers"])
        self.assertEqual(record["quality"], "ok")

    def test_null_preserved_exactly(self):
        FakeHandler.queue = [(200, b"null", {})]
        record, _, _ = self.client.get("/Posicao")
        self.assertEqual(record["decoded_bytes"], 4)
        self.assertEqual(record["quality"], "null")
        self.assertEqual(probe.read_body(self.folder, record), b"null")

    def test_partial_content_length_recorded(self):
        FakeHandler.queue = [(200, b"null", {"Content-Length": "100"})]
        record, _, _ = self.client.get("/Posicao")
        self.assertEqual(record["quality"], "incomplete_body")
        self.assertFalse(record["body_complete"])
        self.assertEqual(probe.read_body(self.folder, record), b"null")

    def test_429_body_and_retry_after_preserved(self):
        FakeHandler.queue = [(429, b'{"error":"too many"}', {"Retry-After": "120"})]
        before = time.monotonic()
        record, _, _ = self.client.get("/Posicao")
        self.assertEqual(record["status"], 429)
        self.assertGreaterEqual(self.client.cooldown - before, 120)
        self.assertEqual(probe.read_body(self.folder, record), b'{"error":"too many"}')

    def test_reauthentication_keeps_failed_attempt_and_cookies(self):
        FakeHandler.queue = [
            (200, b"true", {"Set-Cookie": "session=one; Path=/"}),
            (401, b'{"Message":"expired"}', {}),
            (200, b"true", {"Set-Cookie": "session=two; Path=/"}),
            (200, json.dumps(global_payload()).encode(), {}),
        ]
        self.client.authenticate()
        record, _, _ = self.client.get("/Posicao")
        self.assertEqual(record["retry_of"], 2)
        self.assertEqual(FakeHandler.seen[1]["cookie"], "session=one")
        self.assertEqual(FakeHandler.seen[3]["cookie"], "session=two")
        rows = [json.loads(x) for x in (self.folder / "requests.jsonl").read_text().splitlines()]
        self.assertEqual([r["status"] for r in rows], [200, 401, 200, 200])
        self.assertNotIn("a" * 64, (self.folder / "requests.jsonl").read_text())

    def test_auth_error_reflecting_token_is_redacted(self):
        token = b"a" * 64
        FakeHandler.queue = [(400, b"error ?token=" + token, {})]
        record, _, _ = self.client.fetch("/Login/Autenticar", {"token": token.decode()}, role="auth")
        self.assertTrue(record["redacted"])
        self.assertNotIn(token, probe.read_body(self.folder, record))
        self.assertNotIn(token.decode(), (self.folder / "requests.jsonl").read_text())

    def test_exception_does_not_leak_secret(self):
        with patch.object(self.client.opener, "open", side_effect=urllib.error.URLError("token=" + "a" * 64)):
            record, _, _ = self.client.fetch("/Login/Autenticar", {"token": "a" * 64}, role="auth")
        self.assertEqual(record["quality"], "transport_error")
        self.assertIsNone(record["body_file"])
        self.assertNotIn("a" * 64, (self.folder / "requests.jsonl").read_text())

    def test_expired_deadline_stops_without_request(self):
        self.client.deadline = time.monotonic() - 1
        with self.assertRaises(probe.StopCollection):
            self.client.get("/Posicao")
        self.assertEqual(FakeHandler.seen, [])

    def test_interruption_during_request_is_logged(self):
        with patch.object(self.client.opener, "open", side_effect=KeyboardInterrupt()):
            with self.assertRaises(KeyboardInterrupt):
                self.client.get("/Posicao")
        row = json.loads((self.folder / "requests.jsonl").read_text().splitlines()[0])
        self.assertEqual(row["error"], "KeyboardInterrupt")

    def test_collector_runs_full_cycles_and_stops(self):
        payload = json.dumps(global_payload()).encode()
        line = json.dumps({"hr": "09:00", "vs": [bus()]}).encode()
        FakeHandler.queue = [(200, b"true", {})] + [(200, payload, {}), (200, line, {}),
                                                   (200, payload, {})] * 2
        args = probe.parser().parse_args([
            "coletar", "--minutos", "0.125", "--intervalo", "5", "--comparar-a-cada", "5",
            "--auto-linhas", "1", "--saida", str(Path(self.temp.name) / "integration"),
        ])
        original_client = probe.Client
        def local_client(token, store, timeout, max_gb):
            return original_client(token, store, timeout, max_gb,
                                   base="http://127.0.0.1:%d" % self.server.server_port)
        with patch.dict("os.environ", {"SPTRANS_TOKEN": "a" * 64}), patch.object(probe, "Client", local_client):
            folder, code = probe.collect(args)
        self.assertEqual(code, 0)
        summary = probe.analyze(folder)
        self.assertEqual(summary["quality_scheduled_global"], {"ok": 2})
        self.assertEqual(summary["comparison_count"], 2)
        self.assertEqual(summary["comparison_inconclusive"], 0)
        rows = [json.loads(x) for x in (folder / "requests.jsonl").read_text().splitlines()]
        starts = [probe.parse_time(r["started_at"]) for r in rows]
        self.assertTrue(all((b - a).total_seconds() >= .99 for a, b in zip(starts, starts[1:])))


class AnalysisTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.folder = probe.demo(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_demo_has_known_anomalies_and_size_per_response(self):
        summary = probe.analyze(self.folder)
        self.assertTrue(summary["synthetic"])
        self.assertEqual(summary["quality_scheduled_global"], {"ok": 11, "null": 1})
        self.assertEqual(summary["comparison_count"], 3)
        self.assertEqual(summary["comparison_persistent_membership_difference"], 1)
        self.assertEqual(summary["position_response_sizes"]["all_decodable_bodies"]["count"], 15)
        self.assertEqual(summary["position_response_sizes"]["all_decodable_bodies"]["exactly_4_bytes"], 1)
        with (self.folder / "analise" / "veiculos.csv").open(encoding="utf-8-sig") as f:
            row = next(csv.DictReader(f))
        self.assertEqual(row["repeated_ta"], "1")
        self.assertEqual(row["timestamp_regressions"], "1")
        self.assertEqual(row["reappearances_after_gap"], "1")
        with (self.folder / "analise" / "tamanhos_posicao.csv").open(encoding="utf-8-sig") as f:
            sizes = list(csv.DictReader(f))
        self.assertEqual(len(sizes), 15)
        self.assertEqual(sum(r["decompressed_body_bytes"] == "4" for r in sizes), 1)

    def test_partial_metadata_line_does_not_destroy_saved_analysis(self):
        with (self.folder / "requests.jsonl").open("a") as f:
            f.write('{"unfinished":')
        self.assertEqual(probe.analyze(self.folder)["damaged_metadata_lines"], 1)

    def test_corrupt_body_is_not_counted_as_zero_vehicles(self):
        first = json.loads((self.folder / "requests.jsonl").read_text().splitlines()[0])
        (self.folder / first["body_file"]).write_bytes(b"corrupt")
        summary = probe.analyze(self.folder)
        self.assertEqual(summary["quality_scheduled_global"]["unreadable_or_corrupt_artifact"], 1)
        self.assertEqual(summary["comparison_inconclusive"], 1)

    def test_retry_after_date_and_numeric(self):
        now = datetime(2026, 11, 7, 12, 0, tzinfo=timezone.utc)
        self.assertEqual(probe.retry_seconds("Sat, 07 Nov 2026 12:01:00 GMT", now), 60)
        self.assertEqual(probe.retry_seconds("30"), 30)
        self.assertEqual(probe.retry_seconds("invalid"), 0)

    def test_export_body_exactly(self):
        target = self.folder / "export.json"
        code = probe.main(["resposta", str(self.folder), "1", "--salvar", str(target)])
        self.assertEqual(code, 0)
        first = json.loads((self.folder / "requests.jsonl").read_text().splitlines()[0])
        self.assertEqual(target.read_bytes(), probe.read_body(self.folder, first))


if __name__ == "__main__":
    unittest.main(verbosity=2)

