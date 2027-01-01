import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import { splitPages } from '../src/docs/pages.js';
import type { DocPage } from '../src/docs/pages.js';
import { searchPages } from '../src/docs/search.js';
import type { SearchHit } from '../src/docs/search.js';
import { sectionNamed, sectionsOf, shownText } from '../src/docs/sections.js';
import type { DocSection, ShownText } from '../src/docs/sections.js';
import { run } from '../src/run.js';
import { temporaryDirectory } from './support/temporary-directory.js';

const FULL: string = readFileSync(join(import.meta.dirname, 'fixtures/llms-full-regras.txt'), 'utf8');

interface Harness {
    readonly context: CliContext;
    readonly out: () => string;
    readonly err: () => string;
    readonly urls: string[];
}

function harness(): Harness {
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const urls: string[] = [];
    const context: CliContext = {
        store: new CredentialsStore(temporaryDirectory('nexo-config-')),
        env: {},
        stdin: Readable.from(['']),
        stdout,
        stderr,
        fetchFn: (url: string | URL | Request) => {
            urls.push(url instanceof Request ? url.url : url.toString());
            return Promise.resolve(new Response(FULL));
        },
        openUrl: () => Promise.resolve(false)
    };
    return { context, out: () => out, err: () => err, urls };
}

function page(slug: string): DocPage {
    const found: DocPage | undefined = splitPages(FULL).find((candidate) => candidate.slug === slug);
    if (found === undefined) {
        throw new Error(`no page ${slug}`);
    }
    return found;
}

describe('docs: regras de negócio', () => {
    it('splits the rules into pages and squeezes the padding of the tables', () => {
        const pages: readonly DocPage[] = splitPages(FULL);

        expect(pages.map((candidate) => candidate.slug)).toEqual([
            'referencia-do-manifesto',
            'regras-de-negocio',
            'forecast',
            'notificacoes'
        ]);
        expect(page('notificacoes').body).toContain('| Aviso | Quem recebe |');
        expect(page('notificacoes').body).toContain('| --- | --- |');
        expect(page('notificacoes').body).not.toMatch(/ {2,}\|/);
    });

    it('reads ## and ### sections, by slug or by a unique part of the title', () => {
        const sections: readonly DocSection[] = sectionsOf(page('notificacoes'));

        expect(sections.map((section) => `${String(section.level)} ${section.slug}`)).toContain('3 quando-saem');
        expect(sectionNamed(sections, 'lida-e-nao-lida')?.title).toBe('Lida e não lida');
        expect(sectionNamed(sections, 'Carência')?.slug).toBe('carencia-de-entrada-de-uma-empresa-nova');
        expect(sectionNamed(sections, 'o')).toBeNull();
    });

    it('answers a page bigger than the limit with its intro and the index of its sections', () => {
        const shown: ShownText = shownText(page('notificacoes'), null, 2_000);

        expect(shown.complete).toBe(false);
        expect(shown.text.length).toBeLessThanOrEqual(2_000);
        expect(shown.parts.map((part) => part.slug)).toEqual([
            'o-que-sai-por-e-mail',
            'alerta-sobre-negocio-so-nasce-de-dado-recente',
            'carencia-de-entrada-de-uma-empresa-nova',
            'o-que-avisa-quem',
            'lida-e-nao-lida'
        ]);
        expect(shownText(page('notificacoes'), sectionNamed(sectionsOf(page('notificacoes')), 'o-que-avisa-quem'), 1_000).parts).toEqual([
            expect.objectContaining({ slug: 'quando-saem' })
        ]);
    });

    it('cuts a section with no subsection that still does not fit', () => {
        const forecast: DocPage = page('forecast');
        const shown: ShownText = shownText(forecast, sectionNamed(sectionsOf(forecast), 'o-que-e-a-declaracao'), 300);

        expect(shown.complete).toBe(false);
        expect(shown.text).toContain('[… cortado:');
        expect(shown.text.length).toBeLessThan(400);
    });

    it('points the search to the page and the section', () => {
        const hits: readonly SearchHit[] = searchPages(splitPages(FULL), 'forecast', 5);

        expect(hits[0]?.page.slug).toBe('forecast');
        expect(hits[0]?.section).not.toBeNull();
        expect(searchPages(splitPages(FULL), 'marcar todas como lidas', 5)[0]?.section?.slug).toBe('lida-e-nao-lida');
    });

    it('searches online and shows only the asked section', async () => {
        const search: Harness = harness();
        expect(await run(search.context, ['docs', 'search', 'forecast', '--online'])).toBe(0);
        expect(search.out().split('\n')[0]).toMatch(/^forecast#\S+ {2}\(Forecast › /);
        expect(search.urls).toEqual([
            'https://docs.nexo.winningsales.com.br/docs-index.json',
            'https://docs.nexo.winningsales.com.br/llms-full.txt'
        ]);

        const show: Harness = harness();
        expect(await run(show.context, ['docs', 'show', 'notificacoes#lida-e-nao-lida', '--online'])).toBe(0);
        expect(show.out()).toContain('## Lida e não lida');
        expect(show.out()).not.toContain('## O que avisa quem');

        const json: Harness = harness();
        await run(json.context, ['docs', 'show', 'notificacoes#quando', '--online', '--json']);
        expect(JSON.parse(json.out())).toMatchObject({ slug: 'notificacoes', section: { slug: 'quando-saem' }, complete: true });
    });

    it('says which sections exist when the asked one does not', async () => {
        const h: Harness = harness();

        expect(await run(h.context, ['docs', 'show', 'forecast#inexistente', '--online'])).toBe(5);
        expect(h.err()).toContain('o-que-e-a-declaracao');
    });

    it('warns that the embedded docs lack the rules while the bundle has no rules page', async () => {
        const h: Harness = harness();

        await run(h.context, ['docs', 'search', 'forecast']);

        const bundled: { pages: { slug: string }[] } = JSON.parse(
            readFileSync(join(import.meta.dirname, '../assets/docs/pages.json'), 'utf8')
        ) as {
            pages: { slug: string }[];
        };
        const embedded: boolean = bundled.pages.some((candidate) => candidate.slug === 'regras-de-negocio');
        expect(h.err().includes('--online')).toBe(!embedded);
        expect(h.urls).toEqual([]);
    });
});
