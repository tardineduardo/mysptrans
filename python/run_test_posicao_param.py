#!/usr/bin/env python3
"""Executar posicao.py no intervalo indicado, até Ctrl+C."""

import argparse
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path


parser = argparse.ArgumentParser(description="Faz coletas periódicas de /Posicao.")
parser.add_argument("intervalo", type=int, help="intervalo entre capturas, em segundos")
intervalo = parser.parse_args().intervalo
if intervalo <= 0:
    parser.error("o intervalo deve ser um número inteiro maior que zero")

script = Path(__file__).resolve().with_name("posicao.py")
print(f"Consultando /Posicao a cada {intervalo} s. Para parar, pressione Ctrl+C.", flush=True)

try:
    while True:
        inicio = time.monotonic()
        horario = datetime.now().astimezone().isoformat(timespec="seconds")
        print(f"\n[{horario}] Executando posicao.py", flush=True)
        resultado = subprocess.run(
            [sys.executable, str(script), "--somente-body"],
            stdin=subprocess.DEVNULL,
            start_new_session=True,
        )
        if resultado.returncode != 0:
            print("A consulta terminou com erro. Continuando no próximo ciclo.", flush=True)

        # Descontar o tempo da consulta; nunca executar duas ao mesmo tempo.
        espera = max(0, intervalo - (time.monotonic() - inicio))
        time.sleep(espera)
except KeyboardInterrupt:
    print("\nMonitoramento encerrado.")
