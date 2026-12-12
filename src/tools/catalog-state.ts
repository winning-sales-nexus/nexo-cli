import { readFileSync } from 'node:fs';
import type { Command } from 'commander';
import { profileName, currentSession } from '../config/session.js';
import type { Session } from '../config/session.js';
import type { CliContext } from '../context.js';
import { cacheFileOf, loadManifest } from './catalog-cache.js';
import type { ManifestSource, ToolCommand, ToolManifest } from './catalog.types.js';

/** O catálogo desta execução: o manifesto carregado (ou o motivo de não ter), e onde cada ferramenta virou comando. */
export interface CatalogState {
    manifest: ToolManifest | null;
    source: ManifestSource | null;
    failure: string | null;
    commands: readonly ToolCommand[];
}

/** Comandos que nunca precisam do catálogo: não leem nem o disco. */
const WITHOUT_CATALOG: ReadonlySet<string> = new Set(['login', 'logout', 'whoami', 'docs', 'mcp', 'use', 'companies', 'api']);

export function emptyCatalog(failure: string | null = null): CatalogState {
    return { manifest: null, source: null, failure, commands: [] };
}

function profileOption(argv: readonly string[]): string | undefined {
    const index: number = argv.findIndex((word: string) => word === '-p' || word === '--profile');
    const inline: string | undefined = argv.find((word: string) => word.startsWith('--profile='));
    return index === -1 ? inline?.slice('--profile='.length) : argv[index + 1];
}

/** As palavras do comando, sem as opções globais (`-p perfil`, `--json`). */
export function commandWords(argv: readonly string[]): readonly string[] {
    const words: string[] = [];
    for (let index: number = 0; index < argv.length; index += 1) {
        const word: string = argv[index] ?? '';
        if (word === '-p' || word === '--profile') {
            index += 1;
            continue;
        }
        if (word.startsWith('-')) {
            break;
        }
        words.push(word);
    }
    return words;
}

/** O subcomando pelo nome ou por um apelido. */
export function childNamed(parent: Command, name: string): Command | undefined {
    const byName: ReadonlyMap<string, Command> = new Map(
        parent.commands.flatMap((command: Command) => [command.name(), ...command.aliases()].map((key: string) => [key, command] as const))
    );
    return byName.get(name);
}

/** Se o comando tem ação própria (além de subcomandos); o commander não expõe isso fora do campo interno. */
export function hasAction(command: Command): boolean {
    return Reflect.get(command, '_actionHandler') !== null;
}

/**
 * Se o pedido cai num comando escrito à mão: aí o catálogo vem só do disco, sem chamada a mais. Ajuda, nenhum comando,
 * `nexo tool(s)` ou um nome que a mão não tem vão à API (com If-None-Match).
 */
export function handlesByHand(program: Command, words: readonly string[]): boolean {
    let current: Command = program;
    for (const word of words) {
        const child: Command | undefined = childNamed(current, word);
        if (child === undefined) {
            return current !== program && (current.commands.length === 0 || hasAction(current));
        }
        current = child;
    }
    return current !== program && !['tool', 'tools', 'help'].includes(current.name());
}

function cachedOnly(context: CliContext, session: Session): CatalogState {
    try {
        const cached: { manifest?: ToolManifest } = JSON.parse(readFileSync(cacheFileOf(context, session), 'utf8')) as {
            manifest?: ToolManifest;
        };
        return cached.manifest === undefined ? emptyCatalog() : { ...emptyCatalog(), manifest: cached.manifest, source: 'stale_cache' };
    } catch {
        return emptyCatalog();
    }
}

/** Carrega o catálogo para esta linha de comando: da API, do disco, ou nada (sem login, ou comando que não usa). */
export async function catalogFor(context: CliContext, handProgram: Command, argv: readonly string[]): Promise<CatalogState> {
    const words: readonly string[] = commandWords(argv);
    if (argv.includes('-v') || argv.includes('--version') || WITHOUT_CATALOG.has(words[0] ?? '')) {
        return emptyCatalog();
    }
    let session: Session | null;
    try {
        session = currentSession(context.store, profileName(profileOption(argv), context.env), context.env);
    } catch {
        return emptyCatalog();
    }
    if (session === null) {
        return emptyCatalog('Entre com `nexo login` para ver os comandos do catálogo do Nexo.');
    }
    if (handlesByHand(handProgram, words)) {
        return cachedOnly(context, session);
    }
    try {
        const loaded: { manifest: ToolManifest; source: ManifestSource } = await loadManifest(context, session);
        return { ...emptyCatalog(), manifest: loaded.manifest, source: loaded.source };
    } catch (error: unknown) {
        const reason: string = error instanceof Error ? error.message : String(error);
        return emptyCatalog(`Os comandos do catálogo do Nexo não carregaram: ${reason}`);
    }
}
