import { inferKindOf, normalized } from './pages.js';
import type { DocKind, DocPage } from './pages.js';
import { bodyLines, sectionsOf } from './sections.js';
import type { DocSection } from './sections.js';

export interface SearchHit {
    readonly page: DocPage;
    readonly section: DocSection | null;
    readonly score: number;
    readonly snippet: string;
}

const SNIPPET_LENGTH: number = 160;
const STEM_LENGTH: number = 5;
const BM25_K1: number = 1.2;
const BM25_B: number = 0.75;
const STOPWORDS: ReadonlySet<string> = new Set([
    'a',
    'ao',
    'aos',
    'as',
    'com',
    'como',
    'da',
    'das',
    'de',
    'do',
    'dos',
    'e',
    'em',
    'na',
    'nas',
    'no',
    'nos',
    'o',
    'os',
    'ou',
    'para',
    'pela',
    'pelas',
    'pelo',
    'pelos',
    'por',
    'qual',
    'quando',
    'que',
    'se',
    'sem',
    'um',
    'uma',
    'and',
    'for',
    'from',
    'how',
    'in',
    'is',
    'of',
    'on',
    'or',
    'the',
    'to',
    'with'
]);

interface IndexedField {
    readonly counts: readonly ReadonlyMap<string, number>[];
    readonly lengths: readonly number[];
    readonly avgLength: number;
    readonly docFreq: ReadonlyMap<string, number>;
}

function stripEdgePunctuation(token: string): string {
    return token.replace(/^[^a-z0-9/]+|[^a-z0-9]+$/g, '');
}

function rawTokensOf(text: string): readonly string[] {
    const parts: string[] = normalized(text).split(/[^a-z0-9_.:/-]+/);
    const cleaned: string[] = [];
    for (const part of parts) {
        const token: string = stripEdgePunctuation(part);
        if (token.length > 1) {
            cleaned.push(token);
        }
    }
    return cleaned;
}

function stemOf(token: string): string {
    return /[-/.:_]/.test(token) || token.length < STEM_LENGTH ? token : token.slice(0, STEM_LENGTH);
}

function expandToken(token: string): readonly string[] {
    const main: string = stemOf(token);
    if (!/[-/.:_]/.test(token)) {
        return [main];
    }
    const subs: string[] = token
        .split(/[-/.:_]+/)
        .filter((part: string) => part.length > 1 && !STOPWORDS.has(part))
        .map(stemOf);
    return [...new Set([main, ...subs])];
}

function stemsOf(text: string): readonly string[] {
    return rawTokensOf(text).flatMap(expandToken);
}

function queryTermsOf(query: string): readonly string[] {
    const raw: readonly string[] = rawTokensOf(query);
    const meaningful: readonly string[] = raw.filter((token: string) => !STOPWORDS.has(token));
    const chosen: readonly string[] = meaningful.length > 0 ? meaningful : raw;
    return [...new Set(chosen.map(stemOf))];
}

function countMapOf(tokens: readonly string[]): ReadonlyMap<string, number> {
    const counts: Map<string, number> = new Map();
    for (const token of tokens) {
        counts.set(token, (counts.get(token) ?? 0) + 1);
    }
    return counts;
}

function addDocKeys(docFreq: Map<string, number>, map: ReadonlyMap<string, number>): void {
    for (const key of map.keys()) {
        docFreq.set(key, (docFreq.get(key) ?? 0) + 1);
    }
}

function buildField(texts: readonly string[]): IndexedField {
    const tokenLists: readonly (readonly string[])[] = texts.map(stemsOf);
    const counts: readonly ReadonlyMap<string, number>[] = tokenLists.map(countMapOf);
    const lengths: readonly number[] = tokenLists.map((tokens: readonly string[]) => tokens.length);
    const totalLength: number = lengths.reduce((sum: number, length: number) => sum + length, 0);
    const docFreq: Map<string, number> = new Map();
    for (const map of counts) {
        addDocKeys(docFreq, map);
    }
    return { counts, lengths, avgLength: Math.max(1, totalLength / Math.max(1, texts.length)), docFreq };
}

function bm25Term(field: IndexedField, index: number, term: string): number {
    const tf: number = field.counts[index]?.get(term) ?? 0;
    if (tf === 0) {
        return 0;
    }
    const df: number = field.docFreq.get(term) ?? 0;
    const idf: number = Math.log(1 + (field.counts.length - df + 0.5) / (df + 0.5));
    const relLen: number = (field.lengths[index] ?? 0) / field.avgLength;
    return (idf * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * relLen));
}

function symbolTextOf(page: DocPage): string {
    return [page.slug, ...(page.routes ?? []), ...(page.operations ?? []), ...(page.tools ?? [])].join(' ');
}

function kindMultiplierOf(page: DocPage): number {
    const kind: DocKind = inferKindOf(page);
    if (kind === 'regra') {
        return 1.15;
    }
    return kind === 'guia' ? 1.08 : 1;
}

function minimumMatchesFor(termCount: number): number {
    return termCount <= 2 ? termCount : Math.ceil(termCount * 0.6);
}

function scorePage(page: DocPage, index: number, headField: IndexedField, bodyField: IndexedField, terms: readonly string[]): number {
    let score: number = 0;
    let matched: number = 0;
    for (const term of terms) {
        const termScore: number = bm25Term(headField, index, term) * 2.5 + bm25Term(bodyField, index, term);
        if (termScore > 0) {
            matched += 1;
            score += termScore;
        }
    }
    return matched < minimumMatchesFor(terms.length) ? 0 : Math.round(score * kindMultiplierOf(page) * 100) / 100;
}

function sectionScore(lines: readonly string[], section: DocSection, terms: readonly string[]): number {
    const titleStems: ReadonlySet<string> = new Set(stemsOf(section.title));
    const bodyCounts: ReadonlyMap<string, number> = countMapOf(stemsOf(lines.slice(section.line + 1, section.ownEnd).join('\n')));
    return terms.reduce((total: number, term: string) => {
        const inTitle: number = titleStems.has(term) ? 10 : 0;
        const inBody: number = Math.min(20, bodyCounts.get(term) ?? 0);
        return total + inTitle + inBody;
    }, 0);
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

function matchingLine(scope: readonly string[], terms: readonly string[]): string | undefined {
    const wanted: ReadonlySet<string> = new Set(terms);
    return scope.find((candidate: string) => stemsOf(candidate).some((stem: string) => wanted.has(stem)));
}

function snippetOf(page: DocPage, section: DocSection | null, terms: readonly string[]): string {
    const lines: readonly string[] = bodyLines(page);
    const scope: readonly string[] = section === null ? lines : lines.slice(section.line + 1, section.ownEnd);
    const line: string = matchingLine(scope, terms) ?? section?.title ?? page.description;
    const clean: string = line.replace(/\s+/g, ' ').trim();
    return clean.length > SNIPPET_LENGTH ? `${clean.slice(0, SNIPPET_LENGTH - 1)}…` : clean;
}

export function searchPages(pages: readonly DocPage[], query: string, limit: number, kind?: DocKind): readonly SearchHit[] {
    const pool: readonly DocPage[] = kind === undefined ? pages : pages.filter((page: DocPage) => inferKindOf(page) === kind);
    const terms: readonly string[] = queryTermsOf(query);
    if (terms.length === 0 || pool.length === 0) {
        return [];
    }
    const headField: IndexedField = buildField(pool.map((page: DocPage) => `${page.title} ${page.description} ${symbolTextOf(page)}`));
    const bodyField: IndexedField = buildField(pool.map((page: DocPage) => page.body));
    return pool
        .map((page: DocPage, index: number) => ({ page, score: scorePage(page, index, headField, bodyField, terms) }))
        .filter((hit: { readonly score: number }) => hit.score > 0)
        .sort((left: { readonly score: number }, right: { readonly score: number }) => right.score - left.score)
        .slice(0, limit)
        .map(({ page, score }: { readonly page: DocPage; readonly score: number }) => {
            const section: DocSection | null = bestSection(page, terms);
            return { page, section, score, snippet: snippetOf(page, section, terms) };
        });
}

function basenameOf(slug: string): string {
    const slash: number = slug.lastIndexOf('/');
    return slash === -1 ? slug : slug.slice(slash + 1);
}

export function pageNamed(pages: readonly DocPage[], name: string): DocPage | null {
    const wanted: string = normalized(name).trim();
    const bySlug: ReadonlyMap<string, DocPage> = new Map(pages.map((page: DocPage) => [page.slug, page]));
    const exact: DocPage | undefined = bySlug.get(wanted) ?? pages.find((page: DocPage) => normalized(page.title) === wanted);
    if (exact !== undefined) {
        return exact;
    }
    const byBase: readonly DocPage[] = pages.filter((page: DocPage) => basenameOf(page.slug) === wanted);
    if (byBase.length === 1) {
        return byBase[0] ?? null;
    }
    const partial: readonly DocPage[] = pages.filter(
        (page: DocPage) => page.slug.includes(wanted) || normalized(page.title).includes(wanted)
    );
    return partial.length === 1 ? (partial[0] ?? null) : null;
}
