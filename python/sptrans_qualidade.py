#!/usr/bin/env python3
"""Coleta e analisa a qualidade da API Olho Vivo. Python 3.9+, sem dependências."""
import argparse
import csv
import gzip
import hashlib
import http.client
import http.cookiejar
import json
import math
import os
import shutil
import signal
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

from sptrans_endpoints import ENDPOINTS, KMZ_PATHS, VALID_QUALITIES, EndpointSweep, inspect_json, inspect_kmz

BASE = "https://api.olhovivo.sptrans.com.br/v2.1"
VERSION = "1.1"
UTC = timezone.utc
SAFE_HEADERS = {
    "date", "content-type", "content-encoding", "content-length",
    "cache-control", "age", "etag", "last-modified", "retry-after", "cf-cache-status",
}


def utcnow():
    return datetime.now(UTC)


def stamp(dt=None):
    return (dt or utcnow()).isoformat(timespec="milliseconds")


def parse_time(value):
    if not isinstance(value, str):
        return None
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if result.tzinfo is None:
            return None
        return result.astimezone(UTC)
    except ValueError:
        return None


def identifier(value):
    if isinstance(value, bool) or value is None:
        return None
    text = str(value)
    if text.isdigit():
        return str(int(text))
    return None


def finite_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def decode_wire(wire, headers, endpoint=None):
    encoding = headers.get("content-encoding", "").lower().strip()
    if encoding == "gzip":
        return gzip.decompress(wire)
    # O Olho Vivo também envia "UTF8" em KMZ. Não converter ZIP em texto.
    # A verificação do contêiner e da presença de KML continua em inspect_kmz.
    if endpoint in KMZ_PATHS and encoding in ("utf8", "utf-8"):
        return wire
    if encoding in ("", "identity"):
        return wire
    raise ValueError("Content-Encoding não suportado: " + encoding)


def inspect_body(body, endpoint, status=200, complete=True):
    result = {"quality": "http_error", "vehicle_count": None, "issues": {}}
    if not complete:
        result["quality"] = "incomplete_body"
        return result, None, {}
    if status != 200:
        return result, None, {}
    if endpoint in KMZ_PATHS:
        result.update(inspect_kmz(body))
        return result, None, {}
    try:
        obj = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        result["quality"] = "invalid_json"
        return result, None, {}
    if obj is None:
        result["quality"] = "null"
        return result, obj, {}
    if endpoint == "/Login/Autenticar":
        result["quality"] = "auth_ok" if obj is True else "auth_rejected"
        return result, obj, {}
    extra = inspect_json(obj, endpoint)
    if extra is not None:
        result.update(extra)
        return result, obj, {}
    if endpoint not in ("/Posicao", "/Posicao/Linha", "/Posicao/Garagem"):
        result["quality"] = "unsupported_schema"
        return result, obj, {}
    if not isinstance(obj, dict) or not isinstance(obj.get("hr"), str):
        result["quality"] = "invalid_schema"
        return result, obj, {}
    issues = Counter()
    vehicles = {}
    if endpoint in ("/Posicao", "/Posicao/Garagem"):
        if not isinstance(obj.get("l"), list):
            result["quality"] = "invalid_schema"
            return result, obj, {}
        groups = obj["l"]
    else:
        if not isinstance(obj.get("vs"), list):
            result["quality"] = "invalid_schema"
            return result, obj, {}
        groups = [{"cl": "0", "vs": obj["vs"]}]
    count = 0
    for group in groups:
        if not isinstance(group, dict) or not isinstance(group.get("vs"), list):
            issues["invalid_line"] += 1
            continue
        cl = identifier(group.get("cl"))
        if cl is None:
            issues["invalid_line_id"] += 1
            continue
        if "qv" in group and group["qv"] != len(group["vs"]):
            issues["qv_mismatch"] += 1
        for vehicle in group["vs"]:
            count += 1
            if not isinstance(vehicle, dict):
                issues["invalid_vehicle"] += 1
                continue
            p = identifier(vehicle.get("p"))
            ta = parse_time(vehicle.get("ta"))
            py, px = vehicle.get("py"), vehicle.get("px")
            if p is None or ta is None:
                issues["invalid_id_or_timestamp"] += 1
                continue
            if not finite_number(py) or not finite_number(px) or not (-90 <= py <= 90 and -180 <= px <= 180):
                issues["invalid_coordinates"] += 1
                continue
            key = (cl, p)
            if key in vehicles:
                issues["duplicate_vehicle_in_line"] += 1
            vehicles[key] = {"p": p, "ta": stamp(ta), "py": py, "px": px}
    result.update(
        quality="ok" if not issues and count else "empty" if not issues else "schema_issues",
        vehicle_count=count,
        parsed_vehicle_count=len(vehicles),
        issues=dict(issues),
        hr=obj["hr"],
    )
    return result, obj, vehicles


def atomic_json(path, obj):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)


class StopCollection(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Store:
    def __init__(self, folder, config, synthetic=False):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=False)
        self.requests = (self.folder / "requests.jsonl").open("a", encoding="utf-8", buffering=1)
        self.events = (self.folder / "events.jsonl").open("a", encoding="utf-8", buffering=1)
        self.seq = 0
        self.saved_bytes = 0
        self.manifest = {
            "version": VERSION, "synthetic": synthetic, "started_at": stamp(),
            "base_url": BASE, "config": config, "selected_lines": [],
            "time_basis": "UTC com offset; durações e agenda usam relógio monotônico",
            "transport": "urllib; cookies em memória; novas conexões, sem pool persistente",
        }
        atomic_json(self.folder / "manifest.json", self.manifest)

    def event(self, kind, **values):
        self.events.write(json.dumps({"ts": stamp(), "event": kind, **values}, ensure_ascii=False) + "\n")

    def save(self, record, wire):
        self.seq += 1
        record["id"] = self.seq
        record["body_file"] = None
        if wire is not None:
            hour = record["started_at"][:13].replace(":", "").replace("T", "_")
            relative = Path("bodies") / hour / ("%08d.body.gz" % self.seq)
            path = self.folder / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            packed = gzip.compress(wire, compresslevel=6, mtime=0)
            temp = path.with_suffix(".tmp")
            temp.write_bytes(packed)
            temp.replace(path)
            self.saved_bytes += len(packed)
            record["body_file"] = relative.as_posix()
            record["saved_bytes"] = len(packed)
            record["wire_sha256"] = hashlib.sha256(wire).hexdigest()
        self.requests.write(json.dumps(record, ensure_ascii=False) + "\n")
        return record

    def select_lines(self, lines):
        self.manifest["selected_lines"] = lines
        atomic_json(self.folder / "manifest.json", self.manifest)
        self.event("lines_selected", lines=lines)

    def close(self, reason):
        self.manifest.update(ended_at=stamp(), stop_reason=reason, recorded_requests=self.seq,
                             stored_body_bytes=self.saved_bytes)
        atomic_json(self.folder / "manifest.json", self.manifest)
        self.requests.close()
        self.events.close()


def retry_seconds(value, now=None):
    if not value:
        return 0
    try:
        return max(0, float(value))
    except ValueError:
        try:
            dt = parsedate_to_datetime(value)
            return max(0, (dt - (now or utcnow())).total_seconds())
        except (ValueError, TypeError, OverflowError):
            return 0


class Client:
    def __init__(self, token, store, timeout=15, max_gb=8, base=BASE):
        self.token = token
        self.store = store
        self.timeout = timeout
        self.max_bytes = max_gb * 1024 ** 3
        self.base = base
        self.deadline = float("inf")
        self.next_start = 0
        self.cooldown = 0
        self.failures = 0
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirect()
        )

    def wait_until(self, target):
        while time.monotonic() < target:
            remaining = self.deadline - time.monotonic()
            if remaining <= 0:
                raise StopCollection("duration_reached")
            time.sleep(min(0.5, target - time.monotonic(), remaining))
        if time.monotonic() >= self.deadline:
            raise StopCollection("duration_reached")

    def fetch(self, endpoint, params=None, role="snapshot", cycle=None, retry_of=None):
        self.wait_until(max(self.next_start, self.cooldown))
        if self.store.saved_bytes >= self.max_bytes:
            raise StopCollection("configured_disk_limit")
        if shutil.disk_usage(self.store.folder).free < 256 * 1024 ** 2:
            raise StopCollection("less_than_256_MiB_free")
        params = dict(params or {})
        auth = endpoint == "/Login/Autenticar"
        safe_params = {"token": "[REDACTED]"} if auth else params
        url = self.base + endpoint
        if params:
            url += "?" + urllib.parse.urlencode(params)
        method = "POST" if auth else "GET"
        headers = {"User-Agent": "sptrans-quality-probe/" + VERSION, "Accept": "*/*" if endpoint in KMZ_PATHS else "application/json",
                   "Accept-Encoding": "gzip"}
        request = urllib.request.Request(url, data=b"" if auth else None, method=method, headers=headers)
        started = time.monotonic()
        self.next_start = started + 1.0
        record = {
            "started_at": stamp(), "endpoint": endpoint, "params": safe_params, "method": method,
            "role": role, "cycle": cycle, "retry_of": retry_of, "status": None,
            "headers": {}, "error": None, "body_complete": False,
        }
        wire = None
        response = None
        interrupted = False
        try:
            try:
                response = self.opener.open(request, timeout=min(self.timeout, max(0.1, self.deadline - started)))
            except urllib.error.HTTPError as exc:
                response = exc
            record["status"] = response.code
            record["headers"] = {
                key.lower(): value for key, value in response.headers.items()
                if key.lower() in SAFE_HEADERS or key.lower().startswith(("x-ratelimit", "ratelimit"))
            }
            pieces = []
            try:
                while True:
                    if time.monotonic() - started > self.timeout or time.monotonic() >= self.deadline:
                        raise TimeoutError()
                    chunk = response.read(65536)
                    if not chunk:
                        break
                    pieces.append(chunk)
                record["body_complete"] = True
                length = record["headers"].get("content-length")
                if length and length.isdigit() and sum(map(len, pieces)) != int(length):
                    record["body_complete"] = False
                    record["error"] = "ContentLengthMismatch"
            except (OSError, http.client.HTTPException, KeyboardInterrupt) as exc:
                if isinstance(exc, http.client.IncompleteRead):
                    pieces.append(exc.partial)
                record["error"] = type(exc).__name__
                interrupted = isinstance(exc, KeyboardInterrupt)
            wire = b"".join(pieces)
        except (urllib.error.URLError, OSError, http.client.HTTPException, KeyboardInterrupt) as exc:
            record["error"] = type(exc).__name__
            interrupted = isinstance(exc, KeyboardInterrupt)
        finally:
            if response is not None:
                response.close()
        record["finished_at"] = stamp()
        record["latency_s"] = round(time.monotonic() - started, 6)
        record["wire_bytes"] = len(wire) if wire is not None else None
        record["redacted"] = False
        # Autenticação pode refletir a URL em uma página de erro: não guardar o segredo.
        if auth and wire is not None:
            try:
                decoded = decode_wire(wire, record["headers"])
                if self.token.encode() in decoded:
                    wire = decoded.replace(self.token.encode(), b"[REDACTED]")
                    record["headers"].pop("content-encoding", None)
                    record["redacted"] = True
            except (OSError, ValueError, EOFError):
                wire = b"[AUTH BODY OMITTED: DECODE ERROR]"
                record["headers"].pop("content-encoding", None)
                record["redacted"] = True
        obj = None
        vehicles = {}
        if wire is None:
            record["quality"] = "transport_error"
        else:
            try:
                body = decode_wire(wire, record["headers"], endpoint)
                record["decoded_bytes"] = len(body)
                record["decoded_sha256"] = hashlib.sha256(body).hexdigest()
                check, obj, vehicles = inspect_body(body, endpoint, record["status"], record["body_complete"])
                record.update(check)
            except (OSError, ValueError, EOFError):
                record["quality"] = "decode_error"
        self.store.save(record, wire)
        bad = record["status"] is None or record["status"] == 429 or (
            record["status"] is not None and record["status"] >= 500
        ) or record["quality"] == "incomplete_body"
        if bad:
            self.failures += 1
            delay = max(min(300, 15 * 2 ** min(self.failures, 5)),
                        retry_seconds(record["headers"].get("retry-after")))
            self.cooldown = time.monotonic() + delay
            self.store.event("backoff", seconds=delay, request_id=record["id"])
        else:
            self.failures = 0
        if interrupted:
            raise KeyboardInterrupt()
        return record, obj, vehicles

    def authenticate(self):
        record, _, _ = self.fetch("/Login/Autenticar", {"token": self.token}, role="auth")
        if record["quality"] != "auth_ok":
            raise StopCollection("authentication_failed")
        return record

    def get(self, endpoint, params=None, role="snapshot", cycle=None, required=True):
        result = self.fetch(endpoint, params, role, cycle)
        if result[0]["status"] == 401:
            self.authenticate()
            result = self.fetch(endpoint, params, role, cycle, retry_of=result[0]["id"])
            if result[0]["status"] == 401 and required:
                raise StopCollection("unauthorized_after_reauthentication")
        return result


def choose_lines(obj, amount=2):
    selected = []
    seen = set()
    for group in sorted(obj.get("l", []), key=lambda g: len(g.get("vs", [])), reverse=True):
        cl = identifier(group.get("cl"))
        if cl is None or cl in seen or not group.get("vs"):
            continue
        selected.append({key: group.get(key) for key in ("cl", "c", "sl", "lt0", "lt1")})
        selected[-1]["cl"] = cl
        seen.add(cl)
        if len(selected) == amount:
            break
    return selected


def read_body(folder, record):
    if not record.get("body_file"):
        return None
    base = Path(folder).resolve()
    path = (base / record["body_file"]).resolve()
    if base not in path.parents:
        raise ValueError("Caminho de resposta fora da pasta da coleta")
    wire = gzip.decompress(path.read_bytes())
    if hashlib.sha256(wire).hexdigest() != record["wire_sha256"]:
        raise ValueError("Hash de resposta divergente")
    return decode_wire(wire, record.get("headers", {}), record.get("endpoint"))


def load_sample(folder, record):
    body = read_body(folder, record)
    if body is None:
        return {}, None
    check, obj, vehicles = inspect_body(
        body, record["endpoint"], record["status"], record.get("body_complete", False)
    )
    if check["quality"] not in ("ok", "empty"):
        return {}, None
    return vehicles, obj


def compare_samples(before, middle, after):
    """Só considera ausência persistente nos dois lados; mantém diferenças temporais."""
    rb, vb = before
    rm, vm = middle
    ra, va = after
    result = {
        "cycle": rm["cycle"], "line_id": str(rm["params"]["codigoLinha"]),
        "before_id": rb["id"], "line_request_id": rm["id"], "after_id": ra["id"],
        "before_quality": rb["quality"], "line_quality": rm["quality"], "after_quality": ra["quality"],
        "conclusive_structure": False,
    }
    if not all(r["quality"] in ("ok", "empty") for r in (rb, rm, ra)):
        return result
    line_id = result["line_id"]
    gb = {p: v for (cl, p), v in vb.items() if cl == line_id}
    ga = {p: v for (cl, p), v in va.items() if cl == line_id}
    lv = {p: v for (_, p), v in vm.items()}
    b, a, l = set(gb), set(ga), set(lv)
    matching_ta = 0
    mismatched_xy = 0
    for p in l & (b | a):
        candidates = [g[p] for g in (gb, ga) if p in g and g[p]["ta"] == lv[p]["ta"]]
        if candidates:
            matching_ta += 1
            # Flag only when no same-timestamp candidate agrees, with 1e-7 degree tolerance.
            if not any(abs(v["py"] - lv[p]["py"]) <= 1e-7 and abs(v["px"] - lv[p]["px"]) <= 1e-7
                       for v in candidates):
                mismatched_xy += 1
    tb = parse_time(rb["started_at"])
    tm = parse_time(rm["started_at"])
    ta = parse_time(ra["started_at"])
    result.update(
        conclusive_structure=True, global_before_count=len(b), line_count=len(l),
        global_after_count=len(a),
        only_line_both_globals_absent=sorted(l - (b | a)),
        both_globals_line_absent=sorted((b & a) - l),
        before_vs_line_symmetric_difference=sorted(b ^ l),
        after_vs_line_symmetric_difference=sorted(a ^ l),
        same_timestamp_vehicles=matching_ta,
        same_timestamp_coordinates_disagree=mismatched_xy,
        bracket_start_gap_s=(ta - tb).total_seconds(),
        before_to_line_start_s=(tm - tb).total_seconds(),
        line_to_after_start_s=(ta - tm).total_seconds(),
    )
    return result


def percentile(histogram, fraction):
    total = sum(histogram.values())
    if not total:
        return None
    target = max(1, math.ceil(total * fraction))
    n = 0
    for value, count in sorted(histogram.items()):
        n += count
        if n >= target:
            return value
    return None


def write_csv(path, rows, fields):
    with path.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow({key: json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else value
                             for key, value in row.items() if key in fields})


def endpoint_report(folder, manifest):
    """Índice de todas as tentativas e cobertura do inventário, inclusive pendências."""
    report_dir = folder / "analise"
    survey = manifest.get("endpoint_survey", {})
    endpoints = {}
    def entry(endpoint):
        if endpoint not in endpoints:
            endpoints[endpoint] = {
                "endpoint": endpoint, "attempts": 0, "saved_bodies": 0, "complete_bodies": 0,
                "valid_responses": 0, "last_status": None, "last_quality": None,
                "received_body_bytes": 0, "decompressed_body_bytes": 0, "saved_gzip_file_bytes": 0,
                "quality_counts": Counter(), "first_body_file": None, "first_valid_body_file": None,
                "pending_variants": [], "unavailable_variants": [],
            }
        return endpoints[endpoint]
    for endpoint in survey.get("expected_endpoints", []):
        entry(endpoint)
    for job in survey.get("jobs", []):
        row = entry(job["endpoint"])
        if job["state"] in ("pending", "missing_parameters"):
            row["pending_variants"].append({"job": job["name"], "reason": job["state"],
                                             "missing": job.get("missing", [])})
        if job["state"] == "unavailable_this_run":
            row["unavailable_variants"].append({"job": job["name"], "status": job.get("last_status")})
    fields = ["request_id", "started_at_utc", "method", "endpoint", "params", "role", "status", "quality",
              "body_complete", "content_type", "content_encoding", "received_body_bytes",
              "decompressed_body_bytes", "saved_gzip_file_bytes", "latency_s", "body_file", "wire_sha256"]
    with (report_dir / "requisicoes.csv").open("w", newline="", encoding="utf-8-sig") as output:
        writer = csv.DictWriter(output, fieldnames=fields)
        writer.writeheader()
        with (folder / "requests.jsonl").open(encoding="utf-8") as stream:
            for text in stream:
                try:
                    record = json.loads(text)
                except ValueError:
                    continue
                row = entry(record["endpoint"])
                row["attempts"] += 1
                row["saved_bodies"] += bool(record.get("body_file"))
                row["complete_bodies"] += bool(record.get("body_file") and record.get("body_complete"))
                valid = record.get("quality") in VALID_QUALITIES
                row["valid_responses"] += valid
                row["last_status"] = record["status"]
                row["last_quality"] = record["quality"]
                row["quality_counts"][record["quality"]] += 1
                for target, source in (("received_body_bytes", "wire_bytes"),
                                       ("decompressed_body_bytes", "decoded_bytes"),
                                       ("saved_gzip_file_bytes", "saved_bytes")):
                    row[target] += record.get(source) or 0
                if not row["first_body_file"] and record.get("body_file"):
                    row["first_body_file"] = record["body_file"]
                if valid and not row["first_valid_body_file"]:
                    row["first_valid_body_file"] = record.get("body_file")
                writer.writerow({
                    "request_id": record["id"], "started_at_utc": record["started_at"],
                    "method": record["method"], "endpoint": record["endpoint"],
                    "params": json.dumps(record["params"], ensure_ascii=False), "role": record["role"],
                    "status": record["status"], "quality": record["quality"],
                    "body_complete": record.get("body_complete"),
                    "content_type": record["headers"].get("content-type"),
                    "content_encoding": record["headers"].get("content-encoding", "identity"),
                    "received_body_bytes": record.get("wire_bytes"), "decompressed_body_bytes": record.get("decoded_bytes"),
                    "saved_gzip_file_bytes": record.get("saved_bytes"), "latency_s": record["latency_s"],
                    "body_file": record.get("body_file"), "wire_sha256": record.get("wire_sha256"),
                })
    rows = [endpoints[key] for key in sorted(endpoints)]
    if rows:
        write_csv(report_dir / "endpoints.csv", rows, list(rows[0]))
    else:
        write_csv(report_dir / "endpoints.csv", [], ["endpoint", "attempts"])
    return rows


def analyze(folder):
    folder = Path(folder)
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    status = Counter()
    qualities = Counter()
    main_quality = Counter()
    per_endpoint = defaultdict(Counter)
    age_hist = Counter()
    delta_hist = Counter()
    request_gaps = Counter()
    stats = {}
    comparisons = []
    active_cycle = None
    triplet = {"before": None, "lines": [], "after": None}
    previous_hash = None
    previous_request_start = None
    consecutive_repeated_bodies = 0
    wire_total = decoded_total = rows = damaged_rows = 0
    last_main_seq = 0
    coverage_rows = []
    size_rows = []
    position_sizes = Counter()
    normal_position_sizes = Counter()
    last_ids = None
    def finish_comparison():
        if not triplet["before"] or not triplet["after"]:
            for mid in triplet["lines"]:
                comparisons.append({"cycle": mid[0]["cycle"], "line_id": str(mid[0]["params"]["codigoLinha"]),
                                    "line_request_id": mid[0]["id"], "conclusive_structure": False,
                                    "reason": "incomplete_bracket"})
            return
        for mid in triplet["lines"]:
            comparisons.append(compare_samples(triplet["before"], mid, triplet["after"]))
    with (folder / "requests.jsonl").open(encoding="utf-8") as stream:
        for text in stream:
            if not text.strip():
                continue
            try:
                record = json.loads(text)
            except ValueError:
                damaged_rows += 1
                continue
            rows += 1
            status[str(record["status"])] += 1
            qualities[record["quality"]] += 1
            per_endpoint[record["endpoint"]][record["quality"]] += 1
            wire_total += record.get("wire_bytes") or 0
            decoded_total += record.get("decoded_bytes") or 0
            if record["endpoint"] == "/Posicao":
                size_rows.append({
                    "request_id": record["id"], "started_at_utc": record["started_at"],
                    "role": record["role"], "status": record["status"], "quality": record["quality"],
                    "body_complete": record.get("body_complete"),
                    "content_encoding": record["headers"].get("content-encoding", "identity"),
                    "received_body_bytes": record.get("wire_bytes"),
                    "decompressed_body_bytes": record.get("decoded_bytes"),
                    "saved_gzip_file_bytes": record.get("saved_bytes"),
                    "decompressed_MB": record["decoded_bytes"] / 1000000 if record.get("decoded_bytes") is not None else None,
                    "decompressed_MiB": record["decoded_bytes"] / 1048576 if record.get("decoded_bytes") is not None else None,
                    "latency_s": record["latency_s"], "body_file": record.get("body_file"),
                })
                if record.get("decoded_bytes") is not None:
                    position_sizes[record["decoded_bytes"]] += 1
                    if record["quality"] == "ok":
                        normal_position_sizes[record["decoded_bytes"]] += 1
            if record["endpoint"] not in ("/Posicao", "/Posicao/Linha"):
                continue
            try:
                vehicles, obj = load_sample(folder, record)
            except (OSError, ValueError, EOFError):
                vehicles, obj = {}, None
                record = {**record, "quality": "unreadable_or_corrupt_artifact"}
            cycle = record.get("cycle")
            if cycle != active_cycle:
                finish_comparison()
                triplet = {"before": None, "lines": [], "after": None}
                active_cycle = cycle
            if record["role"] == "snapshot":
                triplet["before"] = (record, vehicles)
            elif record["role"] == "comparison_line":
                # Last attempt for each line wins; failed attempts remain in requests.jsonl.
                triplet["lines"] = [item for item in triplet["lines"]
                                    if item[0]["params"] != record["params"]]
                triplet["lines"].append((record, vehicles))
            elif record["role"] == "comparison_after":
                triplet["after"] = (record, vehicles)
            if record["role"] != "snapshot":
                continue
            main_quality[record["quality"]] += 1
            last_main_seq += 1
            started = parse_time(record["started_at"])
            finished = parse_time(record["finished_at"])
            if previous_request_start is not None:
                request_gaps[round((started - previous_request_start).total_seconds(), 1)] += 1
            previous_request_start = started
            valid = record["quality"] in ("ok", "empty")
            cover = {
                "request_id": record["id"], "started_at": record["started_at"], "quality": record["quality"],
                "line_directions": len(obj["l"]) if valid else None,
                "vehicles": len(vehicles) if valid else None,
                "disappeared_since_previous_valid_snapshot": None,
                "appeared_since_previous_valid_snapshot": None,
            }
            if not valid:
                last_ids = None
                previous_hash = None
                coverage_rows.append(cover)
                continue
            current_ids = set(vehicles)
            if last_ids is not None:
                cover["disappeared_since_previous_valid_snapshot"] = len(last_ids - current_ids)
                cover["appeared_since_previous_valid_snapshot"] = len(current_ids - last_ids)
            last_ids = current_ids
            if previous_hash == record.get("decoded_sha256"):
                consecutive_repeated_bodies += 1
            previous_hash = record.get("decoded_sha256")
            coverage_rows.append(cover)
            for key, vehicle in vehicles.items():
                ta = parse_time(vehicle["ta"])
                age = (finished - ta).total_seconds()
                # Histogram with 1-second bins; retain negative ages to reveal clock problems.
                age_hist[math.floor(age)] += 1
                if key not in stats:
                    stats[key] = {
                        "line_id": key[0], "vehicle_id": key[1], "observations": 0, "new_ta_observed": 0,
                        "repeated_ta": 0, "timestamp_regressions": 0, "reappearances_after_gap": 0,
                        "same_ta_coordinate_changes": 0, "age_over_60s": 0, "future_ta_over_5s": 0,
                        "first_seen": record["started_at"], "max_age_s": age, "min_age_s": age,
                        "delta_count": 0, "delta_sum": 0.0, "delta_min_s": None, "delta_max_s": None,
                    }
                s = stats[key]
                s["observations"] += 1
                s["last_seen"] = record["started_at"]
                s["max_age_s"] = max(s["max_age_s"], age)
                s["min_age_s"] = min(s["min_age_s"], age)
                s["age_over_60s"] += age > 60
                s["future_ta_over_5s"] += age < -5
                if "_last" in s:
                    old = s["_last"]
                    delta = (ta - parse_time(old["ta"])).total_seconds()
                    if delta == 0:
                        s["repeated_ta"] += 1
                        if vehicle["py"] != old["py"] or vehicle["px"] != old["px"]:
                            s["same_ta_coordinate_changes"] += 1
                    elif delta < 0:
                        s["timestamp_regressions"] += 1
                    else:
                        s["new_ta_observed"] += 1
                    adjacent = s["_sequence"] == last_main_seq - 1
                    if not adjacent:
                        s["reappearances_after_gap"] += 1
                    if adjacent and delta > 0:
                        delta_hist[round(delta, 1)] += 1
                        s["delta_count"] += 1
                        s["delta_sum"] += delta
                        s["delta_min_s"] = delta if s["delta_min_s"] is None else min(s["delta_min_s"], delta)
                        s["delta_max_s"] = delta if s["delta_max_s"] is None else max(s["delta_max_s"], delta)
                s["_last"] = vehicle
                s["_sequence"] = last_main_seq
    finish_comparison()
    summary = {
        "synthetic": manifest.get("synthetic", False), "recorded_requests": rows,
        "http_status_counts": dict(status), "quality_counts_all_requests": dict(qualities),
        "quality_by_endpoint": {k: dict(v) for k, v in per_endpoint.items()},
        "quality_scheduled_global": dict(main_quality),
        "wire_body_bytes": wire_total, "decoded_body_bytes": decoded_total,
        "vehicle_line_pairs_observed": len(stats),
        "unique_vehicle_ids_observed": len({key[1] for key in stats}),
        "identical_consecutive_valid_global_bodies": consecutive_repeated_bodies,
        "gps_age_observations": sum(age_hist.values()), "gps_age_p50_s": percentile(age_hist, .5),
        "gps_age_p95_s": percentile(age_hist, .95),
        "positive_ta_delta_count_adjacent_samples": sum(delta_hist.values()),
        "observed_positive_ta_delta_p50_s": percentile(delta_hist, .5),
        "observed_positive_ta_delta_p95_s": percentile(delta_hist, .95),
        "actual_global_start_gap_p50_s": percentile(request_gaps, .5),
        "actual_global_start_gap_p95_s": percentile(request_gaps, .95),
        "comparison_count": len(comparisons),
        "comparison_inconclusive": sum(not x.get("conclusive_structure") for x in comparisons),
        "comparison_persistent_membership_difference": sum(bool(
            x.get("only_line_both_globals_absent") or x.get("both_globals_line_absent")
        ) for x in comparisons),
        "comparison_same_ta_coordinate_difference": sum(
            x.get("same_timestamp_coordinates_disagree", 0) > 0 for x in comparisons
        ),
        "damaged_metadata_lines": damaged_rows,
        "position_response_sizes": {},
        "caveat": "Amostra observacional; ausência na API não comprova ausência em circulação. "
                  "Deltas observados podem pular atualizações e não medem a frequência exata de GPS.",
    }
    report_dir = folder / "analise"
    report_dir.mkdir(exist_ok=True)
    for label, histogram in (("all_decodable_bodies", position_sizes), ("structurally_ok_bodies", normal_position_sizes)):
        count = sum(histogram.values())
        summary["position_response_sizes"][label] = {
            "count": count, "min_bytes": min(histogram) if count else None,
            "max_bytes": max(histogram) if count else None,
            "mean_bytes": sum(k * v for k, v in histogram.items()) / count if count else None,
            "p50_bytes": percentile(histogram, .5), "p95_bytes": percentile(histogram, .95),
            "exactly_4_bytes": histogram.get(4, 0),
        }
    summary["endpoint_coverage"] = endpoint_report(folder, manifest)
    atomic_json(report_dir / "resumo.json", summary)
    write_csv(report_dir / "tamanhos_posicao.csv", size_rows, [
        "request_id", "started_at_utc", "role", "status", "quality", "body_complete", "content_encoding",
        "received_body_bytes", "decompressed_body_bytes", "saved_gzip_file_bytes", "decompressed_MB",
        "decompressed_MiB", "latency_s", "body_file",
    ])
    vehicle_rows = []
    for key in sorted(stats):
        s = stats[key]
        out = {k: v for k, v in s.items() if not k.startswith("_") and k not in ("delta_sum",)}
        out["delta_mean_s"] = s["delta_sum"] / s["delta_count"] if s["delta_count"] else None
        vehicle_rows.append(out)
    write_csv(report_dir / "veiculos.csv", vehicle_rows, [
        "line_id", "vehicle_id", "observations", "first_seen", "last_seen", "new_ta_observed",
        "repeated_ta", "timestamp_regressions", "reappearances_after_gap", "same_ta_coordinate_changes",
        "min_age_s", "max_age_s", "age_over_60s", "future_ta_over_5s", "delta_count",
        "delta_min_s", "delta_mean_s", "delta_max_s",
    ])
    write_csv(report_dir / "comparacoes.csv", comparisons, [
        "cycle", "line_id", "before_id", "line_request_id", "after_id", "conclusive_structure", "reason",
        "before_quality", "line_quality", "after_quality", "global_before_count", "line_count",
        "global_after_count", "only_line_both_globals_absent", "both_globals_line_absent",
        "before_vs_line_symmetric_difference", "after_vs_line_symmetric_difference",
        "same_timestamp_vehicles", "same_timestamp_coordinates_disagree",
        "bracket_start_gap_s", "before_to_line_start_s", "line_to_after_start_s",
    ])
    write_csv(report_dir / "cobertura.csv", coverage_rows, [
        "request_id", "started_at", "quality", "line_directions", "vehicles",
        "disappeared_since_previous_valid_snapshot", "appeared_since_previous_valid_snapshot",
    ])
    hist_rows = []
    for name, hist in (("gps_age_s_floor", age_hist), ("observed_positive_ta_delta_s", delta_hist),
                       ("actual_global_start_gap_s", request_gaps)):
        hist_rows.extend({"metric": name, "seconds": x, "count": n} for x, n in sorted(hist.items()))
    write_csv(report_dir / "distribuicoes.csv", hist_rows, ["metric", "seconds", "count"])
    label = "DEMONSTRAÇÃO SINTÉTICA — não são resultados da SPTrans\n\n" if summary["synthetic"] else ""
    sizes_table = ["| Respostas de /Posicao | N | Mínimo (bytes) | Média (bytes) | Máximo (bytes) |",
                   "| --- | ---: | ---: | ---: | ---: |"]
    for key, title in (("all_decodable_bodies", "Todos os corpos decodificáveis"),
                       ("structurally_ok_bodies", "Estrutura válida com veículos")):
        sizes = summary["position_response_sizes"][key]
        mean = round(sizes["mean_bytes"], 2) if sizes["mean_bytes"] is not None else None
        sizes_table.append("| %s | %s | %s | %s | %s |" % (
            title, sizes["count"], sizes["min_bytes"], mean, sizes["max_bytes"]))
    lines = [
        "# Qualidade da coleta Olho Vivo\n", label,
        "Intervalo: %s → %s\n" % (manifest["started_at"], manifest.get("ended_at", "em andamento")),
        "Encerramento: %s\n" % manifest.get("stop_reason", "em andamento"),
        "## Requisições e qualidade\n",
        "- Requisições registradas (incluindo autenticação): %s" % rows,
        "- Status HTTP: %s" % dict(status),
        "- Qualidade das consultas gerais programadas: %s" % dict(main_quality),
        "- Veículos distintos observados: %s" % summary["unique_vehicle_ids_observed"],
        "- Pares linha/sentido × veículo: %s" % len(stats),
        "- Intervalo real entre inícios das consultas gerais: p50=%s s; p95=%s s." % (
            summary["actual_global_start_gap_p50_s"], summary["actual_global_start_gap_p95_s"]),
        "\n## Tamanho das respostas de /Posicao\n",
        "\n".join(sizes_table),
        "\nEsta tabela mede o corpo após descompressão HTTP. Inclui as consultas gerais programadas "
        "e as realizadas depois da comparação. Tamanho por resposta e três medidas distintas estão "
        "em tamanhos_posicao.csv. Um corpo de 4 bytes é identificado separadamente; seu conteúdo "
        "é preservado para verificar se é null ou outro valor.",
        "\n## Atualização e idade dos dados\n",
        "- Idade do GPS ao receber a resposta: p50=%s s; p95=%s s." % (
            summary["gps_age_p50_s"], summary["gps_age_p95_s"]),
        "- Diferenças positivas entre timestamps GPS em amostras consecutivas: p50=%s s; p95=%s s." % (
            summary["observed_positive_ta_delta_p50_s"], summary["observed_positive_ta_delta_p95_s"]),
        "- Corpos gerais consecutivos idênticos: %s." % consecutive_repeated_bodies,
        "\nOs percentis de idade usam observações veículo × consulta (veículos mais observados pesam mais). "
        "São histogramas com resolução de 1 s para idade e 0,1 s para intervalos. "
        "O relógio do computador precisa estar sincronizado. Repetir ta significa repetir o horário GPS, "
        "mesmo que o ônibus esteja parado. Avançar ta sem mudar coordenadas também é uma atualização. "
        "Intervalos positivos observados podem agregar várias atualizações entre consultas.",
        "\n## Comparação entre endpoints\n",
        "- Comparações: %s; inconclusivas: %s." % (
            summary["comparison_count"], summary["comparison_inconclusive"]),
        "- Comparações com diferença de veículos persistente nas duas consultas gerais: %s." %
        summary["comparison_persistent_membership_difference"],
        "- Comparações com coordenadas divergentes para o mesmo veículo e ta: %s." %
        summary["comparison_same_ta_coordinate_difference"],
        "\nCada comparação usa geral → linha(s) → geral. As chamadas não são simultâneas. "
        "As diferenças são indícios para investigação, não prova de erro de um endpoint. "
        "Uma estrutura válida não garante completude da frota. Consultas vazias não provam ausência de operação.",
        "\n## Arquivos\n",
        "- tamanhos_posicao.csv: uma linha por resposta de /Posicao, incluindo geral programada e pós-comparação. "
        "received_body_bytes mede o corpo HTTP recebido, sem cabeçalhos/TLS; decompressed_body_bytes mede "
        "o conteúdo após descompressão; saved_gzip_file_bytes mede o arquivo compactado local. "
        "MB = 1.000.000 bytes; MiB = 1.048.576 bytes. Falha sem corpo fica em branco, não zero.",
        "- resumo.json: totais estruturados.",
        "- veiculos.csv: observações e atualização por linha/sentido e veículo.",
        "- comparacoes.csv: IDs das requisições, diferenças de veículos, timestamps e separação temporal.",
        "- cobertura.csv: quantidade de linhas/sentidos e veículos por consulta geral.",
        "- distribuicoes.csv: distribuições de idade do GPS, deltas de ta e intervalos de coleta.",
        "\nUma lacuna ou resposta inválida não é convertida em zero ônibus. "
        "Desaparecimento significa apenas ausência na amostra. Não foram inferidas viagens completas, "
        "saídas de terminal ou cumprimento de programação.",
        "\nMetadados JSONL ilegíveis ignorados: %s. Consulte requests.jsonl para cada resposta e erro." % damaged_rows,
    ]
    if manifest.get("endpoint_survey"):
        lines.extend([
            "\n## Cobertura dos endpoints\n",
            "Amostra de parâmetros; não varre todas as linhas, paradas e empresas. "
            "Uma resposta salva pode ser null, erro, vazia ou incompleta. "
            "Validação estrutural não garante disponibilidade nem completude dos dados.",
            "\n| Endpoint | Tentativas | Corpos salvos | Estrutura válida | Último status |",
            "| --- | ---: | ---: | ---: | --- |",
        ])
        for row in summary["endpoint_coverage"]:
            lines.append("| %s | %s | %s | %s | %s |" % (
                row["endpoint"], row["attempts"], row["saved_bodies"], row["valid_responses"], row["last_status"]))
        lines.append("\nConsulte endpoints.csv para pendências e qualidade, requisicoes.csv para parâmetros, "
                     "tamanhos e caminhos de cada corpo; manifest.json detalha as variantes e sua descoberta.")
    (report_dir / "resumo.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return summary


def token_from(args):
    value = os.environ.get("SPTRANS_TOKEN", "").strip()
    if not value:
        path = Path(args.token_file)
        if path.exists():
            value = path.read_text(encoding="utf-8").strip()
    if not value:
        raise ValueError("Defina SPTRANS_TOKEN ou coloque o token em sptrans_token.txt.")
    if len(value) != 64 or any(c not in "0123456789abcdefABCDEF" for c in value):
        raise ValueError("O token deve ter 64 caracteres hexadecimais, sem outros textos.")
    return value


def new_folder(base):
    return Path(base) / (utcnow().strftime("%Y%m%dT%H%M%SZ") + "_" + uuid.uuid4().hex[:6])


def collect(args):
    token = token_from(args)
    duration = args.minutos * 60 if args.minutos is not None else (args.horas or 24) * 3600
    manual_lines = [{"cl": str(int(x))} for x in args.linhas.split(",")] if args.linhas else []
    config = {
        "duration_s": duration, "interval_s": args.intervalo,
        "compare_every_s": args.comparar_a_cada, "automatic_lines": args.auto_linhas,
        "manual_lines": manual_lines, "max_start_rate_per_s": 1, "max_body_storage_GiB": args.max_gb,
        "timeout_s": args.timeout, "all_endpoints": args.todos_endpoints,
        "catalog_interval_s": args.catalogos_a_cada, "live_interval_s": args.dados_a_cada,
        "kmz_interval_s": args.kmz_a_cada, "line_search": args.busca_linha, "stop_search": args.busca_parada,
    }
    folder = new_folder(args.saida)
    store = Store(folder, config)
    client = Client(token, store, args.timeout, args.max_gb)
    survey = EndpointSweep(store, args) if args.todos_endpoints and args.command == "coletar" else None
    reason = "completed"
    exit_code = 0
    try:
        client.authenticate()
        if args.command == "linhas":
            record, obj, _ = client.get("/Linha/Buscar", {"termosBusca": args.busca}, role="catalog")
            if record["quality"] != "catalog_ok":
                raise StopCollection("catalog_lookup_failed")
            print(json.dumps(obj, ensure_ascii=False, indent=2))
            return folder, 0
        start = time.monotonic()
        client.deadline = start + duration
        next_tick = start
        next_comparison = start
        cycle = 0
        selected = manual_lines
        if selected:
            store.select_lines(selected)
        print("Coleta: %s\nCtrl+C encerra e gera a análise do que já foi salvo." % folder, flush=True)
        while time.monotonic() < client.deadline:
            client.wait_until(next_tick)
            cycle += 1
            record, obj, _ = client.get("/Posicao", role="snapshot", cycle=cycle)
            if survey:
                survey.observe(record, obj)
            if not selected and record["quality"] == "ok" and args.auto_linhas:
                selected = choose_lines(obj, args.auto_linhas)
                store.select_lines(selected)
                print("Linhas/sentidos escolhidos: " + ", ".join(x["cl"] for x in selected), flush=True)
            if selected and time.monotonic() >= next_comparison:
                for line in selected:
                    client.get("/Posicao/Linha", {"codigoLinha": line["cl"]},
                               role="comparison_line", cycle=cycle)
                client.get("/Posicao", role="comparison_after", cycle=cycle)
                # One comparison window per period, skipping missed slots without a catch-up burst.
                periods = max(1, math.floor((time.monotonic() - next_comparison) / args.comparar_a_cada) + 1)
                next_comparison += periods * args.comparar_a_cada
            if cycle == 1 or cycle % 20 == 0:
                print("%s | ciclo %s | %s | veículos=%s | armazenado=%.1f MiB" % (
                    stamp(), cycle, record["quality"], record.get("vehicle_count"),
                    store.saved_bytes / 1024 ** 2), flush=True)
            next_tick += args.intervalo
            now = time.monotonic()
            if next_tick < now:
                skipped = math.floor((now - next_tick) / args.intervalo) + 1
                store.event("skipped_schedule_slots", count=skipped)
                next_tick += skipped * args.intervalo
            if survey:
                while time.monotonic() < min(next_tick, client.deadline):
                    if survey.step(client, next_tick):
                        continue
                    now = time.monotonic()
                    wake = max(now, survey.next_due(), client.next_start, client.cooldown)
                    if wake + 2 >= min(next_tick, client.deadline):
                        break
                    client.wait_until(wake)
    except KeyboardInterrupt:
        reason = "interrupted_by_user"
    except StopCollection as exc:
        reason = str(exc)
        if reason != "duration_reached":
            exit_code = 2
    except OSError as exc:
        reason = "local_io_error:" + type(exc).__name__
        exit_code = 2
    finally:
        store.close(reason)
    return folder, exit_code


def demo(output):
    folder = new_folder(output)
    store = Store(folder, {"interval_s": 15, "demo": True}, synthetic=True)
    store.select_lines([{"cl": "101", "c": "DEMO-10", "sl": 1}])
    start = datetime(2026, 11, 7, 12, 0, 0, tzinfo=UTC)
    for i in range(12):
        now = start + timedelta(seconds=i * 15)
        ta = now - timedelta(seconds=30)
        vehicle = {"p": 12345, "a": True, "ta": stamp(ta), "py": -23.55, "px": -46.63}
        obj = {"hr": now.strftime("%H:%M"), "l": [{"cl": 101, "c": "DEMO-10", "sl": 1, "qv": 1, "vs": [vehicle]}]}
        if i == 2:
            obj = None
        if i == 4:
            vehicle["ta"] = stamp(ta - timedelta(seconds=15))
        if i == 7:
            vehicle["ta"] = stamp(ta - timedelta(seconds=90))
        variants = [("/Posicao", obj, "snapshot", {}, 0)]
        if i % 4 == 0:
            line_obj = {"hr": now.strftime("%H:%M"), "vs": [dict(vehicle)]}
            if i == 8:
                line_obj["vs"].append({**vehicle, "p": 99999})
            variants.extend([
                ("/Posicao/Linha", line_obj, "comparison_line", {"codigoLinha": "101"}, 1),
                ("/Posicao", obj, "comparison_after", {}, 2),
            ])
        for endpoint, payload, role, params, shift in variants:
            body = json.dumps(payload).encode()
            check, _, _ = inspect_body(body, endpoint)
            store.save({
                "started_at": stamp(now + timedelta(seconds=shift)),
                "finished_at": stamp(now + timedelta(seconds=shift + .2)),
                "endpoint": endpoint, "method": "GET", "params": params, "role": role, "cycle": i + 1,
                "status": 200, "headers": {}, "error": None, "body_complete": True,
                "latency_s": .2, "wire_bytes": len(body), "decoded_bytes": len(body),
                "decoded_sha256": hashlib.sha256(body).hexdigest(), **check,
            }, body)
    store.manifest["started_at"] = stamp(start)
    store.close("synthetic_demo")
    return folder


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    for name in ("coletar", "linhas"):
        s = sub.add_parser(name)
        s.add_argument("--token-file", default="sptrans_token.txt")
        s.add_argument("--saida", default="resultados")
        duration = s.add_mutually_exclusive_group()
        duration.add_argument("--horas", type=float)
        duration.add_argument("--minutos", type=float)
        s.add_argument("--intervalo", type=float, default=15)
        s.add_argument("--comparar-a-cada", type=float, default=60)
        s.add_argument("--linhas", help="IDs cl separados por vírgula, no máximo 4; não são letreiros")
        s.add_argument("--auto-linhas", type=int, default=2)
        s.add_argument("--todos-endpoints", action="store_true", help="arquivar também catálogos, previsões, garagens e KMZ")
        s.add_argument("--busca-linha", default="8000", help="termo do catálogo de linhas para a amostra adicional")
        s.add_argument("--busca-parada", default="Afonso", help="termo do catálogo de paradas para a amostra adicional")
        s.add_argument("--catalogos-a-cada", type=float, default=21600, help="intervalo dos catálogos em segundos (padrão: 6 h)")
        s.add_argument("--dados-a-cada", type=float, default=60, help="intervalo das previsões, garagem e posição por linha amostral")
        s.add_argument("--kmz-a-cada", type=float, default=300, help="intervalo dos mapas de velocidade em segundos")
        s.add_argument("--timeout", type=float, default=15)
        s.add_argument("--max-gb", type=float, default=8, help="limite dos corpos compactados, em GiB")
        if name == "linhas":
            s.add_argument("--busca", required=True)
    s = sub.add_parser("analisar")
    s.add_argument("pasta")
    s = sub.add_parser("demo")
    s.add_argument("--saida", default="demonstracao")
    s = sub.add_parser("resposta")
    s.add_argument("pasta")
    s.add_argument("id", type=int)
    s.add_argument("--salvar", help="exportar o corpo descompactado para este arquivo")
    return p


def main(argv=None):
    p = parser()
    args = p.parse_args(argv)
    if args.command == "coletar":
        def stop_on_term(signum, frame):
            raise KeyboardInterrupt()
        signal.signal(signal.SIGTERM, stop_on_term)
    try:
        if args.command == "resposta":
            with (Path(args.pasta) / "requests.jsonl").open(encoding="utf-8") as stream:
                for text in stream:
                    try:
                        record = json.loads(text)
                    except ValueError:
                        continue
                    if record["id"] == args.id:
                        body = read_body(args.pasta, record)
                        if body is None:
                            raise ValueError("Esta requisição não recebeu um corpo de resposta.")
                        if args.salvar:
                            Path(args.salvar).write_bytes(body)
                            print("Corpo exportado: %s (%s bytes)" % (args.salvar, len(body)))
                        elif record["endpoint"] in KMZ_PATHS:
                            print("Corpo KMZ/binário: %s bytes. Use --salvar resposta.kmz para exportar." % len(body))
                        else:
                            print(body.decode("utf-8", errors="replace"))
                        return 0
            raise ValueError("ID não encontrado em requests.jsonl.")
        if args.command in ("coletar", "linhas"):
            if args.intervalo < 5 or args.comparar_a_cada < args.intervalo:
                p.error("Use intervalo >= 5 s e comparação >= intervalo.")
            if not 0 <= args.auto_linhas <= 4:
                p.error("--auto-linhas deve estar entre 0 e 4.")
            if any(x is not None and (not math.isfinite(x) or x <= 0)
                   for x in (args.horas, args.minutos, args.timeout, args.max_gb,
                             args.intervalo, args.comparar_a_cada, args.catalogos_a_cada,
                             args.dados_a_cada, args.kmz_a_cada)):
                p.error("Durações, intervalos e limites devem ser finitos e positivos.")
            if min(args.catalogos_a_cada, args.dados_a_cada, args.kmz_a_cada) < 60:
                p.error("Intervalos dos endpoints adicionais devem ser >= 60 s.")
            if not args.busca_linha.strip() or not args.busca_parada.strip():
                p.error("Os termos de busca não podem ser vazios.")
            if args.linhas:
                raw = args.linhas.split(",")
                if not 1 <= len(raw) <= 4 or any(not x.strip().isdigit() for x in raw):
                    p.error("--linhas exige de 1 a 4 IDs numéricos separados por vírgula.")
                args.linhas = ",".join(dict.fromkeys(str(int(x)) for x in raw))
            folder, code = collect(args)
            if args.command == "linhas":
                print("Consulta salva em: %s" % folder)
                return code
        elif args.command == "demo":
            folder, code = demo(args.saida), 0
        else:
            folder, code = Path(args.pasta), 0
        print("Analisando respostas salvas; nenhuma chamada à API nesta etapa.", flush=True)
        summary = analyze(folder)
        print("Relatório: %s" % (folder / "analise" / "resumo.md"))
        print("Consultas gerais por qualidade: %s" % summary["quality_scheduled_global"])
        return code
    except (OSError, ValueError) as exc:
        print("Erro: %s" % exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())

