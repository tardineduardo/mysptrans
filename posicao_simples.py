#!/usr/bin/env python3
"""Consulta /Posicao uma vez e salva o corpo da resposta em posicao.json."""

import json
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener

# 1. Ler o token da mesma pasta deste script.
pasta = Path(__file__).resolve().parent
token = (pasta / "sptrans_token.txt").read_text(encoding="utf-8").strip()
base = "https://api.olhovivo.sptrans.com.br/v2.1"

# 2. Autenticar e manter o cookie da sessão.
sessao = build_opener(HTTPCookieProcessor(CookieJar()))
login = Request(
    base + "/Login/Autenticar?" + urlencode({"token": token}),
    data=b"",
    method="POST",
)
with sessao.open(login, timeout=30) as resposta:
    if json.loads(resposta.read()) is not True:
        raise SystemExit("Autenticação recusada. Confira o token.")

# 3. Fazer uma consulta e salvar a resposta, sem alterar seu conteúdo.
with sessao.open(base + "/Posicao", timeout=30) as resposta:
    corpo = resposta.read()

arquivo = pasta / "posicao.json"
arquivo.write_bytes(corpo)
print(f"Resposta salva em {arquivo} ({len(corpo)} bytes).")
