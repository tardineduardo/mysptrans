# Visualizador

Interface para visualizar os bodies salvos pelos scripts.

## Executar

Com Node.js 24, a partir de `web/`:

```bash
npm ci
npm run dev
```

Abra http://localhost:3000.

## Arquivos

Siga o passo a passo de instalação no [README principal](../README.md#visualizador-instalação). O ZIP de responses contém vários dias de coleta: cerca de 3 GB compactados e quase 20 GB extraídos. Reserve pelo menos 30 GB livres. A pasta `responses/` deve ficar ao lado de `mysptrans/`, no caminho padrão `../../responses` a partir de `web/`.

Para usar outra pasta, configure `RESPONSES_DIR` em `.env.local`:

```dotenv
RESPONSES_DIR=/caminho/para/responses
```

## Funcionalidades

- Selecionar capturas por data e hora ou abrir um arquivo local.
- Visualizar posições, trajetos, linhas e carros no mapa.
- Navegar entre capturas, inclusive sem ônibus na linha selecionada, ou entre aparições de um carro.
- Consultar a tabela e o conteúdo completo do body.

O visualizador apenas lê os arquivos; não faz consultas à API.
