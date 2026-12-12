import type { CatalogTool } from './catalog.types.js';

const IRREGULAR_PLURALS: Readonly<Record<string, string>> = { person: 'people', analysis: 'analyses' };

/** O caminho de um comando gerado (`['deals', 'find']`, `['my-day']`). */
export interface CommandName {
    readonly path: readonly string[];
}

/** O ato da ferramenta que dá nome ao grupo (`dashboards`): um subcomando explícito, para o grupo seguir só mostrando a ajuda. */
export const GROUP_TOOL_ACT: string = 'show';

function segmentsOf(name: string): readonly string[] {
    return name.split('_').filter((segment: string) => segment !== '');
}

function groupOf(first: string, firstSegments: ReadonlySet<string>): string {
    const plural: string = IRREGULAR_PLURALS[first] ?? `${first}s`;
    return firstSegments.has(plural) ? plural : first;
}

function membersByGroup(names: readonly string[], firstSegments: ReadonlySet<string>): ReadonlyMap<string, ReadonlySet<string>> {
    const groups: Map<string, Set<string>> = new Map();
    names.forEach((name: string) => {
        const group: string = groupOf(segmentsOf(name)[0] ?? name, firstSegments);
        groups.set(group, (groups.get(group) ?? new Set<string>()).add(name));
    });
    return groups;
}

/**
 * Os nomes dos comandos saem só do manifesto, para não mudarem quando um comando escrito à mão sai:
 * `deals_find` e `deal_brief` viram `deals find` e `deals brief` (o singular entra no plural que já existe);
 * uma ferramenta sozinha no grupo vira um comando de primeiro nível (`my_day` → `my-day`); a que dá nome ao grupo
 * vira `<grupo> show` (`dashboards` → `dashboards show`).
 */
export function commandNames(tools: readonly CatalogTool[]): ReadonlyMap<string, CommandName> {
    const names: readonly string[] = [...new Set(tools.map((tool: CatalogTool) => tool.name))];
    const firstSegments: ReadonlySet<string> = new Set(names.map((name: string) => segmentsOf(name)[0] ?? name));
    const groups: ReadonlyMap<string, ReadonlySet<string>> = membersByGroup(names, firstSegments);
    const result: Map<string, CommandName> = new Map();
    names.forEach((name: string) => {
        const segments: readonly string[] = segmentsOf(name);
        const group: string = groupOf(segments[0] ?? name, firstSegments);
        const rest: readonly string[] = segments.slice(1);
        if ((groups.get(group)?.size ?? 0) < 2) {
            result.set(name, { path: [segments.join('-')] });
            return;
        }
        result.set(name, { path: [group, rest.length === 0 ? GROUP_TOOL_ACT : rest.join('-')] });
    });
    return result;
}

export function kebabOf(property: string): string {
    return property
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/_/g, '-')
        .toLowerCase();
}
