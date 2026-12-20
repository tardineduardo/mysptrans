"""Inventário v2.1, validação estrutural e amostragem de endpoints adicionais."""
import io
import json
import time
import zipfile

DOC_URL = "https://www.sptrans.com.br/desenvolvedores/api-do-olho-vivo-guia-de-referencia/documentacao-api/"
CATALOG_KEYS = {
    "/Linha/Buscar": "cl", "/Linha/BuscarLinhaSentido": "cl",
    "/Parada/Buscar": "cp", "/Parada/BuscarParadasPorLinha": "cp",
    "/Parada/BuscarParadasPorCorredor": "cp", "/Corredor": "cc",
}
KMZ_PATHS = [base + suffix for base in ("/KMZ", "/KMZ/Corredor", "/KMZ/OutrasVias")
             for suffix in ("", "/BC", "/CB")]
ENDPOINTS = ["/Login/Autenticar", *CATALOG_KEYS, "/Empresa", "/Posicao", "/Posicao/Linha",
             "/Posicao/Garagem", "/Previsao", "/Previsao/Linha", "/Previsao/Parada", *KMZ_PATHS]
VALID_QUALITIES = {"auth_ok", "catalog_ok", "forecast_ok", "forecast_empty", "kmz_container_ok", "ok", "empty"}


def code(value):
    if value is None or isinstance(value, bool) or not str(value).isdigit():
        return None
    return str(int(value))


def companies(obj):
    """A documentação usa lista de envelopes; aceitar também envelope único."""
    envelopes = obj if isinstance(obj, list) else [obj]
    result = []
    for envelope in envelopes:
        if not isinstance(envelope, dict) or not isinstance(envelope.get("e"), list):
            raise ValueError("empresa_envelope")
        for area in envelope["e"]:
            if not isinstance(area, dict) or not isinstance(area.get("e"), list):
                raise ValueError("empresa_area")
            for company in area["e"]:
                if not isinstance(company, dict) or code(company.get("c")) is None:
                    raise ValueError("empresa_codigo")
                result.append(company)
    return result


def inspect_kmz(body):
    if body.strip() == b"null":
        return {"quality": "null"}
    try:
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            names = archive.namelist()
            if not any(name.lower().endswith(".kml") for name in names):
                return {"quality": "invalid_kmz"}
            # Não extrair conteúdo nem descomprimir arquivos internos não confiáveis.
            # Isto valida o contêiner e a presença de KML, não a semântica do mapa.
            return {"quality": "kmz_container_ok", "kmz_entries": len(names)}
    except (zipfile.BadZipFile, ValueError, OSError):
        return {"quality": "invalid_kmz"}


def _campo(obj, campo, caminho, tipo):
    """Distinguir ausência, null e formato inesperado sem imprimir o conteúdo."""
    nome = caminho + campo
    if not isinstance(obj, dict):
        raise ValueError((caminho.rstrip(".") or "raiz") + " não é objeto")
    if campo not in obj:
        raise ValueError(nome + " ausente")
    valor = obj[campo]
    if valor is None:
        raise ValueError(nome + " = null")
    if tipo is int:
        if code(valor) is None:
            raise ValueError(nome + " não é código numérico")
    elif not isinstance(valor, tipo):
        raise ValueError(nome + " com tipo " + type(valor).__name__)
    return valor


def _previsao(obj, endpoint):
    por_linha = endpoint == "/Previsao/Linha"
    try:
        _campo(obj, "hr", "", str)
        if por_linha:
            grupos = _campo(obj, "ps", "", list)
            prefixo, chave = "ps[]", "cp"
        else:
            parada = _campo(obj, "p", "", dict)
            _campo(parada, "cp", "p.", int)
            grupos = _campo(parada, "l", "p.", list)
            prefixo, chave = "p.l[]", "cl"
        total = 0
        for grupo in grupos:
            _campo(grupo, chave, prefixo + ".", int)
            for veiculo in _campo(grupo, "vs", prefixo + ".", list):
                _campo(veiculo, "p", prefixo + ".vs[].", int)
                _campo(veiculo, "t", prefixo + ".vs[].", str)
                total += 1
        return {"quality": "forecast_ok" if total else "forecast_empty", "forecast_vehicle_count": total}
    except ValueError as erro:
        return {"quality": "invalid_schema", "motivo": str(erro)}


def inspect_json(obj, endpoint):
    """Retorna None para endpoints tratados pelo analisador de posições."""
    if endpoint in CATALOG_KEYS:
        key = CATALOG_KEYS[endpoint]
        valid = isinstance(obj, list) and all(isinstance(x, dict) and code(x.get(key)) is not None for x in obj)
        return {"quality": "catalog_ok" if valid else "invalid_schema",
                "item_count": len(obj) if isinstance(obj, list) else None}
    if endpoint == "/Empresa":
        try:
            entries = companies(obj)
            return {"quality": "catalog_ok", "item_count": len(entries)}
        except ValueError:
            return {"quality": "invalid_schema"}
    if endpoint in ("/Previsao", "/Previsao/Linha", "/Previsao/Parada"):
        return _previsao(obj, endpoint)
    return None


class EndpointSweep:
    """Uma chamada por vez, entre consultas gerais; IDs sempre descobertos ou fornecidos."""
    def __init__(self, store, args):
        self.store = store
        self.context = {}
        self.sources = {}
        self.jobs = []
        self.line_term = args.busca_linha
        self.stop_term = args.busca_parada
        if args.linhas:
            self.context["line"] = args.linhas.split(",")[0]
            self.sources["line"] = "--linhas"
        catalog = args.catalogos_a_cada
        live = args.dados_a_cada
        self.add("linha_buscar", "/Linha/Buscar", catalog, {"termosBusca": self.line_term})
        for direction in (1, 2):
            self.add("linha_sentido_%s" % direction, "/Linha/BuscarLinhaSentido", catalog,
                     {"termosBusca": self.line_term, "sentido": direction})
        self.add("parada_buscar", "/Parada/Buscar", catalog, {"termosBusca": self.stop_term})
        self.add("corredores", "/Corredor", catalog)
        self.add("empresas", "/Empresa", catalog)
        self.add("paradas_linha", "/Parada/BuscarParadasPorLinha", catalog, needs={"codigoLinha": "line"})
        self.add("paradas_corredor", "/Parada/BuscarParadasPorCorredor", catalog,
                 needs={"codigoCorredor": "corridor"})
        self.add("previsao_linha", "/Previsao/Linha", live, needs={"codigoLinha": "line"})
        self.add("previsao_parada", "/Previsao/Parada", live, needs={"codigoParada": "stop"})
        self.add("previsao", "/Previsao", live, needs={"codigoLinha": "pair_line", "codigoParada": "pair_stop"})
        # Independente da comparação: cobre /Posicao/Linha mesmo com --auto-linhas 0.
        self.add("posicao_linha", "/Posicao/Linha", live, needs={"codigoLinha": "line"})
        self.add("garagem", "/Posicao/Garagem", live, needs={"codigoEmpresa": "company"})
        self.add("garagem_linha", "/Posicao/Garagem", live,
                 needs={"codigoEmpresa": "company", "codigoLinha": "garage_line"})
        for endpoint in KMZ_PATHS:
            self.add("kmz" + endpoint[4:].replace("/", "_"), endpoint, args.kmz_a_cada)
        self.persist()

    def add(self, name, endpoint, interval, params=None, needs=None):
        self.jobs.append({"name": name, "endpoint": endpoint, "interval_s": interval,
                          "params": params or {}, "needs": needs or {}, "due": 0.0,
                          "attempts": 0, "state": "pending"})

    def persist(self):
        self.store.manifest["endpoint_survey"] = {
            "documentation": DOC_URL, "scope": "v2.1; métodos documentados e variantes BC/CB; parâmetros amostrais",
            "expected_endpoints": ENDPOINTS, "context": self.context, "context_sources": self.sources,
            "jobs": [{k: v for k, v in job.items() if k != "due"} for job in self.jobs],
        }
        # Save immediately so a stopped/short run still explains unfinished coverage.
        path = self.store.folder / "manifest.json"
        temp = path.with_suffix(".json.tmp")
        temp.write_text(json.dumps(self.store.manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        temp.replace(path)

    def observe(self, record, obj):
        if record.get("quality") not in VALID_QUALITIES:
            return
        old = dict(self.context)
        def remember(key, value):
            value = code(value)
            if value is not None and key not in self.context:
                self.context[key] = value
                self.sources[key] = record["id"]
        endpoint = record["endpoint"]
        params = record.get("params", {})
        if endpoint in ("/Linha/Buscar", "/Linha/BuscarLinhaSentido") and obj:
            remember("line", obj[0]["cl"])
        elif endpoint == "/Posicao" and obj.get("l") and "line" not in self.context:
            # Fallback only after the line search was attempted (including an empty/null response).
            if self.jobs[0]["attempts"]:
                remember("line", obj["l"][0]["cl"])
        elif endpoint == "/Corredor" and obj:
            remember("corridor", obj[0]["cc"])
        elif endpoint == "/Empresa":
            entries = companies(obj)
            if entries:
                remember("company", entries[0]["c"])
        elif endpoint.startswith("/Parada/") and obj:
            remember("stop", obj[0]["cp"])
            if endpoint == "/Parada/BuscarParadasPorLinha":
                remember("pair_line", params["codigoLinha"])
                remember("pair_stop", obj[0]["cp"])
        elif endpoint == "/Previsao/Linha" and obj.get("ps"):
            remember("pair_line", params["codigoLinha"])
            remember("pair_stop", obj["ps"][0]["cp"])
            remember("stop", obj["ps"][0]["cp"])
        elif endpoint == "/Previsao/Parada" and obj["p"]["l"]:
            remember("pair_line", obj["p"]["l"][0]["cl"])
            remember("pair_stop", params["codigoParada"])
        elif endpoint == "/Posicao/Garagem" and obj.get("l"):
            remember("garage_line", obj["l"][0]["cl"])
        if old != self.context:
            self.store.event("endpoint_parameters_discovered", context=self.context, sources=self.sources)
            for job in self.jobs:
                if job["state"] == "missing_parameters":
                    job["due"] = 0.0
            self.persist()

    def next_due(self):
        return min((job["due"] for job in self.jobs), default=float("inf"))

    def step(self, client, next_primary):
        now = time.monotonic()
        # Don't start an auxiliary call immediately before a primary poll or during backoff.
        if max(now, client.next_start, client.cooldown) + 2 >= min(next_primary, client.deadline):
            return False
        available = [job for job in self.jobs if job["due"] <= now]
        if not available:
            return False
        job = min(available, key=lambda item: item["due"])
        missing = [key for key in job["needs"].values() if key not in self.context]
        if missing:
            if job.get("missing") != missing:
                self.store.event("endpoint_skipped", job=job["name"], endpoint=job["endpoint"],
                                 reason="missing_parameters", missing=missing)
            job.update(state="missing_parameters", missing=missing, due=now + 60)
            self.persist()
            return True
        params = {**job["params"], **{key: self.context[value] for key, value in job["needs"].items()}}
        record, obj, _ = client.get(job["endpoint"], params, role="survey:" + job["name"], required=False)
        job.update(attempts=job["attempts"] + 1, state="attempted", last_request_id=record["id"],
                   last_status=record["status"], last_quality=record["quality"], last_params=params,
                   due=time.monotonic() + job["interval_s"])
        job.pop("missing", None)
        if record["status"] in (401, 403, 404):
            job.update(state="unavailable_this_run", due=float("inf"))
            self.store.event("endpoint_disabled", job=job["name"], endpoint=job["endpoint"],
                             status=record["status"], request_id=record["id"])
        self.observe(record, obj)
        self.persist()
        return True
