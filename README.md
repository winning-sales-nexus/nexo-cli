# Nexo CLI

A CLI do [Nexo](https://nexo.winningsales.com.br) para quem desenvolve sobre a plataforma: a API pública no terminal, o Nexo Connect e os painéis como arquivos no seu repositório, e a documentação e as skills do produto para a sua IA (Claude Code, Cursor, Codex).

A documentação completa fica em [docs.nexo.winningsales.com.br](https://docs.nexo.winningsales.com.br).

## Instalar

```sh
npm install -g @winning-sales/nexo
nexo --version
```

Precisa do Node 20.11 ou mais novo.

## Entrar

```sh
nexo login
```

A CLI abre o Nexo no navegador. Você entra com a sua conta, escolhe o que a CLI pode fazer e autoriza; o navegador devolve o acesso para a CLI, que fica guardado em `~/.config/nexo/credentials.json` (`0o600` em Linux/macOS; veja [Segurança e privacidade](#segurança-e-privacidade)) e se renova sozinho. A conexão aparece como **Nexo CLI** em Configurações › Conexões › IA e API, e `nexo logout` a revoga.

Um login novo encerra o anterior da mesma pessoa. Para usar a CLI em mais de uma máquina ao mesmo tempo, num servidor sem navegador ou no CI, use um token pessoal, criado em **Configurações › Conexões › IA e API**:

```sh
nexo login --token                  # cola o token, sem mostrá-lo na tela
nexo login --with-token < token.txt # lê do stdin
NEXO_TOKEN=nexo_pat_... nexo whoami # sem login, pelo ambiente
```

| Opção                  | O que faz                                                   |
| ---------------------- | ----------------------------------------------------------- |
| `--scopes a,b`         | pede só esses escopos no navegador (padrão: os do Nexo)     |
| `--no-browser`         | só mostra o endereço para você abrir                        |
| `--api-url <url>`      | entra numa API em outro endereço (só https fora da máquina) |
| `-p, --profile <nome>` | guarda e usa mais de um login, um por perfil                |

Escopo restrito (`automations:write`, `context:write`, `connectors:write`, `access:admin`, `crm:schema`) só vem quando pedido pelo nome. Se faltar, o 403 mostra o comando exato: `nexo login --scopes "<os que você já tem> <o que falta>"`.

## Comandos

```sh
nexo whoami                      # quem está conectado, empresa, escopos e validade
nexo api deals                   # GET /v1/deals
nexo api deals -X GET -f limit=5 # campos viram query string no GET
nexo api crm/dashboards/catalog -X GET -f text=receita -F limit=5           # -F manda o número como número
nexo api connect/connectors --input conector.json                         # corpo de um arquivo (ou - para o stdin)
nexo logout                      # remove o perfil desta máquina
```

`-f` manda o valor como texto; `-F` entende número, `true`, `false`, `null` e JSON. Com campos e sem `-X`, o método é POST, como no `gh api`.

`--json` deixa toda saída em JSON, e o erro sai no stderr como o `problem+json` da API.

## Comandos do catálogo (gerados)

Toda ferramenta do catálogo do Nexo (a mesma do MCP e do assistente) vira um comando, gerado do manifesto do `GET /v1/tools`. Uma ferramenta nova no Nexo aparece em `nexo --help` sem versão nova da CLI. O manifesto é o do seu token: quem define o que aparece é o seu perfil, não a CLI.

```sh
nexo tools                                   # as ferramentas que você alcança e o comando de cada uma
nexo deals find                              # deals_find
nexo deals brief <dealId>                    # deal_brief; o id obrigatório também vai como argumento
nexo my-day                                  # my_day
nexo access members                          # access_members (Nexo Admin)
nexo deals-find                              # o nome inteiro da ferramenta, com hífen, sempre funciona
nexo tool deal_brief --input entrada.json    # qualquer ferramenta pelo nome, com a entrada em JSON (ou - para o stdin)
nexo tool skill_load --server admin          # --server quando o nome existe em mais de um servidor
```

- **Nomes.** `deals_find` e `deal_brief` viram `nexo deals find` e `nexo deals brief`; uma ferramenta sozinha no grupo vira `nexo my-day`; a que dá nome ao grupo vira `<grupo> show` (`nexo dashboards show`), e o grupo sozinho só mostra a ajuda. Uma ferramenta com nome de comando da CLI (`help`, `tool`, `tools`) fica em `nexo tool`. `nexo <nome-com-hífen>` vale sempre, para qualquer perfil. Quando um comando escrito à mão já ocupa o nome, a ferramenta fica em `nexo tool <nome>` (`nexo tools` mostra qual).
- **Opções.** Saem do `inputSchema`: cada campo vira `--campo-com-hifen`, com a descrição, as escolhas e o "(obrigatório)" do schema. Lista se repete (`--partes raio_x --partes proximo_passo`); objeto vai em JSON. `--input <arquivo>` dá a entrada inteira, e as opções vão por cima.
- **Escrita.** Igual ao MCP. Uma ferramenta que devolve prévia mostra a prévia, pede o sim e chama de novo com o `confirmationToken` (que vale uma vez). Uma escrita que grava direto mostra a entrada e pede o sim antes. Para script, depois do sim da pessoa, use `--yes`. `nexo tool` com um nome fora do catálogo carregado (o catálogo não veio, ou a ferramenta não está no seu alcance) trata a chamada como escrita: avisa e pede o sim. O desfazer é a própria ferramenta (por exemplo `nexo access undo <changeSetId>`).
- **Saída.** Em texto, o resultado do MCP (JSON identado, links como `título: uri`); com `--json`, o resultado inteiro (`content`, `structuredContent`, `isError`). Uma recusa sai com o motivo da API e o código de saída do status (403 → 4).
- **Cache.** O manifesto fica em `~/.config/nexo/tools/`, um por perfil e endereço da API. Cada execução pergunta com `If-None-Match`; nada mudou, a API responde 304 e a CLI usa o do disco. Sem rede, usa o do disco. Uma ferramenta de forma inesperada no manifesto é ignorada, e o comando escrito à mão nunca depende do catálogo para rodar.
- **Comandos à mão.** Ficam os locais: `login`, `logout`, `whoami`, `use`, `companies`, `features`, `api`, `docs`, `mcp setup`, `skills install` e os de arquivos (`init`, `pull`, `push`, `status`, `import`, PDF e DOCX). Os que repetem uma ferramenta (`brain`, `skills`, `documents`, `erp`, `context`, `crm`, `billing`, `agents`, `dashboards`, `automations` e o resto) ainda rodam, com um aviso que diz o comando gerado que faz o mesmo, e saem depois. Nenhum nome mudou.

## A documentação e a sua IA

```sh
nexo docs search escopo connectors:hosts
nexo docs show referencia-do-manifesto
nexo docs search "forecast" --online
nexo docs show notificacoes#lida-e-nao-lida --online
nexo skills install
nexo mcp setup --claude
```

- `nexo docs` lê a documentação do [site](https://docs.nexo.winningsales.com.br), embutida na versão da CLI, sem internet. `--online` lê a versão do ar.
- As **regras de negócio do Nexo** (como cada módulo se comporta: forecast, notificações, Radar, revisão, conta e acesso…) estão no `nexo docs`, como páginas da seção "Regras do produto"; `nexo docs show regras-de-negocio` traz o índice. A busca aponta a seção certa no formato `página#seção`, e `nexo docs show <página>#<seção>` devolve só aquela seção (o nome da seção, como a busca mostra, ou uma parte única do título). Página ou seção grande demais para uma resposta da sua IA (mais de 28 mil caracteres) vem com o começo e o índice das partes, para pedir uma de cada vez. Use `--online` para a versão mais nova das regras; a versão embutida que ainda não as tem avisa e manda repetir com `--online`.
- `nexo skills install` grava as skills de produto (API, Connect, painéis, automações) no projeto, para o Claude Code (`.claude/skills`), o Cursor (`.cursor/skills`) e o Codex e outros (`AGENTS.md` com `.nexo/skills`). Sem opção, detecta o que o projeto usa; `--all` grava nos três. Rode de novo depois de atualizar a CLI.
- Com login, `nexo skills install` também sincroniza as skills ativas do Cérebro no seu alcance (`GET /v1/brain/skills?status=active` — empresa, área, time e pessoais), **para a sua pasta** (`~/.claude/skills`, `~/.cursor/skills` ou `~/.codex/skills`) e nunca para o projeto, onde seriam commitadas. Cada skill leva o perfil no nome da pasta (`nexo-<perfil>-<skill>`); quem usa o Cursor junto com o Claude Code recebe cada skill uma vez só, na pasta do Claude Code. O `install` é incremental: compara id, camada e versão e só regrava o que mudou (as que não mudaram só têm a data renovada), e apaga o que saiu do alcance ou foi desligado. `nexo logout` apaga as do perfil. Sem login, ou sem rede, ficam as de produto, e a CLI diz por quê.
- Com rede, `nexo skills install` compara o hash das skills de produto que vêm com a CLI com o do `/docs/skills/index.json` e avisa quando estão velhas: atualize a CLI (`npm install -g @winning-sales/nexo@latest`) e rode `nexo skills install` de novo.
- Para listar, abrir, criar, editar, desligar, religar e remover skills do Cérebro, veja [Skills do Cérebro](#skills-do-cérebro).
- `nexo mcp setup --claude|--cursor|--codex` configura o MCP do Nexo, o do Nexo Admin e o do Nexo Connect no projeto, com o token lido de `NEXO_TOKEN`, fora do arquivo.

## Nexo Connect como código

```sh
nexo connect systems --category erp
nexo connect init clientes-erp --system omie
nexo connect push clientes-erp -m "primeira versão"
nexo connect secrets set OMIE_APP_KEY clientes-erp
nexo connect rehearse clientes-erp
nexo connect publish clientes-erp
nexo connect enable clientes-erp
```

O conector vive numa pasta do seu repositório: `connector.ts`, `manifest.json`, os tipos do SDK (`connect-sdk.d.ts`, baixados de `GET /v1/connect/sdk` da API da sessão, os mesmos que o Nexo roda; sem sessão ou sem rede, a CLI copia os que vêm com ela e avisa) para checar com `tsc`, e `nexo-connector.json` com o id e a versão de onde a pasta partiu. `pull` baixa um conector que já existe; `status`, `runs` e `run <id>` mostram o estado e as execuções (`run <id>` mostra também cada escrita no CRM externo, com o estado e o motivo da recusa).

Publicar, ligar e pausar mostram a prévia e pedem o sim. Fora de um terminal (numa IA ou num script), a CLI mostra a prévia e o comando para aplicar com `--confirm <token>`, que vale uma vez. O valor de um segredo só é digitado por uma pessoa num terminal (ou por `--stdin`, num script) e nunca volta pela API.

### Renomear, apagar e a agenda

```sh
nexo connect rename "Clientes do Omie" clientes-erp   # mostra o nome antigo e o novo; --description <texto> muda a descrição
nexo connect delete clientes-erp                      # prévia do Nexo; digite o nome do conector para apagar
nexo connect delete clientes-erp --confirm <token>    # num script: o token da prévia (-y não existe aqui)
```

`delete` apaga o conector sem volta e só vale para um conector pausado ou em rascunho; um conector ligado é recusado com a dica de `nexo connect pause`. A pasta local continua no disco.

O gatilho `cron` do manifesto tem duas formas: `{ "type": "cron", "everyMinutes": 60 }` e, em horário fixo no fuso da empresa, `{ "type": "cron", "at": "22:00" }` ou uma lista, `{ "type": "cron", "at": ["08:00", "18:00"], "days": ["mon", "fri"] }`. `nexo connect init` grava um `README.md` na pasta com as duas. A agenda muda no manifesto, com `push` e `publish`. `status` mostra a linha "Agenda" (a agenda e a próxima execução no fuso da empresa, ou "pausado", ou "sem agenda") e `list` a coluna "próxima".

### Versões, execuções e o resultado do ensaio

```sh
nexo connect versions clientes-erp                       # número, resumo, origem, quem e quando, ensaio limpo; marca a publicada e a em edição
nexo connect diff 1 3 clientes-erp                       # o que mudou no código e no manifesto (sem <para>, até a em edição)
nexo connect restore 1 clientes-erp                      # mostra a versão, pede o sim (ou -y) e reescreve connector.ts e manifest.json
nexo connect rehearse --operation pedidos --args '{"dias":3}'   # ensaia uma operação; --args aceita @arquivo.json
nexo connect rehearse --input chamada.json   # ensaia o webhook com uma chamada de exemplo: {"body":"<texto cru>","contentType":"...","headers":{},"query":{}}
nexo connect run-now clientes-erp                        # roda a versão publicada ao vivo: mostra, pede o sim (ou -y) e espera
nexo connect initial-load clientes-erp                   # a carga inicial, ao vivo; --no-wait só abre a execução
nexo connect undo <execução> clientes-erp                # prévia do Nexo; aplica depois do sim
nexo connect run <execução> --quiet                      # só o resumo
```

`restore` grava a versão antiga como uma versão nova, em edição (o que está publicado não muda) e reescreve a pasta. Se a pasta tem mudanças que não subiram, recusa sem chamar o Nexo, a não ser com `--force`. `run-now` e `initial-load` gravam no Nexo de verdade: mostram qual versão roda e que o `undo` leva de volta, e só abrem a execução depois do sim (`-y`, ou `--confirm` fora de um terminal). Um conector pausado responde `connect.not_enabled` e o comando sai com código diferente de zero.

`rehearse` e `run <id>` mostram, depois do resumo: os **logs do script** (hora, mensagem e `data` em JSON compacto), o **resultado da operação** (`output`) e **"Iriam para a quarentena (N)"** (objeto, chave, motivo e valores). Na tela os logs e o resultado são cortados em 20 linhas e a quarentena em 10 registros; `--json` traz tudo, sem corte, e `--quiet` só o resumo. Uma resposta antiga, sem esses campos, não quebra o comando.

### Registros retidos: quarentena e escritas no outro sistema

```sh
nexo connect quarantine clientes-erp                                  # os registros abertos: id, objeto, motivo, valores mascarados e execução
nexo connect quarantine fix <registro> --set cnpj=12345678000190      # mostra campo, valor de hoje e valor novo; pede o sim
nexo connect quarantine fix <registro> --file correcao.json           # o corpo do PATCH: { "values": {...}, "properties": {...} }
nexo connect quarantine discard <registro>                            # mostra o registro; pede o sim
nexo connect quarantine reprocess                                     # prévia do Nexo; aplica depois do sim
nexo connect writes clientes-erp                                      # as escritas retidas e os hosts confirmados
nexo connect writes confirm <escrita>                                 # prévia do Nexo; a escrita sai e não se desfaz
nexo connect write-hosts confirm api.erp.example.com.br               # confirma a escrita num host do manifesto
nexo connect write-hosts revoke api.erp.example.com.br                # revoga
```

Cada comando que muda algo mostra a prévia e pede o sim num terminal; `-y` aplica logo depois de mostrar. Fora de um terminal, a CLI mostra a prévia e o comando que aplica: `reprocess`, `writes confirm` e `write-hosts` com `--confirm <token>`, que vale uma vez; `fix` e `discard` (o `/v1` não tem prévia para eles, a prévia é montada pela CLI) com `--confirm`, sem token. Em `fix`, `--set campo=valor` mexe num campo nativo e `--set properties.chave=valor` numa propriedade; `true` e `false` viram booleano e o resto é texto (para outro tipo, use `--file`). Um campo fora do manifesto, ou um host que não é dele, volta como a recusa do Nexo, em português. Todos aceitam `--json`.

### Acesso do conector: hosts, segredos, OAuth, SFTP e e-mail

```sh
nexo connect hosts                                  # os hosts aprovados e os que esperam o sim de uma pessoa
nexo connect hosts approve                          # abre a tela do conector nos hosts e espera a aprovação (até 10 minutos); --no-wait só abre
nexo connect secrets list                           # cada segredo: preenchido ou faltando, e desde quando (nunca o valor)
nexo connect webhook                                # o endereço (que é a credencial), a autenticação declarada e os segredos que faltam
nexo connect webhook deliveries --limit 25          # as últimas chamadas ao webhook, com o desfecho (rodou, esperando, recusada, descartada) e o motivo; --before <id> pagina
nexo connect webhook rotate                         # troca o token do endereço: mostra o que muda e pede o sim (ou --yes); o endereço antigo para na hora
nexo connect oauth                                  # o app, o estado e até quando o token vale
nexo connect oauth authorize                        # abre a página do outro sistema e espera a volta (até 10 minutos)
nexo connect oauth client set --client-id <id>      # o app OAuth da empresa; o client secret é digitado sem eco ou vem por --stdin; pede o sim
nexo connect oauth client remove                    # volta ao app do Nexo; pede o sim
nexo connect sftp keys                              # a chave guardada de cada servidor, com a impressão digital
nexo connect sftp accept sftp.cliente.com.br --port 22   # mostra a impressão digital, pede o sim e apaga a chave antiga
nexo connect email                                  # o endereço e quem pode mandar para ele
nexo connect email renew                            # o anterior para de valer; pede o sim
nexo connect email files                            # os arquivos recebidos e os deixados de fora, com o motivo
```

**Aprovar host é da pessoa, na tela.** O token do `nexo login` nunca recebe `connectors:hosts`, e por isso a CLI não aprova nada sozinha: `hosts approve` mostra os hosts (cada um passa a receber as chamadas do conector com os segredos dele), abre a tela do conector já nos hosts, a pessoa aprova lá com a sessão dela, e a CLI só espera o host aparecer entre os aprovados e diz quais foram. Não precisa mais criar uma chave pessoal para isso; uma chave pessoal com `connectors:hosts` continua valendo, mas só com uma pessoa no terminal: a CLI mostra a prévia do `/v1` e a pessoa digita `aprovar` (ou o host) para aplicar. `hosts approve` não tem `-y` nem `--confirm`, e fora de um terminal vai sempre pela tela. Passou dos 10 minutos, a CLI sai com código 1. Num ambiente que a CLI não conhece, ela mostra o link e não abre o navegador.

**Nenhum valor secreto sai na tela nem no `--json`.** `secrets list` diz só se está preenchido. O client secret do `oauth client set` é digitado sem eco ou vem por `--stdin`. **O endereço do webhook (`/webhooks/connect/<token>`) é a credencial dele** (o token vai na URL; o Nexo não exige assinatura, e `auth` no manifesto é opcional, para exigir também cabeçalho, Basic ou HMAC): `webhook` e `webhook rotate` o mostram, e quem o tem pode chamar o webhook. `webhook rotate` mostra a prévia e pede o sim (`-y`, ou `--confirm <token>` fora de um terminal); com `--json` o stdout é um JSON só e nada troca sem `--yes`. O segredo do webhook agora é um segredo comum do manifesto (`nexo connect secrets set`). `oauth client set` e `remove` avisam que as autorizações do app anterior caem; `sftp accept` e `email renew` mostram o que muda. Os quatro pedem o sim num terminal (`-y`, ou `--confirm` fora de um terminal, só depois do sim da pessoa).

`oauth authorize` não conclui sem o navegador: a volta do outro sistema passa pela página do Nexo, no navegador em que a pessoa está logada. A CLI abre a página, espera o estado virar autorizado e diz "Autorizado". Sem app configurado para o sistema, ela abre a tela do conector no OAuth, onde a empresa traz o app dela. Todos aceitam `--json`.

### Agentes locais

O **agente local** é o programa instalado na rede da empresa que leva as chamadas até um ERP sem porta aberta. Os comandos são da empresa, não de uma pasta de conector.

```sh
nexo connect agents                      # id, conectado ou não, versão, último contato e os conectores de cada agente
nexo connect agents show <agente>        # um agente e o que a lista local dele alcança
nexo connect agents pair                 # abre a aba Agente local e espera até 10 minutos por um agente novo; --no-wait só abre
nexo connect agents pair --code          # com uma chave pessoal com connectors:hosts: gera o código e o mostra aqui (--name <nome>)
nexo connect agents revoke <agente>      # mostra a máquina e os conectores que dependem dela; o túnel é cortado sem volta; pede o sim (ou -y)
```

`pair` não gera o código por conta própria: com o token do `nexo login`, a pessoa gera o código na aba, com a sessão dela, e o usa na instalação do agente; a CLI só confere se um agente novo da empresa foi pareado depois do pedido e o mostra. A rota que gera o código pede `connectors:hosts`, então `--code` só funciona com uma chave pessoal que tenha esse escopo (senão a CLI sai com código 4 e aponta a aba). `revoke` não tem volta: para ter um agente de novo, instale outro com um código novo; fora de um terminal, aplique com `--confirm` só depois do sim da pessoa. Todos aceitam `--json`.

### A conversa com a IA do Connect

```sh
nexo connect build "ler os clientes do Omie"              # fora de uma pasta de conector: começa um conector novo
nexo connect build "traga também a cidade" clientes-erp   # numa pasta com conector: manda a mensagem na conversa dele
nexo connect build show clientes-erp                      # a conversa inteira: suas mensagens, as da IA e o que ela fez
nexo connect build fix <execução> clientes-erp            # pede a correção de uma execução que falhou
nexo connect build "..." --no-wait                        # só manda; acompanhe com build show
```

É a mesma conversa da tela do conector. `build` e `build fix` avisam numa linha (no stderr) que gastam a franquia de IA da empresa, mandam a mensagem e esperam a IA responder (até 10 minutos; passou disso, a CLI sai com código 1 e aponta `build show`). Mostram o id do conector e a vez, a resposta da IA, as versões que ela escreveu e a dica de `nexo connect pull <id> <pasta>` para trazer o código. Uma mensagem enquanto a IA ainda responde a anterior volta `connect.build_turn_in_progress`. `build fix` leva a execução inteira à IA (`-m` acrescenta um pedido) e só vale para uma execução que já terminou. Publicar a correção e reprocessar continuam com você. Todos aceitam `--json`.

## Operações de ERP: `nexo erp`

As consultas e as ações que um conector declara no manifesto (ler o estoque, incluir um pedido), para quem vende ou para um agente em nome dela. Vale a mesma regra de acesso do MCP: só aparece o que o seu perfil alcança.

```sh
nexo erp list                                                    # as operações: id, chave, tipo, conector, argumentos e guia do conector
nexo erp list estoque                                            # filtra por palavras
nexo erp query estoque_por_sku --args '{"sku":"CAD-001"}'        # roda uma consulta (--args aceita @arquivo)
nexo erp action incluir_pedido --args @pedido.json               # prévia do que seria gravado no outro sistema e o sim
nexo erp action incluir_pedido --args @pedido.json --confirm <token>
nexo erp note estoque_por_sku "Só o depósito 2."                 # nota da empresa na operação (até 500 caracteres)
nexo erp note estoque_por_sku --field sku "Em maiúsculas."        # ou num argumento ou campo de saída
nexo erp note estoque_por_sku --remove                           # apaga a nota
```

`<operação>` é o id (`<conector>:<chave>`) ou a chave; a chave é resolvida pela lista, e se existir em mais de um conector a CLI pede o id. `--args` é um objeto JSON e é recusado antes de chamar o Nexo se não for. Uma consulta mostra o resultado cortado em 20 linhas (`--json` traz tudo). Uma ação mostra a prévia e só aplica depois do sim num terminal; fora dele, mostra a prévia e o comando com `--confirm <token>` (vale 10 minutos e grava uma vez, com os mesmos `--args`). Não existe `-y` aqui: gravar no sistema do cliente pede o sim da pessoa. O mesmo token de novo devolve a resposta da primeira vez, avisando que nada foi gravado de novo. `nexo erp note` mostra o texto de antes e o de depois e pede o sim (não existe `-y`: o assistente lê a nota como verdade da empresa; fora de um terminal a CLI mostra o comando e não grava, e `--confirm` aplica o que a prévia mostrou); a nota é da empresa e serve a todos que usam a operação, e `list` a mostra junto de cada operação. Erros: operação não encontrada (aponta `nexo erp list`), empresa sem o Nexo Connect no plano, e ERP fora do ar (diz que é o outro sistema, não o Nexo).

## Nexo Apps: `nexo apps`

Páginas HTML da empresa (painéis, formulários) servidas pelo Nexo em `/apps/<endereço>`, atrás do login, com os dados vindos das operações do Nexo Connect. Quem abre cada app é decidido por perfil, equipe e usuário; sem nenhum, só administradores.

```sh
nexo apps list                                             # os apps: versão publicada, a mais nova e o link
nexo apps create vendas --name "Painel de vendas" --file vendas.html   # cria fora do ar, com a primeira versão
nexo apps get vendas --out vendas.html                     # grava o HTML da versão mais nova e diz a versão lida
nexo apps push vendas vendas.html --base-seq 3 -m "tabela nova"        # versão nova; recusa se alguém gravou depois da 3
nexo apps publish vendas                                   # prévia do Nexo e o sim; fora de um terminal, o comando com --confirm <token>
nexo apps update vendas --profiles <id>,<id> --users ""    # nome, descrição, endereço ou quem abre (a lista troca a atual)
nexo apps open vendas                                      # abre /apps/vendas no navegador (--no-browser só mostra o link)
nexo apps unpublish vendas                                 # tira do ar; as versões ficam
```

`<app>` é o endereço ou o id. `push` grava o arquivo (até 512 KB) como versão nova e o que está no ar não muda até `publish`. Com `--base-seq`, a versão que você leu (o `get --out` mostra o comando certo), o Nexo recusa a gravação se outra pessoa ou IA gravou uma versão depois, e a CLI diz qual é a mais nova e como juntar as mudanças; sem ele, grava sobre a mais nova do momento e avisa. `publish` mostra a prévia do Nexo e publica depois do sim num terminal (`-y` aplica logo depois de mostrar); fora dele, mostra o comando com `--confirm <token>`, que vale 10 minutos para a mesma pessoa e a mesma versão. `--seq` publica uma versão anterior. `unpublish` não tem prévia no `/v1`: mostra o que muda e aplica com `-y`, ou com `--confirm` fora de um terminal, depois do sim da pessoa. Ler pede `context:read`; criar, gravar, mudar e publicar pedem `connectors:write`. Todos aceitam `--json`. O ícone do app se sobe na tela do app no Nexo.

## As automações

```sh
nexo automations catalog
nexo automations entities lead
nexo automations init boas-vindas --name "Boas-vindas ao negócio novo"
nexo automations push boas-vindas -m "primeira versão"
nexo automations publish boas-vindas
nexo automations runs boas-vindas --state failed
nexo automations events lead <registro>
```

A regra vive em `automation.json` (nome, reentrada e o documento com os passos e as ligações). `push` cria a automação ou salva o rascunho, sem mudar o que está no ar, e mostra todos os problemas que impedem publicar. `publish` mostra o que vai ao ar e pede o sim; fora de um terminal, só publica com `--yes`. Também atende por `nexo flows`.

Os gatilhos genéricos (`entidade.criada`, `entidade.alterada`, `entidade.apagada`) escutam qualquer entidade: `nexo automations entities` mostra as entidades e os campos, e `nexo automations events lead <registro>` mostra o que o Nexo guardou do registro (operação, nomes dos campos que mudaram, origem e despacho) para depurar uma regra que não disparou. Uma alteração segura uma janela de 24 h: as seguintes do mesmo registro não disparam de novo, e a prévia do `publish` e o `runs` mostram isso. `get`, `versions` e `restore` completam o ciclo.

Os escopos de automação vêm pelo login do navegador, pedidos pelo nome: `nexo login --scopes <os seus>,automations:write`.

## Painéis como código

```sh
nexo dashboards catalog --text receita
nexo dashboards pull <id> comercial
nexo dashboards push comercial -m "gráfico de receita por vendedor"
nexo dashboards run <relatório> comercial
```

O painel vive em `dashboard.json`: o painel, as abas, as seções e os relatórios (consultas, apresentação, posição na grade e quem vê). `push` compara a pasta com o painel no Nexo, manda só o que mudou e mostra a prévia, com cada relatório já conferido e rodado pelo servidor. Salva depois do sim; fora de um terminal, mostra o `nexo dashboards save <prévia>` para rodar depois do sim. Depois de salvar, a pasta passa a usar os ids do Nexo. Também atende por `nexo paineis`.

## Propostas e contratos

```sh
nexo documents templates --agent proposal
nexo documents templates add modelo.pptx --agent proposal
nexo documents questionnaire --agent proposal --deal <negócio> --template <modelo> -o respostas.json
nexo documents create --answers respostas.json
nexo documents revise <documento> --request "deixa mais direto"
nexo documents accept <documento>
nexo documents pdf <documento> -o proposta.pdf
nexo documents negotiate <documento> --person "Renata Lima <renata@cliente.com.br>" --approver renata@cliente.com.br
```

A jornada da proposta e do contrato, a mesma do app: o modelo, o questionário, o documento escrito, as versões e as saídas. `--agent` é `proposal` ou `contract`. Também atende por `nexo documentos`.

- **Modelos.** `templates` lista os que você pode usar; `templates add <arquivo>` envia outro (proposta: PDF, PPTX, DOCX ou HTML; contrato: DOCX, PDF ou HTML) e espera o Nexo ler; `templates download <modelo>` baixa o arquivo de origem. Sem modelo nenhum, é preciso enviar um.
- **Questionário.** `questionnaire` imprime os blocos e os campos, cada um com o valor que o Nexo já sabe, a fonte e o que falta. Ler as calls e o WhatsApp do negócio usa a IA e conta no limite da empresa: `--no-reading` traz só o cadastro. Com `-o respostas.json`, grava o arquivo de respostas: edite o `text` de cada resposta (o `path` é o endereço do campo; o resto é só para ler). Num contrato, ponha ou tire um item de um grupo em `groups`, como `{ "group": "testemunhas", "action": "add" }` ou `{ "group": "testemunhas", "action": "remove", "item": 2 }` (a posição conta a partir de 1; sem `item`, sai o último), e responda os campos dele pelo `path` (`testemunhas.2.nome`).
- **Escrita.** `create` manda as respostas, pede a escrita ao Nexo e espera a versão ficar pronta, mostrando a situação; `--no-wait` devolve os ids na hora e `nexo documents get <documento>` acompanha. O negócio e o modelo vêm do arquivo de respostas, ou de `--deal` e `--template`. Só segue para o Nexo a resposta que difere do que ele já preenche sozinho. Resposta obrigatória faltando, ou que não cabe no tipo do campo, sai com a lista e código de saída 1, e nada é escrito. Com `--document arquivo.html`, você manda o documento já escrito: o Nexo limpa o HTML e confere valores, datas e prazos contra as respostas, sem rodar a IA; reprovado, a CLI mostra o que não bateu e nada é guardado. No contrato, `--adaptations arquivo.json` leva a lista do que foi tirado ou adaptado em relação ao modelo (`kind`: `removed`, `adapted` ou `requested`; `clause`; `note`). Sem limite de IA no ciclo da empresa, a escrita pelo Nexo responde 429 e nada é escrito; mandar o documento já escrito com `--document` não usa a IA.
- **Versões.** `revise` pede uma versão nova com o pedido como você diria, e a anterior fica no histórico. Para mudar uma resposta, gere o arquivo com `questionnaire --revising <documento> -o respostas.json` e mande com `revise <documento> --answers respostas.json`; `revise <documento> --document arquivo.html` manda a versão nova já escrita. Um documento só escreve uma versão por vez: com outra ainda saindo, a API responde 409. Uma versão que não passa na conferência não sai: a CLI mostra o que não bateu e sai com código 1.
- **Saídas.** `accept` aceita a versão da proposta, que deixa de ser rascunho (o contrato não tem este passo). `pdf` e `docx` baixam o arquivo da versão; o DOCX é só do contrato. `--version-number <n>` escolhe outra versão que não a atual.
- **Negociação.** `negotiate` mostra quem vai receber o e-mail com o link e pede o sim; fora de um terminal, só envia com `--yes`. `--person` se repete, até 10 pessoas, e `--approver` diz quem dá o de acordo que encerra a negociação.

O token precisa de `context:read` para ler e para baixar o PDF e o DOCX, `conversations:read` para o questionário e `deals:write` para enviar modelo, escrever, aceitar e negociar. Vale a visibilidade do app: o vendedor vê os negócios dele e os documentos que criou.

## A análise do negócio e os artefatos

```sh
nexo deals analysis <negócio>                        # gera (ou atualiza) a análise e mostra o link para abrir e o aiState
nexo deals analysis <negócio> --brief "o que trava o fechamento"
nexo artifacts list --deal <negócio> --kind analysis # os artefatos do negócio, com a versão atual
nexo artifacts get <artefato>                        # o artefato com as versões
nexo artifacts get <artefato> --version-number 2     # uma versão, com o link para abrir (a análise fica num arquivo)
```

`deals analysis` cria a análise na primeira vez e uma versão nova a cada pedido; o `aiState` diz como a IA terminou (`written`, ou `fallback_*` quando a página saiu só com os números do Nexo; nesse caso, e se já havia uma versão com a leitura da IA, nada é gravado e a CLI avisa). O link `view` abre a página no navegador e vale 5 minutos. Dá 404 para o negócio que você não vê, 403 se o seu Editar de Negócios não alcança o dono e 409 se já há uma análise sendo gerada. `artifacts` só lê. A pessoa só vê o que a regra de Documentos deixa. O token precisa de `dashboards:write` para gerar e de `context:read` para listar e ler. Também atendem por `nexo negocios analise` e `nexo artefatos`. (`--version-number` e não `--version`, que é a versão da CLI.)

## Funis do CRM

```sh
nexo crm pipelines list                       # funis de qualquer CRM, com papel, sugestão do Nexo e se entram na análise
nexo crm pipelines list --type deal           # filtra por tipo: deal ou lead
nexo crm pipelines role <id> sales            # define o papel: pre_sales, sales, post_sales ou out
```

`list` mostra todos os funis da empresa com id, tipo (`deal` ou `lead`), papel atual (`pré-vendas`, `vendas`, `pós-venda` ou `fora`), origem (escolhido por um admin ou sugestão do Nexo), se entra na análise e a contagem de registros abertos quando disponível. Precisa do escopo `context:read`.

`role` define o papel de um funil (`pre_sales`, `sales`, `post_sales` ou `out`); só funis de vendas (`sales`) entram na análise (o de pós-venda é lido como carteira de clientes, com o módulo Pós-venda ligado), e a escolha manual prevalece sobre a sugestão do Nexo. Só administrador, com o escopo restrito `crm:schema` (`nexo login --scopes <os seus>,crm:schema`). Ambos aceitam `--json`.

## Cérebro: afirmações, avisos e importação de materiais

```sh
nexo brain index                                                       # contagens por camada, áreas, times, avisos e resumo das afirmações ativas
nexo brain list                                                        # lista todas as afirmações ativas no seu alcance
nexo brain list orcamento --kind norm --level company                  # busca híbrida (sem acento + significado) com filtros
nexo brain show <afirmação>                                            # afirmação completa, fontes e histórico de revisões (versão, ids de revisão e rodada)
nexo brain create --kind norm --level company --text "Desconto máximo de 10%" --rule-subject discount --rule-limit "10%" --rule-approver "Diretoria"
nexo brain create --kind fact --level area --scope <área> --title "Prazo" --text-file nota.md --topic implantação
nexo brain edit <afirmação> --expected-version 1 --text "Desconto máximo de 12%"   # edição com controle de versão (CAS); --status active|disabled liga/desliga
nexo brain publish <afirmação> --expected-version 2                    # publica afirmação ativa da empresa para clientes (só administrador)
nexo brain unpublish <afirmação> --expected-version 3                  # revoga para uso apenas interno (só administrador)
nexo brain undo <afirmação> --expected-version 4 --revision <revisão>  # desfaz uma revisão (ou --consolidation-run <rodada> para uma rodada da consolidação)
nexo brain notices                                                     # avisos de conflito gravados pela consolidação no seu alcance
nexo brain import <pasta> --scope company                              # sobe documentos (Base) e skills (SKILL.md, skill.markdown, skill.txt) para a empresa; --scope area --area <área> para uma área
nexo brain import <pasta> --scope company --external --topic preço --yes --json   # documentos também para clientes, com tópicos; skills nascem ativas em /v1/brain/skills; sem perguntar, com o resultado cru
```

Os comandos consomem direto a fachada unificada `/v1/brain/*` (o mesmo contrato e o mesmo alcance da tela, do Copiloto e do MCP), sem filtragem local. Ler (`index`, `list`, `show`, `notices`) pede `context:read`; escrever (`create`, `edit`, `publish`, `unpublish`, `undo`, `import`) pede `calibration:write` e pessoa autenticada com permissão na camada (`publish` e `unpublish` exigem também perfil Administrador na camada `company`). Atende também por `nexo cerebro`.

- **Busca e filtros.** `list [busca...]` aceita `--kind` (`norm`, `fact`, `manner`), `--level` (`company`, `area`, `team`, `person`), `--scope <id>`, `--origin` (`human`, `source`, `inferred_team`, `inferred_customer`), `--audience` (`internal`, `external`), `--status` (`active`, `disabled`, `superseded`, `expired`), `--subject-type` (`company`, `account`, `contact`, `user`), `--subject-id <id>` e `--limit <n>`. Sem termos de busca, devolve a lista inteira (e só corta se `--limit` vier); com termos, a busca híbrida da API devolve até 50, ou o `--limit`.
- **Escrita com vigência imediata e CAS.** `create` entra em vigor na hora (`origin: human`, interna por padrão; `--external` só para admin na camada `company`). `edit`, `publish`, `unpublish` e `undo` exigem `--expected-version <n>` (a versão atual mostrada por `show`); se alguém mudou a afirmação no meio, a API devolve 409 e nada é sobrescrito. Qualquer edição incrementa a versão e tira a afirmação do atendimento externo até nova publicação com `publish`; `edit` também aceita `--clear-title`, `--clear-topics`, `--clear-rule`, `--clear-valid-until` e `--status active|disabled`.
- **Desfazer e avisos.** `undo` aceita exatamente um entre `--revision <id>` e `--consolidation-run <id>` (os dois ids aparecem no histórico de `show`) e nunca devolve publicação externa sozinho. `notices` lista os avisos de conflito gravados pela consolidação offline no seu alcance.
- **Importação de materiais e skills.** `import` sobe cada documento da pasta (PDF, DOCX, PPTX, XLSX, MD e TXT, até 25 MB cada) como um material da Base, pelo link assinado do armazenamento, e confirma o envio: sem tema, **interno** (só o time) e, com `--external`, também para clientes (só no nível da empresa). `--topic` (repita) organiza o que o Nexo aprende do material. Arquivos de skill (`SKILL.md`, `skill.markdown` e `skill.txt`) sobem direto para `POST /v1/brain/skills` (já ativas, com `origin: upload`, na camada e escopo escolhidos; pastas só com `SKILL.md` também funcionam). Um documento numa subpasta leva o caminho relativo como nome do material (até 200 caracteres; num caminho maior, sai o começo), para que dois arquivos de mesmo nome em pastas diferentes não se confundam na Base. Cada arquivo sai em uma linha: `entrou`, `já estava` (o mesmo material já está na Base ou já existe uma skill com o mesmo nome na camada) ou `ficou de fora` (com o motivo da API), e o resto continua. Só o conteúdo idêntico de documento volta como `já estava`: um arquivo editado entra como material novo, e o antigo continua valendo até ser trocado ou removido na Base. No limite de envios da API, a CLI espera o tempo que a API pede e segue. Pastas e arquivos ocultos, links simbólicos e `node_modules` ficam de fora. A cota da Base e o limite de envios são da API, e uma recusa de acesso volta como a API a deu. `--json` imprime `files` (o resultado de cada arquivo) e `ignored`, também quando o import para no meio: aí `files` traz o que foi até a parada, e o erro sai no stderr.

## Skills do Cérebro

```sh
nexo skills list                                                         # lista ativas e desligadas no seu alcance (--level, --scope, --status)
nexo skills list --level company --status disabled                       # filtra por camada e situação (active ou disabled)
nexo skills show <skill>                                                 # skill completa: situação, versão, corpo e histórico de versões
nexo skills create --level company --name "Follow-up" --description "Após demo sem resposta" --text-file follow-up.md
nexo skills edit <skill> --description "Após demo ou proposta" --expected-version 1
nexo skills edit <skill> --status disabled                               # desliga sem apagar; --status active religa
nexo skills remove <skill>                                               # remove a skill do Cérebro
nexo skills install                                                      # grava skills de produto no projeto e skills ativas na pasta do usuário
```

Os comandos consomem exclusivamente a fachada unificada `/v1/brain/skills` (o mesmo contrato e o mesmo alcance da tela, do Copiloto e do MCP), sem filtragem local. Ler (`list`, `show`) pede `context:read`; escrever (`create`, `edit`, `remove`) pede `calibration:write` e pessoa autenticada com permissão na camada (`company`, `area`, `team` ou `person`; `area` e `team` exigem `--scope <id>`, veja `nexo brain index`). Todos aceitam `--json`.

- **Lista e leitura.** `list` mostra ativas e desligadas por padrão (ou só um estado com `--status active|disabled`), com id, camada, situação, versão, nome, quando usar e aviso de conflito com normas quando houver. `show <skill>` mostra o corpo e o histórico de versões; ids fora do alcance ou inexistentes voltam com o 404 da API (código de saída 5).
- **Criação, edição, ligar/desligar e remoção.** `create` cria a skill já ativa (versão 1) com vigência imediata (`--text` ou `--text-file`, aceitando `-` para stdin). `edit` envia apenas os campos informados (`--name`, `--description`, `--text`/`--text-file`, `--status active|disabled`) e aceita `--expected-version <n>` para controle de concorrência (409 em conflito). `remove` retira a skill do alcance e das listas. Guias dos agentes SDR e CS vivem em `nexo agents guides`.

## Modelos de mensagem e o e-mail com a marca

```sh
nexo templates list --channel email           # os modelos, com o canal, o estado, a versão e, no WhatsApp, o status da Meta (em análise, aprovado, rejeitado, pausado)
nexo whatsapp numbers                        # os números de WhatsApp: oficial da Meta, dono, estado, causa e se enviam modelos (admin e líder)
nexo templates get <modelo>                   # o formato (com a marca, antigo ou texto simples) e as regras que usam; --json traz os blocos
nexo templates preview <modelo> --html email.html   # a prévia do editor, com amostras fixas
nexo templates structure --template <modelo> --out estruturado.json   # um modelo antigo na estrutura nova; nada é gravado
nexo templates create --channel email --name "Boas-vindas" --subject "Olá, {{contato_nome}}" --blocks blocos.json
nexo templates change <modelo> --blocks blocos.json
nexo templates publish <modelo>
```

Os modelos são os do app, nos dois canais. O e-mail é um documento de blocos com a identidade visual da empresa (logo, cores, fonte), e a IA que escreve os blocos usa só **nomes** de cor (`marca`, `marca-escura`, `suave`, `texto`, `apoio`, `branco`), nunca hex, CSS nem a URL do logo: o Nexo troca pelos valores reais, garante o cabeçalho, o logo e o contraste e grava tudo no modelo. Os blocos vão em `--blocks` (a lista completa, de um arquivo ou `-` para o stdin) ou no `--input` (o pedido inteiro em JSON); as opções valem mais que o arquivo. `--no-structure` só quando a pessoa pede o e-mail sem logo, faixas nem cabeçalho.

- **Escrever é em dois passos.** `create`, `change` e `publish` pedem a prévia ao Nexo, mostram o cartão (o que sai e o que entra, o assunto e o aviso do que falta na marca, com o lugar de cadastrar) e só gravam depois do sim, mandando o token de confirmação da prévia. Fora de um terminal, só gravam com `--yes`, depois do sim da pessoa. `--html arquivo` guarda o HTML da prévia. Criar e mudar só gravam o rascunho; `publish` deixa o modelo pronto e, no WhatsApp, envia à Meta.
- **Recusa do compositor.** Hex escrito à mão, contraste baixo, imagem sem https, seção dentro de seção dentro de seção ou mais de dois botões voltam com o motivo (422); nada é gravado. Corrija os blocos e rode de novo. Se o modelo mudar depois da prévia, a API responde 409: rode o comando de novo.
- **Modelo antigo.** `get` diz o formato. `structure` mostra o modelo antigo na estrutura nova, sem gravar; para gravar, mande o conteúdo com `change`.
- **Identidade visual.** O resultado diz se a identidade é completa, parcial ou ausente, o que falta (`logo`, `cores`) e onde cadastrar.

O token precisa de `automations:read` para ler, prever e estruturar, e de `automations:write` para criar, mudar e publicar (admin ou líder de vendas, com o módulo Automações no plano). Também atende por `nexo modelos`. A skill `nexo-automations` traz as diretrizes de estilo do e-mail.

## Contexto da empresa

```sh
nexo context                                  # os sete blocos, campo a campo, com a origem de cada um
nexo context oferta                           # só um bloco (empresa, icp, persona, proposta_de_valor, posicionamento, oferta, prova)
nexo context set oferta offerings.0.whatItIs "Diagnóstico de 60 minutos"   # muda um campo
nexo context add oferta offerings '{"name":"Curso"}' --value-json          # soma um item a uma lista
nexo context remove persona personas.0.painPoints "texto exato"           # tira um item pelo texto
nexo context remove persona personas.0.painPoints --index 2               # ou pela posição, a partir de 0
nexo context confirm proposta_de_valor        # confirma o rascunho do bloco como está
```

Ler precisa de `context:read`. Escrever é só de administrador e precisa do escopo `context:write`, que nenhum login traz por padrão: peça pelo nome, junto dos que você usa (`nexo login --scopes <os seus>,context:write`, já que `--scopes` troca o padrão). Cada mudança mostra a prévia do que sai e do que entra e só grava depois do sim num terminal; `-y` grava logo depois de mostrar. Fora de um terminal, a CLI mostra a prévia e não grava: mostre à pessoa e rode de novo com `--yes`. Um bloco que a empresa já confirmou volta recusado até o pedido levar `--change-confirmed`, e a prévia avisa disso; `confirm` não pede. Mudar um campo de um bloco em rascunho confirma o bloco inteiro. A versão anterior do bloco fica guardada. O campo é o caminho que `nexo context` mostra (pontos e posições a partir de 0), e `--value-json` manda o valor como JSON (objeto de oferta ou persona, lista, número). Também atende por `nexo contexto`. `--json` imprime a resposta da API.

## Agentes de atendimento

```
nexo agents                       # o Agente SDR e o Agente CS, com o estado
nexo agents show <sdr|cs>         # a configuração de um agente
nexo agents set <sdr|cs> --on --cases after_hours,stalled_queue --yes
nexo agents hours                 # o seu horário de reunião
nexo agents hours --day seg-sex=09:00-12:00,14:00-18:00
nexo agents hours --company       # volta ao horário da empresa
nexo agents hours <vendedor>      # só lê o horário de outro vendedor
nexo agents guides list <sdr|cs>  # os guias do agente, com o estado e quando ele abre cada um (--status active|disabled)
nexo agents guides show <sdr|cs> <guia>
nexo agents guides create <sdr|cs> --name "Objeção de preço" --description "Lead diz que está caro" --text-file guia.md
nexo agents guides edit <sdr|cs> <guia> --description "..." --expected-version 3   # o que não vier fica como está
nexo agents guides off <sdr|cs> <guia>                        # o agente deixa de abrir o guia, sem apagar; `on` religa
```

`set` pede perfil que edita os agentes (administrador) e `--on`, `--off`, `--cases`, `--book-meeting`, `--no-book-meeting`, `--meeting-minutes`, `--meeting-lead` ou `--name`. Toda mudança mostra o que muda e pede o sim (ou `--yes`). Cada vendedor muda o próprio horário de reunião; o de outra pessoa só se lê. Também atende por `nexo agentes`.

`guides` (ou `guias`) cuida dos guias que o Agente SDR e o Agente CS abrem na conversa, os mesmos da tela, do Copiloto e do MCP: cada guia tem nome, quando usar (`--description`, uma linha), o texto (`--text`, ou `--text-file` de um arquivo ou `-` para o stdin), o estado (`ligado` ou `desligado`) e a versão. Um guia novo nasce ligado e vale no próximo turno do agente; `edit` completa com o guia atual o que você não mandar e manda a versão que leu, então a API recusa (409) se alguém gravou entre a leitura e a gravação; com `--expected-version <n>` (a versão que `list` e `show` mostram), a trava vale desde essa versão. Na recusa, nada é gravado. Ler pede perfil que vê os agentes de atendimento; criar, editar, ligar e desligar, perfil que edita.

## Plano e cobrança

```sh
nexo billing                       # plano, assentos, próximo pagamento, situação e cartão
nexo billing invoices              # as faturas, da mais nova para a mais antiga
nexo billing invoices <id>         # uma fatura com as linhas
```

Só leitura, em reais, e só para administrador da empresa: o token precisa do escopo `billing:read`. Mudar a quantidade de assentos continua sendo da plataforma. Também atende por `nexo cobranca`. `--json` imprime a resposta da API como veio.

## Códigos de saída

| Código | Quando                                             |
| ------ | -------------------------------------------------- |
| 0      | deu certo                                          |
| 1      | falha (rede, resposta inesperada, erro da API)     |
| 2      | uso errado (opção, campo, token malformado)        |
| 3      | sem login, ou token inválido, expirado ou revogado |
| 4      | o token ou o perfil não liberam a operação         |
| 5      | não encontrado                                     |
| 6      | limite de chamadas da empresa atingido             |

## Segurança e privacidade

- **Cadeia de suprimentos enxuta e verificável:** a CLI tem uma única dependência de runtime (`commander`) e é publicada no npm com OIDC `--provenance` (Trusted Publisher, sem token estático).
- **Autenticação e controle de acesso:** `nexo login` usa **OAuth 2.1 + PKCE (`S256`)** com callback local em `127.0.0.1`; tokens pessoais (PATs) são armazenados no servidor com **hash SHA-256**. Toda chamada respeita a capacidade `mcp` da empresa e o Perfil de Acesso (RBAC) do usuário, sempre sobre HTTPS fora de loopback.
- **Armazenamento local de credenciais:** os perfis salvos ficam em `~/.config/nexo/credentials.json` (ou `$XDG_CONFIG_HOME/nexo/credentials.json`), com permissões `0o700` no diretório e `0o600` no arquivo em Linux e macOS. No **Windows**, modos POSIX não são aplicados nativamente — confira as ACLs do diretório do usuário. Em **CI e automações**, prefira tokens pessoais de curta duração ou a variável de ambiente `NEXO_TOKEN` em vez de gravar credenciais em disco.
- **Divulgação de vulnerabilidades e políticas:** veja [SECURITY.md](SECURITY.md) para reportar falhas de segurança, [Segurança e privacidade](https://docs.nexo.winningsales.com.br/seguranca-e-privacidade/) e a [Política de Privacidade](https://nexo.winningsales.com.br/privacidade).

## Operação de plataforma (restrito)

Os comandos abaixo são **restritos exclusivamente a operadores autorizados da plataforma Winning Sales** e **não podem ser executados por contas de clientes** (para qualquer outro login, o servidor recusa as chamadas; `companies` e `use` respondem que não existem). Toda operação é registrada na trilha de auditoria da plataforma (`PlatformAuditLog`).

```sh
nexo companies [busca]                                 # lista as empresas em que se pode agir
nexo use <empresa> --reason "<motivo>"                 # escolhe a empresa, por id ou nome único, por 1 hora
nexo use --none                                        # sai da empresa escolhida
nexo features list <empresa>                           # funções da empresa e de onde veio cada uma
nexo features on <empresa> <função> [--with-required]  # libera uma função só para a empresa
nexo features off <empresa> <função>                   # tira uma função da empresa
```

Ao autenticar com login de plataforma, a sessão não age em nenhuma empresa até a seleção explícita via `nexo use <empresa> --reason "<motivo>"` (o motivo é obrigatório e, num terminal, a CLI pergunta se faltar; a escolha fica no servidor por no máximo 1 hora, como o "Entrar como" da tela, ou até nova troca ou `nexo use --none`, e aparece em `nexo whoami`). Passada a hora, a conexão volta a não ter empresa e o próximo comando que precisa de uma avisa que a escolha expirou. Dentro da empresa escolhida, comandos como `nexo connect` e `nexo api` atuam sob uma conta dedicada e identificada de suporte (**suporte Nexo**). Empresas suspensas por cobrança ficam em modo somente leitura.

`nexo features list|on|off` consultam ou ajustam funções de uma empresa (por id ou nome, sem precisar do `use`) sem alterar contrato ou cobrança; a mudança sobrevive a troca de plano. Um módulo que exige outro é recusado indicando o que falta (`--with-required` libera ambos). Alterações exigem o escopo `settings:write`, já incluído no login padrão.

## Desenvolvimento

```sh
npm ci
npm run dev -- whoami      # roda direto do código
npm run check              # formato, lint, tipos e testes
npm run openapi:sync       # regenera os tipos do /v1 a partir da API de produção
npm run docs:sync          # atualiza a documentação, os arquivos do Connect e as skills embutidas
```

As skills embutidas em `assets/skills/` são sincronizadas a partir do índice público do Nexo (`https://mcp-nexo.winningsales.com.br/docs/skills/`), a mesma fonte usada pelo copiloto e pelo MCP. Rode `npm run docs:sync` para trazer versões novas e remover skills que saíram do índice.

Comando novo que chama o Nexo não se escreve à mão: ele nasce como ferramenta do catálogo no nexu-api e sai gerado. A regra `local/no-hand-command` conta os `.command(` de cada arquivo contra a base do `eslint.config.mjs`: `local` para os comandos locais, `legacy` para os antigos que repetem uma ferramenta, cuja conta só desce. `test/catalog.spec.ts` confere os comandos gerados de um manifesto real em `test/fixtures/tools-manifest.json`.

### Publicar uma versão

Suba a versão num PR (`npm version minor --no-git-tag-version`, ou `patch` para correção). Quando o PR entra na `main`, o workflow `release` vê que a versão ainda não está no npm, roda as checagens, publica com proveniência pelo Trusted Publisher do npm (sem token), e cria a tag `v<versão>` e o release no GitHub. Sem mudança de versão, ele não faz nada.

O pacote publicado leva `reference.json`, a árvore de comandos que o `prepublishOnly` gera. O site de docs lê a referência e o README da versão `latest` do npm e sincroniza automaticamente após a publicação (com sincronização diária como alternativa).

## Licença

MIT. Veja [LICENSE](LICENSE).
