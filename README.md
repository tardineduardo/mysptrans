# mysptrans

- [`python/`](python/): scripts para coletar e analisar respostas da API.
- [`data/gtfs/`](data/gtfs/): dados de linhas, trajetos e paradas.
- [`web/`](web/): interface para visualizar os bodies salvos pelos scripts.

## Visualizador: instalação

1. Clone o repositório:

   ```bash
   git clone https://github.com/tardineduardo/mysptrans.git
   ```

2. Baixe o ZIP de responses já compartilhado com o grupo: **(link a inserir)**.

   O ZIP contém vários dias de coleta. São aproximadamente **3 GB compactados e quase 20 GB após a extração**. Reserve pelo menos 30 GB livres para acomodar o ZIP, os arquivos extraídos e o projeto.

3. Extraia o ZIP de modo que a pasta `responses/` fique ao lado de `mysptrans/`:

   ```text
   pasta-pai/
   ├── mysptrans/
   └── responses/
   ```

4. Com Node.js 24 instalado, execute:

   ```bash
   cd mysptrans/web
   npm ci
   npm run dev
   ```

5. Abra http://localhost:3000.

O visualizador lê `../../responses` a partir de `web/`. Veja [web/README.md](web/README.md).

## Scripts

Os scripts usam Python 3.9+, leem o token de `sptrans_token.txt` e gravam `responses/` no diretório de execução. Para salvar diretamente na pasta externa, execute os comandos abaixo a partir da pasta pai de `mysptrans/` e mantenha o token nessa pasta.

```bash
python3 mysptrans/python/posicao.py
python3 mysptrans/python/run_test_posicao_param.py 15
python3 mysptrans/python/run_test_posicao_linha.py 12345
```

O último comando recebe o código interno da linha (`cl`). Os controladores executam coletas periódicas até Ctrl+C. O arquivo [`sptrans_qualidade.py`](python/sptrans_qualidade.py) coleta respostas e gera relatórios de análise.

## Endpoints

| Método | Endpoint | Arquivo |
| --- | --- | --- |
| POST | `/Login/Autenticar` | [login_autenticar.py](python/login_autenticar.py) |
| GET | `/Linha/Buscar` | [linha_buscar.py](python/linha_buscar.py) |
| GET | `/Linha/BuscarLinhaSentido` | [linha_buscar_sentido.py](python/linha_buscar_sentido.py) |
| GET | `/Parada/Buscar` | [parada_buscar.py](python/parada_buscar.py) |
| GET | `/Parada/BuscarParadasPorLinha` | [paradas_por_linha.py](python/paradas_por_linha.py) |
| GET | `/Parada/BuscarParadasPorCorredor` | [paradas_por_corredor.py](python/paradas_por_corredor.py) |
| GET | `/Corredor` | [corredores.py](python/corredores.py) |
| GET | `/Empresa` | [empresas.py](python/empresas.py) |
| GET | `/Posicao` | [posicao.py](python/posicao.py) |
| GET | `/Posicao/Linha` | [posicao_linha.py](python/posicao_linha.py) |
| GET | `/Posicao/Garagem` | [posicao_garagem.py](python/posicao_garagem.py) |
| GET | `/Previsao` | [previsao.py](python/previsao.py) |
| GET | `/Previsao/Linha` | [previsao_linha.py](python/previsao_linha.py) |
| GET | `/Previsao/Parada` | [previsao_parada.py](python/previsao_parada.py) |
| GET | `/KMZ` | [kmz.py](python/kmz.py) |
| GET | `/KMZ/BC` | [kmz_bc.py](python/kmz_bc.py) |
| GET | `/KMZ/CB` | [kmz_cb.py](python/kmz_cb.py) |
| GET | `/KMZ/Corredor` | [kmz_corredor.py](python/kmz_corredor.py) |
| GET | `/KMZ/Corredor/BC` | [kmz_corredor_bc.py](python/kmz_corredor_bc.py) |
| GET | `/KMZ/Corredor/CB` | [kmz_corredor_cb.py](python/kmz_corredor_cb.py) |
| GET | `/KMZ/OutrasVias` | [kmz_outras_vias.py](python/kmz_outras_vias.py) |
| GET | `/KMZ/OutrasVias/BC` | [kmz_outras_vias_bc.py](python/kmz_outras_vias_bc.py) |
| GET | `/KMZ/OutrasVias/CB` | [kmz_outras_vias_cb.py](python/kmz_outras_vias_cb.py) |
