#!/usr/bin/env python3
"""Olho Vivo v2.1 • três linhas nos dois sentidos, 240 ciclos de 15 segundos."""
import argparse
import csv
import hashlib
import json
import shutil
import sys
import time
import zlib
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException, IncompleteRead
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from coletar_posicao_garagem import DESTINO, ler_token
from plano_olho_vivo import ALVOS, GARAGEM, GERAL, LINHA, LOGIN, Plano, Tarefa
from sptrans_endpoints import ENDPOINTS, KMZ_PATHS, VALID_QUALITIES
from sptrans_qualidade import (BASE, NoRedirect, atomic_json, decode_wire, inspect_body,
                               retry_seconds, stamp, utcnow)

PASSO = 15
INTERVALO_MIN = 0.40
TRABALHADORES = 4
MIN_LIVRE = 256 * 1024 ** 2


def consultar(sessao, tarefa, token, limite):
    login = tarefa.endpoint == LOGIN
    params = {"token": token} if login else tarefa.params
    url = BASE + tarefa.endpoint
    if params:
        url += "?" + urlencode(params)
    req = Request(url, data=b"" if login else None, headers={"Accept-Encoding": "identity"})
    m = dict(inicio_utc=utcnow().isoformat(), http=None, headers={})
    inicio = time.monotonic()
    corpo = None
    if inicio >= limite:
        return {"estado": "fora_da_janela"}, None
    try:
        try:
            resposta = sessao.open(req, timeout=min(8, limite - inicio))
        except HTTPError as erro:
            resposta = erro
        with resposta:
            m["http"] = resposta.code
            m["headers"] = {k.lower(): v for k, v in resposta.headers.items()
                            if k.lower() in ("date", "content-type", "content-encoding",
                                             "content-length", "retry-after", "last-modified",
                                             "etag", "age", "cache-control")}
            corpo = resposta.read()
    except (OSError, HTTPException) as erro:
        m["estado"] = type(erro).__name__
        if isinstance(erro, IncompleteRead):
            corpo = erro.partial
    m.update(fim_utc=utcnow().isoformat(), duracao_ms=round(1000*(time.monotonic()-inicio), 2))
    return m, corpo


def interpretar(tarefa, m, corpo):
    if corpo is None or "estado" in m:
        return None, {}
    try:
        dados = decode_wire(corpo, m["headers"], tarefa.endpoint)
        check, obj, veiculos = inspect_body(dados, tarefa.endpoint, m["http"])
    except (ValueError, OSError, EOFError, RecursionError, OverflowError, zlib.error):
        m["estado"] = "erro_leitura"
        return None, {}
    m["estado"] = check.pop("quality")
    m["diagnostico"] = check
    return obj, veiculos


class Registro:
    """Arquivos imutáveis por SHA-256. Cada tentativa conserva seu próprio índice."""
    def __init__(self, pasta):
        self.pasta = pasta
        pasta.mkdir(parents=True, exist_ok=False)
        self.indice = (pasta / "capturas.jsonl").open("x", encoding="utf-8")
        self.tabela = (pasta / "cruzamento.csv").open("x", encoding="utf-8", newline="")
        self.csv = csv.writer(self.tabela)
        self.csv.writerow(["ciclo", "linha", "sl", "cl", "empresa_candidata", "rede", "por_linha",
                           "garagem_na_linha", "comuns_rede_linha", "comuns_rede_garagem",
                           "mesmo_ta_rede_garagem", "coordenadas_diferentes_mesmo_ta"])
        self.contagens = {ep: Counter() for ep in ENDPOINTS}
        self.total = self.unicos = self.bytes = 0

    def gravar(self, ciclo, tarefa, info, corpo):
        if corpo is not None and tarefa.endpoint != LOGIN:
            digest = hashlib.sha256(corpo).hexdigest()
            ext = ".kmz" if tarefa.endpoint in KMZ_PATHS and corpo[:2] == b"PK" else ".body"
            arq = self.pasta / "bodies" / digest[:2] / (digest + ext)
            if not arq.exists():
                arq.parent.mkdir(exist_ok=True, parents=True)
                tmp = arq.with_suffix(".tmp")
                tmp.write_bytes(corpo)
                tmp.replace(arq)
                self.bytes += len(corpo)
                self.unicos += 1
            info.update(arquivo=arq.relative_to(self.pasta).as_posix(), sha256=digest, bytes=len(corpo))
        self.total += 1
        self.contagens[tarefa.endpoint][info["estado"]] += 1
        linha = dict(id=self.total, ciclo=ciclo, endpoint=tarefa.endpoint,
                     parametros=tarefa.params, linha=tarefa.linha, sl=tarefa.sentido, **info)
        print(json.dumps(linha, ensure_ascii=False), file=self.indice, flush=True)

    def cruzar(self, ciclo, plano, dados):
        # Só comparar o mesmo cl. Uma resposta indisponível vira célula vazia.
        for linha, pares in plano.refs.items():
            for sl, ref in enumerate(pares, 1):
                cl = ref["cl"]
                rede = dados.get((GERAL, 0))
                filial = dados.get((LINHA, cl))
                a = None if rede is None else {p:v for (c,p),v in rede.items() if c == str(cl)}
                b = None if filial is None else {p:v for (_,p),v in filial.items()}
                ab = None if a is None or b is None else len(a.keys() & b.keys())
                for empresa in plano.empresas[linha] or [None]:
                    garagem = dados.get((GARAGEM, empresa))
                    g = None if garagem is None else {p:v for (c,p),v in garagem.items() if c == str(cl)}
                    ag = iguais = dif = None
                    if a is not None and g is not None:
                        comuns = a.keys() & g.keys()
                        mesmo = [p for p in comuns if a[p]["ta"] == g[p]["ta"]]
                        ag, iguais = len(comuns), len(mesmo)
                        dif = sum((a[p]["py"], a[p]["px"]) != (g[p]["py"], g[p]["px"]) for p in mesmo)
                    self.csv.writerow([ciclo, linha, sl, cl, empresa,
                                       *[len(x) if x is not None else None for x in (a,b,g)],
                                       ab, ag, iguais, dif])
        self.tabela.flush()

    def encerrar(self, motivo, plano):
        self.indice.close()
        self.tabela.close()
        contagens = self.contagens
        cobertura = [ep for ep, itens in contagens.items() if any(k in VALID_QUALITIES for k in itens)]
        resumo = dict(fim_utc=stamp(), motivo=motivo, registros=self.total, bodies_unicos=self.unicos,
                      bytes_unicos=self.bytes, por_endpoint=contagens, ultima_configuracao=plano.contexto(),
                      sem_resposta_validada=[ep for ep in ENDPOINTS if ep not in cobertura])
        atomic_json(self.pasta / "resumo.json", resumo)
        print(f"Respostas no formato esperado em {len(cobertura)}/{len(ENDPOINTS)} caminhos.")
        if resumo["sem_resposta_validada"]:
            print("Sem resposta validada:", ", ".join(resumo["sem_resposta_validada"]))
        print("Dados:", self.pasta, flush=True)

    def compactar(self):
        destino = self.pasta.with_suffix(".zip")
        tmp = destino.with_suffix(".zip.tmp")
        with ZipFile(tmp, "x", ZIP_DEFLATED, compresslevel=3) as z:
            for nome in ("plano.json", "capturas.jsonl", "cruzamento.csv", "resumo.json"):
                z.write(self.pasta / nome, nome)
            for arq in sorted((self.pasta / "bodies").glob("*/*")):
                if arq.suffix in (".body", ".kmz"):
                    tipo = ZIP_STORED if arq.suffix == ".kmz" else ZIP_DEFLATED
                    z.write(arq, arq.relative_to(self.pasta), compress_type=tipo)
        tmp.replace(destino)
        print(f"ZIP: {destino} ({destino.stat().st_size/1024**2:.1f} MiB)")
        return destino


class Coletor:
    def __init__(self, plano, registro, token):
        self.plano, self.registro, self.token = plano, registro, token
        self.sessao = build_opener(HTTPCookieProcessor(CookieJar()), NoRedirect())
        self.sessao.addheaders = [("User-Agent", "mysptrans/1.0 (+https://github.com/tardineduardo/mysptrans)")]
        self.proxima = self.pausa = 0
        self.renovar = True
        self.bloqueadas = {}
        self.negadas = {}
        self.dados = {}
        self.estados = Counter()
        self.atualizacoes = []

    def receber(self, ciclo, tarefa, resultado):
        m, corpo = resultado
        obj, veiculos = interpretar(tarefa, m, corpo)
        ep, p = tarefa.endpoint, tarefa.params
        if ep == LOGIN:
            # Nunca persistir URL, headers, cookies ou corpo de autenticação.
            m.pop("headers", None)
            self.renovar = m["estado"] != "auth_ok"
        elif m.get("http") == 401:
            self.renovar = True
        elif m.get("http") == 403:
            # A recusa de uma empresa não suspende as demais.
            self.negadas[ep, tuple(sorted(p.items()))] = time.monotonic() + 60
        if m.get("http") == 503:
            atraso = retry_seconds(m.get("headers", {}).get("retry-after"))
            self.bloqueadas[ep] = time.monotonic() + max(60, atraso)
        if m.get("http") == 429:
            atraso = retry_seconds(m.get("headers", {}).get("retry-after"))
            self.pausa = max(self.pausa, time.monotonic() + max(30, atraso))
        self.registro.gravar(ciclo, tarefa, m, corpo)
        if m["estado"] in VALID_QUALITIES:
            if ep in (GERAL, LINHA, GARAGEM) and not (ep == GARAGEM and "codigoLinha" in p):
                self.dados[ep, p.get("codigoEmpresa", p.get("codigoLinha", 0))] = veiculos
            if ep in ("/Empresa", "/Corredor", "/Linha/Buscar"):
                self.atualizacoes.append((tarefa, obj))
        self.estados[m["estado"]] += 1

    def atualizado(self):
        for t, obj in self.atualizacoes:
            self.plano.atualizar(t, obj)
        self.atualizacoes.clear()

    def em_pausa(self, tarefa):
        chave = (tarefa.endpoint, tuple(sorted(tarefa.params.items())))
        return time.monotonic() < max(self.bloqueadas.get(tarefa.endpoint, 0),
                                      self.negadas.get(chave, 0))

    def login(self, ciclo, limite):
        esperar(self.proxima)
        if time.monotonic() >= limite or time.monotonic() < self.pausa:
            return
        t = Tarefa(LOGIN)
        self.proxima = time.monotonic() + INTERVALO_MIN
        self.receber(ciclo, t, consultar(self.sessao, t, self.token, limite))
        if self.renovar:
            raise RuntimeError("Falha de autenticação. Confira o token, a conexão e o status no índice.")

    def lote(self, pool, ciclo, tarefas, alvo, limite):
        pendentes = {}

        def recolher(todos=False):
            for f in list(pendentes):
                if todos or f.done():
                    self.receber(ciclo, pendentes.pop(f), f.result())

        self.dados.clear()
        self.estados.clear()
        for i, t in enumerate(tarefas):
            recolher()
            motivo = t.pendencia
            if not motivo and time.monotonic() < self.pausa:
                motivo = "pausa_http"
            if not motivo and self.em_pausa(t):
                motivo = "pausa_endpoint"
            if not motivo and self.renovar:
                motivo = "sessao_expirada"
            envio = max(self.proxima, alvo + i*INTERVALO_MIN)
            if not motivo and max(envio, time.monotonic()) < limite:
                esperar(envio)
                recolher()
            if not motivo:
                if time.monotonic() >= limite or envio >= limite:
                    motivo = "fora_da_janela"
                elif time.monotonic() < self.pausa:
                    motivo = "pausa_http"
                elif self.em_pausa(t):
                    motivo = "pausa_endpoint"
                elif self.renovar:
                    motivo = "sessao_expirada"
                elif len(pendentes) >= TRABALHADORES:
                    motivo = "fila_ocupada"
            if motivo:
                self.registro.gravar(ciclo, t, {"estado": motivo}, None)
                self.estados[motivo] += 1
                continue
            self.proxima = time.monotonic() + INTERVALO_MIN
            f = pool.submit(consultar, self.sessao, t, None, limite)
            pendentes[f] = t
        recolher(True)

    def executar(self, minutos):
        total = minutos * 4
        with ThreadPoolExecutor(max_workers=TRABALHADORES) as pool:
            self.login(0, time.monotonic()+12)
            inicio = time.monotonic()
            self.lote(pool, 0, self.plano.inicio(), inicio, inicio+20)
            self.atualizado()
            self.mostrar()
            inicio = max(time.monotonic(), self.proxima)
            self.salvar_plano(minutos)
            for i in range(total):
                alvo = inicio + PASSO*i
                limite = alvo + PASSO
                esperar(alvo)
                if shutil.disk_usage(self.registro.pasta).free < MIN_LIVRE:
                    raise RuntimeError("Menos de 256 MiB livres. Coleta interrompida.")
                if self.renovar and time.monotonic() >= self.pausa and time.monotonic() < limite:
                    self.login(i+1, limite)
                self.lote(pool, i+1, self.plano.ciclo(i), alvo, limite)
                self.registro.cruzar(i+1, self.plano, self.dados)
                erros = {k:v for k,v in self.estados.items() if k not in VALID_QUALITIES}
                print(f"[{i+1:03d}/{total}] {sum(self.estados.values())} tarefas | "
                      f"{self.registro.bytes/1024**2:.1f} MiB | avisos: {erros or '-'}", flush=True)
                # Manter o mesmo plano durante os quatro ciclos de cada minuto.
                if (i+1) % 4 == 0:
                    antes = json.dumps(self.plano.contexto(), sort_keys=True)
                    self.atualizado()
                    if json.dumps(self.plano.contexto(), sort_keys=True) != antes:
                        self.mostrar()
            esperar(inicio + PASSO * total)

    def mostrar(self):
        for linha, refs in self.plano.refs.items():
            nomes = [f"{c} {self.plano.catalogo.get(c, '')}" for c in self.plano.empresas[linha]]
            print(linha, [(r["cl"], r["cp"], r["fonte"]) for r in refs],
                  "Garagem:", nomes or f"pendente (use --empresa {linha}=CODIGO)", flush=True)
        print("Corredor:", self.plano.corredor or "pendente", flush=True)

    def salvar_plano(self, minutos):
        atomic_json(self.registro.pasta / "plano.json",
                    dict(criado_utc=stamp(), minutos=minutos, intervalo_s=PASSO, base=BASE,
                         referencias=self.plano.contexto(), periodo_ciclos=4,
                         agenda_inicial=[[vars(t) for t in self.plano.ciclo(i)] for i in range(4)]))


def esperar(alvo):
    falta = alvo-time.monotonic()
    if falta > 0:
        time.sleep(falta)


def opcoes():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--empresa", action="append", metavar="LINHA=CODIGO", default=[],
                        help="força um código do Olho Vivo para a linha; pode repetir")
    parser.add_argument("--minutos", default=60, type=int, help="duração de 1 a 60 minutos")
    parser.add_argument("--token-file", type=Path)
    parser.add_argument("--saida", type=Path, default=DESTINO)
    parser.add_argument("--sem-zip", action="store_true", help="manter somente a pasta")
    args = parser.parse_args()
    if not 1 <= args.minutos <= 60:
        parser.error("--minutos deve estar entre 1 e 60")
    fixas = {}
    for item in args.empresa:
        linha, _, numero = item.upper().partition("=")
        if linha not in ALVOS or not numero.isdecimal():
            parser.error("use --empresa LINHA=CODIGO com uma das três linhas e um código numérico")
        fixas.setdefault(linha, set()).add(int(numero))
    return args, Plano({k:sorted(v) for k,v in fixas.items()})


def main():
    args, plano = opcoes()
    token = ler_token(args.token_file)
    pasta = args.saida / utcnow().strftime("olho_vivo_%Y%m%dT%H%M%S%fZ")
    registro = Registro(pasta)
    motivo = "concluido"
    print(f"{args.minutos} min após a preparação. Ctrl+C encerra e preserva a coleta.\n{pasta}", flush=True)
    try:
        Coletor(plano, registro, token).executar(args.minutos)
    except KeyboardInterrupt:
        motivo = "interrompido"
    except (RuntimeError, OSError) as e:
        motivo = "erro"
        print(str(e), file=sys.stderr)
    finally:
        registro.encerrar(motivo, plano)
    if not args.sem_zip and (pasta/"plano.json").exists():
        if shutil.disk_usage(pasta).free > registro.bytes + MIN_LIVRE:
            registro.compactar()
        else:
            print("Espaço insuficiente para o ZIP. Os dados estão na pasta de saída.")
    return {"concluido": 0, "interrompido": 130, "erro": 1}[motivo]


if __name__ == "__main__":
    raise SystemExit(main())
