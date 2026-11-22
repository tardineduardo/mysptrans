#!/usr/bin/env python3
"""GET /Posicao/Linha: uma consulta e salvamento da resposta."""

import argparse
import json
from datetime import datetime, timezone
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, HTTPCookieProcessor, Request, build_opener
from zoneinfo import ZoneInfo


# Não seguir redirecionamentos: guardar a resposta desta chamada.
class SemRedirecionamento(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def consultar(requisicao):
    try:
        resposta = sessao.open(requisicao, timeout=30)
    except HTTPError as erro:
        resposta = erro
    with resposta:
        return resposta.code, resposta.read()


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--somente-body", action="store_true", help="Salvar apenas o corpo original da resposta.")
args = parser.parse_args()

# Execute na raiz do projeto, onde está sptrans_token.txt.
token = Path("sptrans_token.txt").read_text(encoding="utf-8").strip()
if not token:
    raise SystemExit("O arquivo sptrans_token.txt está vazio.")
base = "https://api.olhovivo.sptrans.com.br/v2.1"
sessao = build_opener(HTTPCookieProcessor(CookieJar()), SemRedirecionamento())
# Identificar o aplicativo nas chamadas de login e de dados.
sessao.addheaders = [("User-Agent", "mysptrans/1.0 (+https://github.com/tardineduardo/mysptrans)")]

# Parâmetros desta consulta.
parametros = {}
codigoLinha = input("Código interno da linha (cl): ").strip()
if not codigoLinha.isascii() or not codigoLinha.isdecimal():
    raise SystemExit("Informe o código interno numérico (cl), e não o letreiro como 701A-10.")
codigoLinha = str(int(codigoLinha))
parametros["codigoLinha"] = codigoLinha

# O login mantém o cookie na sessão.
login = Request(
    base + "/Login/Autenticar?" + urlencode({"token": token}),
    data=b"",
    method="POST",
)
status, corpo = consultar(login)
if status != 200 or corpo.strip() != b"true":
    raise SystemExit(f"Autenticação recusada (HTTP {status}); consulta não realizada.")

# Uma única requisição de dados.
url = base + "/Posicao/Linha" + "?" + urlencode(parametros)
status, corpo = consultar(url)

# Uma pasta nova para cada execução. O corpo não é convertido nem comprimido.
instante = datetime.now(timezone.utc)
hora_local = instante.astimezone(ZoneInfo("America/Sao_Paulo"))
carimbo = f"{instante:%Y%m%dT%H%M%S%fZ}_{hora_local:%Y-%m-%d_%H-%M-%S}"
pasta = Path("responses") / f"{Path(__file__).name}_cl_{codigoLinha}_{carimbo}"
pasta.mkdir(parents=True, exist_ok=False)
arquivo = pasta / f"body_cl_{codigoLinha}"
arquivo.write_bytes(corpo)
print(f"HTTP {status} | {len(corpo)} bytes | {arquivo}")

if not args.somente_body:
    try:
        dados = json.loads(corpo)
    except (json.JSONDecodeError, UnicodeDecodeError):
        pass
    else:
        arquivo_formatado = pasta / f"body_cl_{codigoLinha}_formatado.json"
        arquivo_formatado.write_text(
            json.dumps(dados, indent=4, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(f"JSON formatado: {arquivo_formatado}")

if status != 200:
    raise SystemExit(1)
