import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import { parseDocsIndex } from '../src/docs/docs-index.js';
import { splitPages } from '../src/docs/pages.js';
import type { DocPage } from '../src/docs/pages.js';
import { pageNamed, searchPages } from '../src/docs/search.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { problemOf, NexoApiError } from '../src/http/problem.js';
import { run } from '../src/run.js';
import { sha256Of } from '../src/skills/bundled-freshness.js';
import { unwrappedDataOf } from '../src/tools/call-tool.js';
import type { ToolManifest } from '../src/tools/catalog.types.js';
import { manifestOf } from '../src/tools/manifest-shape.js';
import { flagOf } from '../src/tools/tool-options.js';
import { temporaryDirectory } from './support/temporary-directory.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const ENV: NodeJS.ProcessEnv = { NEXO_TOKEN: `nexo_pat_${'e'.repeat(38)}` };

interface Call {
    readonly method: string;
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: unknown;
}

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly out: () => string;
    readonly err: () => string;
    readonly directory: string;
}

type Responder = (call: Call) => Response;

function requestBodyOf(raw: RequestInit['body']): unknown {
    if (typeof raw !== 'string') {
        return undefined;
    }
    try {
        return JSON.parse(raw) as unknown;
    } catch {
        return raw;
    }
}

function harness(responder: Responder, options: { readonly configDir?: string; readonly env?: NodeJS.ProcessEnv } = {}): Harness {
    const directory: string = temporaryDirectory('nexo-ultra-proj-');
    const configDir: string = options.configDir ?? temporaryDirectory('nexo-ultra-cfg-');
    const calls: Call[] = [];
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const fetchFn: FetchFunction = (url: string, init: RequestInit) => {
        const call: Call = {
            method: init.method ?? 'GET',
            url,
            headers: (init.headers ?? {}) as Record<string, string>,
            body: requestBodyOf(init.body)
        };
        calls.push(call);
        return Promise.resolve(responder(call));
    };
    const context: CliContext = {
        store: new CredentialsStore(configDir),
        env: options.env ?? ENV,
        stdin: Readable.from(['']),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err, directory };
}

function jsonResponse(body: unknown, status: number = 200, headers: Record<string, string> = {}): Response {
    return new Response(status === 304 ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers }
    });
}

const SAMPLE_MANIFEST: ToolManifest = {
    version: 'v-ultra-1',
    tools: [
        {
            name: 'automations',
            server: 'nexo',
            title: 'Ler as automações',
            description: 'Consulta automações, catálogo, entidades e eventos de registro.',
            inputSchema: {
                type: 'object',
                required: ['parte'],
                properties: {
                    parte: { type: 'string', enum: ['lista', 'catalogo', 'eventos'], description: 'Parte a ler' }
                }
            },
            outputSchema: { type: 'object' },
            operations: ['automations.list', 'automations.events'],
            requiresServer: false,
            kind: 'read',
            hints: { readOnly: true },
            confirmation: null
        },
        {
            name: 'brain_read',
            server: 'nexo',
            title: 'Cérebro da empresa',
            description: 'Consulta afirmações e mapa de dados da empresa.',
            inputSchema: {
                type: 'object',
                properties: { acao: { type: 'string', enum: ['data_map', 'search'] } }
            },
            kind: 'read',
            hints: { readOnly: true },
            confirmation: null
        }
    ]
};

const SAMPLE_DOCS_INDEX: Record<string, unknown> = {
    version: 1,
    baseUrl: 'https://docs.nexo.winningsales.com.br',
    source: { commit: 'abc1234', cliVersion: '0.25.0' },
    pages: [
        {
            slug: 'regras/tarefas',
            url: 'https://docs.nexo.winningsales.com.br/regras/tarefas/',
            kind: 'regra',
            title: 'Tarefas do dia',
            description: 'Agenda, pendências e tarefas do CRM.',
            routes: ['/v1/today'],
            operations: ['tasks.today'],
            tools: ['my_day'],
            sections: [
                {
                    id: 'regras/tarefas#o-hoje',
                    heading: 'O Hoje',
                    anchor: 'o-hoje',
                    body: 'A tela Hoje reúne agenda, pendências e tarefas do CRM.'
                }
            ]
        },
        {
            slug: 'automacoes/api-reference',
            url: 'https://docs.nexo.winningsales.com.br/automacoes/api-reference/',
            kind: 'api',
            title: 'Referência da API',
            description: 'Rotas de /v1/automations.',
            routes: ['/v1/automations/events'],
            operations: ['automations.events'],
            tools: ['automations'],
            sections: [
                {
                    id: 'automacoes/api-reference#eventos',
                    heading: 'Eventos',
                    anchor: 'eventos',
                    body: 'GET /v1/automations/events devolve eventos dos últimos 14 dias.'
                }
            ]
        },
        {
            slug: 'connect/api-reference',
            url: 'https://docs.nexo.winningsales.com.br/connect/api-reference/',
            kind: 'api',
            title: 'Referência da API',
            description: 'Rotas de /v1/connect.',
            routes: ['/v1/connect/connectors'],
            sections: [
                {
                    id: 'connect/api-reference#conectores',
                    heading: 'Conectores',
                    anchor: 'conectores',
                    body: 'GET /v1/connect/connectors lista os conectores.'
                }
            ]
        }
    ]
};

describe('ultra-specialist CLI fixes and discovery commands', () => {
    it('disambiguates colliding page slugs when splitting llms-full.txt', () => {
        const text: string = [
            '# Referência da API',
            '',
            '> Rotas de /v1/automations.',
            '',
            'Base: https://mcp-nexo.winningsales.com.br/v1/automations',
            '',
            '# Referência da API',
            '',
            '> Rotas de /v1/connect.',
            '',
            'Base: https://mcp-nexo.winningsales.com.br/v1/connect'
        ].join('\n');

        const pages: readonly DocPage[] = splitPages(text);
        expect(pages.map((page: DocPage) => page.slug)).toEqual(['automacoes-referencia-da-api', 'connect-referencia-da-api']);
    });

    it('preserves operations, outputSchema and requiresServer in manifestOf', () => {
        const parsed: ToolManifest | null = manifestOf(SAMPLE_MANIFEST);
        expect(parsed?.tools[0]?.operations).toEqual(['automations.list', 'automations.events']);
        expect(parsed?.tools[0]?.outputSchema).toEqual({ type: 'object' });
        expect(parsed?.tools[0]?.requiresServer).toBe(false);
    });

    it('never serves stale catalog cache on 401, 403 or revoked OAuth refresh', async () => {
        const configDir: string = temporaryDirectory('nexo-auth-cache-');
        const first: Harness = harness(() => jsonResponse(SAMPLE_MANIFEST), { configDir });
        expect(await run(first.context, ['tools'])).toBe(0);

        const revokedBody: Record<string, unknown> = { type: 'identity.unauthenticated', title: 'Token revogado', status: 401 };
        const revoked: Harness = harness(() => jsonResponse(revokedBody, 401), { configDir });
        expect(await run(revoked.context, ['tools'])).toBe(2);
        expect(revoked.err()).toContain('Token revogado');

        const forbiddenBody: Record<string, unknown> = { type: 'identity.access_not_granted', title: 'Sem acesso', status: 403 };
        const forbidden: Harness = harness(() => jsonResponse(forbiddenBody, 403), { configDir });
        expect(await run(forbidden.context, ['tools'])).toBe(2);
        expect(forbidden.err()).toContain('Sem acesso');

        const oauthDir: string = temporaryDirectory('nexo-oauth-cache-');
        const store: CredentialsStore = new CredentialsStore(oauthDir);
        store.save('default', {
            kind: 'oauth',
            apiUrl: API,
            accessToken: 'old-token',
            refreshToken: 'bad-refresh',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            scope: 'tools:read',
            savedAt: new Date().toISOString()
        });
        const cachedOauth: Harness = harness(() => jsonResponse(SAMPLE_MANIFEST), { configDir: oauthDir, env: {} });
        expect(await run(cachedOauth.context, ['tools'])).toBe(0);

        store.save('default', {
            kind: 'oauth',
            apiUrl: API,
            accessToken: 'expired-token',
            refreshToken: 'revoked-refresh',
            expiresAt: new Date(0).toISOString(),
            scope: 'tools:read',
            savedAt: new Date().toISOString()
        });
        const revokedOauth: Harness = harness(() => jsonResponse({ error: 'invalid_grant' }, 400), { configDir: oauthDir, env: {} });
        expect(await run(revokedOauth.context, ['tools'])).toBe(2);
        expect(revokedOauth.err()).toContain('revogado');
    });

    it('loads docs-index.json with ETag caching, filters by --kind, and resolves canonical and basename slugs', async () => {
        const configDir: string = temporaryDirectory('nexo-docs-etag-');
        const first: Harness = harness(
            (call: Call) => {
                if (call.url.endsWith('/docs-index.json')) {
                    return jsonResponse(SAMPLE_DOCS_INDEX, 200, { etag: '"idx-v1"' });
                }
                return jsonResponse({}, 404);
            },
            { configDir }
        );
        expect(await run(first.context, ['docs', 'search', 'como ver eventos automacoes', '--online', '--kind', 'api', '--json'])).toBe(0);
        const hits: readonly { slug: string; kind: string }[] = JSON.parse(first.out()) as readonly { slug: string; kind: string }[];
        expect(hits[0]?.slug).toBe('automacoes/api-reference');
        expect(hits[0]?.kind).toBe('api');

        const second: Harness = harness(
            (call: Call) => {
                if (call.headers['if-none-match'] === '"idx-v1"') {
                    return jsonResponse(null, 304);
                }
                return jsonResponse(SAMPLE_DOCS_INDEX);
            },
            { configDir }
        );
        expect(await run(second.context, ['docs', 'show', 'tarefas', '--online', '--json'])).toBe(0);
        expect(JSON.parse(second.out())).toMatchObject({ slug: 'regras/tarefas' });
        const indexedPages: readonly DocPage[] = parseDocsIndex(SAMPLE_DOCS_INDEX)?.pages ?? [];
        expect(pageNamed(indexedPages, 'regras/tarefas')?.slug).toBe('regras/tarefas');
        expect(searchPages(indexedPages, 'tarefas do dia', 5, 'regra')[0]?.page.slug).toBe('regras/tarefas');
        expect(searchPages(indexedPages, 'CRM', 5)[0]?.page.slug).toBe('regras/tarefas');
        expect(searchPages(indexedPages, '/v1/connect', 5)[0]?.page.slug).toBe('connect/api-reference');

        const offlineKind: Harness = harness(() => jsonResponse({}, 404), { env: {} });
        expect(await run(offlineKind.context, ['docs', 'list', '--kind', 'regra', '--json'])).toBe(0);
        const offlineList: { pages: { slug: string; kind: string }[] } = JSON.parse(offlineKind.out()) as {
            pages: { slug: string; kind: string }[];
        };
        expect(offlineList.pages.length).toBeGreaterThan(20);
        expect(offlineList.pages.every((page) => page.kind === 'regra')).toBe(true);

        const slugSearch: Harness = harness(() => jsonResponse({}, 404), { env: {} });
        expect(await run(slugSearch.context, ['docs', 'search', 'conta-e-acesso', '--json'])).toBe(0);
        const slugHits: { slug: string }[] = JSON.parse(slugSearch.out()) as { slug: string }[];
        expect(slugHits[0]?.slug).toBe('conta-e-acesso');
    });

    it('supports tools --search/--server and --data unwrapped JSON output', async () => {
        const h: Harness = harness((call: Call) => {
            if (call.url === `${API}/v1/tools`) {
                return jsonResponse(SAMPLE_MANIFEST);
            }
            return jsonResponse({
                content: [{ type: 'text', text: '{"ok":true,"count":2}' }],
                structuredContent: { ok: true, count: 2 }
            });
        });

        expect(await run(h.context, ['tools', '--search', 'eventos', '--json'])).toBe(0);
        const listed: { tools: { name: string }[] } = JSON.parse(h.out()) as { tools: { name: string }[] };
        expect(listed.tools.map((tool: { name: string }) => tool.name)).toEqual(['automations']);

        const dataHarness: Harness = harness((call: Call) => {
            if (call.url === `${API}/v1/tools`) {
                return jsonResponse(SAMPLE_MANIFEST);
            }
            return jsonResponse({
                content: [{ type: 'text', text: '{"events":[{"id":"1"}]}' }],
                structuredContent: { events: [{ id: '1' }] }
            });
        });
        expect(await run(dataHarness.context, ['tool', 'automations', '--data'])).toBe(0);
        expect(JSON.parse(dataHarness.out())).toEqual({ events: [{ id: '1' }] });

        expect(
            unwrappedDataOf({
                structuredContent: null,
                content: [
                    { type: 'text', text: 'Aviso: conteúdo de terceiros.' },
                    { type: 'text', text: '{"ok":true,"items":[1,2]}' }
                ]
            })
        ).toEqual({ ok: true, items: [1, 2] });
        expect(flagOf('data')).toBeNull();

        const serverFilter: Harness = harness(() => jsonResponse(SAMPLE_MANIFEST));
        expect(await run(serverFilter.context, ['tools', '--server', 'connect', '--json'])).toBe(0);
        const connectListed: { tools: { name: string }[] } = JSON.parse(serverFilter.out()) as { tools: { name: string }[] };
        expect(connectListed.tools).toEqual([]);
    });

    it('runs nexo explain and nexo brief combining catalog, data map, docs and skills', async () => {
        const responder: Responder = (call: Call) => {
            if (call.url === `${API}/v1/tools`) {
                return jsonResponse(SAMPLE_MANIFEST);
            }
            if (call.url === `${API}/v1/me`) {
                return jsonResponse({ user: { name: 'Lucas' }, company: { name: 'Nexo' }, credential: { scopes: ['automations:read'] } });
            }
            if (call.url.startsWith(`${API}/v1/tools/brain_read`)) {
                return jsonResponse({
                    structuredContent: { pipelines: [{ id: 'p1', name: 'Vendas' }], fields: [], customObjects: [], connectors: [] }
                });
            }
            if (call.url.endsWith('/docs-index.json')) {
                return jsonResponse(SAMPLE_DOCS_INDEX);
            }
            return jsonResponse({}, 404);
        };

        const exp: Harness = harness(responder);
        expect(await run(exp.context, ['explain', 'automations', '--online', '--json'])).toBe(0);
        const explained: { tools: { name: string }[]; docs: { slug: string }[] } = JSON.parse(exp.out()) as {
            tools: { name: string }[];
            docs: { slug: string }[];
        };
        expect(explained.tools[0]?.name).toBe('automations');
        expect(explained.docs.some((doc: { slug: string }) => doc.slug === 'automacoes/api-reference')).toBe(true);

        const brf: Harness = harness(responder);
        expect(await run(brf.context, ['brief', 'automacoes eventos', '--online', '--json'])).toBe(0);
        const briefed: { loggedIn: boolean; dataMap: { pipelines: unknown[] }; tools: { name: string }[] } = JSON.parse(brf.out()) as {
            loggedIn: boolean;
            dataMap: { pipelines: unknown[] };
            tools: { name: string }[];
        };
        expect(briefed.loggedIn).toBe(true);
        expect(briefed.dataMap.pipelines).toHaveLength(1);
        expect(briefed.tools.some((tool: { name: string }) => tool.name === 'automations')).toBe(true);

        const expMulti: Harness = harness(responder);
        expect(await run(expMulti.context, ['explain', 'automacoes eventos', '--online', '--json'])).toBe(0);
        const explainedMulti: { tools: { name: string }[] } = JSON.parse(expMulti.out()) as { tools: { name: string }[] };
        expect(explainedMulti.tools.some((tool: { name: string }) => tool.name === 'automations')).toBe(true);

        const revokedBrief: Harness = harness((call: Call) => {
            if (call.url.endsWith('/docs-index.json')) {
                return jsonResponse(SAMPLE_DOCS_INDEX);
            }
            return jsonResponse({ type: 'identity.unauthenticated', title: 'Token revogado', status: 401 }, 401);
        });
        expect(await run(revokedBrief.context, ['brief', '--online', '--json'])).toBe(0);
        const revokedPayload: { hasSession: boolean; loggedIn: boolean; dataMapLoaded: boolean } = JSON.parse(revokedBrief.out()) as {
            hasSession: boolean;
            loggedIn: boolean;
            dataMapLoaded: boolean;
        };
        expect(revokedPayload).toMatchObject({ hasSession: true, loggedIn: false, dataMapLoaded: false });

        const specErr: NexoApiError = new NexoApiError(
            problemOf(422, {
                type: 'dashboards.spec_invalid',
                title: 'Especificação inválida',
                meta: { problems: [{ field: 'queries[0].source', message: 'fonte inválida' }] }
            })
        );
        expect(specErr.hint).toContain('queries[0].source: fonte inválida');
        expect(specErr.hint).toContain('nexo dashboards catalog');
    });

    it('installs live product skills when --online is requested and verifies sha256 integrity', async () => {
        const liveMd: string = '---\nname: nexo-live\ndescription: Skill ao vivo baixada diretamente da API.\n---\n\n# Live\n\nConteúdo.\n';
        const validHash: string = sha256Of(liveMd);
        const h: Harness = harness(
            (call: Call) => {
                if (call.url.endsWith('/docs/skills/index.json')) {
                    return jsonResponse({ skills: [{ name: 'nexo-live', file: 'nexo-live.md', sha256: validHash }] });
                }
                if (call.url.endsWith('/docs/skills/nexo-live.md')) {
                    return new Response(liveMd, { status: 200, headers: { 'content-type': 'text/markdown' } });
                }
                return jsonResponse({}, 404);
            },
            { env: {} }
        );
        mkdirSync(join(h.directory, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--online', '--dir', h.directory])).toBe(0);
        expect(readFileSync(join(h.directory, '.claude/skills/nexo-live/SKILL.md'), 'utf8')).toContain('Skill ao vivo');
    });
});
