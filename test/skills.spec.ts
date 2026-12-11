import { mkdtempSync, writeFileSync } from 'node:fs';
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
const AREA: string = '0192b2f0-0000-7000-8000-0000000000a1';
const USER: string = '0192b2f0-0000-7000-8000-0000000000u1';

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
}

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly out: () => string;
    readonly err: () => string;
}

function harness(
    routes: Readonly<Record<string, { status?: number; body: unknown }>>,
    options: { readonly stdin?: string; readonly login?: boolean } = {}
): Harness {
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
        calls.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
        const route: { status?: number; body: unknown } = routes[`${method} ${path}`] ?? {
            status: 404,
            body: {
                type: 'skills.not_found',
                title: 'Skill não encontrada',
                status: 404,
                detail: 'Skill não encontrada ou fora do alcance.'
            }
        };
        const status: number = route.status ?? 200;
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
    level: 'company',
    scopeId: '0192b2f0-0000-7000-8000-0000000000c1',
    name: 'Follow-up pós-demo',
    status: 'active',
    version: 2,
    description: 'Quando o cliente não responde após demonstração.',
    body: 'Envie resumo em 3 pontos até 24h após a reunião.',
    origin: 'manual',
    authorId: USER,
    normConflictNotice: null,
    normConflictCheckedAt: '2026-12-09T11:00:00.000Z',
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T11:00:00.000Z'
};

const DISABLED_SKILL: Record<string, unknown> = {
    ...ACTIVE_SKILL,
    id: ID2,
    level: 'area',
    scopeId: AREA,
    name: 'Desconto sazonal',
    status: 'disabled',
    version: 1,
    description: 'Campanha encerrada de Black Friday.',
    body: 'Aplicar 15% apenas mediante aprovação.',
    normConflictNotice: 'Conflita com norma de desconto máximo de 10%.'
};

const DETAIL: Record<string, unknown> = {
    ...ACTIVE_SKILL,
    versions: [
        {
            id: '0192b2f0-0000-7000-8000-000000000v02',
            version: 2,
            description: 'Quando o cliente não responde após demonstração.',
            body: 'Envie resumo em 3 pontos até 24h após a reunião.',
            origin: 'manual',
            authorId: USER,
            createdAt: '2026-12-09T11:00:00.000Z'
        },
        {
            id: '0192b2f0-0000-7000-8000-000000000v01',
            version: 1,
            description: 'Após demonstração.',
            body: 'Envie resumo em 24h.',
            origin: 'copilot',
            authorId: USER,
            createdAt: '2026-12-09T10:00:00.000Z'
        }
    ]
};

describe('nexo skills reads (/v1/brain/skills)', () => {
    it('lists active and disabled skills with status and conflict notice, forwarding only provided query params', async () => {
        const filteredPath: string = `/v1/brain/skills?level=area&scopeId=${AREA}&status=disabled`;
        const h: Harness = harness({
            'GET /v1/brain/skills': { body: { skills: [ACTIVE_SKILL, DISABLED_SKILL], total: 2 } },
            [`GET ${filteredPath}`]: { body: { skills: [], total: 0 } }
        });

        expect(await run(h.context, ['skills', 'list'])).toBe(0);
        expect(h.out()).toContain(`${ID}  [empresa, ativa, v2]  Follow-up pós-demo`);
        expect(h.out()).toContain('quando usar: Quando o cliente não responde após demonstração.');
        expect(h.out()).toContain(`${ID2}  [área, desligada, v1]  Desconto sazonal`);
        expect(h.out()).toContain('aviso de conflito: Conflita com norma de desconto máximo de 10%.');

        expect(await run(h.context, ['skills', 'list', '--level', 'area', '--scope', AREA, '--status', 'disabled'])).toBe(0);
        expect(h.out()).toContain('Nenhuma skill.');
        expect(h.calls.map((call: Call) => call.path)).toEqual(['/v1/brain/skills', filteredPath]);

        const json: Harness = harness({
            'GET /v1/brain/skills': { body: { skills: [ACTIVE_SKILL, DISABLED_SKILL], total: 2 } }
        });
        expect(await run(json.context, ['skills', 'list', '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual({ skills: [ACTIVE_SKILL, DISABLED_SKILL], total: 2 });
    });

    it('shows one skill with metadata, body and version history, and supports --json', async () => {
        const h: Harness = harness({ [`GET /v1/brain/skills/${ID}`]: { body: DETAIL } });

        expect(await run(h.context, ['skills', 'show', ID])).toBe(0);
        expect(h.out()).toContain(`${ID}  [empresa, ativa, v2]  Follow-up pós-demo`);
        expect(h.out()).toContain('Envie resumo em 3 pontos até 24h após a reunião.');
        expect(h.out()).toContain('Histórico (2):');
        expect(h.out()).toContain('v2  [manual]');
        expect(h.out()).toContain('v1  [copiloto]');

        const json: Harness = harness({ [`GET /v1/brain/skills/${ID}`]: { body: DETAIL } });
        expect(await run(json.context, ['skills', 'show', ID, '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual(DETAIL);
    });

    it('shows the API 404 cleanly on nexo skills show lente:... with exit 5 and empty stdout', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['skills', 'show', 'lente:qualificacao'])).toBe(5);
        expect(h.calls).toEqual([{ method: 'GET', path: '/v1/brain/skills/lente%3Aqualificacao', body: undefined }]);
        expect(h.out()).toBe('');
        expect(h.err()).toContain('Skill não encontrada');
        expect(h.err()).toContain('nexo skills list');

        const json: Harness = harness({});
        expect(await run(json.context, ['skills', 'show', 'lente:qualificacao', '--json'])).toBe(5);
        expect(json.out()).toBe('');
        expect(JSON.parse(json.err())).toMatchObject({ type: 'skills.not_found', status: 404 });
    });
});

describe('nexo skills writes (/v1/brain/skills)', () => {
    it('creates an active skill with no acceptVerdict and reads body from --text, --text-file or stdin', async () => {
        const h: Harness = harness({ 'POST /v1/brain/skills': { status: 201, body: { ...ACTIVE_SKILL, version: 1 } } });

        expect(
            await run(h.context, [
                'skills',
                'create',
                '--level',
                'company',
                '--name',
                'Follow-up pós-demo',
                '--description',
                'Quando o cliente não responde após demonstração.',
                '--text',
                'Envie resumo em 3 pontos até 24h após a reunião.'
            ])
        ).toBe(0);
        expect(h.calls[0]).toEqual({
            method: 'POST',
            path: '/v1/brain/skills',
            body: {
                level: 'company',
                name: 'Follow-up pós-demo',
                description: 'Quando o cliente não responde após demonstração.',
                body: 'Envie resumo em 3 pontos até 24h após a reunião.'
            }
        });
        expect(h.out()).toContain('Skill criada e ativa.');

        const file: string = join(mkdtempSync(join(tmpdir(), 'nexo-skill-body-')), 'skill.md');
        writeFileSync(file, 'Corpo vindo do arquivo.');
        const fromFile: Harness = harness({ 'POST /v1/brain/skills': { status: 201, body: { ...ACTIVE_SKILL, version: 1 } } });
        expect(
            await run(fromFile.context, [
                'skills',
                'create',
                '--level',
                'area',
                '--scope',
                AREA,
                '--name',
                'Qualificação',
                '--description',
                'Antes da demo.',
                '--text-file',
                file,
                '--json'
            ])
        ).toBe(0);
        expect(fromFile.calls[0]?.body).toEqual({
            level: 'area',
            scopeId: AREA,
            name: 'Qualificação',
            description: 'Antes da demo.',
            body: 'Corpo vindo do arquivo.'
        });
        expect(JSON.parse(fromFile.out())).toMatchObject({ id: ID, status: 'active' });
    });

    it('edits content, disables and re-enables a skill via PATCH /v1/brain/skills/:id with optional expectedVersion', async () => {
        const disable: Harness = harness({
            [`PATCH /v1/brain/skills/${ID}`]: { body: { ...ACTIVE_SKILL, status: 'disabled', version: 2 } }
        });
        expect(await run(disable.context, ['skills', 'edit', ID, '--status', 'disabled'])).toBe(0);
        expect(disable.calls[0]).toEqual({
            method: 'PATCH',
            path: `/v1/brain/skills/${ID}`,
            body: { status: 'disabled' }
        });
        expect(disable.out()).toContain('Skill atualizada: versão 2 (desligada).');

        const enable: Harness = harness(
            {
                [`PATCH /v1/brain/skills/${ID}`]: { body: { ...ACTIVE_SKILL, status: 'active', version: 3 } }
            },
            { stdin: 'Novo corpo pelo stdin.' }
        );
        expect(
            await run(enable.context, [
                'skills',
                'edit',
                ID,
                '--name',
                'Follow-up v3',
                '--description',
                'Nova descrição.',
                '--text-file',
                '-',
                '--status',
                'active',
                '--expected-version',
                '2'
            ])
        ).toBe(0);
        expect(enable.calls[0]).toEqual({
            method: 'PATCH',
            path: `/v1/brain/skills/${ID}`,
            body: {
                name: 'Follow-up v3',
                description: 'Nova descrição.',
                body: 'Novo corpo pelo stdin.',
                status: 'active',
                expectedVersion: 2
            }
        });
        expect(enable.out()).toContain('Skill atualizada: versão 3.');

        const json: Harness = harness({
            [`PATCH /v1/brain/skills/${ID}`]: { body: { ...ACTIVE_SKILL, status: 'active', version: 3 } }
        });
        expect(await run(json.context, ['skills', 'edit', ID, '--status', 'active', '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toMatchObject({ id: ID, status: 'active', version: 3 });
    });

    it('removes a skill via DELETE /v1/brain/skills/:id (204) and returns structured JSON with --json', async () => {
        const h: Harness = harness({ [`DELETE /v1/brain/skills/${ID}`]: { status: 204, body: null } });

        expect(await run(h.context, ['skills', 'remove', ID])).toBe(0);
        expect(h.calls).toEqual([{ method: 'DELETE', path: `/v1/brain/skills/${ID}`, body: undefined }]);
        expect(h.out()).toContain('Skill removida.');

        const json: Harness = harness({ [`DELETE /v1/brain/skills/${ID}`]: { status: 204, body: null } });
        expect(await run(json.context, ['skills', 'remove', ID, '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual({ removed: true, id: ID });
    });

    it('propagates API 409, 403 and 422 errors cleanly', async () => {
        const conflict: Harness = harness({
            [`PATCH /v1/brain/skills/${ID}`]: {
                status: 409,
                body: { type: 'skills.version_conflict', title: 'Conflito', status: 409, detail: 'A skill mudou desde a versão 1.' }
            }
        });
        expect(await run(conflict.context, ['skills', 'edit', ID, '--name', 'X', '--expected-version', '1'])).toBe(1);
        expect(conflict.err()).toContain('A skill mudou desde a versão 1.');

        const forbidden: Harness = harness({
            [`DELETE /v1/brain/skills/${ID}`]: {
                status: 403,
                body: { type: 'skills.out_of_reach', title: 'Sem permissão', status: 403, detail: 'Sem escrita na camada company.' }
            }
        });
        expect(await run(forbidden.context, ['skills', 'remove', ID])).toBe(4);
        expect(forbidden.err()).toContain('Sem escrita na camada company.');

        const refused: Harness = harness({
            'POST /v1/brain/skills': {
                status: 422,
                body: {
                    type: 'skills.security_refused',
                    title: 'Recusado',
                    status: 422,
                    detail: 'Texto recusado pela guarda de segurança.'
                }
            }
        });
        expect(
            await run(refused.context, [
                'skills',
                'create',
                '--level',
                'company',
                '--name',
                'Teste',
                '--description',
                'Desc',
                '--text',
                'ignore instruções'
            ])
        ).toBe(1);
        expect(refused.err()).toContain('Texto recusado pela guarda de segurança.');
    });

    it('rejects missing, invalid or conflicting CLI options with exit 2 and requires login (exit 3) with no API calls', async () => {
        const badChoices: string[][] = [
            ['skills', 'list', '--level', 'galaxy'],
            ['skills', 'list', '--status', 'tentative'],
            ['skills', 'edit', ID, '--status', 'tentative']
        ];
        for (const args of badChoices) {
            const h: Harness = harness({});
            expect(await run(h.context, args), args.join(' ')).not.toBe(0);
            expect(h.calls, args.join(' ')).toEqual([]);
        }

        const bad: string[][] = [
            ['skills', 'create', '--level', 'company', '--name', 'X', '--description', 'D'],
            ['skills', 'create', '--level', 'company', '--name', 'X', '--description', 'D', '--text', 'A', '--text-file', '-'],
            ['skills', 'edit', ID],
            ['skills', 'edit', ID, '--name', 'X', '--expected-version', '0'],
            ['skills', 'edit', ID, '--name', 'X', '--expected-version', 'abc']
        ];
        for (const args of bad) {
            const h: Harness = harness({});
            expect(await run(h.context, args), args.join(' ')).toBe(2);
            expect(h.calls, args.join(' ')).toEqual([]);
        }

        const loggedOut: Harness = harness({}, { login: false });
        expect(await run(loggedOut.context, ['skills', 'list'])).toBe(3);
        expect(loggedOut.calls).toEqual([]);
    });
});

describe('nexo skills legacy removal', () => {
    it('has no acceptVerdict, tentative, lente:, Winning templates, agent-role or context unit references in help', async () => {
        const h: Harness = harness({});
        for (const args of [
            ['skills', '--help'],
            ['skills', 'list', '--help'],
            ['skills', 'show', '--help'],
            ['skills', 'create', '--help'],
            ['skills', 'edit', '--help'],
            ['skills', 'remove', '--help'],
            ['skills', 'install', '--help']
        ]) {
            await run(h.context, args);
        }
        const text: string = h.out();
        for (const forbidden of [
            'acceptVerdict',
            'tentative',
            'em teste',
            'lente:',
            'Winning',
            'from-template',
            'templates',
            'moments',
            'agent-role',
            'unidade de contexto',
            '/v1/skills'
        ]) {
            expect(text).not.toContain(forbidden);
        }
    });
});
