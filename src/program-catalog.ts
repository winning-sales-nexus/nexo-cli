import { createReadStream } from 'node:fs';
import { Command, Option } from 'commander';
import { printLine, printNotice } from './context.js';
import type { CliContext, GlobalOptions } from './context.js';
import { usageError } from './errors.js';
import { readAll } from './input/read-input.js';
import { callTool } from './tools/call-tool.js';
import type { CallOptions } from './tools/call-tool.js';
import { childNamed } from './tools/catalog-state.js';
import type { CatalogState } from './tools/catalog-state.js';
import type { CatalogTool, ToolCommand } from './tools/catalog.types.js';
import { commandNames } from './tools/command-names.js';
import type { CommandName } from './tools/command-names.js';
import { terminalSafe } from './tools/terminal-text.js';
import { addSchemaOptions, flagOf, inputOf } from './tools/tool-options.js';
import type { GeneratedInput } from './tools/tool-options.js';

/** Nomes do próprio commander e da CLI: uma ferramenta com um deles fica em `nexo tool`. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(['help', 'tool', 'tools']);

export const CATALOG_HELP_GROUP: string = 'Comandos do catálogo do Nexo (gerados do /v1/tools; mudam com o seu acesso):';

interface ToolCommandOptions extends CallOptions {
    readonly input?: string;
    readonly server?: string;
}

interface ToolsListOptions extends GlobalOptions {
    readonly search?: string;
    readonly server?: string;
}

async function inputFile(context: CliContext, input: string | undefined): Promise<Readonly<Record<string, unknown>>> {
    if (input === undefined) {
        return {};
    }
    const text: string = await readAll(input === '-' ? context.stdin : createReadStream(input));
    try {
        const value: unknown = JSON.parse(text);
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            return value as Readonly<Record<string, unknown>>;
        }
    } catch {
        throw usageError(`O conteúdo de ${input === '-' ? 'stdin' : input} não é JSON válido.`);
    }
    throw usageError('A entrada (--input) é um objeto JSON, como { "dealId": "..." }.');
}

function footerTextOf(tool: CatalogTool): string {
    const origin: string = `Ferramenta do catálogo: ${tool.name} (servidor ${tool.server}).`;
    if (tool.kind === 'read') {
        return `\n${origin} Lê; não grava nada.`;
    }
    if (tool.confirmation === null) {
        return `\n${origin} Grava: mostra a entrada e pede o sim antes (ou --yes).`;
    }
    const flag: string | null = flagOf(tool.confirmation.field);
    const field: string = flag === null ? tool.confirmation.field : `${flag} (${tool.confirmation.field})`;
    if (tool.confirmation.required) {
        return `\n${origin} Grava como no MCP: exige o token de uma prévia em ${field}; fora do terminal, --yes não aplica prévia.`;
    }
    return `\n${origin} Grava como no MCP: fora do terminal, --yes pode gravar direto; se devolver prévia, só mostra e aplica com ${field}.`;
}

function footerOf(tool: CatalogTool): string {
    return terminalSafe(footerTextOf(tool));
}

function yesHelpOf(tool: CatalogTool): string {
    if (tool.confirmation === null) {
        return 'confirma sem perguntar, depois do sim da pessoa (para script)';
    }
    if (tool.confirmation.required) {
        return 'no terminal, aplica a prévia sem perguntar; fora dele, use o token da prévia';
    }
    return 'confirma a primeira chamada sem perguntar (pode gravar direto); fora do terminal, não aplica prévia';
}

function addOwnOption(command: Command, option: Option): void {
    if (!command.options.some((existing: Option) => existing.long === option.long)) {
        command.addOption(option);
    }
}

function defineTool(context: CliContext, command: Command, tool: CatalogTool, describe: boolean): void {
    if (describe) {
        command.summary(terminalSafe(tool.title ?? tool.name)).description(terminalSafe(tool.description ?? tool.title ?? tool.name));
    }
    const generated: GeneratedInput = addSchemaOptions(command, tool);
    addOwnOption(
        command,
        new Option('--input <arquivo>', 'a entrada inteira em JSON (arquivo, ou - para o stdin); as opções vão por cima')
    );
    addOwnOption(command, new Option('--data', 'imprime só os dados limpos em JSON (sem o envelope MCP content/structuredContent)'));
    if (tool.kind === 'write') {
        addOwnOption(command, new Option('-y, --yes', yesHelpOf(tool)));
    }
    command.addHelpText('after', footerOf(tool));
    command.action(async (...args: unknown[]) => {
        const options: ToolCommandOptions = (args[args.length - 1] as Command).optsWithGlobals();
        const positional: string | undefined = generated.positional === null ? undefined : (args[0] as string | undefined);
        const base: Readonly<Record<string, unknown>> = await inputFile(context, options.input);
        await callTool(context, tool, inputOf(generated, base, options as Readonly<Record<string, unknown>>, positional), options);
    });
}

class CatalogRegistrar {
    private readonly ownGroups: Set<Command> = new Set();

    public constructor(
        private readonly context: CliContext,
        private readonly program: Command
    ) {}

    public register(tool: CatalogTool, name: CommandName): ToolCommand {
        const [first, second] = name.path;
        if (first === undefined || RESERVED_NAMES.has(first) || (second !== undefined && RESERVED_NAMES.has(second))) {
            return { tool, path: null };
        }
        const placed: boolean = second === undefined ? this.placeTop(tool, first) : this.placeChild(tool, first, second);
        return { tool, path: placed ? name.path : null };
    }

    /** `nexo <nome-com-hífen>` sempre funciona, qualquer que seja o alcance; o agrupado (`deals find`) é o atalho na ajuda. */
    public registerKebab(tool: CatalogTool): void {
        const name: string = tool.name.replace(/_/g, '-');
        if (RESERVED_NAMES.has(name) || childNamed(this.program, name) !== undefined) {
            return;
        }
        defineTool(this.context, this.program.command(name, { hidden: true }), tool, true);
    }

    private placeTop(tool: CatalogTool, name: string): boolean {
        if (childNamed(this.program, name) !== undefined) {
            return false;
        }
        defineTool(this.context, this.program.command(name).helpGroup(CATALOG_HELP_GROUP), tool, true);
        return true;
    }

    private placeChild(tool: CatalogTool, groupName: string, name: string): boolean {
        const group: Command = childNamed(this.program, groupName) ?? this.group(groupName);
        if (childNamed(group, name) !== undefined) {
            return false;
        }
        const command: Command = group.command(name);
        if (!this.ownGroups.has(group)) {
            command.helpGroup(CATALOG_HELP_GROUP);
        }
        defineTool(this.context, command, tool, true);
        return true;
    }

    private group(name: string): Command {
        const group: Command = this.program
            .command(name)
            .helpGroup(CATALOG_HELP_GROUP)
            .summary(`ferramentas do catálogo: ${name}`)
            .description(`As ferramentas do catálogo do Nexo do grupo ${name}, geradas do /v1/tools.`);
        this.ownGroups.add(group);
        return group;
    }
}

/**
 * Gera um comando por ferramenta do manifesto. Um nome já ocupado por um comando escrito à mão fica com ele (para não
 * quebrar script); a ferramenta segue alcançável por `nexo tool <nome>` e aparece em `nexo tools`.
 */
export function addGeneratedCommands(context: CliContext, program: Command, tools: readonly CatalogTool[]): readonly ToolCommand[] {
    const names: ReadonlyMap<string, CommandName> = commandNames(tools);
    const registrar: CatalogRegistrar = new CatalogRegistrar(context, program);
    const seen: Set<string> = new Set();
    return tools.map((tool: CatalogTool): ToolCommand => {
        const name: CommandName | undefined = names.get(tool.name);
        if (name === undefined || seen.has(tool.name)) {
            return { tool, path: null };
        }
        seen.add(tool.name);
        const placed: ToolCommand = registrar.register(tool, name);
        registrar.registerKebab(tool);
        return placed;
    });
}

/** Ferramenta fora do manifesto carregado (o catálogo não veio, ou ela não está no seu alcance): tratada como escrita. */
function unknownTool(name: string, server: string | undefined): CatalogTool {
    return { name, server: server ?? '', title: null, description: null, inputSchema: {}, kind: 'write', hints: null, confirmation: null };
}

function toolNamed(context: CliContext, state: CatalogState, name: string, server: string | undefined): CatalogTool {
    const known: CatalogTool | undefined = state.manifest?.tools.find(
        (tool: CatalogTool) => tool.name === name && (server === undefined || tool.server === server)
    );
    if (known !== undefined) {
        return known;
    }
    printNotice(
        context,
        terminalSafe(`Não achei a ferramenta ${name} no catálogo; rode \`nexo tools\`. Sem saber se ela grava, peço o sim antes de chamar.`)
    );
    return unknownTool(name, server);
}

function addToolCommand(context: CliContext, program: Command, state: CatalogState): void {
    program
        .command('tool')
        .description(
            'Chama qualquer ferramenta do catálogo pelo nome, com a entrada em JSON, como o MCP (a prévia e o sim valem do mesmo jeito)'
        )
        .argument('<nome>', 'o nome da ferramenta, como `nexo tools` lista')
        .option('--input <arquivo>', 'a entrada em JSON (arquivo, ou - para o stdin)')
        .option('--server <servidor>', 'nexo, admin ou connect, quando o nome existe em mais de um')
        .option('--data', 'imprime só os dados limpos em JSON (sem o envelope MCP)')
        .option('-y, --yes', 'confirma a primeira chamada sem perguntar (pode gravar direto); fora do terminal, não aplica prévia')
        .action(async (name: string, _options: ToolCommandOptions, command: Command) => {
            const options: ToolCommandOptions = command.optsWithGlobals();
            const input: Readonly<Record<string, unknown>> = await inputFile(context, options.input);
            await callTool(context, toolNamed(context, state, name, options.server), input, { ...options, inputOnly: true });
        });
}

function describeSource(state: CatalogState): string {
    const count: number = state.manifest?.tools.length ?? 0;
    const origin: Readonly<Record<string, string>> = {
        network: 'baixado agora',
        not_modified: 'do cache: a API respondeu 304, nada mudou',
        stale_cache: 'do cache, sem falar com a API'
    };
    return `Catálogo ${state.manifest?.version ?? '?'}: ${String(count)} ferramentas (${origin[state.source ?? 'network'] ?? ''}).`;
}

function toolMatches(tool: CatalogTool, term: string): boolean {
    const query: string = term
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
    const fields: string = Object.keys(tool.inputSchema.properties ?? {}).join(' ');
    const operations: string = (tool.operations ?? []).join(' ');
    const haystack: string = `${tool.name} ${tool.title ?? ''} ${tool.description ?? ''} ${fields} ${operations}`
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
    return haystack.includes(query);
}

function filteredCommands(entries: readonly ToolCommand[], options: ToolsListOptions): readonly ToolCommand[] {
    const server: string | undefined = options.server?.trim();
    const search: string | undefined = options.search?.trim();
    return entries.filter((entry: ToolCommand) => {
        if (server !== undefined && server !== '' && entry.tool.server !== server) {
            return false;
        }
        return search === undefined || search === '' ? true : toolMatches(entry.tool, search);
    });
}

function addToolsCommand(context: CliContext, program: Command, state: CatalogState): void {
    program
        .command('tools')
        .description('Lista as ferramentas do catálogo que o seu acesso alcança e o comando de cada uma')
        .option('--search <termo>', 'filtra por nome, descrição, campo ou operação')
        .option('--server <servidor>', 'filtra pelo servidor: nexo, admin ou connect')
        .action((_options: ToolsListOptions, command: Command) => {
            if (state.manifest === null) {
                throw usageError(state.failure ?? 'Sem o catálogo.', 'Entre com `nexo login`, ou defina NEXO_TOKEN.');
            }
            const opts: ToolsListOptions = command.optsWithGlobals();
            const entries: readonly ToolCommand[] = filteredCommands(state.commands, opts);
            if (opts.json === true) {
                const payload: unknown =
                    opts.search === undefined && opts.server === undefined
                        ? state.manifest
                        : { version: state.manifest.version, tools: entries.map((entry: ToolCommand) => entry.tool) };
                printLine(context, JSON.stringify(payload, null, 2));
                return;
            }
            printNotice(context, describeSource(state));
            entries.forEach((entry: ToolCommand) => {
                const path: string =
                    entry.path === null ? `nexo tool ${entry.tool.name} --server ${entry.tool.server}` : `nexo ${entry.path.join(' ')}`;
                printLine(context, terminalSafe(`${entry.tool.name}  ${entry.tool.server}  ${entry.tool.kind}  ${path}`));
            });
        });
}

/** Os comandos locais do catálogo (`nexo tool`, `nexo tools`) e um comando por ferramenta do manifesto carregado. */
export function addCatalogCommands(context: CliContext, program: Command, state: CatalogState): void {
    addToolCommand(context, program, state);
    addToolsCommand(context, program, state);
    if (state.manifest === null) {
        program.addHelpText('after', `\n${state.failure ?? 'Entre com `nexo login` para ver os comandos do catálogo do Nexo.'}`);
        return;
    }
    state.commands = addGeneratedCommands(context, program, state.manifest.tools);
}
