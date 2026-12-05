import { normalized, slugOf } from './pages.js';
import type { DocPage } from './pages.js';

export interface DocSection {
    readonly slug: string;
    readonly title: string;
    readonly level: number;
    readonly line: number;
    readonly ownEnd: number;
    readonly end: number;
}

export interface SectionSummary {
    readonly slug: string;
    readonly title: string;
    readonly chars: number;
}

export interface ShownText {
    readonly section: DocSection | null;
    readonly text: string;
    readonly complete: boolean;
    readonly chars: number;
    readonly parts: readonly SectionSummary[];
}

/** O teto de uma resposta do `show`: abaixo dos 30 mil caracteres que o Claude Code mostra de um comando, e muito abaixo dos 25 mil tokens. */
export const SHOW_LIMIT: number = 28_000;

const HEADING: RegExp = /^(#{2,6}) (.+)$/;

interface Heading {
    readonly level: number;
    readonly title: string;
    readonly line: number;
}

function headingsOf(lines: readonly string[]): readonly Heading[] {
    const headings: Heading[] = [];
    let fenced: boolean = false;
    lines.forEach((line: string, index: number) => {
        if (line.trimStart().startsWith('```')) {
            fenced = !fenced;
        }
        const match: RegExpExecArray | null = fenced ? null : HEADING.exec(line);
        if (match !== null) {
            headings.push({ level: (match[1] ?? '').length, title: (match[2] ?? '').trim(), line: index });
        }
    });
    return headings;
}

function uniqueSlug(title: string, seen: Map<string, number>): string {
    const base: string = slugOf(title) || 'secao';
    const count: number = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}-${String(count)}`;
}

export function bodyLines(page: DocPage): readonly string[] {
    return page.body.split('\n');
}

export function sectionsOf(page: DocPage): readonly DocSection[] {
    const lines: readonly string[] = bodyLines(page);
    const headings: readonly Heading[] = headingsOf(lines);
    const seen: Map<string, number> = new Map();
    const ends: number[] = new Array<number>(headings.length).fill(lines.length);
    const open: number[] = [];
    headings.forEach((heading: Heading, index: number) => {
        while (open.length > 0 && (headings[open[open.length - 1] ?? 0]?.level ?? 0) >= heading.level) {
            ends[open.pop() ?? 0] = heading.line;
        }
        open.push(index);
    });
    return headings.map((heading: Heading, index: number) => ({
        slug: uniqueSlug(heading.title, seen),
        title: heading.title,
        level: heading.level,
        line: heading.line,
        ownEnd: headings[index + 1]?.line ?? lines.length,
        end: ends[index] ?? lines.length
    }));
}

export function sectionNamed(sections: readonly DocSection[], name: string): DocSection | null {
    const wanted: string = normalized(name).trim();
    const exact: DocSection | undefined =
        sections.find((section: DocSection) => section.slug === wanted) ??
        sections.find((section: DocSection) => normalized(section.title) === wanted);
    if (exact !== undefined) {
        return exact;
    }
    const partial: readonly DocSection[] = sections.filter(
        (section: DocSection) => section.slug.includes(wanted) || normalized(section.title).includes(wanted)
    );
    return partial.length === 1 ? (partial[0] ?? null) : null;
}

export function childrenOf(sections: readonly DocSection[], parent: DocSection | null): readonly DocSection[] {
    const inside: readonly DocSection[] =
        parent === null ? sections : sections.filter((section: DocSection) => section.line > parent.line && section.line < parent.end);
    const top: number = Math.min(...inside.map((section: DocSection) => section.level));
    return inside.filter((section: DocSection) => section.level === top);
}

function cut(text: string, limit: number): string {
    if (text.length <= limit) {
        return text;
    }
    const end: number = Math.max(text.lastIndexOf('\n', limit), Math.floor(limit / 2));
    return `${text.slice(0, end)}\n\n[… cortado: ${String(end)} de ${String(text.length)} caracteres]`;
}

function summaries(lines: readonly string[], parts: readonly DocSection[]): readonly SectionSummary[] {
    return parts.map((part: DocSection) => ({
        slug: part.slug,
        title: part.title,
        chars: lines.slice(part.line, part.end).join('\n').length
    }));
}

export function shownText(page: DocPage, section: DocSection | null, limit: number = SHOW_LIMIT): ShownText {
    const lines: readonly string[] = bodyLines(page);
    const sections: readonly DocSection[] = sectionsOf(page);
    const parts: readonly SectionSummary[] = summaries(lines, childrenOf(sections, section));
    const whole: string = section === null ? page.body : lines.slice(section.line, section.end).join('\n');
    if (whole.length <= limit) {
        return { section, text: whole, complete: true, chars: whole.length, parts };
    }
    const ownEnd: number = section === null ? (sections[0]?.line ?? lines.length) : section.ownEnd;
    const own: string = lines
        .slice(section?.line ?? 0, ownEnd)
        .join('\n')
        .trim();
    return { section, text: cut(own, parts.length === 0 ? limit : Math.floor(limit / 2)), complete: false, chars: whole.length, parts };
}
