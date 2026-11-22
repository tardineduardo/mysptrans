#!/usr/bin/env python3
"""Executar posicao.py uma vez por minuto, até Ctrl+C."""

import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path


INTERVALO = 60
script = Path(__file__).resolve().with_name("posicao.py")

if len(sys.argv) != 1:
    raise SystemExit("Uso: python3 run_test_posicao.py")

print("Consultando /Posicao a cada 60 segundos. Para parar, pressione Ctrl+C.", flush=True)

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
        espera = max(0, INTERVALO - (time.monotonic() - inicio))
        time.sleep(espera)
except KeyboardInterrupt:
    print("\nMonitoramento encerrado.")
