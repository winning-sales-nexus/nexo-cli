---
name: nexo-apps
description: Use sempre que precisar criar, migrar, revisar, ajustar ou publicar um Nexo App com HTML, backend e acesso por perfil, equipe ou pessoa via MCP do Connect ou CLI nexo.
metadata:
  category: developer
---

# Migrar ou criar um Nexo App

Um **Nexo App** é um HTML só (HTML, CSS e JS no mesmo arquivo, até 512 KB) que o Nexo serve em `/apps/<slug>`, atrás do login, dentro de um `iframe` isolado. O app pode ter um backend só dele, com operações e dados próprios, e também lê e grava pelas operações dos conectores do Nexo Connect. Quem abre é decidido por perfil, equipe e usuário. Quem tem a permissão Criar apps cria e cuida dos apps dela; o admin e quem tem Integrações cuidam de todos. App de outra pessoa responde que não existe.

## Do pedido à prévia

- Comece pelo rascunho. Use o contexto e os dados disponíveis para escolher nome, layout e filtros. Crie e ajuste sem entrevista nem aprovação. Explique brevemente o que assumiu. Se faltar um dado, mostre a parte que funciona e indique o que falta. Preserve o acesso atual e deixe a audiência de um app novo vazia até a pessoa indicar quem abre.
- Para continuar um app, localize-o em `app_list` e leia `app_get`. Para rever uma versão, use `app_get` com `seq`. Para retomá-la inteira, use `app_version_write` com `baseSeq` igual à `headSeq` atual e `restoreSeq` igual à versão escolhida, sem `html` nem `backend`. A cópia vira outro rascunho e preserva a publicação e o histórico.
- A cada entrega, inclua **[Ver prévia do app](URL)** em Markdown com a URL exata de `previewLink` devolvida por `app_create` com HTML, `app_version_write` ou `app_get`. O link abre a versão lida ou gravada, só para quem edita. Se ainda não há HTML, grave a primeira versão antes de entregar.
- Reserve a confirmação para colocar no ar e mudar o que já está em produção. Só peça publicação quando a pessoa quiser publicar. Mostre a versão, quem abre e quais dados ficam disponíveis. O cartão ou o pedido de confirmação já coleta o sim.

## 1. Onde cada chamada vai morar

- **Dado do próprio app ou do CRM** (anotações, controles, formulários, negócios e contatos): no **backend do app**, abaixo. Quem abre o app usa tudo, inclusive um Visualizador, e o CRM só mostra e grava o que o perfil da pessoa alcança.
- **Leitura de um banco, do BigQuery ou do CRM conectado da empresa**: no backend do app, por uma fonte de dados liberada para quem publica (`source_list` mostra quais; a fonte do CRM conectado, `type: "crm"`, existe só para administradores quando a empresa usa um CRM externo com leitura integral — prefira `ctx.nexo` para o que já está no espelho e use `ctx.crm.request` apenas para o que falta lá).
- **Outro sistema:** o caminho decide quem vê o dado. Se todos que abrem o app podem vê-lo, leia no backend, com um conector da empresa em `connectors`: quem abre vê sem ter acesso ao conector. Se só quem tem a permissão da operação pode, ou para gravar, chame o conector direto da tela. Se o público estiver indefinido, preserve a permissão individual na tela. Esclareça o alcance antes de liberar dados para todos.

### O backend do app

`app_version_write` grava o HTML, o backend ou os dois na mesma versão. O que não vai na chamada continua como estava. Em `backend`, declare as operações em `manifest.operations` e exporte as funções com as mesmas chaves em `code`, usando `operations` de `@nexu/connect-sdk`. Para o exemplo completo, consulte “O backend do app” em `/pt-BR/docs/connect/apps.md` ou busque `nexo docs search "O backend do app" --online`.

1. `app_get` dá a `headSeq` e o backend atual.
2. `app_version_write` com `baseSeq` e `backend`: `manifest` (`operations`, `objects`, `reads`, `writes`, `sources`, `connectors`, `ai`) e `code`.
3. `app_backend_rehearse` em cada operação: roda como você e não grava nada. Publicar pede um ensaio limpo.
4. `app_publish_preview` e, com o sim da pessoa, `app_publish`: o HTML, o backend e os objetos entram no ar juntos.

- Uma `query` só lê. Gravar (`ctx.app.object(key).create`, `update`, `archive`, e o CRM por `ctx.nexo`) só numa `action`.
- Os objetos privados do app (`custom:app:*`) não aparecem em Registros nem em outra ferramenta. Quando a empresa precisar do dado fora do app (CRM, painéis ou automações), declare o objeto com `scope: "company"` (publicar cria o objeto personalizado da empresa) ou use o campo certo do CRM. O app também pode ser embutido na página de uma Conta ou de um Negócio quando o fluxo for contextual ao registro.
- `sources` lista os nomes das fontes, e o código lê com `ctx.db.query({ database, sql, params })`, `ctx.bigquery.query({ source, sql, params })` ou, para a fonte do CRM conectado (exclusiva de Nexo Apps, só Admin para montar e publicar), `ctx.crm.request({ method, path, query, body })`, sempre só leitura. Antes de usar `ctx.crm.request`, leia `source_get` da fonte (bloco `crm`) para ver rotas permitidas, métodos, limites de página e permissões disponíveis; prefira `ctx.nexo` para dados já espelhados. Publicar libera a fonte para o app: quem o abre vê o que ele mostra sem ter a fonte — no caso da fonte do CRM conectado, ela não aplica o alcance nem os campos escondidos do perfil no Nexo, então deixe isso claro ao publicar ou ampliar o público. Desconectar o CRM ou pausar a fonte corta as leituras e o cache na hora.
- `connectors: [{ "connector": "<nome ou id>", "operations": ["<consulta>"] }]` deixa o código chamar `ctx.connectors.query(conector, operacao, args)`; com `"script": true`, `ctx.connectors.script(conector, args)`. Só leitura, com Integrações para montar e publicar; quem abre o app não precisa dela.
- `ai: ["ask"]` deixa o código pedir ao Nexo com `ctx.ai.ask`: decidir entre opções, ler campos de um texto ou escrever um texto, com o que a empresa ensinou a ele. Uma visualização que chamava uma IA por fora passa a pedir por aqui, sem chave. Gasta a franquia de IA da empresa.
- Publicar nunca apaga um campo nem troca o tipo dele: para mudar o tipo, crie outro campo.
- `app_update` com `pausado: true` para as operações do app, sem despublicar; no ar, depois do sim da pessoa na conversa.
- `app_update` com `apagar: true` apaga o app para sempre, com as versões e o ícone, só fora do ar e sempre depois do sim da pessoa na conversa. No ar, tire-o do ar antes (`app_update` com `despublicar`).

### As chamadas de outro sistema viram operações de um conector

- Ache cada `fetch(...)` e cada chamada de backend da visualização original.
- Escreva ou ajuste um conector no Nexo Connect com uma operação `query` para cada leitura e uma `action` para cada escrita (o guia `nexo-connect` mostra como).
- Toda chave ou token vai para `ctx.secret('NOME')` no conector, e o host externo é aprovado pela pessoa, como qualquer mudança do conector. Nenhuma chave fica no HTML.

## 2. O HTML fala com o Nexo pela ponte `window.nexoApp`

A ponte já existe quando o seu script roda. A operação do backend do app é chamada pela chave dela, e a de um conector, por `<connectorId>:<chave da operação>`. Os argumentos vão num objeto:

```js
// do backend do app
const { output } = await window.nexoApp.query('listar', { situacao: 'aberta' });
await window.nexoApp.action('registrar', { pedido: '123' });

// de um conector
const ERP = '<connectorId>'; // o id do conector no Nexo Connect
const { saida } = await window.nexoApp.query(`${ERP}:listar_pedidos`, { desde: '2026-12-01' });
const criado = await window.nexoApp.action(`${ERP}:criar_pedido`, { cliente: 'ACME' });
const pessoa = await window.nexoApp.user(); // quem abriu: { userId, name, email, seat, profiles }
```

- O resultado vem em `output` no backend do app e em `saida` num conector, tanto em `query` quanto em `action`.
- A `action` do backend grava na hora, sem confirmação. Na prévia da versão em edição ela é um ensaio: responde `planned: true` e não grava nada.
- A `action` de um conector abre a confirmação do Nexo antes de gravar: não ponha outra sua. É uma por vez.
- Erro chega como exceção, com `message` pronta para mostrar à pessoa e `code`. Se a pessoa desiste na confirmação, o `code` é `action_cancelled`: volte ao formulário sem mostrar erro. Depois de gravar, leia de novo.
- O Nexo já avisa a pessoa quando o app está pausado, passou do limite por minuto ou não está mais liberado para ela.
- A permissão de cada operação de conector chamada direto da tela continua valendo para quem abriu o app. Pelo backend, com `connectors`, não: quem abre vê o que o app mostra.
- Depois de uma `action` de conector, o que o backend leu desse conector pode levar o prazo do cache para mudar: avise na tela.
- Se a leitura falhar, mostre o erro; nunca troque por dado de exemplo num app publicado.
- O app não alcança a rede: `fetch`, `WebSocket`, imagem de fora, formulário enviado para outro endereço, link para outro site e `<iframe>` não funcionam. Imagem e fonte só embutidas (`data:` ou `blob:`). Nenhum CDN carrega. As bibliotecas que existem são as que o Nexo serve, pelo endereço exato: `/app-libs/chart-4.6.3.js` (Chart.js, `window.Chart`) e `/app-libs/tailwind-3.4.17.js` (Tailwind). Outra biblioteca vai escrita dentro do HTML, no limite de 512 KB.
- O app abre no Chrome e no Edge a partir da versão 83 (com tranca nativa a partir da 152), no Firefox a partir da 148, no Safari do Mac a partir da 26 e em qualquer navegador do iPhone e do iPad com iOS ou iPadOS 26 ou mais novo. Em versões mais antigas ou outros navegadores sem suporte à vedação a pessoa vê um aviso no lugar dele: não escreva código para eles. A tela tem que servir no celular: botão fácil de tocar e nada que só apareça ao passar o mouse.
- WebRTC (`RTCPeerConnection`), `preconnect`, `dns-prefetch`, `prefetch`, `prerender` e `speculationrules` não funcionam em app nenhum, e publicar recusa a versão que os usa. Não ponha `<link>` de fonte do Google: a fonte da marca já vem. Nos navegadores em que o Nexo veda o app (Chrome/Edge antes do 152, Firefox, Safari, iPhone e iPad), `<link>`, `<iframe>`, `<object>`, `<meta http-equiv="refresh">`, `window.open`, `window.navigation` e `document.write` não existem, e um link só funciona com `href` de `#`: o endereço de fora some.

## 3. Escreva HTML simples: o Nexo põe os componentes e a marca da empresa

Ao abrir o app, o Nexo troca os controles do navegador pelos componentes dele e aplica o design system da empresa, tirado do site dela (cores, fontes, cantos e sombra). Sem identidade visual, valem as cores do Nexo. Por isso, não escreva menu, calendário, balão nem paleta próprios, e não traga biblioteca para isso.

**Controles.** Use o nativo, com `<label>` ou `aria-label`. O seu código continua lendo e escrevendo no elemento nativo (`value`, `selectedIndex`, `selectedOptions`, `option.selected`, `disabled`, eventos `input` e `change`), e `required`, `FormData` e `form.reset()` funcionam:

| Escreva | A pessoa vê |
| --- | --- |
| `<select>` | o menu do Nexo, com busca quando a lista passa de 20 opções |
| `<select multiple>` | a escolha múltipla com marcas, boa para filtro; o nome do campo já aparece no botão, então use `aria-label` e não repita um rótulo em cima |
| `<input type="date">` (`min`, `max`) | o campo `dd/mm/aaaa` com o calendário do Nexo; `value` segue `AAAA-MM-DD` |
| `title="..."` em qualquer elemento | o balão do Nexo |
| `<input type="search">` | a barra de busca do Nexo |
| `<button data-nexo="principal">` | o botão na cor da marca, um por tela ou janela; `data-nexo="perigo"` para o que apaga |
| `<button>`, `<input>`, `<textarea>`, `<table>`, `<h1>` a `<h4>`, `<dialog>`, `<main>` | a base do Nexo, que o seu CSS pode mudar |
| `<div data-nexo="cartao">` | o cartão |
| `<span data-nexo="selo" data-tom="bom">` | o selo de situação; `data-tom` é `bom`, `atencao` ou `critico`; situação neutra (em andamento, cancelado) fica sem `data-tom`, e `marca` é só destaque, porque a cor da marca pode ser vermelha |

- Formulário em janela: use `<dialog>` com `showModal()`. Menu, calendário e balão funcionam dentro dele.
- Elemento ou `<option>` criado depois por JavaScript também entra. Controle escondido pelo app (`hidden` ou `display: none`) some junto com o componente.
- O seu CSS cuida de layout (grade, espaço, largura, alinhamento). Cor, borda e fonte de `<select>` e de data são do componente.

**Cores, fontes e formas.** Nunca escreva cor fixa em hex. Use as variáveis, que já mudam com a empresa e com o tema claro ou escuro:

| Papel | Variável |
| --- | --- |
| fundo da página, do cartão e suave | `--color-bg`, `--color-surface`, `--color-surface-2` |
| texto, secundário e de apoio | `--color-ink`, `--color-ink-2`, `--color-ink-3` |
| linha | `--color-rule`, `--color-rule-soft` |
| marca e o texto sobre ela | `--color-brand`, `--color-on-brand` |
| marca suave e o texto sobre ela | `--color-brand-soft`, `--color-brand-ink` |
| link | `--color-link` |
| bom, atenção e crítico, com o fundo suave | `--color-good`, `--color-warn`, `--color-crit` e os mesmos com `-soft` |
| séries de gráfico, na ordem de destaque | `--color-s1`, `--color-s2`, `--color-fc3`, `--color-fc4` |
| fonte do texto e do título | `--font-sans`, `--font-display` |
| cantos e sombra | `--radius-control`, `--radius-card`, `--elev-card` |

- Para gráfico, ponha `<script src="/app-libs/chart-4.6.3.js"></script>` antes do código que usa `new Chart(...)`.
- Gráfico em canvas não entende `var()`: leia a cor com `getComputedStyle(document.documentElement).getPropertyValue('--color-s1').trim()`.
- O tema vem em `data-nexo-theme="light"` ou `"dark"` no `<html>`. Com as variáveis, o app não precisa olhar para ele, e nunca use `prefers-color-scheme`.
- Uma visualização migrada mantém o layout e o conteúdo; troque as cores fixas pelas variáveis, e os menus, calendários e balões próprios pelos controles da tabela.
- Números alinhados à direita. Cor de situação (`good`, `warn`, `crit`) só para situação, não como enfeite.

**Tailwind** não é preciso. Se a visualização já usa, desligue o reset dele, que apagaria a base do Nexo, e aponte as cores para as variáveis:

```html
<script src="/app-libs/tailwind-3.4.17.js"></script>
<script>
  tailwind.config = {
    corePlugins: { preflight: false },
    theme: {
      extend: {
        colors: { ink: 'var(--color-ink)', ink2: 'var(--color-ink-2)', surface: 'var(--color-surface)', rule: 'var(--color-rule)', brand: 'var(--color-brand)' },
        borderRadius: { card: 'var(--radius-card)' }
      }
    }
  };
</script>
```

Um começo completo:

```html
<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8">
    <title>Pedidos</title>
    <style>
      .filtros { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 20px 0 16px; }
      .numero { text-align: right; }
    </style>
  </head>
  <body>
    <main>
      <h1>Pedidos do ERP</h1>
      <div class="filtros">
        <input type="search" id="busca" placeholder="Buscar cliente" aria-label="Buscar cliente">
        <select id="filial" aria-label="Filial" multiple><option>Porto Alegre</option><option>Curitiba</option></select>
        <input type="date" id="desde" aria-label="Desde">
        <button data-nexo="principal">Novo pedido</button>
      </div>
      <div data-nexo="cartao">
        <table>
          <thead><tr><th>Cliente</th><th>Situação</th><th class="numero">Valor</th></tr></thead>
          <tbody id="linhas"></tbody>
        </table>
      </div>
    </main>
  </body>
</html>
```

## 4. Subir e publicar

Pela `nexo` CLI:

1. `nexo apps create <slug> --name "Painel de estoque" --file app.html` cria o app com o HTML e a prévia, sem publicar.
2. `nexo apps push <app> [app.html] --base-seq <headSeq> [--manifest manifest.json --code backend.ts]` grava uma versão nova (HTML, backend `manifest`+`code`, ou ambos juntos) sobre a `headSeq` lida. Outra gravação no meio recusa com `409`: rode `nexo apps get <app>` (ou `--out-dir <pasta>` para baixar HTML + manifesto + código) e tente de novo.
3. `nexo app-backend-rehearse --app-id <id> --operation <chave> [--args '<json>']` ensaia uma operação do backend em edição como a pessoa conectada, sem gravar nada (obrigatório antes de publicar um backend).
4. `nexo apps open <app> --preview` abre a prévia. Acrescente `--seq <n>` para rever uma versão ou `--json` para receber o `previewLink` sem abrir o navegador. `nexo apps push <app> --restore-seq <n> --base-seq <headSeq>` retoma a versão inteira como rascunho.
5. `nexo apps update <app> --teams <id> --users <id>` muda título, slug ou quem abre.
6. `nexo apps publish <app> --seq <n>` pede a publicação e mostra o que muda. Quem confirma é a pessoa: num terminal interativo, digitando o nome do app. Fora dele, rode com `--json`, mostre `title` e as `changes` e, só com o sim explícito dela nesta conversa depois da prévia, execute o `confirmCommand` (`nexo connect confirmar <id>`); se ela disser não, o `refuseCommand`. `nexo apps unpublish <app>` tira do ar, com o mesmo sim, e `nexo apps update` também o pede quando o app já está no ar.
7. `nexo apps open <app>` abre o app publicado.
8. `nexo apps delete <app>` apaga para sempre um app fora do ar, com todas as versões e o ícone. Pede o mesmo sim da pessoa, e a prévia diz que não há como desfazer. Com o app no ar, o Nexo recusa: rode antes `nexo apps unpublish <app>`.

Quando a pessoa pedir a publicação pelo MCP do Nexo Connect, siga `app_create` → `app_version_write` (com `baseSeq`) → `app_update` (`allowedProfileIds`, `allowedTeamIds`, `allowedUserIds`) → `app_publish_preview`, que pede a publicação. Mostre o que muda e siga o próximo passo que o pedido traz: só a pessoa confirma, e `app_publish` com o `confirmation.token` diz em que pé está. Com o app no ar, `app_update` espera o mesmo sim.

O ícone (PNG, 128 px de lado ou mais, até 512 KB) muda em `app_update`: `iconPng` com o PNG em base64; `iconFromUrl` com o endereço `https` de um PNG, que o Nexo baixa; `iconPng: null` tira o ícone. SVG e JPG são recusados: converta para PNG antes.

Depois de confirmar que o app está publicado, entregue o `fullScreenLink` (`/apps/<slug>/full-screen`): o app em tela cheia, sem o Nexo em volta, como coisa dela. O `link` é a página do app no Nexo, para editar e configurar.

## 5. Conferir no ar

Abra o app no tema claro e no escuro. Na primeira versão gravada por uma empresa sem identidade visual, o Nexo lê o site dela em segundo plano: se as cores ainda forem as do Nexo, reabra em alguns minutos. A marca se ajusta na tela Identidade visual, que abre pela busca do topo do Nexo (Ctrl K).

Depois, abra `/apps/<slug>` com uma pessoa que deve ver o app e com uma que não deve, e confira as leituras e os formulários. Sem perfil, equipe ou usuário na lista, só o dono, o admin e quem tem Integrações abrem o app.
