# Ensaio de uma hora com o Olho Vivo v2.1

Na raiz do repositório, rode `python3 python/coletar_olho_vivo.py` no computador que já tem o token. Use Python 3.9 ou posterior. O programa utiliza a biblioteca padrão e módulos da pasta `python/`. Não é preciso instalar pacotes. Interrompa coletores paralelos que usarem a mesma chave para não somar a carga.

O programa usa `--token-file CAMINHO`, a variável `SPTRANS_TOKEN` ou o primeiro `sptrans_token.txt` não vazio encontrado, procurando nesta ordem no diretório atual, na pasta pai do projeto, na raiz dele e em `python/`. Nunca coloque o token no Git ou no ZIP do ensaio.

## Partida e verificação

1. Se quiser conferir os retornos antes do ensaio, execute `python3 python/coletar_olho_vivo.py --minutos 1`. Cada execução ganha uma pasta própria. Os 60 minutos do ensaio completo começam após a preparação.
2. Verifique a lista de empresas e os pares `(cl, cp, fonte)` impressos. Se aparecer “pendente”, as outras consultas continuam. Abra o arquivo `plano.json` para ver o catálogo de códigos e nomes em `referencias.nomes_empresas`. Se souber o código da empresa, acrescente `--empresa 6022-10=CODIGO` substituindo CODIGO pelo número de `/Empresa`. A opção aceita qualquer uma das três linhas e pode ser repetida. O código da área não é o código da empresa.
3. Execute `python3 python/coletar_olho_vivo.py`. Mantenha o computador acordado, com rede e espaço para a pasta e o ZIP. Use `--saida PASTA` para escolher o diretório base ou `--sem-zip` para guardar só os arquivos. Ctrl+C encerra e compacta os registros já gravados. A pasta continua disponível depois de criar o ZIP.
4. Veja em `resumo.json` os retornos por caminho, os erros e a lista de caminhos sem resposta validada. Um resultado vazio com estrutura válida é possível. O total por caminho agrega parâmetros diferentes. Consulte `capturas.jsonl` para separar as variantes, empresas e sentidos.

## Linhas, sentidos e pontos de referência

| Linha | Referência de cadastro | Sentido 1 · cl / cp | Sentido 2 · cl / cp |
| --- | --- | --- | --- |
| 701A-10 | Sambaíba | 689 / 380003745 | 33457 / 630014982 |
| 1018-10 | Norte Buss | 832 / 830004022 | 33600 / 710000610 |
| 6022-10 | Cadastro de Itinerários indica SPTRANS | 1207 / 4203641 | 33975 / 4203874 |

Os códigos de referência vêm do acervo do projeto. A busca atualiza `cl` apenas quando identifica uma correspondência única para o letreiro, o sufixo e o sentido. As paradas são fixas para comparar o mesmo ponto ao longo do tempo. A API pode não oferecer previsões nesses pontos. A parada 4203874 corresponde à Rua Isabel de Oliveira, sentido Parque Cerejeira. O GTFS local traz um circuito único da 6022-10, enquanto o Olho Vivo já apresentou dois sentidos. Não some duas programações para essa linha.

O script busca Sambaíba, Norte Buss e os nomes candidatos da 6022-10 em `/Empresa`. Para a última, o JSON de Itinerários de 20/12/2026 informa SPTRANS. A [Prefeitura anunciou a transferência da operação da Transwolff para a Sancetur](https://prefeitura.sp.gov.br/w/prefeitura-assina-contrato-emergencial-e-sancetur-assume-opera%C3%A7%C3%A3o-de-%C3%B4nibus-que-era-da-transwolff). O [cadastro público de contatos](https://www.sptrans.com.br/fale-conosco/contatos-empresas-operadoras/) relaciona SPTrans a D10 e D11. Por isso o ensaio aceita nomes como Sancetur, Santa Cecília Turismo, Transwolff e SPTrans. Se houver vários códigos candidatos, coleta cada um separadamente. A correspondência por nome é uma hipótese a verificar pelo conteúdo e pelos prefixos. Nenhuma resposta vazia comprova que a empresa não opera a linha.

## O que cada consulta permite testar

O escopo é o [guia da API Olho Vivo v2.1](https://www.sptrans.com.br/desenvolvedores/api-do-olho-vivo-guia-de-referencia/documentacao-api/), contando 23 caminhos com o login e as nove formas de KMZ. Há uma amostra de parâmetros, sem varrer cada linha e ponto da cidade. O serviço de Itinerários e a versão legada v0 ficam fora do ensaio.

| Frequência | Caminho | Parâmetros e finalidade |
| --- | --- | --- |
| Início e renovação | POST `/Login/Autenticar` | Cria a sessão. Só ficam o resultado, os horários e o status. |
| 15 s | `/Posicao` | Retrato geral da rede para detectar falhas coletivas e prefixos que mudam de linha. |
| 15 s | `/Posicao/Linha` | Seis valores de `codigoLinha`. Comparar com a lista geral pelo prefixo e horário. |
| 15 s | `/Posicao/Garagem` | Por `codigoEmpresa` distinto, sem limitar a linha. Verificar ônibus simultâneos e coordenadas divergentes. |
| 30 s | `/Previsao/Linha` | Por sentido. Observar em quais paradas o veículo recebe uma previsão. |
| 30 s | `/Previsao` | Por linha e ponto. Comparar as previsões específicas com as outras duas consultas. |
| 30 s | `/Previsao/Parada` | Pelo ponto, incluindo outras linhas que aparecem nele. |
| 60 s | `/Posicao/Garagem` com filtro | Empresa e sentido. Comparar a filtragem do servidor com o corpo por empresa. |
| 60 s | `/Linha/Buscar`, `/Linha/BuscarLinhaSentido` | Letreiro base de cada linha e busca separada pelos dois sentidos. |
| 60 s | `/Empresa`, `/Corredor` | Catálogos de empresas por área e de corredores. |
| 60 s | `/Parada/Buscar` | Termos Rei Alberto, Santana e Isabel de Oliveira. |
| 60 s | `/Parada/BuscarParadasPorLinha` | Consultar os seis códigos de linha. Uma lista vazia não exclui a existência de paradas. |
| 60 s | `/Parada/BuscarParadasPorCorredor` | Priorizar M'Boi Mirim. Se indisponível, escolher o menor código retornado e guardar o nome. |
| 60 s | `/KMZ`, `/KMZ/Corredor`, `/KMZ/OutrasVias` | Para cada mapa de velocidades, capturar geral, `/BC` e `/CB` (bairro–centro e centro–bairro). |

Com um código de empresa diferente para cada linha, são 28 tarefas por ciclo, 240 ciclos e 6.720 tentativas previstas, mais o login e cinco consultas de preparação (ciclo 0). A programação distribui as chamadas. Os três primeiros tipos de posição têm prioridade, as previsões alternam sentidos e as consultas de 60 s se repartem em quatro grupos. A configuração permanece estável dentro de cada minuto. Nem todas as consultas do mesmo ciclo são simultâneas.

O coletor espaça os envios em pelo menos 0,40 s, limita a quatro requisições em andamento e não cria fila ilimitada. Esses valores são escolhas do ensaio. Respeite o limite da sua chave. O índice distingue pausa HTTP, janela perdida, falta de parâmetro, problemas de sessão e falha de transporte. Em caso de 429, a pausa geral respeita Retry-After e dura no mínimo 30 s. O programa encerra com pouca margem de disco e evita gerar o ZIP se faltar espaço.

## Diagnóstico durante ou depois da execução

Em outro terminal, na raiz do repositório, rode `python3 python/diagnosticar_olho_vivo.py ../responses/NOME_DA_COLETA`. Substitua o último argumento pela pasta impressa no início do teste ou pelo ZIP final. Para conferir só os dois primeiros ciclos, acrescente `--ate 2`.

O comando lê o índice, agrupa posições, previsões e KMZ por parâmetro e mostra também os avisos das demais consultas. Ignora o ciclo de preparação e a última linha se estiver incompleta. O último ciclo pode estar em andamento. Não abre uma sessão na API e não altera a coleta.

Para KMZ e previsões rejeitados pelo leitor anterior, o diagnóstico confere o SHA-256 e reavalia os bytes salvos. `erro_leitura -> kmz_container_ok` indica que o contêiner possui um arquivo KML, mesmo com o cabeçalho `Content-Encoding: UTF8`. Nas previsões, o motivo identifica o primeiro campo incompatível. Um campo nulo, um corpo `null` e uma lista vazia válida são resultados diferentes. Um HTTP 500 não informa quantos ônibus havia na garagem.

### O mesmo ônibus recebeu previsão para o mesmo ponto?

Execute `python3 python/diagnosticar_olho_vivo.py ../responses/NOME_DA_COLETA --previsoes` na pasta do projeto. Também funciona com o ZIP. Para reproduzir uma janela inicial, use, por exemplo, `--ate 60`.

Para cada ciclo, linha e sentido, o diagnóstico exige uma consulta de cada tipo, com os mesmos parâmetros de linha e parada onde aplicáveis. A primeira coluna de resultados procura a parada entre as previsões da linha. A segunda procura a linha entre as previsões da parada. A terceira confere ambos os códigos na resposta combinada.

- `par com previsão` indica que há pelo menos um veículo para o par exato. `par sem veículos` indica que o grupo está presente, mas não lista veículos.
- `só outras paradas` indica previsões para outros pontos. Nas respostas por parada, `sentido oposto` exige o mesmo letreiro (`c`) com `sl` invertido. `outra linha` exige outro letreiro. Os grupos sem veículos não entram nessa comparação. Sem o letreiro, o diagnóstico mostra `outro cl`. `vazio` indica uma resposta válida sem previsões e sem o grupo procurado.
- `p = null` indica ausência do objeto da parada. A causa fica em aberto. O corpo inteiro igual a `null` aparece separadamente.
- `prefixo em comum` compara apenas os retornos com previsões no par exato. Requer o mesmo prefixo em todos esses retornos, no mínimo dois. Não exige igualdade de horário, de previsão ou de coordenadas.

Os totais são ciclos observados. Uma mesma atualização pode se repetir em vários ciclos. As consultas de um ciclo são sequenciais no agendamento e podem refletir atualizações distintas.

## Como cruzar os arquivos

A saída fica em `../responses/olho_vivo_<UTC>/` e no ZIP homônimo. O diretório é separado do histórico do visualizador. O pacote contém os quatro arquivos abaixo, além dos corpos originais.

- `plano.json` guarda a configuração inicial e quatro ciclos de referência. Veja os parâmetros efetivamente usados no índice, inclusive após mudanças.
- `capturas.jsonl` tem uma linha JSON por tarefa. Identifique cada registro por `id`, `ciclo`, `endpoint` e `parametros`. Os horários UTC de início e fim medem a consulta. O horário `ta` pertence ao veículo e `t` nas previsões representa a previsão de chegada. A ordem de gravação pode diferir da ordem dos envios.
- `cruzamento.csv` traz, por ciclo, linha, sentido e empresa candidata, as contagens de prefixos nas posições gerais, por linha e na garagem, e as interseções. Célula vazia significa comparação indisponível. Zero significa contagem zero em retorno válido. Se houver mais de uma empresa candidata, as colunas da rede e da linha são repetidas. Não as some entre empresas.
- `resumo.json` registra o motivo de encerramento, a configuração final, volumes e diagnósticos por caminho.

Cada `arquivo` no índice aponta para os bytes recebidos em `bodies/`. Corpos idênticos têm uma única cópia por SHA-256, preservando os horários de todas as ocorrências. O índice inclui o tamanho e os cabeçalhos selecionados. Se houver `content-encoding: gzip`, descomprima para leitura depois da conferência do hash. Falhas sem corpo não têm caminho. Os arquivos KMZ são binários. O coletor verifica o contêiner sem extrair arquivos.

Para verificar a divergência entre coordenadas, compare `p`, `cl`, `ta`, `py` e `px` no mesmo ciclo. Em seguida agrupe por prefixo e `ta` entre ciclos para separar repetições da mesma atualização. Procure também o prefixo em outros sentidos. O CSV calcula coincidências dentro do mesmo sentido. A mudança de vínculo exige consultar os corpos completos.

Para validar o código sem usar a chave, rode `python3 -m unittest discover -s python -p 'test_coletar_olho_vivo.py' -v`.
