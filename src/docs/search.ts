import { normalized } from './pages.js';
import type { DocPage } from './pages.js';
import { bodyLines, sectionsOf } from './sections.js';
import type { DocSection } from './sections.js';

export interface SearchHit {
    readonly page: DocPage;
    readonly section: DocSection | null;
    readonly score: number;
    readonly snippet: string;
}

const BODY_HITS_CAP: number = 20;
const SNIPPET_LENGTH: number = 160;

function termsOf(query: string): readonly string[] {
    return normalized(query)
        .split(/[^a-z0-9_.:/-]+/)
        .filter((term: string) => term.length > 1);
}

function occurrences(text: string, term: string): number {
    let count: number = 0;
    let from: number = text.indexOf(term);
    while (from !== -1 && count < BODY_HITS_CAP) {
        count += 1;
        from = text.indexOf(term, from + term.length);
    }
    return count;
}

function scoreOf(page: DocPage, terms: readonly string[]): number {
    const title: string = normalized(page.title);
    const description: string = normalized(page.description);
    const body: string = normalized(page.body);
    let score: number = 0;
    for (const term of terms) {
        const found: number = (title.includes(term) ? 10 : 0) + (description.includes(term) ? 4 : 0) + occurrences(body, term);
        if (found === 0) {
            return 0;
        }
        score += found;
    }
    return score;
}

function sectionScore(lines: readonly string[], section: DocSection, terms: readonly string[]): number {
    const title: string = normalized(section.title);
    const own: string = normalized(lines.slice(section.line + 1, section.ownEnd).join('\n'));
    return terms.reduce((total: number, term: string) => total + (title.includes(term) ? 10 : 0) + occurrences(own, term), 0);
}

function bestSection(page: DocPage, terms: readonly string[]): DocSection | null {
    const lines: readonly string[] = bodyLines(page);
    let best: DocSection | null = null;
    let bestScore: number = 0;
    for (const section of sectionsOf(page)) {
        const score: number = sectionScore(lines, section, terms);
        if (score > bestScore) {
            best = section;
            bestScore = score;
        }
    }
    return best;
}

function snippetOf(page: DocPage, section: DocSection | null, terms: readonly string[]): string {
    const first: string = terms[0] ?? '';
    const lines: readonly string[] = bodyLines(page);
    const scope: readonly string[] = section === null ? lines : lines.slice(section.line + 1, section.ownEnd);
    const line: string = scope.find((candidate: string) => normalized(candidate).includes(first)) ?? section?.title ?? page.description;
    const clean: string = line.replace(/\s+/g, ' ').trim();
    return clean.length > SNIPPET_LENGTH ? `${clean.slice(0, SNIPPET_LENGTH - 1)}…` : clean;
}

export function searchPages(pages: readonly DocPage[], query: string, limit: number): readonly SearchHit[] {
    const terms: readonly string[] = termsOf(query);
    if (terms.length === 0) {
        return [];
    }
    return pages
        .map((page: DocPage) => ({ page, score: scoreOf(page, terms) }))
        .filter((hit: { readonly score: number }) => hit.score > 0)
        .sort((left: { readonly score: number }, right: { readonly score: number }) => right.score - left.score)
        .slice(0, limit)
        .map(({ page, score }: { readonly page: DocPage; readonly score: number }) => {
            const section: DocSection | null = bestSection(page, terms);
            return { page, section, score, snippet: snippetOf(page, section, terms) };
        });
}

export function pageNamed(pages: readonly DocPage[], name: string): DocPage | null {
    const wanted: string = normalized(name).trim();
    const bySlug: Map<string, DocPage> = new Map(pages.map((page: DocPage) => [page.slug, page]));
    const exact: DocPage | undefined = bySlug.get(wanted) ?? pages.find((page: DocPage) => normalized(page.title) === wanted);
    if (exact !== undefined) {
        return exact;
    }
    const partial: readonly DocPage[] = pages.filter(
        (page: DocPage) => page.slug.includes(wanted) || normalized(page.title).includes(wanted)
    );
    return partial.length === 1 ? (partial[0] ?? null) : null;
}
