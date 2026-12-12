import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { addGeneratedCommands } from '../src/program-catalog.js';
import { buildProgram } from '../src/program.js';
import { run } from '../src/run.js';
import type { CatalogTool, ToolCommand, ToolManifest } from '../src/tools/catalog.types.js';
import { commandNames } from '../src/tools/command-names.js';

/** Um manifesto real do `GET /v1/tools` (admin de uma empresa de teste, API local, 12/12/2026). */
const MANIFEST: ToolManifest = JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'tools-manifest.json'), 'utf8')
) as ToolManifest;

const API: string = 'https://mcp-nexo.winningsales.com.br';
const DEAL: string = 'ddcdccaa-6cc5-4844-b427-c557333ebf48';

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
}

type Answer = (call: Call) => { status?: number; body: unknown; etag?: string };

function toolResult(value: unknown, isError: boolean = false): unknown {
    return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}

function catalogAnswer(manifest: ToolManifest, other: Answer): Answer {
    return (call: Call) => {
        if (call.method === 'GET' && call.url === `${API}/v1/tools`) {
            const current: boolean = call.headers['if-none-match'] === `"${manifest.version}"`;
            return current ? { status: 304, body: null } : { body: manifest, etag: `"${manifest.version}"` };
        }
        return other(call);
    };
}

function harness(answer: Answer, directory: string = mkdtempSync(join(tmpdir(), 'nexo-catalog-'))): Harness {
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
            headers: init.headers as Record<string, string>,
            body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined
        };
        calls.push(call);
        const reply: { status?: number; body: unknown; etag?: string } = answer(call);
        const status: number = reply.status ?? 200;
        const headers: Record<string, string> = {
            'content-type': 'application/json',
            ...(reply.etag === undefined ? {} : { etag: reply.etag })
        };
        return Promise.resolve(new Response(status === 304 ? null : JSON.stringify(reply.body), { status, headers }));
    };
    const context: CliContext = {
        store: new CredentialsStore(directory),
        env: { NEXO_TOKEN: `nexo_pat_${'c'.repeat(38)}` },
        stdin: Readable.from(['']),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err };
}

function silentContext(): CliContext {
    return harness(() => ({ status: 500, body: null })).context;
}

function generatedFrom(manifest: ToolManifest): readonly ToolCommand[] {
    const context: CliContext = silentContext();
    return addGeneratedCommands(context, buildProgram(context), manifest.tools);
}

function toolCalls(h: Harness): readonly Call[] {
    return h.calls.filter((call: Call) => call.method === 'POST');
}

describe('comandos gerados do manifesto', () => {
    it('dão os nomes do card a partir dos nomes das ferramentas', () => {
        const names: ReadonlyMap<string, { path: readonly string[] }> = commandNames(MANIFEST.tools);

        expect(names.get('deals_find')?.path).toEqual(['deals', 'find']);
        expect(names.get('deal_brief')?.path).toEqual(['deals', 'brief']);
        expect(names.get('my_day')?.path).toEqual(['my-day']);
        expect(names.get('person_contact_create')?.path).toEqual(['people', 'contact-create']);
        expect(names.get('analysis_change')?.path).toEqual(['analyses', 'change']);
        expect(names.get('access_member_add')?.path).toEqual(['access', 'member-add']);
    });

    it('batem com o manifesto de fixture: cada ferramenta vira um comando, ou fica em `nexo tool` porque a mão ocupa o nome', () => {
        const generated: readonly ToolCommand[] = generatedFrom(MANIFEST);
        const listing: string = generated
            .map(
                (entry: ToolCommand) =>
                    `${entry.tool.server}/${entry.tool.name} -> ${entry.path === null ? '(nexo tool)' : entry.path.join(' ')}`
            )
            .join('\n');

        expect(generated).toHaveLength(MANIFEST.tools.length);
        expect(`${listing}\n`).toMatchSnapshot();
    });

    it('avisa as ferramentas sem comando gerado: só as de nome ocupado por um comando à mão, que saem no CU10', () => {
        const withoutCommand: readonly string[] = generatedFrom(MANIFEST)
            .filter((entry: ToolCommand) => entry.path === null)
            .map((entry: ToolCommand) => `${entry.tool.server}/${entry.tool.name}`);

        expect(withoutCommand).toEqual(['nexo/automations', 'admin/billing', 'admin/skill_load', 'connect/skill_load']);
    });

    it('tiram as opções do inputSchema: argumento do id, escolhas e o --yes só na escrita', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: {} })));

        expect(await run(h.context, ['deals', 'brief', '--help'])).toBe(0);
        expect(h.out()).toContain('Usage: nexo deals brief [options] [dealId]');
        expect(h.out()).toContain('--deal-id <valor>');
        expect(h.out()).not.toContain('--yes');
        const write: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: {} })));
        expect(await run(write.context, ['context-note-create', '--help'])).toBe(0);
        expect(write.out()).toMatch(/choices:\s+"note",\s+"whatsapp_paste"/);
        expect(write.out()).toContain('-y, --yes');
        expect(write.out()).toContain('Grava como no MCP');
    });
});

describe('chamada pelo POST /v1/tools/{name}', () => {
    it('lê com o argumento posicional e devolve o resultado do MCP', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ nome: 'Negócio Alfa' }) })));

        expect(await run(h.context, ['deals', 'brief', DEAL, '--partes', 'raio_x'])).toBe(0);

        expect(toolCalls(h)).toEqual([
            expect.objectContaining({
                url: `${API}/v1/tools/deal_brief?server=nexo`,
                body: { input: { dealId: DEAL, partes: ['raio_x'] } }
            })
        ]);
        expect(h.out()).toContain('"nome": "Negócio Alfa"');
    });

    it('vale também pelo nome inteiro da ferramenta, com hífen', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['deals-find', '--json'])).toBe(0);

        expect(toolCalls(h)[0]?.url).toBe(`${API}/v1/tools/deals_find?server=nexo`);
    });

    it('escrita com prévia: mostra a prévia, e com --yes chama de novo com o confirmationToken', async () => {
        const answers: unknown[] = [toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } }), toolResult({ id: 'nota-1' })];
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: answers.shift() })));
        const anchor: string = JSON.stringify({ type: 'deal', id: DEAL });

        const code: number = await run(h.context, [
            'context-note-create',
            '--anchor',
            anchor,
            '--kind',
            'note',
            '--body',
            'Ligação com o cliente sobre a proposta.',
            '--occurred-at',
            '2026-12-11T15:00:00-03:00',
            '--yes'
        ]);

        expect(code).toBe(0);
        expect(toolCalls(h).map((call: Call) => (call.body as { input: Record<string, unknown> }).input.confirmationToken)).toEqual([
            undefined,
            'tok-1'
        ]);
        expect(h.out()).toContain('"body": "prévia"');
        expect(h.out()).not.toContain('tok-1');
        expect(h.out()).toContain('"id": "nota-1"');
    });

    it('escrita sem o sim (fora de um terminal e sem --yes) não grava', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ applied: true }) })));

        expect(await run(h.context, ['access', 'apply', DEAL])).toBe(0);

        expect(toolCalls(h)).toEqual([]);
        expect(h.err()).toContain('rode de novo com --yes');
    });

    it('a recusa da ferramenta sai com o motivo e o código do status', async () => {
        const refusal: unknown = toolResult(
            { type: 'forbidden', title: 'Acesso negado', status: 403, detail: 'O seu perfil não libera esta ação.' },
            true
        );
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: refusal })));

        expect(await run(h.context, ['tool', 'access_members'])).toBe(4);

        expect(h.err()).toContain('Acesso negado: O seu perfil não libera esta ação.');
    });
});

describe('cache do manifesto', () => {
    it('guarda pela version e, na segunda execução, pergunta com If-None-Match e usa o do disco no 304', async () => {
        const directory: string = mkdtempSync(join(tmpdir(), 'nexo-catalog-cache-'));
        const first: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: {} })),
            directory
        );
        expect(await run(first.context, ['tools'])).toBe(0);
        expect(first.err()).toContain('baixado agora');

        const second: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: {} })),
            directory
        );
        expect(await run(second.context, ['tools'])).toBe(0);

        expect(second.calls[0]?.headers['if-none-match']).toBe(`"${MANIFEST.version}"`);
        expect(second.err()).toContain('a API respondeu 304');
        expect(second.out()).toContain('deal_brief  nexo  read  nexo deals brief');
    });
});

describe('uma ferramenta nova no nexu-api', () => {
    it('aparece no `nexo --help` sem mudar a CLI', async () => {
        const fresh: CatalogTool = {
            name: 'quote_followup',
            server: 'nexo',
            title: 'Acompanhar uma cotação',
            description: 'Ferramenta nova, só do manifesto.',
            inputSchema: { type: 'object', properties: { quoteId: { type: 'string' } }, required: ['quoteId'] },
            kind: 'read',
            hints: { readOnlyHint: true },
            confirmation: null
        };
        const manifest: ToolManifest = { version: 'f'.repeat(32), tools: [...MANIFEST.tools, fresh] };
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['--help'])).toBe(0);

        expect(h.out()).toMatch(/quote-followup \[options\] \[quoteId\]\s+Acompanhar uma cotação/);
    });
});

describe('comando à mão que repete uma ferramenta', () => {
    it('ainda roda, com o aviso do comando gerado que faz o mesmo', async () => {
        const directory: string = mkdtempSync(join(tmpdir(), 'nexo-catalog-legacy-'));
        await run(
            harness(
                catalogAnswer(MANIFEST, () => ({ body: {} })),
                directory
            ).context,
            ['tools']
        );
        const h: Harness = harness(() => ({ body: { items: [] } }), directory);

        await run(h.context, ['skills', 'list']);

        expect(h.err()).toContain(
            'Aviso: `nexo skills list` repete a ferramenta brain_skills do catálogo e vai sair. Use `nexo brain skills`'
        );
        expect(h.calls.some((call: Call) => call.url.startsWith(`${API}/v1/tools`))).toBe(false);
    });
});
