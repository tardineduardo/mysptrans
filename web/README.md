# Visualizador de respostas da SPTrans

Interface React para visualizar os `body` já salvos pelos scripts do mysptrans. Não faz consultas à API da SPTrans e não precisa do token.

A interface foi adaptada a partir do [Observatório](https://github.com/42SP-Transcendence/transcendence), commit [80077b4](https://github.com/42SP-Transcendence/transcendence/commit/80077b40f9dc60b325104657d709747151df72df). O visualizador ocupa a largura disponível, usa tema claro, mantém controles e indicadores compactos acima do mapa e não exibe cabeçalho institucional, título de apresentação, menu de autenticação ou rodapé. É independente do site original.

## Executar

Use **Node.js 24**. Com nvm, a partir da raiz do repositório:

```bash
cd web
nvm install
nvm use
npm ci
npm run dev
```

Abra **http://localhost:3000**. Se Node.js 24 já estiver instalado, basta executar `npm ci` e `npm run dev` dentro de `web/`.

O servidor escuta somente em `127.0.0.1`. Use Ctrl+C para parar. As alterações no código aparecem no navegador durante o desenvolvimento.

## Visualizar seus dados

1. No calendário, escolha o dia da coleta em São Paulo. Selecione a hora e depois a captura pelo horário exato e pelo tipo de consulta. Para usar um arquivo local, escolha **Abrir arquivo do computador**. Arquivos sem extensão, como `body` e `body_cl_123`, também funcionam.
2. Para comparar posições no mapa, abra uma captura de `/Posicao` e selecione o letreiro em **Linha**. O mapa desenha os trajetos oficiais do GTFS e mostra os ônibus dos dois sentidos. O sentido 1 tem traço contínuo e o sentido 2, tracejado. A tabela também aceita busca por prefixo, `cl` ou terminal.
3. Use **← Captura anterior** ou **Próxima captura →**, no teclado ou nos botões do mapa. A navegação abre a captura global válida anterior ou seguinte pela data e hora da coleta, mesmo quando a linha selecionada não tem nenhum ônibus. A linha permanece selecionada e o mapa pode ficar sem posições até os ônibus reaparecerem. O centro e o zoom ficam fixos. Use **Enquadrar** para ver a linha inteira. O histórico está disponível para arquivos das pastas lidas pelo servidor.
4. Em **Carro**, escolha um prefixo da linha na captura aberta. O mapa e a tabela ficam filtrados pelo prefixo. As setas pulam direto para as capturas com posição válida desse carro na mesma linha, em qualquer sentido. Para retomar o histórico da linha inteira, selecione **Todos os carros**.
5. Use **Atualizar coletas** depois que os scripts salvarem novas respostas. Não há atualização automática nem consulta à SPTrans.
6. Abra **Ver conteúdo completo** para consultar o JSON formatado ou o texto original de um erro.

Ao navegar por **Carro**, o servidor mantém um índice local das aparições por linha e prefixo. A primeira busca em um intervalo ainda não indexado pode levar mais tempo. Nas seguintes, o servidor reaproveita o índice e o navegador abre somente o arquivo da captura encontrada.

O seletor carrega as capturas de `../../responses` a partir de `web/`. Essa pasta `responses/` fica ao lado de `mysptrans/`, fora do repositório. Exemplos de caminhos a partir de `web/`:

```text
../../responses/posicao.py_20261120T230000000000Z_2026-11-20_20-00-00/body
../../responses/posicao_linha.py_cl_123_20261120T230010000000Z_2026-11-20_20-00-10/body_cl_123
```

O calendário converte o timestamp UTC da pasta para o horário de São Paulo. Pastas antigas com e sem o sufixo de horário local aparecem no mesmo calendário. Quando falta o timestamp UTC, o calendário usa a data de modificação do arquivo.

O leitor prefere o `body` original quando também existe a cópia `_formatado.json`. Se só existir a cópia formatada, ela é aceita. O limite por arquivo é 32 MB. Os arquivos são apenas lidos; nada é alterado.

Para outra pasta, copie `.env.example` para `.env.local`, configure `RESPONSES_DIR` com o caminho da pasta `responses` e reinicie o servidor. Caminhos relativos são resolvidos a partir de `web/`.

```dotenv
RESPONSES_DIR=/caminho/para/responses
```

Um arquivo aberto pelo seletor do computador é lido diretamente pelo navegador e não é enviado ao servidor. Para `/Posicao/Linha`, preserve `cl_123` no nome do arquivo ou da pasta: o código da linha não vem no body desse endpoint. Ao abrir apenas um arquivo chamado `body`, sem esse identificador, a interface apresenta a linha como não informada.

## O que a página mostra

- Ônibus no mapa, com detalhes ao clicar em um ponto.
- Contagem de registros e de coordenadas válidas, linhas/sentidos e horário de referência `hr`.
- Tabela com prefixo, letreiro, `cl`, sentido, acessibilidade, captura `ta` e coordenadas.
- A tabela mostra 100 registros por página. Quando a busca identifica uma única linha, o mapa mostra todos os veículos dessa linha nos dois sentidos.
- Horários `ta` convertidos para São Paulo; `hr` é exibido como recebido.
- Respostas de outros endpoints: tabelas para listas JSON e consulta ao conteúdo completo. Previsões, velocidades e outros formatos ainda não têm visualizações específicas.
- Bodies vazios de posição, JSON inválido e erros em texto tratados sem simular ônibus ou posições.

Na visão geral, os marcadores usam a cor oficial da linha (`route_color` em `data/gtfs/routes.txt`). Ao abrir uma linha, cada carro ganha uma cor própria pelo **prefixo** (campo `p` da captura). Durante a navegação, a cor fica reservada para esse prefixo, inclusive se o carro mudar de sentido ou desaparecer e reaparecer. Carros sem prefixo aparecem em cinza. O traçado usa a cor oficial da linha. Os selos **1** e **2** indicam o sentido publicado pela SPTrans, e **?** indica sentido desconhecido.

O número no marcador de um grupo indica quantos ônibus ele contém. O anel reúne as cores dos marcadores agrupados. Clique no grupo para aproximar. A partir do zoom 15, cada posição distinta aparece com seu próprio ícone e selo de sentido. Se vários ônibus tiverem exatamente as mesmas coordenadas, clique no número para consultar a lista. Use **Enquadrar** para voltar ao filtro atual.

O fundo usa a geometria vetorial do OpenStreetMap, fornecida pelo OpenFreeMap e desenhada no navegador. Em **Camadas do mapa** é possível ligar ou desligar ruas e avenidas, rios e represas, parques e vegetação, edificações, linhas e estações de metrô e nomes de estações. O mapa começa sem rótulos cartográficos e sem ícones de pontos de interesse. Os edifícios aparecem a partir do zoom 15. As regras de cor, espessura, zoom e seleção de categorias ficam em `components/osm-geography.ts`.

O mapa abre com os ônibus e a rede de trens. Para mostrar também os traçados e as estações de metrô, marque **Linhas e estações de metrô**. A opção **Nomes das estações** afeta somente as estações visíveis. Clicar em uma estação mostra seu nome e suas linhas mesmo com os nomes desativados. A geografia do OSM requer internet. Os dados da SPTrans vêm dos arquivos locais.

Para atualizar a base após trocar o GTFS, rode `python web/scripts/build_network_map.py` na raiz do repositório. O script seleciona as linhas de metrô e trem em `routes.txt`, identifica suas estações por meio de `trips.txt` e `stop_times.txt` e obtém coordenadas e traçados de `stops.txt` e `shapes.txt`.

As capturas de `/Posicao/Linha` continuam disponíveis na tabela e em **Ver conteúdo completo**. Para identificar seu letreiro e sentido pelo `cl`, a tabela usa o catálogo extraído de uma captura global local.

Os campos seguem a [documentação oficial do Olho Vivo](https://www.sptrans.com.br/desenvolvedores/api-do-olho-vivo-guia-de-referencia/documentacao-api/). Em `/Posicao/Linha`, letreiro e sentido não são inventados quando ausentes. Registros sem coordenadas válidas permanecem na tabela.

## Onde editar

| Arquivo | Função |
| --- | --- |
| `app/page.tsx` | Página inicial |
| `components/response-dashboard.tsx` | Seleção de capturas por data e horário, filtros e tabela |
| `components/positions-map.tsx` | Mapa, trajetos e posições dos ônibus |
| `components/capture-navigation.tsx` | Navegação entre capturas da linha |
| `lib/line-shapes.ts` | Trajetos por sentido a partir de `routes.txt`, `trips.txt` e `shapes.txt` |
| `lib/positions.ts` | Leitura dos formatos de posição |
| `lib/saved-responses.ts` | Busca e leitura dos bodies no servidor |
| `app/api/responses/route.ts` | Endpoint local de arquivos, sem chamada à SPTrans |
| `app/layout.tsx` | Estrutura comum |
| `components/site-header.tsx` e `components/site-footer.tsx` | Componentes legados, não usados pelo layout |
| `app/globals.css` e `app/tokens.css` | Tailwind e identidade visual |

O frontend usa Next.js App Router, React e TypeScript. As dependências compartilhadas da origem foram copiadas para dentro de `web/`, dispensando o monorepositório, pnpm e Docker. Next.js e sua configuração ESLint foram atualizados de 16.4.4 para 16.4.6 após o aviso de segurança durante a verificação.

## Entrar e criar conta

As telas `/entrar` e `/cadastro` foram preservadas e validam os campos. O backend NestJS e o banco de dados da origem não foram copiados. A visualização dos bodies não exige login.

Sem backend configurado, um formulário válido informa que entrada e cadastro não estão disponíveis neste ambiente. Nenhuma conta ou sessão é criada.

Se quiser conectar posteriormente um backend compatível já em execução, configure em `.env.local`:

```dotenv
AUTH_API_URL=http://localhost:3001
```

O valor deve ser a origem do servidor, sem `/api`. Reinicie `npm run dev` depois da alteração; para produção, gere novo build. O Next.js encaminha somente `/api/auth/*`, mantendo `/api/responses` local. O backend precisa expor `signup`, `login`, `me` e `logout` sob `/api/auth/`, conforme o projeto de origem.

Em HTTP local, use o backend em desenvolvimento: em produção ele usa cookies `Secure`, que exigem HTTPS. A variável não inicia o backend nem cria o banco de dados.

Os links institucionais não aparecem no visualizador. As telas de autenticação permanecem acessíveis apenas pelos endereços diretos.

## Verificar

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm start
```

O build usa `next/font/google`, como na origem, e precisa acessar o Google Fonts para baixar as fontes. Depois do build, o Next.js serve esses arquivos localmente.

Os testes incluem os formulários e navegação da origem, interpretação dos bodies, identificação por `cl`, coordenadas inválidas e leitura limitada às pastas de respostas. Fixtures dos testes são sintéticas; a página não carrega dados fictícios por padrão.

Os scripts em `../python/`, `../cpp/` e `../typescript/` continuam independentes. As respostas não devem ser colocadas em `public/`. O token da SPTrans não é necessário nesta interface e não deve ser colocado em variáveis `NEXT_PUBLIC_*`.
