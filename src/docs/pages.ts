export type DocKind = 'regra' | 'guia' | 'api' | 'mcp' | 'cli';

export interface DocPage {
    readonly slug: string;
    readonly title: string;
    readonly description: string;
    readonly body: string;
    readonly kind?: DocKind;
    readonly url?: string;
    readonly routes?: readonly string[];
    readonly operations?: readonly string[];
    readonly tools?: readonly string[];
}

export interface DocBundle {
    readonly source: string;
    readonly fetchedAt: string;
    readonly pages: readonly DocPage[];
}

const SECTION_ANCHOR: RegExp = /^\[Seção intitulada .*\]\(#.*\)$/;
const TABLE_ROW: RegExp = /^\s*\|.*\|\s*$/;
const CONTEXT_PREFIX_PATTERNS: readonly (readonly [RegExp, string])[] = [
    [/\/v1\/automations|\/automacoes\//i, 'automacoes'],
    [/\/v1\/connect|\/connect\//i, 'connect'],
    [/\/admin\/mcp|mcp-admin/i, 'mcp-admin'],
    [/\/connect\/mcp|mcp-connect/i, 'mcp-connect'],
    [/\/mcp\b|referencia\/mcp/i, 'mcp'],
    [/\bnexo\s+[a-z-]+\s+\[/i, 'cli']
];

export function normalized(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
}

export function slugOf(title: string): string {
    return normalized(title)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function startsPage(lines: readonly string[], index: number): boolean {
    return /^# \S/.test(lines[index] ?? '') && lines[index + 1] === '' && (lines[index + 2] ?? '').startsWith('> ');
}

function pageStarts(lines: readonly string[]): readonly number[] {
    const starts: number[] = [];
    let fenced: boolean = false;
    lines.forEach((line: string, index: number) => {
        if (line.startsWith('```')) {
            fenced = !fenced;
        }
        if (!fenced && startsPage(lines, index)) {
            starts.push(index);
        }
    });
    return starts;
}

function tightRow(line: string): string {
    const indent: string = line.slice(0, line.length - line.trimStart().length);
    return (
        indent +
        line
            .trim()
            .split(/(?<!\\)\|/)
            .map((cell: string) => cell.trim().replace(/^(:?)-{3,}(:?)$/, '$1---$2'))
            .join(' | ')
            .trim()
    );
}

function tightTables(lines: readonly string[]): readonly string[] {
    let fenced: boolean = false;
    return lines.map((line: string) => {
        if (line.trimStart().startsWith('```')) {
            fenced = !fenced;
        }
        return !fenced && TABLE_ROW.test(line) ? tightRow(line) : line;
    });
}

function pageAt(lines: readonly string[], start: number, end: number): DocPage {
    const title: string = (lines[start] ?? '').slice(2).trim();
    const description: string = (lines[start + 2] ?? '').slice(2).trim();
    const body: string = tightTables(lines.slice(start + 3, end).filter((line: string) => !SECTION_ANCHOR.test(line)))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return { slug: slugOf(title), title, description, body };
}

function contextPrefixOf(page: DocPage): string | null {
    const sample: string = `${page.description}\n${page.body.slice(0, 600)}`;
    for (const [pattern, prefix] of CONTEXT_PREFIX_PATTERNS) {
        if (pattern.test(sample)) {
            return prefix;
        }
    }
    return null;
}

function uniqueSlugFor(page: DocPage, counts: ReadonlyMap<string, number>, taken: Set<string>): string {
    if ((counts.get(page.slug) ?? 0) <= 1 && !taken.has(page.slug)) {
        taken.add(page.slug);
        return page.slug;
    }
    const prefix: string | null = contextPrefixOf(page);
    const base: string = prefix === null ? page.slug : `${prefix}-${page.slug}`;
    if (!taken.has(base)) {
        taken.add(base);
        return base;
    }
    let suffix: number = 2;
    while (taken.has(`${base}-${String(suffix)}`)) {
        suffix += 1;
    }
    const resolved: string = `${base}-${String(suffix)}`;
    taken.add(resolved);
    return resolved;
}

function deduplicateSlugs(pages: readonly DocPage[]): readonly DocPage[] {
    const counts: Map<string, number> = new Map();
    for (const page of pages) {
        counts.set(page.slug, (counts.get(page.slug) ?? 0) + 1);
    }
    const taken: Set<string> = new Set();
    return pages.map((page: DocPage): DocPage => ({ ...page, slug: uniqueSlugFor(page, counts, taken) }));
}

export function splitPages(fullText: string): readonly DocPage[] {
    const lines: readonly string[] = fullText.replace(/\r\n/g, '\n').split('\n');
    const starts: readonly number[] = pageStarts(lines);
    const raw: readonly DocPage[] = starts.map((start: number, position: number) =>
        pageAt(lines, start, starts[position + 1] ?? lines.length)
    );
    return deduplicateSlugs(raw);
}
