import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const ID: string = '0192b2f0-0000-7000-8000-000000000201';
const ID2: string = '0192b2f0-0000-7000-8000-000000000202';
const USER: string = '0192b2f0-0000-7000-8000-0000000000u1';

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
    readonly isFormData: boolean;
}

interface RouteDef {
    readonly status?: number;
    readonly body: unknown;
    readonly binary?: Uint8Array;
}

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly out: () => string;
    readonly err: () => string;
}

function harness(routes: Readonly<Record<string, RouteDef>>, options: { readonly stdin?: string; readonly login?: boolean } = {}): Harness {
    const calls: Call[] = [];
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const fetchFn: FetchFunction = (url: string, init?: RequestInit) => {
        const path: string = url.replace(API, '');
        const method: string = init?.method ?? 'GET';
        const isFormData: boolean = init?.body instanceof FormData;
        const parsedBody: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ method, path, body: parsedBody, isFormData });
        const route: RouteDef = routes[`${method} ${path}`] ?? {
            status: 404,
            body: {
                type: 'skills.not_found',
                title: 'Skill não encontrada',
                status: 404,
                detail: 'Skill não encontrada.'
            }
        };
        const status: number = route.status ?? 200;
        if (route.binary !== undefined) {
            return Promise.resolve(
                new Response(Buffer.from(route.binary), {
                    status,
                    headers: { 'content-type': 'application/zip' }
                })
            );
        }
        return Promise.resolve(
            new Response(status === 204 ? null : JSON.stringify(route.body), {
                status,
                headers: { 'content-type': 'application/json' }
            })
        );
    };
    const context: CliContext = {
        store: new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-skills-'))),
        env: options.login === false ? {} : { NEXO_TOKEN: `nexo_pat_${'d'.repeat(38)}` },
        stdin: Readable.from([options.stdin ?? '']),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err };
}

const ACTIVE_SKILL: Record<string, unknown> = {
    id: ID,
    scope: 'company',
    ownerUserId: null,
    slug: 'follow-up-pos-demo',
    title: 'Follow-up pós-demo',
    status: 'active',
    currentVersion: 2,
    description: 'Quando o cliente não responde após demonstração.',
    hasScripts: true,
    origin: 'manual',
    fileCount: 1,
    totalBytes: 1024,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T11:00:00.000Z'
};

const DISABLED_SKILL: Record<string, unknown> = {
    ...ACTIVE_SKILL,
    id: ID2,
    scope: 'personal',
    ownerUserId: USER,
    slug: 'minha-revisao',
    title: 'Minha revisão',
    status: 'disabled',
    currentVersion: 1,
    hasScripts: false,
    fileCount: 0,
    description: 'Checklist pessoal antes da proposta.'
};

const DETAIL: Record<string, unknown> = {
    ...ACTIVE_SKILL,
    body: 'Envie resumo em 3 pontos até 24h após a reunião.',
    files: [
        {
            id: '0192b2f0-0000-7000-8000-000000000f01',
            relativePath: 'scripts/calc.py',
            kind: 'script',
            mimeType: 'text/x-python',
            sizeBytes: 64,
            sha256: 'a'.repeat(64)
        }
    ],
    versions: [
        {
            id: '0192b2f0-0000-7000-8000-000000000v02',
            version: 2,
            description: 'Quando o cliente não responde após demonstração.',
            hasScripts: true,
            origin: 'manual',
            authorUserId: USER,
            fileCount: 1,
            totalBytes: 1024,
            createdAt: '2026-12-09T11:00:00.000Z'
        },
        {
            id: '0192b2f0-0000-7000-8000-000000000v01',
            version: 1,
            description: 'Após demonstração.',
            hasScripts: false,
            origin: 'copilot',
            authorUserId: USER,
            fileCount: 0,
            totalBytes: 256,
            createdAt: '2026-12-09T10:00:00.000Z'
        }
    ]
};

describe('nexo skills reads (/v1/agent-skills)', () => {
    it('lists active and disabled skills with scope, slug and scripts badge, forwarding filters', async () => {
        const filteredPath: string = '/v1/agent-skills?scope=personal&status=disabled&includeIncluded=false';
        const h: Harness = harness({
            'GET /v1/agent-skills?includeIncluded=false': { body: { skills: [ACTIVE_SKILL, DISABLED_SKILL], included: [] } },
            [`GET ${filteredPath}`]: { body: { skills: [], included: [] } }
        });

        expect(await run(h.context, ['skills', 'list'])).toBe(0);
        expect(h.out()).toContain(`${ID}  [empresa, ativa, v2, com scripts]  Follow-up pós-demo (/follow-up-pos-demo)`);
        expect(h.out()).toContain(`${ID2}  [pessoal, desligada, v1]  Minha revisão (/minha-revisao)`);

        expect(await run(h.context, ['skills', 'list', '--scope', 'personal', '--status', 'disabled'])).toBe(0);
        expect(h.out()).toContain('Nenhuma skill.');
        expect(h.calls.map((call: Call) => call.path)).toEqual(['/v1/agent-skills?includeIncluded=false', filteredPath]);
    });

    it('shows one skill with auxiliary files and version history, and exports portable .zip with --export', async () => {
        const h: Harness = harness({
            [`GET /v1/agent-skills/${ID}`]: { body: DETAIL },
            [`GET /v1/agent-skills/${ID}/export`]: { body: null, binary: new Uint8Array([0x50, 0x4b, 0x03, 0x04]) }
        });

        expect(await run(h.context, ['skills', 'show', ID])).toBe(0);
        expect(h.out()).toContain('Follow-up pós-demo (/follow-up-pos-demo)');
        expect(h.out()).toContain('scripts/calc.py  [script]');
        expect(h.out()).toContain('Histórico (2):');
        expect(h.out()).toContain('v1  [Milo]');

        const zipOut: string = join(mkdtempSync(join(tmpdir(), 'nexo-skill-export-')), 'export.zip');
        expect(await run(h.context, ['skills', 'show', ID, '--export', zipOut])).toBe(0);
        expect(Array.from(readFileSync(zipOut))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    });
});

describe('nexo skills writes (/v1/agent-skills)', () => {
    it('creates a skill via Markdown JSON or multipart --file upload', async () => {
        const h: Harness = harness({
            'POST /v1/agent-skills': { status: 201, body: { ...DETAIL, currentVersion: 1 } }
        });

        expect(
            await run(h.context, [
                'skills',
                'create',
                '--scope',
                'company',
                '--name',
                'follow-up-pos-demo',
                '--title',
                'Follow-up pós-demo',
                '--description',
                'Quando o cliente não responde.',
                '--text',
                'Envie resumo em 3 pontos.'
            ])
        ).toBe(0);
        expect(h.calls[0]).toMatchObject({
            method: 'POST',
            path: '/v1/agent-skills',
            body: {
                scope: 'company',
                name: 'follow-up-pos-demo',
                title: 'Follow-up pós-demo',
                description: 'Quando o cliente não responde.',
                body: 'Envie resumo em 3 pontos.'
            }
        });

        const pkgFile: string = join(mkdtempSync(join(tmpdir(), 'nexo-skill-pkg-')), 'demo.skill');
        writeFileSync(pkgFile, 'zip-bytes');
        const upload: Harness = harness({
            'POST /v1/agent-skills/upload': { status: 201, body: { created: [{ ...DETAIL, currentVersion: 1 }], total: 1 } }
        });
        expect(await run(upload.context, ['skills', 'create', '--scope', 'personal', '--file', pkgFile])).toBe(0);
        expect(upload.calls[0]).toMatchObject({ method: 'POST', path: '/v1/agent-skills/upload', isFormData: true });
        expect(upload.out()).toContain('Skill enviada e ativa.');
    });

    it('edits, uploads a new version, restores a historical version, and removes a skill', async () => {
        const edit: Harness = harness(
            {
                [`PATCH /v1/agent-skills/${ID}`]: { body: { ...DETAIL, status: 'disabled', currentVersion: 3 } },
                [`POST /v1/agent-skills/${ID}/versions/1/restore`]: { body: { ...DETAIL, currentVersion: 4 } },
                [`DELETE /v1/agent-skills/${ID}`]: { status: 204, body: null }
            },
            { stdin: 'Corpo atualizado.' }
        );

        expect(await run(edit.context, ['skills', 'edit', ID, '--status', 'disabled', '--text-file', '-', '--expected-version', '2'])).toBe(
            0
        );
        expect(edit.calls[0]?.body).toEqual({ body: 'Corpo atualizado.', status: 'disabled', expectedVersion: 2 });

        expect(await run(edit.context, ['skills', 'edit', ID, '--restore', '1'])).toBe(0);
        expect(edit.calls[1]).toMatchObject({ method: 'POST', path: `/v1/agent-skills/${ID}/versions/1/restore` });

        expect(await run(edit.context, ['skills', 'remove', ID])).toBe(0);
        expect(edit.calls[2]).toMatchObject({ method: 'DELETE', path: `/v1/agent-skills/${ID}` });
    });
});
