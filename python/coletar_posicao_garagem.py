#!/usr/bin/env python3
"""Coleta /Posicao e /Posicao/Garagem a cada 15 s por uma hora (Python 3.9+)."""

import argparse
import hashlib
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.client import HTTPException, IncompleteRead
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPCookieProcessor, Request, build_opener
from zipfile import ZIP_DEFLATED, ZipFile

BASE = "https://api.olhovivo.sptrans.com.br/v2.1"
POSICAO = "/Posicao"
GARAGEM = "/Posicao/Garagem"
INTERVALO = 15
CICLOS = 3600 // INTERVALO
PASTA = Path(__file__).resolve().parent
PROJETO = PASTA.parent if PASTA.name == "python" else PASTA
DESTINO = PROJETO.parent / "responses" if PASTA.name == "python" else PASTA / "responses"


class SemRedirecionamento(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def agora():
    return datetime.now(timezone.utc)


def ler_token(arquivo):
    if arquivo:
        token = arquivo.read_text(encoding="utf-8").strip()
    else:
        token = os.environ.get("SPTRANS_TOKEN", "").strip()
        for pasta in (Path.cwd(), PROJETO.parent, PROJETO, PASTA):
            caminho = pasta / "sptrans_token.txt"
            if not token and caminho.is_file():
                token = caminho.read_text(encoding="utf-8").strip()
    if not token:
        raise SystemExit("Informe --token-file, defina SPTRANS_TOKEN ou use sptrans_token.txt.")
    return token


def requisicao(sessao, caminho, dados=None):
    pedido = Request(BASE + caminho, data=dados, headers={"Accept-Encoding": "identity"})
    try:
        resposta = sessao.open(pedido, timeout=10)
    except HTTPError as erro:
        resposta = erro
    with resposta:
        return resposta.code, resposta.headers, resposta.read()


def autenticar(sessao, token):
    try:
        status, _, corpo = requisicao(sessao, "/Login/Autenticar?" + urlencode({"token": token}), b"")
    except (OSError, HTTPException) as erro:
        # Uma mensagem de erro HTTP pode conter a URL com o token.
        raise SystemExit(f"Falha de conexão no login ({type(erro).__name__}).") from None
    if status != 200 or corpo.strip() != b"true":
        raise SystemExit(f"Login recusado (HTTP {status}). Confira o token.")


def escolher_empresa(sessao):
    status, _, corpo = requisicao(sessao, "/Empresa")
    if status != 200:
        raise SystemExit(f"/Empresa retornou HTTP {status}. Se souber o código, use --empresa CODIGO.")
    try:
        dados = json.loads(corpo)
        envelopes = dados if isinstance(dados, list) else [dados]
        opcoes = {int(e["c"]): e.get("n", "") for item in envelopes
                  for area in item["e"] for e in area["e"]}
        if not opcoes:
            raise ValueError
    except (ValueError, TypeError, KeyError, AttributeError):
        raise SystemExit("Catálogo de empresas inválido ou vazio. Use --empresa CODIGO.") from None
    for codigo, nome in sorted(opcoes.items()):
        print(f"{codigo:>6}  {nome}")
    while True:
        valor = input("Código da empresa para /Posicao/Garagem: ").strip()
        if valor.isdecimal() and int(valor) in opcoes:
            return int(valor)
        print("Escolha um código da lista.")


def pausa(valor):
    try:
        return max(0, int(valor))
    except (ValueError, TypeError):
        try:
            return max(0, (parsedate_to_datetime(valor) - agora()).total_seconds())
        except (ValueError, TypeError, OverflowError):
            return 0


def classificar(corpo, status):
    if status != 200:
        return "erro_http"
    try:
        obj = json.loads(corpo)
    except (ValueError, RecursionError):
        return "json_invalido"
    if obj is None:
        return "null"
    if not isinstance(obj, dict) or not isinstance(obj.get("l"), list):
        return "formato_inesperado"
    if any(not isinstance(linha, dict) or not isinstance(linha.get("vs"), list)
           for linha in obj["l"]):
        return "formato_inesperado"
    if not any(linha["vs"] for linha in obj["l"]):
        return "vazio"
    return "com_veiculos"


def capturar(sessao, endpoint, empresa):
    caminho = endpoint
    if endpoint == GARAGEM:
        caminho += "?" + urlencode({"codigoEmpresa": empresa})
    info = {"endpoint": endpoint, "inicio_utc": agora().isoformat(), "http": None}
    try:
        status, cabecalhos, corpo = requisicao(sessao, caminho)
        info["http"] = status
        if status in (429, 503):
            info["pausa_s"] = max(INTERVALO, pausa(cabecalhos.get("Retry-After")))
    except (OSError, HTTPException) as erro:
        info["estado"] = type(erro).__name__
        corpo = erro.partial if isinstance(erro, IncompleteRead) else None
    info["fim_utc"] = agora().isoformat()
    return info, corpo


def salvar(pasta, info, corpo):
    if corpo is None:
        return
    if "estado" not in info:
        info["estado"] = classificar(corpo, info["http"])
    nome = "posicao" if info["endpoint"] == POSICAO else "posicao_garagem"
    instante = datetime.fromisoformat(info["fim_utc"])
    destino = pasta / f"{nome}.py_{instante:%Y%m%dT%H%M%S%fZ}"
    destino.mkdir()
    temporario = destino / "body.tmp"
    temporario.write_bytes(corpo)
    temporario.replace(destino / "body")
    info.update(arquivo=f"{destino.name}/body", bytes=len(corpo),
                sha256=hashlib.sha256(corpo).hexdigest())


def executar(sessao, token, empresa, pasta, diario):
    # Ambos os pedidos saem no mesmo ciclo. Não acumular pedidos atrasados.
    proximo = time.monotonic()
    limite = proximo + CICLOS * INTERVALO
    liberado = proximo
    renovar = False
    pares = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        for ciclo in range(1, CICLOS + 1):
            alvo = proximo
            proximo += INTERVALO
            time.sleep(max(0, alvo - time.monotonic()))
            registro = {"ciclo": ciclo, "codigoEmpresa": empresa}
            if time.monotonic() >= proximo or alvo < liberado:
                registro["estado"] = "atraso" if alvo >= liberado else "pausa_http"
                print(json.dumps(registro), file=diario, flush=True)
                continue
            if renovar:
                autenticar(sessao, token)
                renovar = False
                if time.monotonic() >= proximo:
                    registro["estado"] = "atraso_login"
                    print(json.dumps(registro), file=diario, flush=True)
                    continue
            tarefas = [pool.submit(capturar, sessao, ep, empresa) for ep in (POSICAO, GARAGEM)]
            respostas = [t.result() for t in tarefas]
            registro["respostas"] = []
            for info, corpo in respostas:
                salvar(pasta, info, corpo)
                registro["respostas"].append(info)
                if info["http"] == 401:
                    renovar = True
                if "pausa_s" in info:
                    liberado = max(liberado, time.monotonic() + info["pausa_s"])
            print(json.dumps(registro), file=diario, flush=True)
            if all(i["estado"] in ("vazio", "com_veiculos") for i, _ in respostas):
                pares += 1
            resumo = " | ".join(f"{i['endpoint']} {i['http'] or '-'} {i['estado']}"
                               for i, _ in respostas)
            print(f"[{ciclo:03d}/{CICLOS}] {resumo}", flush=True)
        time.sleep(max(0, limite - time.monotonic()))
    print(f"{pares}/{CICLOS} ciclos com dois retornos no formato de posições (inclui vazios).")
    return pares


def coletar(sessao, token, empresa, destino):
    nome = f"coleta_garagem_{empresa}_{agora():%Y%m%dT%H%M%S%fZ}"
    pasta = destino / nome
    pasta.mkdir(parents=True)
    print(f"Empresa {empresa} | {CICLOS} pares a cada {INTERVALO} s | Ctrl+C para encerrar.")
    print(f"Dados: {pasta}", flush=True)
    try:
        with (pasta / "capturas.jsonl").open("x", encoding="utf-8") as diario:
            pares = executar(sessao, token, empresa, pasta, diario)
    except KeyboardInterrupt:
        print("\nColeta interrompida. Compactando os dados disponíveis.")
        return 130
    finally:
        # Incluir somente os arquivos desta sessão, nunca as capturas antigas ou o token.
        arquivo = pasta.with_suffix(".zip")
        parcial = pasta.with_suffix(".zip.tmp")
        with ZipFile(parcial, "x", ZIP_DEFLATED, compresslevel=3) as zipado:
            zipado.write(pasta / "capturas.jsonl", "capturas.jsonl")
            for body in sorted(pasta.glob("posicao*.py_*/body")):
                zipado.write(body, body.relative_to(pasta))
        parcial.rename(arquivo)
        print(f"ZIP: {arquivo}", flush=True)
    return 0 if pares else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--empresa", type=int, help="código da empresa (sem ele, mostra a lista)")
    parser.add_argument("--token-file", type=Path, help="caminho do sptrans_token.txt")
    parser.add_argument("--saida", type=Path, default=DESTINO, help="pasta para a coleta e o ZIP")
    args = parser.parse_args()
    if args.empresa is not None and args.empresa < 0:
        parser.error("código de empresa inválido")
    token = ler_token(args.token_file)
    sessao = build_opener(HTTPCookieProcessor(CookieJar()), SemRedirecionamento())
    sessao.addheaders = [("User-Agent", "mysptrans/1.0 (+https://github.com/tardineduardo/mysptrans)")]
    autenticar(sessao, token)
    empresa = args.empresa if args.empresa is not None else escolher_empresa(sessao)
    return coletar(sessao, token, empresa, args.saida)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, HTTPException, EOFError) as erro:
        raise SystemExit(f"Falha ({type(erro).__name__}): {erro}") from None
    except KeyboardInterrupt:
        raise SystemExit(130)
