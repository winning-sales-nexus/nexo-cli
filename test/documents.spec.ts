import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { cliReference } from '../scripts/command-tree.js';
import type { CommandEntry } from '../scripts/command-tree.js';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';
import { temporaryDirectory } from './support/temporary-directory.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const FILES: string = 'https://files.example.test';
const TEMPLATE: string = '019fcae7-3e54-755a-8458-bdb605b324ee';
const UPLOAD: string = '019fcae7-3e54-755a-8458-bdb605b324aa';

interface Call {
    readonly method: string;
    readonly url: string;
    readonly path: string;
    readonly body: unknown;
    readonly headers: Readonly<Record<string, string>>;
}

interface Reply {
    readonly status?: number;
    readonly body?: unknown;
    readonly bytes?: string;
}

type Route = Reply | ((call: Call, nth: number) => Reply);

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly sent: (key: string) => Call[];
    readonly out: () => string;
    readonly err: () => string;
    readonly root: string;
}

function bodyOf(init: RequestInit): unknown {
    if (typeof init.body !== 'string') {
        return init.body ?? null;
    }
    return JSON.parse(init.body) as unknown;
}

function responseOf(reply: Reply): Response {
    if (reply.bytes !== undefined) {
        return new Response(reply.bytes, { status: reply.status ?? 200 });
    }
    return new Response(JSON.stringify(reply.body ?? {}), {
        status: reply.status ?? 200,
        headers: { 'content-type': 'application/json' }
    });
}

function harness(routes: Readonly<Record<string, Route>>): Harness {
    const calls: Call[] = [];
    const seen: Map<string, number> = new Map<string, number>();
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const keyOf = (call: Call): string => `${call.method} ${call.url.startsWith(API) ? call.path : call.url}`;
    const fetchFn: FetchFunction = (url: string, init: RequestInit) => {
        const call: Call = {
            method: init.method ?? 'GET',
            url,
            path: url.replace(API, ''),
            body: bodyOf(init),
            headers: (init.headers ?? {}) as Record<string, string>
        };
        calls.push(call);
        const key: string = keyOf(call);
        const nth: number = seen.get(key) ?? 0;
        seen.set(key, nth + 1);
        const route: Route | undefined = routes[key];
        if (route === undefined) {
            return Promise.resolve(responseOf({ status: 404, body: { title: 'Não encontrado', status: 404 } }));
        }
        return Promise.resolve(responseOf(typeof route === 'function' ? route(call, nth) : route));
    };
    return {
        context: {
            store: new CredentialsStore(temporaryDirectory('nexo-docs-config-')),
            env: { NEXO_TOKEN: `nexo_pat_${'e'.repeat(38)}` },
            stdin: Readable.from(['']),
            stdout,
            stderr,
            fetchFn,
            openUrl: () => Promise.resolve(false),
            sleep: () => Promise.resolve()
        },
        calls,
        sent: (key: string) => calls.filter((call: Call) => keyOf(call) === key),
        out: () => out,
        err: () => err,
        root: temporaryDirectory('nexo-docs-')
    };
}

function find(entry: CommandEntry, path: string): CommandEntry | undefined {
    if (entry.path === path) {
        return entry;
    }
    return entry.commands.map((child) => find(child, path)).find((found) => found !== undefined);
}

describe('nexo documents templates', () => {
    const template: Record<string, unknown> = {
        id: TEMPLATE,
        name: 'Proposta comercial',
        format: 'pptx',
        pageFormat: 'slide_16_9',
        sectionCount: 6,
        contractType: null,
        isDefault: true,
        timesUsed: 4,
        mostUsed: true,
        ownUpload: false
    };

    it('lists the templates of the agent, and says a template is needed when there is none', async () => {
        const full: Harness = harness({
            'GET /v1/agents/proposal/templates': { body: { agent: 'proposal', canAdd: true, templates: [template] } }
        });
        expect(await run(full.context, ['documents', 'templates', '--agent', 'proposal'])).toBe(0);
        expect(full.out()).toContain(`${TEMPLATE}  PPTX  Proposta comercial  (padrão, 6 seções, usado 4 vez(es))`);

        const empty: Harness = harness({
            'GET /v1/agents/contract/templates': { body: { agent: 'contract', canAdd: true, templates: [] } }
        });
        expect(await run(empty.context, ['documents', 'templates', '--agent', 'contract'])).toBe(0);
        expect(empty.out()).toContain('Nenhum modelo.');
        expect(empty.err()).toContain('nexo documents templates add <arquivo> --agent contract');

        const missing: Harness = harness({});
        expect(await run(missing.context, ['documents', 'templates'])).toBe(2);
        expect(missing.calls).toEqual([]);
    });

    it('sends another template through the signed link, without the token, and waits for the reading', async () => {
        const uploaded: Record<string, unknown> = {
            id: TEMPLATE,
            name: 'Contrato',
            fileName: 'contrato.docx',
            shared: false,
            failure: null
        };
        const h: Harness = harness({
            'POST /v1/agents/contract/templates/uploads': {
                status: 201,
                body: {
                    uploadId: UPLOAD,
                    upload: { url: `${FILES}/put`, expiresAt: '2026-11-10T12:15:00Z', method: 'PUT', contentType: 'application/x-docx' }
                }
            },
            [`PUT ${FILES}/put`]: { bytes: '' },
            [`POST /v1/agents/contract/templates/uploads/${UPLOAD}/confirm`]: { status: 202, body: { ...uploaded, state: 'reading' } },
            [`GET /v1/agents/contract/templates/${TEMPLATE}`]: (_call: Call, nth: number) => ({
                body: { ...uploaded, state: nth === 0 ? 'reading' : 'ready' }
            })
        });
        const path: string = join(h.root, 'contrato.docx');
        writeFileSync(path, 'conteúdo');

        expect(await run(h.context, ['documents', 'templates', 'add', path, '--agent', 'contract'])).toBe(0);

        expect(h.sent('POST /v1/agents/contract/templates/uploads')[0]?.body).toEqual({ fileName: 'contrato.docx', sizeInBytes: 9 });
        const put: Call | undefined = h.sent(`PUT ${FILES}/put`)[0];
        expect(put?.headers).toEqual({ 'content-type': 'application/x-docx' });
        expect(Buffer.from(put?.body as Uint8Array).toString()).toBe('conteúdo');
        expect(h.sent(`GET /v1/agents/contract/templates/${TEMPLATE}`)).toHaveLength(2);
        expect(h.out()).toContain(`${TEMPLATE}  Contrato  modelo lido`);
        expect(h.err()).toContain('vale só para você');
    });

    it('fails when the reading of the uploaded template fails, and downloads the source file of a template', async () => {
        const failed: Harness = harness({
            'POST /v1/agents/proposal/templates/uploads': {
                status: 201,
                body: { uploadId: UPLOAD, upload: { url: `${FILES}/put`, contentType: 'text/html' } }
            },
            [`PUT ${FILES}/put`]: { bytes: '' },
            [`POST /v1/agents/proposal/templates/uploads/${UPLOAD}/confirm`]: {
                status: 202,
                body: { id: TEMPLATE, name: 'Modelo', fileName: 'm.html', shared: true, state: 'failed', failure: 'O modelo está vazio' }
            }
        });
        const source: string = join(failed.root, 'm.html');
        writeFileSync(source, '<p>x</p>');
        expect(await run(failed.context, ['documents', 'templates', 'add', source, '--agent', 'proposal'])).toBe(1);
        expect(failed.err()).toContain('O modelo está vazio');

        const h: Harness = harness({
            [`GET /v1/agents/proposal/templates/${TEMPLATE}/source`]: {
                body: { url: `${FILES}/get`, expiresAt: '2026-11-10T12:15:00Z', fileName: '../modelo.pptx', format: 'pptx' }
            },
            [`GET ${FILES}/get`]: { bytes: 'arquivo do modelo' }
        });
        const target: string = join(h.root, 'baixado.pptx');
        expect(await run(h.context, ['documents', 'templates', 'download', TEMPLATE, '--agent', 'proposal', '-o', target])).toBe(0);
        expect(readFileSync(target, 'utf8')).toBe('arquivo do modelo');
        expect(h.sent(`GET ${FILES}/get`)[0]?.headers).toEqual({});
        expect(h.out().trim()).toBe(target);
    });

    it('tells the AI limit of the company apart from the limit of calls and from the limit of files', async () => {
        const refused = (type: string, detail: string): Harness =>
            harness({ 'GET /v1/agents/proposal/templates': { status: 429, body: { type, title: 'Limite', status: 429, detail } } });

        const budget: Harness = refused('agents.writing_budget', 'O limite de IA deste ciclo acabou.');
        expect(await run(budget.context, ['documents', 'templates', '--agent', 'proposal'])).toBe(6);
        expect(budget.err()).toContain('O limite de IA deste ciclo acabou.');
        expect(budget.err()).not.toContain('somando todos os tokens');

        const files: Harness = refused('core.too_many_attempts', 'Muitas tentativas.');
        expect(await run(files.context, ['documents', 'templates', '--agent', 'proposal'])).toBe(6);
        expect(files.err()).toContain('somado ao do app');
        expect(files.err()).not.toContain('somando todos os tokens');
    });
});

describe('nexo documents in the command tree', () => {
    it('lists the group with its subcommands for the public reference', () => {
        const group: CommandEntry | undefined = find(cliReference().program, 'nexo documents');

        expect(group?.aliases).toEqual(['documentos']);
        expect(group?.commands.map((command: CommandEntry) => command.name)).toEqual(['templates']);
        expect(find(cliReference().program, 'nexo documents templates add')?.options.map((option) => option.flags)).toContain(
            '--agent <agente>'
        );
    });
});
