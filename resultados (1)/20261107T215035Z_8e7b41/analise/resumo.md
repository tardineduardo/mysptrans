# Qualidade da coleta Olho Vivo


Intervalo: 2026-11-07T21:50:35.593+00:00 → 2026-11-07T22:00:35.647+00:00

Encerramento: duration_reached

## Requisições e qualidade

- Requisições registradas (incluindo autenticação): 151
- Status HTTP: {'200': 151}
- Qualidade das consultas gerais programadas: {'null': 29, 'ok': 91}
- Veículos distintos observados: 6783
- Pares linha/sentido × veículo: 7796
- Intervalo real entre inícios das consultas gerais: p50=5.0 s; p95=5.0 s.

## Tamanho das respostas de /Posicao

| Respostas de /Posicao | N | Mínimo (bytes) | Média (bytes) | Máximo (bytes) |
| --- | ---: | ---: | ---: | ---: |
| Todos os corpos decodificáveis | 130 | 4 | 647868.05 | 897409 |
| Estrutura válida com veículos | 94 | 894208 | 895986.2 | 897409 |

Esta tabela mede o corpo após descompressão HTTP. Inclui as consultas gerais programadas e as realizadas depois da comparação. Tamanho por resposta e três medidas distintas estão em tamanhos_posicao.csv. Um corpo de 4 bytes é identificado separadamente; seu conteúdo é preservado para verificar se é null ou outro valor.

## Atualização e idade dos dados

- Idade do GPS ao receber a resposta: p50=23 s; p95=45 s.
- Diferenças positivas entre timestamps GPS em amostras consecutivas: p50=45.0 s; p95=45.0 s.
- Corpos gerais consecutivos idênticos: 0.

Os percentis de idade usam observações veículo × consulta (veículos mais observados pesam mais). São histogramas com resolução de 1 s para idade e 0,1 s para intervalos. O relógio do computador precisa estar sincronizado. Repetir ta significa repetir o horário GPS, mesmo que o ônibus esteja parado. Avançar ta sem mudar coordenadas também é uma atualização. Intervalos positivos observados podem agregar várias atualizações entre consultas.

## Comparação entre endpoints

- Comparações: 20; inconclusivas: 16.
- Comparações com diferença de veículos persistente nas duas consultas gerais: 0.
- Comparações com coordenadas divergentes para o mesmo veículo e ta: 0.

Cada comparação usa geral → linha(s) → geral. As chamadas não são simultâneas. As diferenças são indícios para investigação, não prova de erro de um endpoint. Uma estrutura válida não garante completude da frota. Consultas vazias não provam ausência de operação.

## Arquivos

- tamanhos_posicao.csv: uma linha por resposta de /Posicao, incluindo geral programada e pós-comparação. received_body_bytes mede o corpo HTTP recebido, sem cabeçalhos/TLS; decompressed_body_bytes mede o conteúdo após descompressão; saved_gzip_file_bytes mede o arquivo compactado local. MB = 1.000.000 bytes; MiB = 1.048.576 bytes. Falha sem corpo fica em branco, não zero.
- resumo.json: totais estruturados.
- veiculos.csv: observações e atualização por linha/sentido e veículo.
- comparacoes.csv: IDs das requisições, diferenças de veículos, timestamps e separação temporal.
- cobertura.csv: quantidade de linhas/sentidos e veículos por consulta geral.
- distribuicoes.csv: distribuições de idade do GPS, deltas de ta e intervalos de coleta.

Uma lacuna ou resposta inválida não é convertida em zero ônibus. Desaparecimento significa apenas ausência na amostra. Não foram inferidas viagens completas, saídas de terminal ou cumprimento de programação.

Metadados JSONL ilegíveis ignorados: 0. Consulte requests.jsonl para cada resposta e erro.
