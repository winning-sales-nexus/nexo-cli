import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const ID: string = '0192b2f0-0000-7000-8000-000000000009';

const PIPELINE: Record<string, unknown> = {
    id: ID,
    objectType: 'deal',
    name: 'Funil SDR',
    role: 'sales',
    suggestedRole: 'pre_sales',
    isAnalyzed: true,
    chosenByAdmin: false,
    openDeals: 12
};

interface Harness {
    readonly context: CliContext;
    readonly calls: { method: string; path: string; body: string | undefined }[];
    readonly out: () => string;
}

function harness(body: unknown): Harness {
    const calls: Harness['calls'] = [];
    const stdout: PassThrough = new PassThrough();
    let out: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    const fetchFn: FetchFunction = (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? 'GET', path: url.replace(API, ''), body: init?.body as string | undefined });
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    };
    const context: CliContext = {
        store: new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-crm-'))),
        env: { NEXO_TOKEN: `nexo_pat_${'d'.repeat(38)}` },
        stdin: Readable.from(['']),
        stdout,
        stderr: new PassThrough(),
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out };
}

describe('nexo crm pipelines', () => {
    it('lists the pipelines with role and suggestion, filtering by type', async () => {
        const h: Harness = harness([PIPELINE]);

        expect(await run(h.context, ['crm', 'pipelines', 'list', '--type', 'deal'])).toBe(0);

        expect(h.calls[0]).toMatchObject({ method: 'GET', path: '/v1/crm/pipelines?objectType=deal' });
        expect(h.out()).toContain('Funil SDR');
        expect(h.out()).toContain('sugestão do Nexo: pré-vendas');
        expect(h.out()).toContain('12 abertos');
    });

    it('sets the role of a pipeline', async () => {
        const h: Harness = harness({ ...PIPELINE, role: 'pre_sales', isAnalyzed: false, chosenByAdmin: true });

        expect(await run(h.context, ['crm', 'pipelines', 'role', ID, 'pre_sales'])).toBe(0);

        expect(h.calls[0]).toMatchObject({ method: 'PUT', path: `/v1/crm/pipelines/${ID}/role` });
        expect(JSON.parse(h.calls[0]?.body ?? '{}')).toEqual({ role: 'pre_sales' });
        expect(h.out()).toContain('papel pré-vendas (fora da análise)');
    });

    it('sets the post-sales role and sends it to the API', async () => {
        const h: Harness = harness({ ...PIPELINE, name: 'Renovação', role: 'post_sales', isAnalyzed: false, chosenByAdmin: true });

        expect(await run(h.context, ['crm', 'pipelines', 'role', ID, 'post_sales'])).toBe(0);

        expect(h.calls[0]).toMatchObject({ method: 'PUT', path: `/v1/crm/pipelines/${ID}/role` });
        expect(JSON.parse(h.calls[0]?.body ?? '{}')).toEqual({ role: 'post_sales' });
        expect(h.out()).toContain('Funil Renovação: papel pós-venda (fora da análise)');
    });

    it('lists a post-sales pipeline and a suggestion of post-sales with their label', async () => {
        const postSales: Record<string, unknown> = { ...PIPELINE, name: 'Sucesso do cliente', role: 'post_sales', suggestedRole: 'sales' };
        const suggested: Record<string, unknown> = { ...PIPELINE, name: 'Funil SDR', role: 'sales', suggestedRole: 'post_sales' };
        const h: Harness = harness([postSales, suggested]);

        expect(await run(h.context, ['crm', 'pipelines', 'list'])).toBe(0);

        const lines: string[] = h.out().trim().split('\n');
        expect(lines[0]).toMatch(/deal\s+pós-venda\s+Sucesso do cliente/);
        expect(lines[0]).toContain('sugestão do Nexo: vendas');
        expect(lines[1]).toContain('sugestão do Nexo: pós-venda');
    });

    it('does not break on a role the CLI does not know yet', async () => {
        const future: Record<string, unknown> = { ...PIPELINE, name: 'Novo funil', role: 'papel_novo', suggestedRole: 'outro_papel' };
        const listing: Harness = harness([future]);
        const changing: Harness = harness(future);

        expect(await run(listing.context, ['crm', 'pipelines', 'list'])).toBe(0);
        expect(await run(changing.context, ['crm', 'pipelines', 'role', ID, 'sales'])).toBe(0);

        expect(listing.out()).toContain('papel_novo');
        expect(listing.out()).toContain('sugestão do Nexo: outro_papel');
        expect(changing.out()).toContain('Funil Novo funil: papel papel_novo');
    });

    it('refuses an unknown role without calling the API', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['crm', 'pipelines', 'role', ID, 'meio'])).not.toBe(0);

        expect(h.calls).toEqual([]);
    });
});
