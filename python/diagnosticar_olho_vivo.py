#!/usr/bin/env python3
"""Diagnóstico local da coleta ativa ou de um ZIP concluído. Não faz requisições."""
import argparse
import hashlib
import json
import re
import zlib
from collections import Counter, defaultdict
from contextlib import ExitStack
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from plano_olho_vivo import GARAGEM, GERAL, LINHA
from sptrans_endpoints import KMZ_PATHS, VALID_QUALITIES
from sptrans_qualidade import decode_wire, inspect_body

PREVISOES = ("/Previsao", "/Previsao/Linha", "/Previsao/Parada")


def conferir(registro, ler):
    """Reler apenas os KMZ e as previsões rejeitadas por versões anteriores."""
    ep = registro["endpoint"]
    estado = registro["estado"]
    if registro.get("http") != 200 or not (ep in KMZ_PATHS or ep in PREVISOES):
        return estado
    if estado not in ("erro_leitura", "invalid_schema", "invalid_kmz", "decode_error"):
        return estado
    sha = registro.get("sha256", "")
    nome = registro.get("arquivo", "")
    if not re.fullmatch("[0-9a-f]{64}", sha) or nome not in {
        f"bodies/{sha[:2]}/{sha}.body", f"bodies/{sha[:2]}/{sha}.kmz"
    }:
        return "referência de body inválida"
    try:
        wire = ler(nome)
        if hashlib.sha256(wire).hexdigest() != sha:
            return "hash divergente"
        corpo = decode_wire(wire, registro.get("headers", {}), ep)
        diag, _, _ = inspect_body(corpo, ep)
    except (KeyError, BadZipFile, OSError, ValueError, EOFError, zlib.error, RecursionError, OverflowError) as erro:
        return "falha na releitura (" + type(erro).__name__ + ")"
    novo = diag["quality"]
    if "motivo" in diag:
        return novo + " (" + diag["motivo"] + ")"
    if estado != novo:
        return estado + " -> " + novo
    return estado


def alvo(r):
    ep, p = r["endpoint"], r["parametros"]
    partes = [ep]
    for campo, nome in (("codigoEmpresa", "empresa"), ("codigoLinha", "cl"), ("codigoParada", "cp")):
        if campo in p:
            partes.append(f"{nome}={p[campo]}")
    return " ".join(partes)


def diagnosticar(origem, ate=None):
    contagens = defaultdict(Counter)
    ultimo = ignorados = 0
    with ExitStack() as stack:
        if origem.is_dir():
            raiz = origem.resolve()
            indice = stack.enter_context((raiz / "capturas.jsonl").open("rb"))

            def ler(nome):
                path = (raiz / nome).resolve()
                if raiz not in path.parents:
                    raise ValueError("Caminho fora da coleta")
                return path.read_bytes()
        else:
            pacote = stack.enter_context(ZipFile(origem))
            indice = stack.enter_context(pacote.open("capturas.jsonl"))
            ler = pacote.read
        for linha in indice:
            # O coletor pode estar gravando a última linha neste instante.
            if not linha.endswith(b"\n"):
                ignorados += 1
                continue
            r = json.loads(linha)
            if ate is not None and r["ciclo"] > ate:
                break
            if r["ciclo"] == 0:
                continue
            ultimo = max(ultimo, r["ciclo"])
            ep = r["endpoint"]
            if ep not in (GERAL, GARAGEM, LINHA, *PREVISOES, *KMZ_PATHS) and r["estado"] in VALID_QUALITIES:
                continue
            resultado = conferir(r, ler)
            if r.get("http") is not None and r["http"] != 200:
                resultado = f"HTTP {r['http']} ({resultado})"
            contagens[alvo(r)][resultado] += 1
    print(f"Registros disponíveis até o ciclo {ultimo}. Último ciclo possivelmente parcial.")
    if ignorados:
        print("Linhas incompletas ignoradas:", ignorados)
    for chave in sorted(contagens, key=lambda s: (not s.startswith("/Posicao"), s)):
        valores = [f"{n}× {estado}" for estado, n in contagens[chave].most_common()]
        print(chave, "|", " | ".join(valores))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origem", type=Path, help="pasta da coleta ou ZIP gerado pelo coletor")
    parser.add_argument("--ate", type=int, help="último ciclo a incluir, por exemplo 2")
    args = parser.parse_args()
    if args.ate is not None and args.ate < 1:
        parser.error("--ate deve ser maior que zero")
    try:
        diagnosticar(args.origem, args.ate)
    except (OSError, KeyError, BadZipFile, ValueError) as erro:
        parser.error(f"Não foi possível ler a coleta ({erro})")


if __name__ == "__main__":
    main()
