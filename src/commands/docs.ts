import { readAsset } from '../assets.js';
import { printJson, printLine, printNotice } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import { splitPages } from '../docs/pages.js';
import type { DocBundle, DocPage } from '../docs/pages.js';
import { pageNamed, searchPages } from '../docs/search.js';
import type { SearchHit } from '../docs/search.js';
import { childrenOf, sectionNamed, sectionsOf, shownText } from '../docs/sections.js';
import type { DocSection, SectionSummary, ShownText } from '../docs/sections.js';

export interface DocsOptions extends GlobalOptions {
    readonly online?: boolean;
    readonly limit?: string;
}

const ONLINE_SOURCE: string = 'https://docs.nexo.winningsales.com.br/llms-full.txt';
const SITE: string = 'https://docs.nexo.winningsales.com.br';
const RULES_INDEX: string = 'regras-de-negocio';
const NO_RULES_OFFLINE: string =
    'A documentação embutida nesta versão da CLI ainda não traz as regras de negócio do Nexo. Para elas, repita com --online.';

function isBundle(value: unknown): value is DocBundle {
    return typeof value === 'object' && value !== null && Array.isArray((value as { pages?: unknown }).pages);
}

function bundledPages(): DocBundle {
    const parsed: unknown = JSON.parse(readAsset('docs/pages.json'));
    if (!isBundle(parsed)) {
        throw new CliError('A documentação embutida está corrompida.', EXIT_CODES.failure, 'Reinstale a CLI, ou use --online.');
    }
    return parsed;
}

async function onlinePages(context: CliContext): Promise<DocBundle> {
    const response: Response = await context.fetchFn(ONLINE_SOURCE, { method: 'GET', headers: { accept: 'text/plain' } });
    if (!response.ok) {
        throw new CliError(`O site de docs respondeu ${String(response.status)}.`, EXIT_CODES.failure, 'Tente sem --online.');
    }
    return { source: ONLINE_SOURCE, fetchedAt: new Date().toISOString(), pages: splitPages(await response.text()) };
}

async function pagesFor(context: CliContext, options: DocsOptions): Promise<DocBundle> {
    return options.online === true ? onlinePages(context) : bundledPages();
}

function limitOf(raw: string | undefined): number {
    const limit: number = Number(raw ?? '8');
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw usageError('--limit vai de 1 a 50.');
    }
    return limit;
}

export async function docsList(context: CliContext, options: DocsOptions): Promise<void> {
    const bundle: DocBundle = await pagesFor(context, options);
    if (options.json === true) {
        printJson(context, {
            fetchedAt: bundle.fetchedAt,
            pages: bundle.pages.map(({ slug, title, description }) => ({ slug, title, description }))
        });
        return;
    }
    for (const page of bundle.pages) {
        printLine(context, `${page.slug}\n    ${page.title}: ${page.description}`);
    }
    printLine(context, `\nDocumentação de ${bundle.fetchedAt.slice(0, 10)}. Site: ${SITE}`);
}

function hasRules(bundle: DocBundle): boolean {
    return bundle.pages.some((page: DocPage) => page.slug === RULES_INDEX);
}

function warnWithoutRules(context: CliContext, bundle: DocBundle, options: DocsOptions): void {
    if (options.online !== true && !hasRules(bundle)) {
        printNotice(context, NO_RULES_OFFLINE);
    }
}

function targetOf(hit: SearchHit): string {
    return hit.section === null ? hit.page.slug : `${hit.page.slug}#${hit.section.slug}`;
}

export async function docsSearch(context: CliContext, query: string, options: DocsOptions): Promise<void> {
    const bundle: DocBundle = await pagesFor(context, options);
    const hits: readonly SearchHit[] = searchPages(bundle.pages, query, limitOf(options.limit));
    warnWithoutRules(context, bundle, options);
    if (options.json === true) {
        printJson(
            context,
            hits.map((hit: SearchHit) => ({
                slug: hit.page.slug,
                title: hit.page.title,
                section: hit.section === null ? null : { slug: hit.section.slug, title: hit.section.title },
                show: targetOf(hit),
                score: hit.score,
                snippet: hit.snippet
            }))
        );
        return;
    }
    if (hits.length === 0) {
        printLine(context, `Nada encontrado para "${query}". Tente outras palavras, ou \`nexo docs list\`.`);
        return;
    }
    for (const hit of hits) {
        const where: string = hit.section === null ? hit.page.title : `${hit.page.title} › ${hit.section.title}`;
        printLine(context, `${targetOf(hit)}  (${where})\n    ${hit.snippet}`);
    }
    printLine(context, '\nLeia com `nexo docs show <página>` ou só a seção com `nexo docs show <página>#<seção>`.');
}

function sizeOf(chars: number): string {
    return chars < 1000 ? `${String(chars)} caracteres` : `${String(Math.round(chars / 1000))} mil caracteres`;
}

function partsIndex(page: DocPage, shown: ShownText, options: DocsOptions): string {
    const online: string = options.online === true ? ' --online' : '';
    const what: string = shown.section === null ? 'A página' : 'A seção';
    const lines: readonly string[] = shown.parts.map(
        (part: SectionSummary) => `- ${page.slug}#${part.slug}: ${part.title} (${sizeOf(part.chars)})`
    );
    return [
        `${what} tem ${sizeOf(shown.chars)}, mais do que cabe numa resposta. Leia uma parte com \`nexo docs show ${page.slug}#<seção>${online}\`:`,
        '',
        ...lines
    ].join('\n');
}

function shownMarkdown(page: DocPage, shown: ShownText, options: DocsOptions): string {
    const head: string = shown.section === null ? `# ${page.title}\n\n> ${page.description}` : `# ${page.title}`;
    const text: string = `${head}\n\n${shown.text}`;
    return shown.complete || shown.parts.length === 0 ? text : `${text}\n\n---\n\n${partsIndex(page, shown, options)}`;
}

function sectionOf(page: DocPage, name: string | undefined): DocSection | null {
    if (name === undefined) {
        return null;
    }
    const sections: readonly DocSection[] = sectionsOf(page);
    const section: DocSection | null = sectionNamed(sections, name);
    if (section === null) {
        throw new CliError(
            `A página ${page.slug} não tem uma seção única com "${name}".`,
            EXIT_CODES.notFound,
            `As seções de cima: ${
                childrenOf(sections, null)
                    .map((candidate: DocSection) => candidate.slug)
                    .join(', ') || 'nenhuma'
            }.`
        );
    }
    return section;
}

function pageOf(bundle: DocBundle, name: string, options: DocsOptions): DocPage {
    const page: DocPage | null = pageNamed(bundle.pages, name);
    if (page === null) {
        const rules: string = options.online !== true && !hasRules(bundle) ? ` ${NO_RULES_OFFLINE}` : '';
        throw new CliError(
            `Nenhuma página única com "${name}".`,
            EXIT_CODES.notFound,
            `Veja os nomes com \`nexo docs list\` ou busque com \`nexo docs search\`.${rules}`
        );
    }
    return page;
}

export async function docsShow(context: CliContext, target: string, options: DocsOptions): Promise<void> {
    const split: number = target.indexOf('#');
    const pageName: string = split === -1 ? target : target.slice(0, split);
    const sectionName: string | undefined = split === -1 ? undefined : target.slice(split + 1);
    const page: DocPage = pageOf(await pagesFor(context, options), pageName, options);
    const shown: ShownText = shownText(page, sectionOf(page, sectionName));
    if (options.json === true) {
        printJson(context, {
            slug: page.slug,
            title: page.title,
            description: page.description,
            section: shown.section === null ? null : { slug: shown.section.slug, title: shown.section.title },
            complete: shown.complete,
            chars: shown.chars,
            body: shown.text,
            sections: shown.parts
        });
        return;
    }
    printLine(context, shownMarkdown(page, shown, options));
}
