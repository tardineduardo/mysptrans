#!/usr/bin/env python3
"""Consultar uma ou duas linhas uma vez por minuto, até Ctrl+C."""

import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path


INTERVALO = 60
PAUSA_ENTRE_LINHAS = 10
script = Path(__file__).resolve().with_name("posicao_linha.py")

codigos_linha = sys.argv[1:]
if not 1 <= len(codigos_linha) <= 2:
    raise SystemExit("Uso: python3 run_test_posicao_linha.py <cl> [outro_cl]")
for codigo_linha in codigos_linha:
    if not codigo_linha.isascii() or not codigo_linha.isdecimal():
        raise SystemExit("Informe códigos internos numéricos (cl), e não letreiros como 701A-10.")
codigos_linha = [str(int(codigo)) for codigo in codigos_linha]
if len(set(codigos_linha)) != len(codigos_linha):
    raise SystemExit("Informe códigos cl diferentes.")

proxima_execucao = {codigo: time.monotonic() for codigo in codigos_linha}
print(f"Monitorando cl={', '.join(codigos_linha)}. Para parar, pressione Ctrl+C.", flush=True)

try:
    while True:
        for codigo_linha in codigos_linha:
            # Cada linha mantém seu próprio intervalo mínimo de um minuto.
            espera = max(0, proxima_execucao[codigo_linha] - time.monotonic())
            time.sleep(espera)
            proxima_execucao[codigo_linha] = time.monotonic() + INTERVALO

            horario = datetime.now().astimezone().isoformat(timespec="seconds")
            print(f"\n[{horario}] Executando posicao_linha.py para cl={codigo_linha}", flush=True)
            resultado = subprocess.run(
                [sys.executable, str(script), "--somente-body"],
                input=codigo_linha + "\n",
                text=True,
                start_new_session=True,
            )
            if resultado.returncode != 0:
                print("A consulta terminou com erro. Continuando no próximo ciclo.", flush=True)

            # Com duas linhas, manter a pausa também na troca entre ciclos.
            if len(codigos_linha) == 2:
                time.sleep(PAUSA_ENTRE_LINHAS)
except KeyboardInterrupt:
    print("\nMonitoramento encerrado.")
