# mysptrans — Exemplos da API Olho Vivo

## Visualizador web em React

A pasta [web/](web/) contém uma interface React/Next.js baseada no [Observatório](https://github.com/42SP-Transcendence/transcendence) para visualizar os `body` salvos pelos scripts: ônibus no mapa, filtros e tabela. Nenhuma consulta à API da SPTrans é feita pela página.

Com Node.js 24 instalado:

```bash
cd web
npm ci
npm run dev
```

Abra http://localhost:3000 e escolha uma resposta salva ou um arquivo do computador. O seletor carrega as capturas da pasta `responses/` ao lado do repositório (`../responses` a partir da raiz de `mysptrans/`, ou `../../responses` a partir de `web/`). Veja [web/README.md](web/README.md) para os formatos aceitos e onde editar a interface.



## Dados GTFS

Os dez arquivos do GTFS fornecido em 20/11/2026 estão descompactados em
[`data/gtfs/`](data/gtfs/). O conteúdo de cada arquivo foi preservado exatamente
como no ZIP enviado (`_gtfs(1).zip`).

Para os traçados das linhas, consulte `routes.txt`, `trips.txt` e `shapes.txt`.
As paradas e sua sequência nas viagens estão em `stops.txt` e `stop_times.txt`.
O diretório também contém `agency.txt`, `calendar.txt`, `fare_attributes.txt`,
`fare_rules.txt` e `frequencies.txt`.

## Uma consulta por execução

Há exemplos independentes em Python, C++98 e TypeScript para cada caminho
documentado da API Olho Vivo **v2.1**: 17 métodos contando o login, ou
23 caminhos ao separar as variantes KMZ `BC` e `CB`.

Execute os comandos na raiz do repositório. Coloque seu token no arquivo
`sptrans_token.txt`, contendo apenas o token. Os exemplos simples leem esse
arquivo diretamente; não precisam dos coletores maiores.

Python usa apenas a biblioteca padrão (Python 3.9+):

```bash
python3 python/posicao.py
python3 python/linha_buscar.py
```

Nos exemplos Python e C++, os parâmetros são pedidos no terminal. Nos exemplos
TypeScript, são argumentos da linha de comando. Nenhum deles consulta outros
endpoints para descobrir parâmetros automaticamente.

C++98 usa libcurl e funções POSIX de diretórios/horário (Linux e macOS).
No Ubuntu/Debian, instale a dependência e compile o exemplo desejado:

```bash
sudo apt install libcurl4-openssl-dev
mkdir -p bin
g++ -Wall -Wextra -Werror -std=c++98 cpp/posicao.cpp -lcurl -o bin/posicao
./bin/posicao
```

Para outro endpoint, troque o nome do arquivo e do executável. Cada fonte é
independente, sem biblioteca auxiliar deste repositório.

## Monitoramento a cada minuto

Os dois controladores abaixo executam os exemplos simples repetidamente, até
você pressionar **Ctrl+C**. Execute na raiz do projeto, onde está o token:

```bash
python3 python/run_test_posicao.py
python3 python/run_test_posicao_linha.py 12345
python3 python/run_test_posicao_linha.py 12345 67890
```

Substitua `12345` e `67890` pelos códigos internos reais `cl` das linhas
e dos sentidos desejados. O controlador de linhas aceita um ou dois códigos
diferentes e fornece cada código automaticamente ao `input()` de
`posicao_linha.py`. Letreiros como `701A-10` não são aceitos.

A primeira consulta é imediata. Cada linha mantém seu próprio intervalo
mínimo de 60 segundos entre os inícios das consultas. Com dois códigos,
o controlador aguarda **10 segundos após o término de uma consulta** antes
de consultar a outra linha. Essa pausa também é respeitada na troca entre
ciclos. O tempo restante até a próxima consulta da mesma linha é aguardado
automaticamente.

O controlador de `/Posicao` também mantém no mínimo 60 segundos entre os
inícios. Consultas demoradas podem atrasar as próximas: não há sobreposição
nem execuções extras para compensar minutos perdidos. Se uma consulta
retornar erro, o controlador mostra o erro e continua no próximo ciclo.

Cada execução do script chamado faz seu login e uma consulta de dados.
A pausa de 10 segundos é entre execuções de `posicao_linha.py`; o login e
o GET dentro de cada execução continuam consecutivos. Cada consulta salva apenas
o corpo original, com os seguintes caminhos:

- `/Posicao`: `responses/posicao.py_<UTC>_<data-SP>_<hora-SP>/body`
- `/Posicao/Linha`: `responses/posicao_linha.py_cl_<cl>_<UTC>_<data-SP>_<hora-SP>/body_cl_<cl>`

Os controladores procuram o token e criam `responses/` no diretório atual.

Se estiver dentro da pasta `python/`, omita o prefixo `python/` dos comandos
e mantenha o token nessa pasta. Para rodar o teste geral e o teste de linhas
simultaneamente, use dois terminais. **Ctrl+C** encerra o controlador e a
consulta em andamento.

## Consulta simples em TypeScript

Use **Node.js 24**. Não é necessário instalar pacotes nem compilar antes de executar:

```bash
node typescript/posicao.ts
node typescript/linha_buscar.ts "Lapa"
node typescript/linha_buscar_sentido.ts "Lapa" 1
```

Os parâmetros seguem a ordem indicada na tabela abaixo. Se faltar um parâmetro
obrigatório, o programa mostra o comando esperado e encerra sem chamar a API.
Use os códigos reais obtidos nas consultas anteriores. Em `posicao_garagem.ts`,
o código da empresa é obrigatório e o código da linha é opcional.

O programa usa o `fetch` do Node.js, copia os cookies de autenticação para a
consulta e faz apenas um GET. `login_autenticar.ts` faz somente o POST.
Não há repetição automática nem redirecionamento. A execução nativa do Node
remove as anotações TypeScript; não realiza verificação estática de tipos.

## Onde a resposta fica

`responses/` é uma pasta **dentro do projeto**, relativa ao diretório em que
você executa o programa; não é `/responses` na raiz do sistema operacional.
O nome da subpasta contém o nome do arquivo-fonte (com a extensão) e o timestamp
UTC de salvamento (microssegundos em Python/C++ e milissegundos em TypeScript).
Os coletores Python de `/Posicao` e `/Posicao/Linha` acrescentam a data e a hora
de São Paulo no formato `_YYYY-MM-DD_HH-MM-SS`. Exemplos:

```text
responses/posicao.py_20261120T180000123456Z_2026-11-20_15-00-00/body
responses/posicao.cpp_20261120T180001234567Z/body
responses/posicao.ts_20261120T180002345Z/body
responses/posicao_linha.py_cl_12345_20261120T180003456789Z_2026-11-20_15-00-03/body_cl_12345
responses/posicao_linha.py_cl_12345_20261120T180003456789Z_2026-11-20_15-00-03/body_cl_12345_formatado.json
```

A pasta é criada automaticamente. Cada execução cria uma subpasta nova.
Uma colisão de nome encerra com erro em vez de sobrescrever os dados anteriores.

O arquivo original se chama **`body`**, ou **`body_cl_<cl>`** em
`python/posicao_linha.py`, sem extensão: contém o corpo retornado pelo cliente
HTTP, sem reformatação de JSON, conversão para texto ou compressão local.
O `fetch` do Node.js descompacta automaticamente uma eventual compressão HTTP;
nesse caso, o TypeScript salva o conteúdo descompactado, não os bytes comprimidos
do transporte. Isso serve para JSON, `null`,
corpos vazios, texto de erro e KMZ binário. Para abrir um KMZ em outro programa,
você pode copiar o `body` e dar à cópia a extensão `.kmz`, depois de confirmar
que a resposta contém um KMZ. Os scripts não validam a estrutura esperada pela API.

Na execução direta dos exemplos Python, uma resposta JSON válida gera por padrão também
**`body_formatado.json`**, ou **`body_cl_<cl>_formatado.json`** em
`python/posicao_linha.py`, na mesma pasta, com indentação de quatro espaços e
acentos legíveis. O corpo original é preservado. A formatação usa o módulo
`json`, o mesmo utilizado por `python3 -m json.tool`, sem executar outro
comando ou fazer novas requisições.

Isso inclui objetos, listas, `true`, `false` e `null`, inclusive em respostas
HTTP de erro. Corpos vazios, texto de erro e arquivos KMZ ficam apenas no
arquivo original, sem tentar tratá-los como JSON. O terminal informa o caminho da
cópia formatada quando ela é criada.

O `cl` é incluído na pasta e nos arquivos pelo próprio `python/posicao_linha.py`,
tanto na execução direta quanto pelo controlador `run_test_posicao_linha.py`.
O valor é validado como numérico e normalizado antes da consulta. Por exemplo,
`00123` é consultado e salvo como `123`. Respostas HTTP de erro também recebem
o `cl` no nome. Arquivos de execuções anteriores não são renomeados.

O terminal mostra o status HTTP e o caminho salvo. Respostas HTTP de erro
também são guardadas. Falha de transporte/leitura interrompe a execução sem
anunciar uma resposta completa; uma falha de gravação pode deixar um arquivo
parcial e é reportada como erro. Não há repetição automática nem redirecionamento.

## Autenticação e quantidade de chamadas

- `login_autenticar` faz **um POST** e salva a resposta dessa autenticação.
- Os demais exemplos fazem **um POST de login e um único GET** do endpoint escolhido.
- O cookie é mantido em memória durante essa execução.
- Se o login preliminar falhar, o GET não é feito e não há `body` de dados.
- Para guardar a resposta do próprio login, execute `login_autenticar`.
- O token e os cookies não são impressos nem gravados como metadados. O corpo
  da API é preservado sem filtragem; inspecione o conteúdo antes de compartilhar.

## Endpoints e arquivos

Base: `https://api.olhovivo.sptrans.com.br/v2.1`

Fonte: [documentação oficial da SPTrans](https://www.sptrans.com.br/desenvolvedores/api-do-olho-vivo-guia-de-referencia/documentacao-api/),
consultada em 20/11/2026. A lista cobre os métodos documentados da v2.1,
não endpoints internos nem métodos antigos da v0. A disponibilidade real
depende da resposta do serviço; documentação não garante sucesso de toda chamada.

| Método | Endpoint | Parâmetros (na ordem dos argumentos TS) | Python | C++ | TypeScript |
| --- | --- | --- | --- | --- | --- |
| POST | `/Login/Autenticar` | token do arquivo | [login_autenticar.py](python/login_autenticar.py) | [login_autenticar.cpp](cpp/login_autenticar.cpp) | [login_autenticar.ts](typescript/login_autenticar.ts) |
| GET | `/Linha/Buscar` | `termosBusca` | [linha_buscar.py](python/linha_buscar.py) | [linha_buscar.cpp](cpp/linha_buscar.cpp) | [linha_buscar.ts](typescript/linha_buscar.ts) |
| GET | `/Linha/BuscarLinhaSentido` | `termosBusca`, `sentido` | [linha_buscar_sentido.py](python/linha_buscar_sentido.py) | [linha_buscar_sentido.cpp](cpp/linha_buscar_sentido.cpp) | [linha_buscar_sentido.ts](typescript/linha_buscar_sentido.ts) |
| GET | `/Parada/Buscar` | `termosBusca` | [parada_buscar.py](python/parada_buscar.py) | [parada_buscar.cpp](cpp/parada_buscar.cpp) | [parada_buscar.ts](typescript/parada_buscar.ts) |
| GET | `/Parada/BuscarParadasPorLinha` | `codigoLinha` | [paradas_por_linha.py](python/paradas_por_linha.py) | [paradas_por_linha.cpp](cpp/paradas_por_linha.cpp) | [paradas_por_linha.ts](typescript/paradas_por_linha.ts) |
| GET | `/Parada/BuscarParadasPorCorredor` | `codigoCorredor` | [paradas_por_corredor.py](python/paradas_por_corredor.py) | [paradas_por_corredor.cpp](cpp/paradas_por_corredor.cpp) | [paradas_por_corredor.ts](typescript/paradas_por_corredor.ts) |
| GET | `/Corredor` | — | [corredores.py](python/corredores.py) | [corredores.cpp](cpp/corredores.cpp) | [corredores.ts](typescript/corredores.ts) |
| GET | `/Empresa` | — | [empresas.py](python/empresas.py) | [empresas.cpp](cpp/empresas.cpp) | [empresas.ts](typescript/empresas.ts) |
| GET | `/Posicao` | — | [posicao.py](python/posicao.py) | [posicao.cpp](cpp/posicao.cpp) | [posicao.ts](typescript/posicao.ts) |
| GET | `/Posicao/Linha` | `codigoLinha` | [posicao_linha.py](python/posicao_linha.py) | [posicao_linha.cpp](cpp/posicao_linha.cpp) | [posicao_linha.ts](typescript/posicao_linha.ts) |
| GET | `/Posicao/Garagem` | `codigoEmpresa`, `codigoLinha` (opcional) | [posicao_garagem.py](python/posicao_garagem.py) | [posicao_garagem.cpp](cpp/posicao_garagem.cpp) | [posicao_garagem.ts](typescript/posicao_garagem.ts) |
| GET | `/Previsao` | `codigoParada`, `codigoLinha` | [previsao.py](python/previsao.py) | [previsao.cpp](cpp/previsao.cpp) | [previsao.ts](typescript/previsao.ts) |
| GET | `/Previsao/Linha` | `codigoLinha` | [previsao_linha.py](python/previsao_linha.py) | [previsao_linha.cpp](cpp/previsao_linha.cpp) | [previsao_linha.ts](typescript/previsao_linha.ts) |
| GET | `/Previsao/Parada` | `codigoParada` | [previsao_parada.py](python/previsao_parada.py) | [previsao_parada.cpp](cpp/previsao_parada.cpp) | [previsao_parada.ts](typescript/previsao_parada.ts) |
| GET | `/KMZ` | — | [kmz.py](python/kmz.py) | [kmz.cpp](cpp/kmz.cpp) | [kmz.ts](typescript/kmz.ts) |
| GET | `/KMZ/BC` | — | [kmz_bc.py](python/kmz_bc.py) | [kmz_bc.cpp](cpp/kmz_bc.cpp) | [kmz_bc.ts](typescript/kmz_bc.ts) |
| GET | `/KMZ/CB` | — | [kmz_cb.py](python/kmz_cb.py) | [kmz_cb.cpp](cpp/kmz_cb.cpp) | [kmz_cb.ts](typescript/kmz_cb.ts) |
| GET | `/KMZ/Corredor` | — | [kmz_corredor.py](python/kmz_corredor.py) | [kmz_corredor.cpp](cpp/kmz_corredor.cpp) | [kmz_corredor.ts](typescript/kmz_corredor.ts) |
| GET | `/KMZ/Corredor/BC` | — | [kmz_corredor_bc.py](python/kmz_corredor_bc.py) | [kmz_corredor_bc.cpp](cpp/kmz_corredor_bc.cpp) | [kmz_corredor_bc.ts](typescript/kmz_corredor_bc.ts) |
| GET | `/KMZ/Corredor/CB` | — | [kmz_corredor_cb.py](python/kmz_corredor_cb.py) | [kmz_corredor_cb.cpp](cpp/kmz_corredor_cb.cpp) | [kmz_corredor_cb.ts](typescript/kmz_corredor_cb.ts) |
| GET | `/KMZ/OutrasVias` | — | [kmz_outras_vias.py](python/kmz_outras_vias.py) | [kmz_outras_vias.cpp](cpp/kmz_outras_vias.cpp) | [kmz_outras_vias.ts](typescript/kmz_outras_vias.ts) |
| GET | `/KMZ/OutrasVias/BC` | — | [kmz_outras_vias_bc.py](python/kmz_outras_vias_bc.py) | [kmz_outras_vias_bc.cpp](cpp/kmz_outras_vias_bc.cpp) | [kmz_outras_vias_bc.ts](typescript/kmz_outras_vias_bc.ts) |
| GET | `/KMZ/OutrasVias/CB` | — | [kmz_outras_vias_cb.py](python/kmz_outras_vias_cb.py) | [kmz_outras_vias_cb.cpp](cpp/kmz_outras_vias_cb.cpp) | [kmz_outras_vias_cb.ts](typescript/kmz_outras_vias_cb.ts) |

`BC` significa bairro → centro; `CB`, centro → bairro.
Para `/Linha/BuscarLinhaSentido`, informe `1` ou `2` em `sentido`.
Use o campo `cl` retornado pela busca de linhas como `codigoLinha`;
ele identifica linha e sentido, e não é o letreiro como `8000-10`.

Para descobrir parâmetros:

1. Execute `linha_buscar` para encontrar `cl`.
2. Execute `parada_buscar` ou `paradas_por_linha` para encontrar `cp`.
3. Execute `corredores` para encontrar `cc`, e `empresas` para encontrar o código `c`.
4. Use linha e parada relacionadas ao testar `previsao`.
5. Em `posicao_garagem`, pressione Enter no código de linha para omitir esse filtro.

Os exemplos não verificam se o código digitado existe nem se os parâmetros
se relacionam; eles registram a resposta da API para os valores informados.

## Arquivos simples já existentes na raiz

`posicao_simples.py`, `posicao_simples.cpp` e `posicao.ts` estão disponíveis como
exemplos independentes de `/Posicao` e usam o novo padrão de saída:

```bash
python3 posicao_simples.py
node posicao.ts
g++ -Wall -Wextra -Werror -std=c++98 posicao_simples.cpp -lcurl -o posicao_simples
./posicao_simples
```

Eles usam `responses/<nome_do_arquivo>_<timestamp>/body`, na pasta de execução.
O antigo `posicao.json`, se existir, não é alterado.

## Validação dos exemplos simples

Todos os 24 fontes C++ (23 caminhos e o exemplo da raiz) compilaram com
`-Wall -Wextra -Werror -std=c++98 -lcurl`. Foram verificados 76 casos offline
em servidor local, cobrindo Python e C++, caminhos, parâmetros, cookies,
quantidade de chamadas, respostas binárias/erros/vazias, login recusado,
ausência de redirecionamento e pastas novas sem sobrescrita.
Esses testes não usaram token real nem consultaram a SPTrans.

As 24 fontes TypeScript (23 caminhos e o exemplo da raiz) também passaram por
verificação de sintaxe após remoção dos tipos. Foram aprovados 43 testes funcionais
com execução direta no Node.js 24 e servidor local, incluindo cookies múltiplos,
parâmetros, corpos binários/erros/vazios, gzip, timeouts e ausência de redirecionamento.
Não foi realizada verificação estática de tipos nem chamada real à SPTrans.

## Login recusado com HTTP 403 e erro 1010

O corpo `error code: 1010` indica bloqueio da Cloudflare baseado na
identificação do cliente. Esse retorno não confirma que o token seja inválido.

Os exemplos Python enviam `User-Agent: mysptrans/1.0 (+https://github.com/tardineduardo/mysptrans)`
no login e na consulta, em vez do identificador padrão de `urllib`.
Essa identificação explícita pode resolver um bloqueio ligado ao cabeçalho,
mas o resultado depende da configuração do serviço e precisa ser testado na API.

Para testar somente o login, execute na raiz do projeto:

```bash
python3 python/login_autenticar.py
```

Abra o arquivo `body` indicado no terminal. O sucesso esperado é HTTP 200 com
corpo `true`. Se continuar recebendo `1010`, comunique à SPTrans o horário,
endpoint, status e corpo da resposta, sem publicar seu token. A regra de
proteção precisa ser analisada pelo administrador da API.

Referência: [Cloudflare — Error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/).

## Coletores de testes anteriores

Os programas abaixo mantêm suas opções e seu armazenamento próprio em
`resultados/`. Eles são separados dos exemplos de consulta única acima.

## Coleta ampliada: corpos de todos os endpoints

A opção **`--todos-endpoints`** acrescenta os 16 métodos de consulta da documentação v2.1, além da autenticação. Inclui também as variantes KMZ `BC` e `CB`: são **23 caminhos distintos** no inventário. O coletor tenta as duas variantes de `sentido` na busca de linhas e a consulta de garagem com e sem filtro de linha, quando há códigos disponíveis.

Para atualizar um clone existente, execute `git pull --ff-only` dentro da pasta do projeto. Mantenha `sptrans_qualidade.py` e `sptrans_endpoints.py` juntos.

Validação inicial de 10 minutos:

```bash
python3 sptrans_qualidade.py coletar --minutos 10 --intervalo 15 --todos-endpoints
```

Coleta ampliada de 24 horas:

```bash
python3 sptrans_qualidade.py coletar --horas 24 --intervalo 15 --todos-endpoints
```

| Método e caminho | Parâmetros / variantes | Agenda no modo ampliado |
| --- | --- | --- |
| POST `/Login/Autenticar` | Token protegido | Início e renovação de sessão |
| GET `/Posicao` | Sem parâmetros | A cada 15 s e após comparações |
| GET `/Posicao/Linha` | `codigoLinha` | Comparações + amostra adicional a cada 60 s |
| GET `/Linha/Buscar` | `termosBusca` | Início, depois a cada 6 h |
| GET `/Linha/BuscarLinhaSentido` | `termosBusca`, `sentido=1` e `2` | Início, depois a cada 6 h |
| GET `/Parada/Buscar` | `termosBusca` | Início, depois a cada 6 h |
| GET `/Parada/BuscarParadasPorLinha` | `codigoLinha` | Após descobrir o código, depois a cada 6 h |
| GET `/Parada/BuscarParadasPorCorredor` | `codigoCorredor` | Após descobrir o código, depois a cada 6 h |
| GET `/Corredor` | Sem parâmetros | Início, depois a cada 6 h |
| GET `/Empresa` | Sem parâmetros | Início, depois a cada 6 h |
| GET `/Posicao/Garagem` | `codigoEmpresa`; variante com `codigoLinha` | Após descobrir códigos, depois a cada 60 s |
| GET `/Previsao` | Par relacionado de `codigoParada` e `codigoLinha` | Após descobrir códigos, depois a cada 60 s |
| GET `/Previsao/Linha` | `codigoLinha` | Após descobrir o código, depois a cada 60 s |
| GET `/Previsao/Parada` | `codigoParada` | Após descobrir o código, depois a cada 60 s |
| GET `/KMZ`, `/KMZ/BC`, `/KMZ/CB` | Sentido no caminho, sem query string | Início, depois a cada 5 min |
| GET `/KMZ/Corredor`, `/KMZ/Corredor/BC`, `/KMZ/Corredor/CB` | Sentido no caminho | Início, depois a cada 5 min |
| GET `/KMZ/OutrasVias`, `/KMZ/OutrasVias/BC`, `/KMZ/OutrasVias/CB` | Sentido no caminho | Início, depois a cada 5 min |

**Cobertura de endpoints não significa consultar todas as combinações de linhas, paradas e empresas.** A consulta geral preserva tudo o que `/Posicao` devolver; as consultas parametrizadas usam uma amostra. Os corpos completos de cada consulta são salvos, inclusive listas inteiras, campos desconhecidos, JSON `null`, HTML de erro e KMZ binário. A exceção é a remoção do token caso ele seja refletido em um corpo de autenticação.

A descoberta começa buscando linha por `8000` e parada por `Afonso` (termos de busca, não IDs presumidos). O primeiro `cl`, `cp`, `cc` e código de empresa válidos retornados alimentam a amostra. `--linhas` dá prioridade ao primeiro código manual para os endpoints adicionais. Se a busca de linhas não trouxer um código, a próxima resposta geral válida pode fornecê-lo. Os parâmetros escolhidos ficam fixos nesta execução; os catálogos continuam sendo arquivados periodicamente.

Para `/Previsao`, o coletor só combina uma linha e uma parada cuja relação tenha sido observada em `/Parada/BuscarParadasPorLinha`, `/Previsao/Linha` ou `/Previsao/Parada`. Para garagem com filtro de linha, usa uma linha observada na própria resposta de garagem da empresa escolhida. Não usa os números ilustrativos da documentação como se fossem IDs confirmados. A documentação informa que o catálogo de paradas contempla paradas de corredores; uma consulta vazia não prova ausência de pontos na linha.

Os termos e intervalos podem ser alterados:

```bash
python3 sptrans_qualidade.py coletar --horas 24 --todos-endpoints \
  --busca-linha 8000 --busca-parada Afonso \
  --catalogos-a-cada 21600 --dados-a-cada 60 --kmz-a-cada 300
```

Esses intervalos são escolhas do teste, **não limites de uso garantidos pela SPTrans**. As chamadas adicionais são distribuídas nos espaços entre consultas gerais, uma por vez, respeitando o limite global de uma chamada por segundo e o backoff. A primeira varredura leva vários ciclos. Uma chamada lenta pode atrasar a agenda geral; o coletor não consegue interromper imediatamente uma leitura bloqueada. Os intervalos adicionais são contados após concluir cada tentativa, sem compensação em rajadas.

Sem `--todos-endpoints`, o modo anterior continua disponível. Com `--todos-endpoints --auto-linhas 0`, desativam-se as comparações geral–linha–geral, mas mantém-se a amostra de `/Posicao/Linha` do inventário.

### Verificar a cobertura antes das 24 horas

Após o teste curto, abra `analise/resumo.md` e **`analise/endpoints.csv`**. O inventário distingue tentativas, corpos salvos, corpos completos, respostas estruturalmente válidas, último status, qualidades, variantes pendentes e variantes indisponíveis. `catalog_ok` pode ser uma lista vazia; `forecast_empty` também é uma resposta válida vazia. `kmz_container_ok` verifica o contêiner ZIP e a presença de um arquivo KML, sem validar a semântica do mapa nem descompactar seu conteúdo interno.

Se um código necessário não for encontrado, a variante fica como `missing_parameters` e é reavaliada quando novos códigos forem descobertos. Nenhuma requisição fictícia é contabilizada. Se a execução terminar antes da primeira consulta, a variante aparece como `pending`. Falhas de transporte podem não ter corpo; uma resposta interrompida preserva os bytes recebidos e marca a incompletude.

Um endpoint adicional que responder 403 ou 404 fica suspenso nesta execução, com o corpo salvo. Um 401 provoca uma renovação e uma tentativa; se continuar 401, suspende a variante sem encerrar as demais consultas. Isso registra o comportamento observado, sem afirmar que o endpoint foi removido ou que é restrito a todos os usuários. Falha na autenticação em si continua encerrando o coletor. 429 e 5xx mantêm o backoff compartilhado.

**`analise/requisicoes.csv`** tem uma linha por tentativa de qualquer endpoint: parâmetros, tipo de conteúdo, status, qualidade, três medidas de tamanho, hash e caminho do corpo. `requests.jsonl` continua sendo o registro mais completo. As contagens de cobertura usam os metadados da coleta; não são uma auditoria posterior da integridade de todos os arquivos. A exportação verifica o hash, e a análise de posições verifica os corpos que utiliza.

Para recuperar uma resposta KMZ, use o ID indicado na tabela:

```bash
python3 sptrans_qualidade.py resposta resultados/PASTA_DA_COLETA 123 --salvar mapa.kmz
```

A exportação retira somente as camadas de gzip de armazenamento/transporte: o KMZ continua sendo um arquivo KMZ. Para respostas JSON, use `--salvar resposta.json`. Escolha a extensão conforme o conteúdo realmente recebido; um erro HTTP de uma rota KMZ pode conter texto.

O modo ampliado aumenta a quantidade de chamadas e o espaço usado. A estimativa antiga de armazenamento considera principalmente `/Posicao`; os tamanhos de previsões, garagens e mapas precisam ser medidos no teste curto. Não existe uma promessa de obter dados úteis de todos os endpoints: disponibilidade, permissões, parâmetros e duração da execução afetam a cobertura registrada.

## Começar (modo original de posições)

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

## O que o padrão faz sem `--todos-endpoints`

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
| `analise/endpoints.csv` | Cobertura, qualidades, tamanhos acumulados e pendências por endpoint |
| `analise/requisicoes.csv` | Parâmetros, tamanho e caminho do corpo de todas as tentativas, em qualquer endpoint |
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

Sem `--salvar`, o comando mostra conteúdo textual no terminal; para rotas KMZ, mostra o tamanho e a orientação de exportação. Para investigar os 4 bytes, filtre a coluna `decompressed_body_bytes` da tabela de tamanhos, anote o `request_id` e use esse comando.

## Como interpretar a qualidade

| Valor | Significado |
| --- | --- |
| `ok` | HTTP 200, JSON com estrutura esperada e veículos com IDs, timestamps com fuso e coordenadas válidos |
| `empty` | Estrutura esperada, mas sem veículos; não prova ausência de operação |
| `null` | Corpo JSON `null`, mesmo com HTTP 200 |
| `catalog_ok` | Catálogo com estrutura esperada; `item_count` indica se está vazio |
| `forecast_ok` / `forecast_empty` | Estrutura de previsão válida, com ou sem veículos previstos; não valida a precisão da previsão |
| `kmz_container_ok` | ZIP legível contendo nome de arquivo KML; não valida a semântica do mapa |
| `invalid_kmz` | Resposta da rota KMZ não reconhecida como contêiner com KML |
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
python3 -m unittest discover -v
```

Os testes usam dados sintéticos e um servidor HTTP em localhost. Não acessam a SPTrans e não usam seu token. Incluem uma coleta ampliada com relógio simulado, descoberta de parâmetros relacionados, corpos KMZ, acesso negado, previsões nulas, cobertura incompleta e preservação das comparações anteriores.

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
