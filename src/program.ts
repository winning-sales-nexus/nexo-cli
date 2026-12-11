import { Command, Option } from 'commander';
import { api } from './commands/api.js';
import { whatsappNumbers } from './commands/whatsapp.js';
import { billingInvoices, billingOverview } from './commands/billing.js';
import type { BillingOptions } from './commands/billing.js';
import { docsList, docsSearch, docsShow } from './commands/docs.js';
import type { DocsOptions } from './commands/docs.js';
import { mcpSetup } from './commands/mcp.js';
import { addConnectCommands } from './program-connect.js';
import { addAppCommands } from './program-apps.js';
import { addAutomationCommands } from './program-automations.js';
import { addDocumentCommands } from './program-documents.js';
import { addArtifactCommands, addDealCommands } from './program-artifacts.js';
import { addTemplateCommands } from './program-templates.js';
import { addBrainCommands } from './program-brain.js';
import { addCrmCommands } from './program-crm.js';
import { addKnowledgeCommands } from './program-knowledge.js';
import { addErpCommands } from './program-erp.js';
import { addAgentCommands } from './program-agents.js';
import { addContextCommands } from './program-context.js';

import { addDashboardCommands } from './program-dashboards.js';
import type { McpOptions } from './commands/mcp.js';
import { skillsInstall, skillsList, skillsShow } from './commands/skills.js';
import type { SkillsOptions } from './commands/skills.js';
import type { ApiOptions } from './commands/api.js';
import { login } from './commands/login.js';
import type { LoginOptions } from './commands/login.js';
import { logout } from './commands/logout.js';
import { whoami } from './commands/whoami.js';
import { listFeatures, setFeature } from './commands/features.js';
import type { FeatureOnOptions } from './commands/features.js';
import { companies, useCompany } from './commands/platform.js';
import type { UseOptions } from './commands/platform.js';
import type { CliContext, GlobalOptions } from './context.js';
import { CLI_VERSION } from './version.js';

function collect(value: string, previous: readonly string[]): readonly string[] {
    return [...previous, value];
}

function globalsOf(command: Command): GlobalOptions {
    return command.optsWithGlobals();
}

function addAuthCommands(program: Command, context: CliContext): void {
    program
        .command('login')
        .description('Entra no Nexo nesta máquina: pelo navegador, ou com um token pessoal')
        .option('--token', 'cola um token pessoal, no lugar do navegador')
        .option('--with-token', 'lê o token pessoal do stdin, sem perguntar')
        .option('--scopes <escopos>', 'escopos pedidos no navegador, separados por vírgula (padrão: os do Nexo)')
        .option('--no-browser', 'só mostra o endereço, sem abrir o navegador')
        .addOption(new Option('--env <ambiente>', 'ambiente do Nexo').choices(['prod', 'dev']).default('prod'))
        .option('--api-url <url>', 'endereço da API, no lugar do ambiente')
        .action(async (_options: LoginOptions, command: Command) => {
            await login(context, command.optsWithGlobals());
        });
    program
        .command('logout')
        .description('Sai do Nexo nesta máquina; o login pelo navegador é revogado no servidor')
        .action(async (_options: GlobalOptions, command: Command) => {
            await logout(context, globalsOf(command));
        });
    program
        .command('whoami')
        .description('Mostra quem está conectado, em qual empresa e com quais escopos')
        .action(async (_options: GlobalOptions, command: Command) => {
            await whoami(context, globalsOf(command));
        });
}

function addPlatformCommands(program: Command, context: CliContext): void {
    program
        .command('companies')
        .description('Lista as empresas em que o usuário da plataforma pode agir (só com login de plataforma)')
        .argument('[busca]', 'parte do nome da empresa')
        .action(async (search: string | undefined, _options: GlobalOptions, command: Command) => {
            await companies(context, search, globalsOf(command));
        });
    program
        .command('use')
        .description(
            'Escolhe a empresa em que a conexão de plataforma age, por id ou por um nome que case com uma só, com o motivo; vale 1 hora ou até a troca'
        )
        .argument('[empresa]', 'id da empresa, ou parte do nome')
        .option('--reason <texto>', 'motivo da visita, um chamado ou uma descrição curta (obrigatório; num terminal, a CLI pergunta)')
        .option('--none', 'sai da empresa escolhida')
        .action(async (target: string | undefined, _options: UseOptions, command: Command) => {
            await useCompany(context, target, command.optsWithGlobals());
        });
    addFeatureCommands(program, context);
}

function addFeatureCommands(program: Command, context: CliContext): void {
    const features: Command = program
        .command('features')
        .description('Funções de uma empresa: ver, liberar e tirar, sem mexer no contrato nem na cobrança (só com login de plataforma)');
    features
        .command('list')
        .description('Lista as funções da empresa, se ela tem cada uma e de onde veio')
        .argument('<empresa>', 'id da empresa, ou parte do nome')
        .action(async (target: string, _options: GlobalOptions, command: Command) => {
            await listFeatures(context, target, command.optsWithGlobals());
        });
    features
        .command('on')
        .description('Libera uma função só para esta empresa; sobrevive a troca de plano')
        .argument('<empresa>', 'id da empresa, ou parte do nome')
        .argument('<função>', 'chave da função, como `nexo features list` mostra')
        .option('--with-required', 'libera junto os módulos que esta função exige')
        .action(async (target: string, feature: string, _options: FeatureOnOptions, command: Command) => {
            await setFeature(context, target, feature, true, command.optsWithGlobals());
        });
    features
        .command('off')
        .description('Tira uma função desta empresa; sobrevive a troca de plano')
        .argument('<empresa>', 'id da empresa, ou parte do nome')
        .argument('<função>', 'chave da função, como `nexo features list` mostra')
        .action(async (target: string, feature: string, _options: GlobalOptions, command: Command) => {
            await setFeature(context, target, feature, false, command.optsWithGlobals());
        });
}

function addApiCommand(program: Command, context: CliContext): void {
    program
        .command('api')
        .description('Chama qualquer rota do /v1 e imprime a resposta em JSON')
        .argument('<caminho>', 'rota do /v1, como /v1/deals ou só deals')
        .option('-X, --method <método>', 'GET, POST, PUT, PATCH ou DELETE')
        .option('-f, --raw-field <chave=valor>', 'campo de texto (repita para mais de um)', collect, [])
        .option('-F, --field <chave=valor>', 'campo com tipo: número, true, false, null ou JSON', collect, [])
        .option('--input <arquivo>', 'corpo JSON de um arquivo, ou - para o stdin')
        .action(async (path: string, _options: ApiOptions, command: Command) => {
            await api(context, path, command.optsWithGlobals());
        });
}

function addDocsCommands(program: Command, context: CliContext): void {
    const docs: Command = program.command('docs').description('A documentação do Nexo no terminal, embutida na CLI');
    docs.command('list')
        .description('Lista as páginas')
        .option('--online', 'lê a versão do ar, não a embutida')
        .action(async (_options: DocsOptions, command: Command) => {
            await docsList(context, command.optsWithGlobals());
        });
    docs.command('search')
        .description('Busca nas páginas, inclusive nas regras de negócio, e aponta a seção: página#seção, para o docs show')
        .argument('<termos...>', 'palavras a buscar')
        .option('--online', 'lê a versão do ar, não a embutida')
        .option('-n, --limit <n>', 'quantos resultados', '8')
        .action(async (terms: readonly string[], _options: DocsOptions, command: Command) => {
            await docsSearch(context, terms.join(' '), command.optsWithGlobals());
        });
    docs.command('show')
        .description(
            'Mostra uma página em Markdown, ou só uma seção com página#seção (ex.: notificacoes#lida-e-nao-lida). Página ou seção grande demais para uma resposta vem com o índice das partes'
        )
        .argument('<página>', 'nome da página (de docs list) ou parte do título; com #seção, só aquela seção (o nome ou parte do título)')
        .option('--online', 'lê a versão do ar, não a embutida')
        .action(async (name: string, _options: DocsOptions, command: Command) => {
            await docsShow(context, name, command.optsWithGlobals());
        });
}

function addSkillsCommands(program: Command, context: CliContext): void {
    const skills: Command = program.command('skills').description('As regras do Nexo para a sua IA (Claude Code, Cursor, Codex)');
    skills
        .command('install')
        .description(
            'Grava as skills de produto no projeto; com login, as da sua empresa, área e time e um índice do Cérebro (só as descrições) vão para a sua pasta (~/.claude, ~/.cursor ou ~/.codex), nunca para o projeto'
        )
        .option('--claude', 'em .claude/skills')
        .option('--cursor', 'em .cursor/skills')
        .option('--agents', 'em AGENTS.md e .nexo/skills (Codex e outros)')
        .option('--all', 'nos três')
        .option('-d, --dir <pasta>', 'pasta do projeto', '.')
        .action(async (_options: SkillsOptions, command: Command) => {
            await skillsInstall(context, command.optsWithGlobals());
        });
    skills
        .command('list')
        .description('Lista as skills e as unidades de contexto do Cérebro, com tipo, nível e descrição (e onde cada skill está instalada)')
        .option('-d, --dir <pasta>', 'pasta do projeto', '.')
        .action(async (_options: SkillsOptions, command: Command) => {
            await skillsList(context, command.optsWithGlobals());
        });
    skills
        .command('show')
        .description('Mostra uma skill ou uma unidade de contexto do Cérebro inteira, sem gravar nada')
        .argument('<nome>', 'nome da skill ou id da unidade de contexto (de skills list)')
        .action(async (name: string, _options: SkillsOptions, command: Command) => {
            await skillsShow(context, name, command.optsWithGlobals());
        });
}

function addMcpCommand(program: Command, context: CliContext): void {
    program
        .command('mcp')
        .description('Configura os servidores MCP do Nexo no cliente de IA do projeto')
        .command('setup')
        .description('Escreve a configuração do MCP do Nexo, do Nexo Admin e do Nexo Connect, com o token lido de NEXO_TOKEN')
        .option('--claude', 'em .mcp.json (Claude Code)')
        .option('--cursor', 'em .cursor/mcp.json')
        .option('--codex', 'em .codex/config.toml')
        .addOption(new Option('--env <ambiente>', 'ambiente do Nexo (padrão: o do login)').choices(['prod', 'dev']))
        .option('-d, --dir <pasta>', 'pasta do projeto', '.')
        .action((_options: McpOptions, command: Command) => {
            mcpSetup(context, command.optsWithGlobals());
        });
}

function addBillingCommands(program: Command, context: CliContext): void {
    const billing: Command = program
        .command('billing')
        .alias('cobranca')
        .description(
            'Plano e cobrança da empresa, só leitura: assentos, próximo pagamento, situação e cartão (exige o escopo billing:read e um administrador)'
        )
        .action(async (_options: BillingOptions, command: Command) => {
            await billingOverview(context, command.optsWithGlobals());
        });
    billing
        .command('invoices')
        .description('Lista as faturas, da mais nova para a mais antiga; com o id, mostra a fatura com as linhas')
        .argument('[id]', 'id da fatura (UUID), para ver as linhas')
        .option('--page <n>', 'página da lista')
        .option('--page-size <n>', 'faturas por página')
        .action(async (id: string | undefined, _options: BillingOptions, command: Command) => {
            await billingInvoices(context, id, command.optsWithGlobals());
        });
}

function addWhatsAppCommands(program: Command, context: CliContext): void {
    program
        .command('whatsapp')
        .description('Os números de WhatsApp da empresa')
        .command('numbers')
        .description('Os números conectados: se são oficiais da Meta, o dono, o estado, a causa se inválido e se enviam modelos')
        .action(async (_options: GlobalOptions, command: Command) => {
            await whatsappNumbers(context, command.optsWithGlobals());
        });
}

function addConnectAndAppCommands(program: Command, context: CliContext): void {
    addConnectCommands(program, context);
    addAppCommands(program, context);
}

function addCompanyBrainCommands(program: Command, context: CliContext): void {
    addBrainCommands(program, context);
    addKnowledgeCommands(program, context);
    addCrmCommands(program, context);
    addContextCommands(program, context);
    addWhatsAppCommands(program, context);
}

export function buildProgram(context: CliContext): Command {
    const program: Command = new Command('nexo')
        .description('CLI do Nexo: a API, o Connect, os dashboards, os fluxos, os documentos e as análises no terminal')
        .version(CLI_VERSION, '-v, --version', 'mostra a versão')
        .helpOption('-h, --help', 'mostra a ajuda')
        .helpCommand('help [comando]', 'mostra a ajuda de um comando')
        .option('-p, --profile <perfil>', 'perfil salvo a usar (padrão: default, ou NEXO_PROFILE)')
        .option('--json', 'saída em JSON, para script')
        .showHelpAfterError()
        .configureOutput({
            writeOut: (text: string) => context.stdout.write(text),
            writeErr: (text: string) => context.stderr.write(text)
        });
    addAuthCommands(program, context);
    addPlatformCommands(program, context);
    addApiCommand(program, context);
    addDocsCommands(program, context);
    addSkillsCommands(program, context);
    addMcpCommand(program, context);
    addConnectAndAppCommands(program, context);
    addAutomationCommands(program, context);

    addDashboardCommands(program, context);
    addBillingCommands(program, context);
    addDocumentCommands(program, context);
    addDealCommands(program, context);
    addArtifactCommands(program, context);
    addTemplateCommands(program, context);
    addCompanyBrainCommands(program, context);
    addErpCommands(program, context);
    addAgentCommands(program, context);
    return program;
}
