import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';
import { temporaryDirectory } from './support/temporary-directory.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';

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

function stdinOf(answer: string | undefined): Readable {
    const stdin: Readable = Readable.from([answer === undefined ? '' : `${answer}\n`]);
    Object.assign(stdin, { isTTY: answer !== undefined });
    return stdin;
}

function harness(routes: Readonly<Record<string, { status?: number; body: unknown }>>, answer?: string): Harness {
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
        const route: { status?: number; body: unknown } = routes[`${method} ${path}`] ?? { status: 404, body: { title: 'Não encontrado' } };
        const status: number = route.status ?? 200;
        return Promise.resolve(
            new Response(status === 204 ? null : JSON.stringify(route.body), {
                status,
                headers: { 'content-type': 'application/json' }
            })
        );
    };
    const context: CliContext = {
        store: new CredentialsStore(temporaryDirectory('nexo-agents-')),
        env: { NEXO_TOKEN: `nexo_pat_${'d'.repeat(38)}` },
        stdin: stdinOf(answer),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err };
}

const PREVIEW: Record<string, unknown> = {
    changes: ['O seu horário de reunião volta a ser o da empresa.'],
    confirmation: { token: 'tok-1' }
};
const HOURS: Record<string, unknown> = {
    source: 'company',
    days: [{ weekday: 1, ranges: [{ start: '09:00', end: '18:00' }] }]
};

const HOURS_ROUTES: Record<string, { status?: number; body: unknown }> = {
    'POST /v1/me/meeting-hours/preview': { body: { before: HOURS, after: HOURS, ...PREVIEW } },
    'PUT /v1/me/meeting-hours': { body: HOURS }
};

describe('nexo agents hours', () => {
    it("reads your own and another seller's hours", async () => {
        const h: Harness = harness({
            'GET /v1/me/meeting-hours': { body: HOURS },
            'GET /v1/users/u-1/meeting-hours': { body: { ...HOURS, source: 'user' } }
        });

        expect(await run(h.context, ['agents', 'hours'])).toBe(0);
        expect(h.out()).toContain('o da empresa');
        expect(h.out()).toContain('seg: 09:00-18:00');
        expect(await run(h.context, ['agents', 'hours', 'u-1'])).toBe(0);
        expect(h.out()).toContain('Horário de reunião do vendedor u-1 (o próprio dele)');
        expect(h.out()).not.toContain('o seu próprio');
    });

    it('changes your own with --day, after the preview and the yes', async () => {
        const h: Harness = harness({
            'POST /v1/me/meeting-hours/preview': { body: { before: HOURS, after: HOURS, ...PREVIEW } },
            'PUT /v1/me/meeting-hours': { body: { ...HOURS, source: 'user' } }
        });

        const code: number = await run(h.context, ['agents', 'hours', '--day', 'seg-ter=09:00-12:00,14:00-18:00', '--yes']);

        expect(code).toBe(0);
        const days: unknown = [
            {
                weekday: 1,
                ranges: [
                    { start: '09:00', end: '12:00' },
                    { start: '14:00', end: '18:00' }
                ]
            },
            {
                weekday: 2,
                ranges: [
                    { start: '09:00', end: '12:00' },
                    { start: '14:00', end: '18:00' }
                ]
            }
        ];
        expect(h.calls[0]?.body).toEqual({ days });
        expect(h.calls[1]?.body).toEqual({ days, confirmationToken: 'tok-1' });
    });

    it('goes back to the company hours with --company (days null)', async () => {
        const h: Harness = harness({
            'POST /v1/me/meeting-hours/preview': { body: { before: HOURS, after: HOURS, ...PREVIEW } },
            'PUT /v1/me/meeting-hours': { body: HOURS }
        });

        expect(await run(h.context, ['agents', 'hours', '--company', '--yes'])).toBe(0);
        expect(h.calls[0]?.body).toEqual({ days: null });
        expect(h.calls[1]?.body).toEqual({ days: null, confirmationToken: 'tok-1' });
    });

    it("refuses to change another seller's hours with a clear sentence, without calling the API", async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['agents', 'hours', 'u-1', '--company'])).not.toBe(0);
        expect(h.err()).toContain('Cada vendedor muda o próprio horário de reunião');
        expect(h.calls).toEqual([]);
    });
});

describe('nexo agents hours: --json, validation and the no', () => {
    function only(out: string): Record<string, unknown> {
        return JSON.parse(out) as Record<string, unknown>;
    }

    it('keeps the stdout one valid JSON on every path', async () => {
        const preview: Harness = harness(HOURS_ROUTES);
        expect(await run(preview.context, ['agents', 'hours', '--company', '--json'])).toBe(0);
        expect(only(preview.out())).toEqual({ changes: PREVIEW.changes, saved: false });

        const saved: Harness = harness(HOURS_ROUTES);
        expect(await run(saved.context, ['agents', 'hours', '--company', '--json', '--yes'])).toBe(0);
        expect(only(saved.out())).toMatchObject({ saved: true, result: HOURS });

        const same: Harness = harness({
            ...HOURS_ROUTES,
            'POST /v1/me/meeting-hours/preview': { body: { before: HOURS, after: HOURS, changes: [], confirmation: { token: 't' } } }
        });
        expect(await run(same.context, ['agents', 'hours', '--company', '--json'])).toBe(0);
        expect(only(same.out())).toEqual({ changes: [], saved: false });
    });

    it('does not save when the person answers no on a terminal, and saves on yes', async () => {
        const no: Harness = harness(HOURS_ROUTES, 'n');
        expect(await run(no.context, ['agents', 'hours', '--company'])).toBe(0);
        expect(no.calls.map((entry: Call) => entry.method)).toEqual(['POST']);
        expect(no.err()).toContain('Nada foi salvo.');

        const yes: Harness = harness(HOURS_ROUTES, 's');
        expect(await run(yes.context, ['agents', 'hours', '--company'])).toBe(0);
        expect(yes.calls.map((entry: Call) => entry.method)).toEqual(['POST', 'PUT']);
    });

    it('refuses a malformed --day with exit 2 and no call', async () => {
        const bad: string[] = [
            'seg-qua-dom=09:00-12:00',
            'seg-qua=09:00-12:00-13:00',
            'seg=09:00-12:00=zzz',
            'seg=09:00',
            'seg=',
            'xx=09:00-12:00',
            'seg=9:00-12:00'
        ];
        for (const day of bad) {
            const h: Harness = harness({});
            expect(await run(h.context, ['agents', 'hours', '--day', day, '--yes']), day).toBe(2);
            expect(h.calls, day).toEqual([]);
        }
    });

    it('accepts sáb with the accent', async () => {
        const h: Harness = harness({
            'POST /v1/me/meeting-hours/preview': { body: { before: HOURS, after: HOURS, ...PREVIEW } },
            'PUT /v1/me/meeting-hours': { body: HOURS }
        });

        expect(await run(h.context, ['agents', 'hours', '--day', 'sáb=09:00-12:00', '--yes'])).toBe(0);
        expect(h.calls[0]?.body).toEqual({ days: [{ weekday: 6, ranges: [{ start: '09:00', end: '12:00' }] }] });
    });

    it('refuses --day with --company, and no longer knows the commands of the retired agents', async () => {
        const both: Harness = harness({});
        expect(await run(both.context, ['agents', 'hours', '--day', 'seg=09:00-12:00', '--company'])).toBe(2);
        expect(both.calls).toEqual([]);

        for (const args of [
            ['agents', 'show', 'sdr'],
            ['agents', 'set', 'sdr', '--on'],
            ['agents', 'guides', 'list', 'sdr']
        ]) {
            const h: Harness = harness({});
            expect(await run(h.context, args), args.join(' ')).not.toBe(0);
            expect(
                h.calls.filter((entry: Call) => entry.path.includes('attendance-agents')),
                args.join(' ')
            ).toEqual([]);
        }
    });
});
