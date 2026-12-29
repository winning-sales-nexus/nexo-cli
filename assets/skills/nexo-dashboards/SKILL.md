---
name: nexo-dashboards
description: Use sempre que precisar criar ou alterar painéis do Nexo pela API, incluindo consultas, fórmulas, gráficos e filtros.
metadata:
  category: developer
---

# Painéis do Nexo

Um painel tem abas, seções e relatórios (gráficos). **Nenhum número sai de você**: você escreve a especificação, o servidor confere contra o catálogo da empresa e roda a consulta. A leitura pede `context:read`; mudar pede `dashboards:write`. Tudo fica em `/v1/crm/dashboards`.

## Antes de montar: a regra do módulo

Antes de propor o painel, leia a regra do Nexo do que ele mostra e monte do jeito que o produto funciona.

- Com o MCP do Nexo: `skill_load` com o nome `regras` dá o índice, `regras/<documento>` dá as seções de um documento e `regras/<documento>/<n>` a seção inteira.
- Pela CLI: `nexo docs search "<assunto>" --online` acha a regra e a seção, e `nexo docs show <página>#<seção>` lê só a seção que a busca apontou (a página grande sem seção devolve o índice das partes).
- Costumam valer aqui: `paineis` (quem vê e monta, limites, versões, alertas e link público), `indicadores` (como cada número é contado: funil, conversão, ciclo, forecast) e `analises` (a leitura escrita pela IA, que não é um relatório do painel).

## O fluxo, pela CLI

1. **Catálogo primeiro.** `nexo dashboards catalog --text <termo>` (e `--source <fonte>`). Use só fontes, campos e medidas que o catálogo devolve; o campo de uma fonte ligada é `ligacao.campo` (`owner.name`, `deal.pipelineId`). Fontes suportadas incluem `deals`, `contacts`, `activities`, `customers`, `goals`, `meetings`, `tasks`, `external_events`, `owners`, `pipelines`, `stages`, `stage_passages` e objetos personalizados `custom:<chave>` (junção N:N segura, até 2.000 linhas). **Limites duros:** painéis **não** consultam `tickets`, **não** consultam `leads`, **não** rodam SQL/Connect direto (use Nexo App ou conector) e **links públicos recusam** painéis com `custom:<chave>`. Se a medida pedida não existe, diga "não há a medida X" e não invente.
2. **O painel numa pasta.** `nexo dashboards pull <id> <pasta>` (veja os ids com `nexo dashboards list`) ou `nexo dashboards init <pasta>` para um novo. O `dashboard.json` tem o painel (`name`, `description`, `variables`, `settings`) e as abas, cada uma com `sections` e `reports`; cada relatório tem `key`, `section`, `queries`, `presentation`, `layout` (`x`, `y`, `w`, `h` numa grade de 24 colunas) e `audience`. Num item novo, invente uma `key` curta (`receita_mes`); os que vieram do Nexo usam o id, que você não muda.
3. **Prévia.** `nexo dashboards push <pasta> -m "o que mudou"` compara a pasta com o painel do Nexo, manda só as operações que mudam, e o servidor confere tudo contra o catálogo e roda cada relatório novo ou mudado. Se vier `dashboards.spec_invalid`, corrija pelo `problems` e mande de novo.
4. **Mostre a prévia e espere o sim.** Fora de um terminal, a CLI mostra a prévia e o comando `nexo dashboards save <prévia> <pasta>`; rode-o só depois do sim da pessoa. A prévia vale 2 horas. Depois de salvar, a pasta é reescrita com os ids do Nexo. `dashboards.proposal_conflict` (409) quer dizer que alguém mudou o mesmo painel: `pull` numa pasta nova e refaça.
5. Errou? `nexo api crm/dashboards/<id>/versions/<seq>/restore -X POST` cria uma versão nova igual à antiga (o painel guarda 30).

## A especificação de um relatório

- De 1 a 4 consultas de dados (`queries`, chaves `A`, `B`…), cada uma com fonte, medidas, filtros e período próprios. Elas se juntam pelo primeiro agrupamento, que tem de ser o mesmo balde de tempo ou a mesma categoria em todas.
- **Fórmula** é uma entrada `{ key, expression }` sem fonte: `A / B * 100`, `(A - B) / B * 100`, `A / A[1]`. Só números, `+ - * /`, parênteses e chaves de consulta (letras, dígitos e `_`). Divisão por zero e lacuna dão `null`, nunca zero.
- **Apresentação** por série em `presentation.series`: rótulo, cor, `unit`, `decimals`, `style` (`line`, `bar`, `area`), eixo `left`/`right`. No máximo dois eixos Y, uma unidade por eixo, e 20 séries por relatório. Percentual de 0 a 100 usa `unit: 'percent'`.
- **Meta** em `presentation.target`: `fixed` (valor na unidade da série, dinheiro em centavos) ou `goal` (as metas de receita do Nexo, por tempo, por dono ou no total). O tipo `progress` exige meta.
- **Variáveis** (filtros) no painel e em cada aba, até 10 por lista; a da aba vence a do painel no mesmo campo quando tem valor. Um filtro só age nos relatórios cuja fonte tem aquele campo. Não acrescente filtro que a pessoa não pediu: ofereça em uma linha.

## Outras operações

- Números de um relatório salvo: `nexo dashboards run <relatório> <pasta>`.
- Valores possíveis de um filtro: `nexo api crm/dashboards/variables/options --input valores.json`.
- Alertas (`.../<id>/alerts`) e links públicos (`.../<id>/public-links`, só administrador) mudam o que outras pessoas recebem: confirme com a pessoa antes.
- Apagar um painel não tem volta pela API: confirme antes de `nexo api crm/dashboards/<id> -X DELETE`.

Os campos exatos de cada operação estão no OpenAPI (`/v1/openapi.json`, `POST /v1/crm/dashboards/preview`) e em `nexo docs search painel`.
