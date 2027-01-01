import type { Command } from 'commander';
import { printNotice } from '../context.js';
import type { CliContext } from '../context.js';
import type { CatalogState } from './catalog-state.js';
import type { ToolCommand } from './catalog.types.js';
import { COMMAND_TOOLS } from './tool-manifest.js';
import type { ToolDeclaration } from './tool-manifest.js';

/** Comandos à mão que trabalham com arquivos da máquina: ficam, mesmo usando uma ferramenta por baixo. */
const LOCAL_WORKFLOWS: ReadonlySet<string> = new Set(['pull', 'push', 'status', 'init', 'import', 'add', 'download', 'open', 'install']);

/** Operações REST sem parte equivalente direta no comando gerado do catálogo: não emitem aviso enganoso. */
const REST_ONLY_PATHS: ReadonlySet<string> = new Set([
    'nexo automations versions',
    'nexo automations run',
    'nexo dashboards run'
]);

function pathOf(command: Command): string {
    const names: string[] = [];
    for (let current: Command | null = command; current !== null; current = current.parent) {
        names.unshift(current.name());
    }
    return names.join(' ');
}

function singleKey(declaration: ToolDeclaration | undefined): string | null {
    if (declaration === undefined || 'none' in declaration) {
        return null;
    }
    return typeof declaration.key === 'string' ? declaration.key : null;
}

function replacementOf(entry: ToolCommand): string {
    return entry.path === null ? `nexo tool ${entry.tool.name} --server ${entry.tool.server}` : `nexo ${entry.path.join(' ')}`;
}

/**
 * O aviso de um comando escrito à mão que repete uma ferramenta do catálogo: ele ainda roda, como apelido, e diz qual
 * comando gerado faz o mesmo. Sai quando o comando à mão sair (a lista de base da regra `local/no-hand-command`).
 */
export function noticeRepeatedTool(context: CliContext, catalog: CatalogState, action: Command): void {
    const path: string = pathOf(action);
    const key: string | null = singleKey(COMMAND_TOOLS[path]);
    if (key === null || LOCAL_WORKFLOWS.has(action.name()) || REST_ONLY_PATHS.has(path)) {
        return;
    }
    const entry: ToolCommand | undefined = catalog.commands.find((candidate: ToolCommand) => candidate.tool.name === key);
    if (entry === undefined || replacementOf(entry) === path) {
        return;
    }
    printNotice(
        context,
        `Aviso: \`${path}\` repete a ferramenta ${key} do catálogo e vai sair. Use \`${replacementOf(entry)}\` (veja \`${replacementOf(entry)} --help\`).`
    );
}
