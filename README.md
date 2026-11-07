# mysptrans — Teste de qualidade da API Olho Vivo

Python 3.9 ou superior, usando somente a biblioteca padrão. Funciona em Linux e macOS. Não precisa instalar pacotes com pip.

Este projeto coleta evidências para quatro perguntas:

1. As respostas pequenas de `/Posicao` são `null`, erro ou outro conteúdo?
2. Qual é o tamanho de **cada resposta** e quanto espaço ela ocupa?
3. Com que frequência o horário GPS de cada ônibus muda nas amostras?
4. A consulta geral e a consulta por linha/sentido mostram os mesmos veículos?

## Começar

Clone o repositório e entre na pasta do projeto:

```bash
git clone https://github.com/tardineduardo/mysptrans.git
cd mysptrans
```

Copie seu arquivo `sptrans_token.txt` para essa pasta. Ele deve conter apenas seu token. O repositório não inclui credenciais e o `.gitignore` exclui esse arquivo e as pastas padrão de resultados. Como alternativa, use a variável de ambiente `SPTRANS_TOKEN`, que tem prioridade sobre o arquivo.

Primeiro, confirme que o Python está disponível:

```bash
python3 --version
```

**Teste inicial de 10 minutos**, com consulta geral a cada 5 segundos:

```bash
python3 sptrans_qualidade.py coletar --minutos 10 --intervalo 5
```

Essa amostra mais frequente ajuda a observar atualizações curtas e validar o funcionamento. Ela continua sem resolver atualizações que ocorram mais rápido que a amostragem. Abra o `analise/resumo.md` gerado antes de iniciar uma coleta longa.

**Coleta de 24 horas**, com consulta geral a cada 15 segundos:

```bash
python3 sptrans_qualidade.py coletar --horas 24 --intervalo 15
```

O caminho da execução aparece no terminal, por exemplo `resultados/20261107T180000Z_ab12cd/`. Cada execução cria uma pasta nova. O programa não retoma a pasta de uma execução anterior. Ao terminar ou receber Ctrl+C, preserva a coleta e gera a análise automaticamente. SIGTERM também solicita encerramento e análise; desligamento abrupto ou SIGKILL podem exigir análise manual posterior.

Deixe o computador ligado, acordado e com acesso à internet. No macOS, se desejar impedir a suspensão enquanto o comando roda:

```bash
caffeinate -i python3 sptrans_qualidade.py coletar --horas 24 --intervalo 15
```

No Linux, ajuste a suspensão nas configurações do sistema. Mantenha o relógio do computador sincronizado para calcular a idade do GPS.

## O que o padrão faz

| Configuração | Padrão |
| --- | --- |
| Duração sem `--horas` ou `--minutos` | 24 horas após autenticar |
| Consulta geral `/Posicao` | A cada 15 s |
| Comparação com `/Posicao/Linha` | A cada 60 s |
| Amostra para comparação | Até 2 códigos de linha/sentido com mais veículos na primeira resposta geral válida |
| Limite global de disparos | No máximo 1 requisição por segundo, sequencialmente |
| Timeout | 15 s; inclui verificação de duração durante a leitura |
| Limite de armazenamento de corpos | Aproximadamente 8 GiB compactados; pode ultrapassar pelo último corpo |
| Espaço livre mínimo | 256 MiB, verificado antes de cada requisição |

A seleção automática permanece fixa até o fim. Ela pode escolher os dois sentidos da mesma linha; não é uma amostra representativa da cidade. Os códigos e descrições escolhidos ficam em `manifest.json`. Todas as linhas retornadas pela consulta geral continuam preservadas nos corpos das respostas e entram na análise geral.

Com dois códigos selecionados, cada janela de comparação executa: **geral → linha/sentido A → linha/sentido B → geral**. A primeira consulta geral é a consulta programada. A última é adicional. Essa última não entra na medição da cadência principal, mas entra na tabela de tamanhos de `/Posicao`.

No padrão de 24 horas, são aproximadamente 5.760 consultas gerais programadas, 1.440 gerais adicionais e 2.880 consultas por linha, além da autenticação: cerca de 10.080 consultas de dados. Isso supõe que não haja pausas, lentidão ou falhas. O teste de 10 minutos a cada 5 s faz aproximadamente 150 consultas de dados.

Se uma requisição ou comparação atrasar a agenda, o programa pula os horários perdidos e registra isso em `events.jsonl`. Ele não dispara uma rajada para compensar o atraso. A duração real até o encerramento pode exceder o limite por uma operação de rede bloqueada, a gravação pendente e a análise final.

## Tamanho de cada resposta

Abra **`analise/tamanhos_posicao.csv`**. Há uma linha para cada tentativa registrada de `/Posicao`, incluindo as consultas programadas, as consultas adicionais e as tentativas com erro.

| Coluna | Significado |
| --- | --- |
| `request_id` | ID para encontrar a requisição e exportar o corpo |
| `started_at_utc` | Data e hora do início com fuso UTC explícito |
| `role` | `snapshot` = geral programada; `comparison_after` = geral adicional |
| `status` / `quality` | Status HTTP e resultado da validação do conteúdo |
| `body_complete` | Se o corpo terminou de ser lido sem falha detectada |
| `content_encoding` | Compressão aplicada pelo servidor, como gzip |
| `received_body_bytes` | Bytes do corpo HTTP recebidos, antes de descompactar |
| `decompressed_body_bytes` | Bytes do conteúdo depois da descompressão HTTP |
| `saved_gzip_file_bytes` | Espaço ocupado pelo arquivo compactado salvo no disco |
| `decompressed_MB` | Corpo descompactado dividido por 1.000.000 |
| `decompressed_MiB` | Corpo descompactado dividido por 1.048.576 |
| `latency_s` | Tempo medido da chamada até finalizar a leitura, antes de compactar e gravar |
| `body_file` | Caminho relativo do corpo preservado |

**Corpo recebido não é tráfego total de rede:** não inclui cabeçalhos HTTP, TLS, TCP/IP nem retransmissões. Os três tamanhos podem ser diferentes. Uma falha sem resposta deixa os tamanhos indisponíveis em branco, não em zero. Uma resposta interrompida registra os bytes parciais e `body_complete=false`.

Os logs antigos fornecidos em 07/11/2026 usavam `len(r.content)`, isto é, conteúdo após descompressão pelo cliente. Nas 450 respostas de `/Posicao`, 441 tinham de **1.093.232 a 1.099.956 bytes** (média de 1.096.637,59 bytes nesse grupo) e 9 tinham **4 bytes**. O conteúdo dessas respostas antigas não foi preservado, então não dá para afirmar que eram `null` nem recuperar seu tamanho comprimido de rede.

O relatório novo mostra mínimo, média e máximo em grupos separados: todos os corpos decodificáveis e os que passaram pela validação estrutural com veículos. O JSON também registra p50, p95 e quantas respostas tinham exatamente 4 bytes.

Os CSVs usam UTF-8 com BOM, vírgula como separador e ponto decimal. Ao importar em Excel/LibreOffice configurado em português, selecione esses separadores. Os códigos de veículos e linhas são identificadores; não são quantidades.

## Escolher linhas específicas

O parâmetro `codigoLinha` usa **o código interno `cl`**, que identifica linha e sentido. Não use diretamente o letreiro, como `8000-10`.

Consulte os códigos disponíveis:

```bash
python3 sptrans_qualidade.py linhas --busca 8000
```

A consulta mostra os campos retornados pela API e preserva a resposta em uma pasta nova. Escolha os valores de `cl` retornados. Por exemplo, somente se a consulta confirmar os códigos 1273 e 34041:

```bash
python3 sptrans_qualidade.py coletar --horas 24 --linhas 1273,34041
```

São aceitos até 4 códigos. Para coletar somente `/Posicao`, sem consultas adicionais de comparação:

```bash
python3 sptrans_qualidade.py coletar --horas 24 --auto-linhas 0
```

## Arquivos de cada execução

| Arquivo | Conteúdo |
| --- | --- |
| `manifest.json` | Configuração, linhas escolhidas, início/fim e motivo de encerramento |
| `requests.jsonl` | Uma linha por tentativa: método, endpoint, parâmetros, horários, status, latência, tamanhos, qualidade, hashes e caminho do corpo |
| `events.jsonl` | Seleção de linhas, pausas por falhas e horários de coleta pulados |
| `bodies/AAAA-MM-DD_HH/*.body.gz` | Corpos recebidos preservados e compactados por arquivo |
| `analise/resumo.md` | Relatório legível |
| `analise/resumo.json` | Totais estruturados, percentis e resumo de tamanhos |
| `analise/tamanhos_posicao.csv` | Tamanho individual de todas as respostas de `/Posicao` |
| `analise/cobertura.csv` | Quantidade observada de linhas/sentidos e veículos em cada consulta geral programada |
| `analise/veiculos.csv` | Atualizações, repetições de timestamp, regressões, idade e reaparições por veículo e linha/sentido |
| `analise/comparacoes.csv` | Diferenças entre os endpoints, IDs das requisições e distância temporal entre consultas |
| `analise/distribuicoes.csv` | Histogramas da idade do GPS, dos deltas positivos observados de `ta` e do intervalo real de coleta |

Se o servidor comprimir o corpo, o `.body.gz` contém uma camada local de gzip por cima dos bytes recebidos. Use o comando abaixo para retirar corretamente as duas camadas quando necessário. Não tente interpretar um arquivo comprimido duas vezes como JSON diretamente.

Para exportar o corpo da requisição 123 (troque o caminho e o ID pelos reais):

```bash
python3 sptrans_qualidade.py resposta resultados/PASTA_DA_COLETA 123 --salvar resposta_123.json
```

Sem `--salvar`, o comando mostra o conteúdo no terminal. Para investigar os 4 bytes, filtre a coluna `decompressed_body_bytes` da tabela de tamanhos, anote o `request_id` e use esse comando.

## Como interpretar a qualidade

| Valor | Significado |
| --- | --- |
| `ok` | HTTP 200, JSON com estrutura esperada e veículos com IDs, timestamps com fuso e coordenadas válidos |
| `empty` | Estrutura esperada, mas sem veículos; não prova ausência de operação |
| `null` | Corpo JSON `null`, mesmo com HTTP 200 |
| `invalid_json` | Não é um JSON válido |
| `invalid_schema` | JSON sem a estrutura necessária |
| `schema_issues` | Problemas em veículos ou linhas, contagem `qv` divergente ou duplicatas dentro da mesma linha |
| `incomplete_body` | Leitura interrompida ou tamanho incompatível com Content-Length |
| `decode_error` | Falha ao descompactar ou codificação HTTP não suportada |
| `http_error` | Status diferente de 200 |
| `transport_error` | Falha antes de obter o corpo da resposta |

`ok` é validação estrutural, não garantia de que todos os ônibus estejam presentes ou de que o GPS esteja atual. Corpos problemáticos são preservados. Uma resposta inválida não entra na contagem como zero veículos; ela cria uma lacuna. Estruturas com problemas são excluídas da análise de cadência e das comparações para não misturar dados parcialmente válidos.

## Atualização do GPS e comparação

A análise distingue o horário local de coleta, registrado em UTC, do campo `ta` do veículo, também em UTC. A idade calculada é o horário do recebimento completo menos `ta`; inclui a latência de transferência. A idade pode ser negativa quando os relógios estão desalinhados. As marcações de 60 s de atraso e 5 s no futuro são indicadores exploratórios, não padrões de qualidade impostos pela SPTrans.

Repetir `ta` significa repetir o horário GPS. Avançar `ta` sem mudar de coordenadas conta como atualização, porque o ônibus pode estar parado. Uma regressão de `ta` fica registrada separadamente. Mudanças de coordenadas mantendo `ta` também são contadas.

O delta entre dois valores de `ta` **é o intervalo entre atualizações observadas**, não a frequência exata de transmissão. Consultas espaçadas podem pular várias atualizações. O histograma de deltas positivos exclui transições com lacunas entre amostras do mesmo veículo. A tabela por veículo também registra reaparições após lacunas, sem inferir que ele saiu ou entrou em operação.

As comparações usam duas consultas gerais envolvendo a consulta por linha. A tabela separa diferenças contra a consulta anterior, contra a posterior e diferenças persistentes em ambas. Coordenadas são comparadas quando há o mesmo prefixo e o mesmo `ta`, com tolerância de 0,0000001 grau. Os intervalos entre inícios ficam registrados. Mesmo uma diferença persistente pode refletir assincronia: ela exige investigação, não comprova qual endpoint está correto. Uma comparação interrompida ou com corpo inválido é inconclusiva.

A coleta não conta viagens completas nem prova que um ônibus estava fora de rota. Esses estudos exigem reconstrução de trajetos, referências da linha e validação de critérios adicionais.

## Reanalisar e validar sem usar a API

Para refazer o relatório com os arquivos já coletados, inclusive após uma interrupção abrupta:

```bash
python3 sptrans_qualidade.py analisar resultados/PASTA_DA_COLETA
```

Esse comando não acessa a internet. Ele substitui somente os arquivos derivados em `analise/`. Os corpos e logs originais permanecem. Um corpo com hash divergente não é tratado como uma amostra válida. Uma linha JSONL incompleta é contabilizada e ignorada.

Para criar uma demonstração pequena com dados artificiais:

```bash
python3 sptrans_qualidade.py demo
```

A demonstração inclui `null`, repetição e regressão de timestamp e diferença de veículos entre endpoints. Todos os resultados ficam marcados como sintéticos. Para executar os testes automatizados locais:

```bash
python3 -m unittest -v test_sptrans_qualidade.py
```

Os testes usam dados sintéticos e um servidor HTTP em localhost. Não acessam a SPTrans e não usam seu token.

## Espaço, falhas e sessão

Usando o tamanho observado no teste anterior (~1,1 MB descompactado), as 7.200 respostas gerais previstas em 24 horas representam aproximadamente **7,9 GB descompactados**, mais as respostas por linha. Isso não é uma estimativa de tráfego real nem de disco compactado. A coluna de tamanho recebido e a de arquivo salvo permitem medir os dois. O volume muda conforme o horário e a quantidade de veículos.

Aumente o limite local, se necessário, com `--max-gb 12`. O limite cobre os corpos compactados, não metadados e CSVs. O programa também verifica espaço livre antes de cada chamada. Não apaga coletas antigas para liberar espaço.

O cliente usa HTTPS e cookies somente em memória. Não salva token nem cookies nos logs. Os parâmetros de autenticação são redigidos; um corpo de autenticação que reflita o token também é redigido. Os demais corpos são preservados integralmente quando a leitura termina normalmente. Cabeçalhos úteis são selecionados; cookies e cabeçalhos de autorização não são exportados.

HTTP 401 provoca uma reautenticação e uma única nova tentativa, ambas registradas. HTTP 429, 5xx e falhas de transporte geram espera crescente de até 5 minutos, respeitando um Retry-After maior quando informado. A pausa não ultrapassa voluntariamente a duração planejada da coleta. Uma autenticação recusada encerra a execução; HTTP 200 com `false` não é tratado como sucesso.

Este cliente usa urllib sem pool de conexões persistentes. Seus tempos de resposta não devem ser comparados diretamente aos do script anterior com requests.Session como se fossem um teste controlado da mesma configuração.

## Referências e origem

- [Documentação oficial Olho Vivo, versão 2.1](https://www.sptrans.com.br/desenvolvedores/api-do-olho-vivo-guia-de-referencia/documentacao-api/): endpoints, autenticação, `cl`, `hr`, `ta`, prefixo e coordenadas. Consultada em 07/11/2026.
- [urllib.request — documentação Python](https://docs.python.org/3/library/urllib.request.html): cliente HTTP, cookies, erros e comportamento de conexões.
- Medidas do teste anterior: `sptrans_20261105_214912.jsonl`, dentro do ZIP de testes fornecido pelo usuário. Esse arquivo e suas credenciais não estão incluídos neste repositório.

