import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CliContext } from '../context.js';
import type { DocBundle, DocKind, DocPage } from './pages.js';

export const DOCS_INDEX_URL: string = 'https://docs.nexo.winningsales.com.br/docs-index.json';
const VALID_KINDS: ReadonlySet<string> = new Set(['regra', 'guia', 'api', 'mcp', 'cli']);
const NOT_MODIFIED: number = 304;

interface RawIndexSection {
    readonly heading: string;
    readonly anchor: string;
    readonly body: string;
}

interface RawIndexPage {
    readonly slug: string;
    readonly url?: string;
    readonly kind?: string;
    readonly title: string;
    readonly description?: string;
    readonly routes?: readonly string[];
    readonly operations?: readonly string[];
    readonly tools?: readonly string[];
    readonly sections: readonly RawIndexSection[];
}

interface CachedDocsIndex {
    readonly etag: string | null;
    readonly fetchedAt: string;
    readonly bundle: DocBundle;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): readonly string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }
    const items: string[] = value.filter((item: unknown): item is string => typeof item === 'string');
    return items.length > 0 ? items : undefined;
}

function isRawSection(value: unknown): value is RawIndexSection {
    return isRecord(value) && typeof value.heading === 'string' && typeof value.anchor === 'string' && typeof value.body === 'string';
}

function isRawPage(value: unknown): value is RawIndexPage {
    return isRecord(value) && typeof value.slug === 'string' && typeof value.title === 'string' && Array.isArray(value.sections);
}

function bodyFromSections(sections: readonly RawIndexSection[]): string {
    const blocks: string[] = [];
    for (const section of sections) {
        if (!isRawSection(section)) {
            continue;
        }
        const part: string = section.anchor === '' ? section.body : `## ${section.heading}\n\n${section.body}`;
        if (part.trim() !== '') {
            blocks.push(part.trim());
        }
    }
    return blocks.join('\n\n');
}

function toDocPage(raw: RawIndexPage): DocPage {
    const kind: DocKind | undefined = typeof raw.kind === 'string' && VALID_KINDS.has(raw.kind) ? (raw.kind as DocKind) : undefined;
    const routes: readonly string[] | undefined = stringList(raw.routes);
    const operations: readonly string[] | undefined = stringList(raw.operations);
    const tools: readonly string[] | undefined = stringList(raw.tools);
    return {
        slug: raw.slug,
        title: raw.title,
        description: typeof raw.description === 'string' ? raw.description : '',
        body: bodyFromSections(raw.sections),
        ...(kind === undefined ? {} : { kind }),
        ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
        ...(routes === undefined ? {} : { routes }),
        ...(operations === undefined ? {} : { operations }),
        ...(tools === undefined ? {} : { tools })
    };
}

/** Converte o JSON de `public/docs-index.json` para `DocBundle`; devolve `null` se o formato não bater. */
export function parseDocsIndex(value: unknown, fetchedAt: string = new Date().toISOString()): DocBundle | null {
    if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.pages)) {
        return null;
    }
    const pages: DocPage[] = [];
    for (const item of value.pages) {
        if (isRawPage(item)) {
            pages.push(toDocPage(item));
        }
    }
    return pages.length === 0 ? null : { source: DOCS_INDEX_URL, fetchedAt, pages };
}

function cachePathOf(context: CliContext): string {
    return join(dirname(context.store.path), 'docs', 'docs-index-cache.json');
}

function isCachedPage(value: unknown): value is DocPage {
    return (
        isRecord(value) &&
        typeof value.slug === 'string' &&
        typeof value.title === 'string' &&
        typeof value.description === 'string' &&
        typeof value.body === 'string'
    );
}

function readCachedIndex(file: string): CachedDocsIndex | null {
    if (!existsSync(file)) {
        return null;
    }
    try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (
            !isRecord(parsed) ||
            typeof parsed.fetchedAt !== 'string' ||
            !isRecord(parsed.bundle) ||
            typeof parsed.bundle.fetchedAt !== 'string' ||
            !Array.isArray(parsed.bundle.pages) ||
            !parsed.bundle.pages.every(isCachedPage)
        ) {
            return null;
        }
        return {
            etag: typeof parsed.etag === 'string' ? parsed.etag : null,
            fetchedAt: parsed.fetchedAt,
            bundle: parsed.bundle as unknown as DocBundle
        };
    } catch {
        return null;
    }
}

function writeCachedIndex(file: string, entry: CachedDocsIndex): void {
    try {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        writeFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    } catch {
        return;
    }
}

async function parseJsonResponse(response: Response): Promise<unknown> {
    try {
        return await response.json();
    } catch {
        return null;
    }
}

/**
 * Baixa `docs-index.json` com `ETag` em disco (`304 Not Modified` reaproveita o cache).
 * Devolve `null` quando o servidor não serve o índice JSON (permite cair para `llms-full.txt`).
 */
export async function fetchDocsIndex(context: CliContext): Promise<DocBundle | null> {
    const file: string = cachePathOf(context);
    const cached: CachedDocsIndex | null = readCachedIndex(file);
    const headers: Record<string, string> = {
        accept: 'application/json',
        ...(cached?.etag === null || cached === null ? {} : { 'if-none-match': cached.etag })
    };
    const response: Response = await context.fetchFn(DOCS_INDEX_URL, { method: 'GET', headers });
    if (response.status === NOT_MODIFIED && cached !== null) {
        return cached.bundle;
    }
    if (!response.ok) {
        return null;
    }
    const fetchedAt: string = new Date().toISOString();
    const bundle: DocBundle | null = parseDocsIndex(await parseJsonResponse(response), fetchedAt);
    if (bundle === null) {
        return null;
    }
    writeCachedIndex(file, { etag: response.headers.get('etag'), fetchedAt, bundle });
    return bundle;
}
