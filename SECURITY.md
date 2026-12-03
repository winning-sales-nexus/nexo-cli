# Política de Segurança

A Winning Sales leva a segurança do `@winning-sales/nexo` e dos dados dos clientes do Nexo a sério. Este documento descreve as versões suportadas, como reportar vulnerabilidades com responsabilidade e os principais controles de segurança da CLI.

## Versões suportadas

| Versão              | Suportada |
| ------------------- | --------- |
| `latest` (`0.14.x`) | Sim       |
| `< 0.14.0`          | Não       |

Recomendamos manter a CLI atualizada (`npm install -g @winning-sales/nexo@latest`).

## Como reportar uma vulnerabilidade

**Não abra issues ou pull requests públicos no GitHub para vulnerabilidades de segurança.**

Envie seu relato diretamente para **privacidade@winningsales.com.br** (Encarregado / CTO: **Lucas Oliveira**).

Se possível, inclua:

- a versão instalada (`nexo --version`), a versão do Node.js e o sistema operacional;
- os passos para reproduzir o problema e uma prova de conceito mínima (sem dados reais de clientes);
- o impacto estimado e, se tiver, uma sugestão de mitigação.

### Prazo de resposta e divulgação coordenada

- **Confirmação de recebimento:** até **2 dias úteis**.
- **Acompanhamento:** informamos o andamento da triagem, correção e previsão de publicação de nova versão.
- **Divulgação coordenada:** pedimos que os detalhes permaneçam confidenciais até que a correção seja publicada e quem usa a CLI tenha prazo razoável para atualizar.

> **English:** Please **do not** open public GitHub issues for security vulnerabilities. Report them privately to **privacidade@winningsales.com.br** (DPO / CTO: **Lucas Oliveira**). We acknowledge reports within **2 business days** and follow coordinated disclosure practices until a fix is released.

## Arquitetura de segurança

- **Dependência única de runtime:** `@winning-sales/nexo` declara apenas `commander` em `dependencies`, reduzindo a superfície de ataque na cadeia de suprimentos.
- **Proveniência no npm (`--provenance`):** as versões são publicadas via GitHub Actions usando OIDC Trusted Publisher do npm (sem token estático de publicação), com atestado de proveniência verificável.
- **OAuth 2.1 + PKCE (`S256`):** `nexo login` autentica no navegador com desafio `S256` e servidor de callback temporário restrito ao endereço de loopback (`127.0.0.1`). A sessão pode ser revogada com `nexo logout` ou em **Configurações › Conexões › IA e API**.
- **HTTPS obrigatório fora de loopback:** a CLI recusa URLs sem `https://`, exceto em endereços locais (`localhost`, `127.0.0.1` e `[::1]`).
- **Armazenamento local de credenciais:** credenciais salvas ficam em `~/.config/nexo/credentials.json` (ou `$XDG_CONFIG_HOME/nexo/credentials.json`). Em sistemas POSIX (Linux e macOS), o diretório é criado com modo `0o700` e o arquivo é gravado de forma atômica com modo `0o600`.
  - **Nota para Windows:** modos de permissão POSIX não são aplicados nativamente pelo Windows; certifique-se de que as ACLs do diretório do usuário restrinjam o acesso a outras contas.
  - **CI e automações:** evite persistir `credentials.json` em disco; prefira a variável de ambiente `NEXO_TOKEN` com um token pessoal de escopo mínimo e curta duração.
- **Confirmações explícitas em ações críticas:** operações destrutivas, de escrita em sistemas externos ou de aprovação de hosts bloqueiam `-y` (como `nexo connect delete`, `nexo connect hosts approve`, `nexo erp action` e `nexo erp note`), exigindo prévia e confirmação explícita. O token do `nexo login` nunca recebe `connectors:hosts`, e valores de segredos nunca são exibidos na tela nem em `--json`.

## Documentação relacionada

- [Segurança e privacidade do Nexo](https://docs.nexo.winningsales.com.br/seguranca-e-privacidade/)
- [Política de Privacidade](https://nexo.winningsales.com.br/privacidade)
