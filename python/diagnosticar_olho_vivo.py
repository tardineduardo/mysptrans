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
from sptrans_endpoints import KMZ_PATHS, VALID_QUALITIES, code
from sptrans_qualidade import decode_wire, inspect_body

PREVISOES = ("/Previsao", "/Previsao/Linha", "/Previsao/Parada")


def reavaliar(registro, ler):
    """Verificar integridade antes de interpretar o corpo arquivado."""
    ep = registro["endpoint"]
    sha = registro.get("sha256", "")
    nome = registro.get("arquivo", "")
    if not re.fullmatch("[0-9a-f]{64}", sha) or nome not in {
        f"bodies/{sha[:2]}/{sha}.body", f"bodies/{sha[:2]}/{sha}.kmz"
    }:
        return {"quality": "referência de body inválida"}, None
    try:
        wire = ler(nome)
        if hashlib.sha256(wire).hexdigest() != sha:
            return {"quality": "hash divergente"}, None
        corpo = decode_wire(wire, registro.get("headers", {}), ep)
        diag, obj, _ = inspect_body(corpo, ep)
        return diag, obj
    except (KeyError, BadZipFile, OSError, ValueError, EOFError, zlib.error, RecursionError, OverflowError) as erro:
        return {"quality": "falha na releitura (" + type(erro).__name__ + ")"}, None


def conferir(registro, ler):
    """Reler apenas os KMZ e as previsões rejeitadas por versões anteriores."""
    ep = registro["endpoint"]
    estado = registro["estado"]
    if registro.get("http") != 200 or not (ep in KMZ_PATHS or ep in PREVISOES):
        return estado
    if estado not in ("erro_leitura", "invalid_schema", "invalid_kmz", "decode_error"):
        return estado
    diag, _ = reavaliar(registro, ler)
    novo = diag["quality"]
    if diag.get("motivo") == "p = null":
        return "p = null (sem objeto de parada)"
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


def previsao_do_par(r, cl, cp, ler):
    """Retornar a situação e somente os prefixos previstos para o par exato."""
    if r.get("http") != 200 or r["estado"] not in ("forecast_ok", "forecast_empty", "invalid_schema"):
        return r["estado"], set()
    diag, obj = reavaliar(r, ler)
    if diag["quality"] not in ("forecast_ok", "forecast_empty"):
        return diag.get("motivo", diag["quality"]), set()
    if r["endpoint"] == "/Previsao/Linha":
        grupos, chave, alvo_esperado = obj["ps"], "cp", cp
    else:
        if code(obj["p"]["cp"]) != cp:
            return "cp divergente", set()
        grupos, chave, alvo_esperado = obj["p"]["l"], "cl", cl
    selecionados = [g for g in grupos if code(g[chave]) == alvo_esperado]
    prefixos = {code(v["p"]) for g in selecionados for v in g["vs"]}
    if prefixos:
        return "par com previsão", prefixos
    if selecionados:
        return "par sem veículos", set()
    if diag["quality"] == "forecast_empty":
        return "vazio", set()
    if chave == "cp":
        return "só outras paradas", set()
    # Um cl diferente pode corresponder ao outro sentido do mesmo letreiro.
    linha = r.get("linha")
    sl = code(r.get("sl"))
    tipos = set()
    for g in grupos:
        if not g["vs"]:
            continue
        if not linha or not g.get("c"):
            tipos.add("outro cl")
        elif g["c"] != linha:
            tipos.add("outra linha")
        elif {sl, code(g.get("sl"))} == {"1", "2"}:
            tipos.add("sentido oposto")
        else:
            tipos.add("mesma linha com outro cl")
    return " + ".join(sorted(tipos)), set()


def cruzar_previsoes(janelas, ler):
    """As três chamadas são próximas no tempo, mas podem ter atualizações distintas."""
    resumo = defaultdict(Counter)
    incompletos = 0
    for (_, linha, sl), registros in janelas.items():
        grupo = {r["endpoint"]: r for r in registros}
        if len(registros) != 3 or set(grupo) != set(PREVISOES):
            incompletos += 1
            continue
        consulta, por_linha, por_parada = (grupo[ep] for ep in PREVISOES)
        cl = code(consulta["parametros"].get("codigoLinha"))
        cp = code(consulta["parametros"].get("codigoParada"))
        if not cl or not cp or cl != code(por_linha["parametros"].get("codigoLinha")) or \
                cp != code(por_parada["parametros"].get("codigoParada")):
            incompletos += 1
            continue
        resultados = [previsao_do_par(r, cl, cp, ler) for r in (por_linha, por_parada, consulta)]
        rotulos, conjuntos = zip(*resultados)
        presentes = [s for s in conjuntos if s]
        detalhe = ""
        if len(presentes) >= 2:
            detalhe = "prefixo em comum" if set.intersection(*presentes) else "sem prefixo em comum"
        resumo[linha, sl, cl, cp][rotulos + (detalhe,)] += 1
    print(f"Grupos incompletos, duplicados ou incompatíveis excluídos: {incompletos}")
    print("Ciclos | por linha | por parada | linha + parada | entre retornos com previsão no par")
    for (linha, sl, cl, cp), padroes in sorted(resumo.items()):
        print(f"{linha} sentido {sl} · cl={cl} cp={cp}")
        for padrao, n in padroes.most_common():
            print(f"  {n}×", *padrao, sep=" | ")


def diagnosticar(origem, ate=None, previsoes=False):
    contagens = defaultdict(Counter)
    janelas = defaultdict(list)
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
            if previsoes:
                if ep in PREVISOES:
                    janelas[r["ciclo"], r["linha"], r["sl"]].append(r)
                continue
            if ep not in (GERAL, GARAGEM, LINHA, *PREVISOES, *KMZ_PATHS) and r["estado"] in VALID_QUALITIES:
                continue
            resultado = conferir(r, ler)
            if r.get("http") is not None and r["http"] != 200:
                resultado = f"HTTP {r['http']} ({resultado})"
            contagens[alvo(r)][resultado] += 1
        if previsoes:
            print(f"Previsões até o ciclo {ultimo}.")
            cruzar_previsoes(janelas, ler)
            return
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
    parser.add_argument("--previsoes", action="store_true", help="cruzar os três retornos por ciclo, linha e sentido")
    args = parser.parse_args()
    if args.ate is not None and args.ate < 1:
        parser.error("--ate deve ser maior que zero")
    try:
        diagnosticar(args.origem, args.ate, args.previsoes)
    except (OSError, KeyError, BadZipFile, ValueError) as erro:
        parser.error(f"Não foi possível ler a coleta ({erro})")


if __name__ == "__main__":
    main()
