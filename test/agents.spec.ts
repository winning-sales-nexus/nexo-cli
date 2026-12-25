import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const AGENT: Record<string, unknown> = {
    role: 'sdr',
    name: 'Nexo SDR',
    state: 'disabled',
    enabled: false,
    locked: false,
    lockReason: null,
    cases: ['after_hours'],
    bookMeeting: false,
    meetingMinutes: 30,
    meetingLeadMinutes: 120
};
const PREVIEW: Record<string, unknown> = {
    changes: ['Liga o Agente SDR; ele passa a atender fora do horário.'],
    confirmation: { token: 'tok-1' }
};
const SET_ROUTES: Record<string, { status?: number; body: unknown }> = {
    'GET /v1/admin/attendance-agents/sdr': { body: AGENT },
    'POST /v1/admin/attendance-agents/sdr/preview': { body: PREVIEW },
    'PUT /v1/admin/attendance-agents/sdr': { body: { ...AGENT, enabled: true, state: 'enabled' } }
};

describe('nexo agents', () => {
    it('lists both agents with the state', async () => {
        const h: Harness = harness({
            'GET /v1/admin/attendance-agents/sdr': { body: AGENT },
            'GET /v1/admin/attendance-agents/cs': {
                body: { ...AGENT, role: 'cs', name: 'Nexo CS', state: 'locked', lockReason: 'Nenhum perfil tem Atendimento CS' }
            }
        });

        expect(await run(h.context, ['agents'])).toBe(0);
        expect(h.out()).toContain('Nexo SDR  desligado');
        expect(h.out()).toContain('travado (Nenhum perfil tem Atendimento CS)');
    });

    it('shows one agent and refuses a role that does not exist', async () => {
        const h: Harness = harness({ 'GET /v1/admin/attendance-agents/sdr': { body: AGENT } });

        expect(await run(h.context, ['agents', 'show', 'sdr'])).toBe(0);
        expect(h.out()).toContain('duração: 30 min');
        expect(await run(h.context, ['agents', 'show', 'xx'])).not.toBe(0);
        expect(h.calls).toHaveLength(1);
    });

    it('with --yes previews then saves the whole config with the token', async () => {
        const h: Harness = harness(SET_ROUTES);

        const code: number = await run(h.context, ['agents', 'set', 'sdr', '--on', '--cases', 'after_hours,stalled_queue', '--yes']);

        expect(code).toBe(0);
        expect(h.calls.map((entry: Call) => entry.method)).toEqual(['GET', 'POST', 'PUT']);
        const sent: Record<string, unknown> = {
            name: 'Nexo SDR',
            enabled: true,
            cases: ['after_hours', 'stalled_queue'],
            bookMeeting: false,
            meetingMinutes: 30,
            meetingLeadMinutes: 120
        };
        expect(h.calls[1]?.body).toEqual(sent);
        expect(h.calls[2]?.body).toEqual({ ...sent, confirmationToken: 'tok-1' });
        expect(h.out()).toContain('Liga o Agente SDR');
    });

    it('without --yes and without a terminal shows the change and saves nothing', async () => {
        const h: Harness = harness(SET_ROUTES);

        expect(await run(h.context, ['agents', 'set', 'sdr', '--on'])).toBe(0);
        expect(h.calls.map((entry: Call) => entry.method)).toEqual(['GET', 'POST']);
        expect(h.out()).toContain('Liga o Agente SDR');
    });

    it('asks for something to change and shows the reason the API refuses with', async () => {
        const h: Harness = harness({
            'GET /v1/admin/attendance-agents/cs': { body: { ...AGENT, role: 'cs' } },
            'POST /v1/admin/attendance-agents/cs/preview': {
                status: 409,
                body: { title: 'Conflito', detail: 'Nenhum perfil tem Atendimento CS.' }
            }
        });

        expect(await run(h.context, ['agents', 'set', 'cs'])).not.toBe(0);
        expect(h.calls).toEqual([]);
        expect(await run(h.context, ['agents', 'set', 'cs', '--on', '--yes'])).not.toBe(0);
        expect(h.err()).toContain('Nenhum perfil tem Atendimento CS.');
        expect(h.calls.map((entry: Call) => entry.method)).toEqual(['GET', 'POST']);
    });
});

const HOURS: Record<string, unknown> = {
    source: 'company',
    days: [{ weekday: 1, ranges: [{ start: '09:00', end: '18:00' }] }]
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

describe('nexo agents: --json, validation and the no', () => {
    function only(out: string): Record<string, unknown> {
        return JSON.parse(out) as Record<string, unknown>;
    }

    it('keeps the stdout one valid JSON on every path of set', async () => {
        const preview: Harness = harness(SET_ROUTES);
        expect(await run(preview.context, ['agents', 'set', 'sdr', '--off', '--json'])).toBe(0);
        expect(only(preview.out())).toEqual({ changes: PREVIEW.changes, saved: false });
        expect(preview.calls.map((entry: Call) => entry.method)).toEqual(['GET', 'POST']);

        const saved: Harness = harness(SET_ROUTES);
        expect(await run(saved.context, ['agents', 'set', 'sdr', '--on', '--json', '--yes'])).toBe(0);
        expect(only(saved.out())).toMatchObject({ saved: true, changes: PREVIEW.changes, result: { enabled: true } });

        const same: Harness = harness({
            ...SET_ROUTES,
            'POST /v1/admin/attendance-agents/sdr/preview': { body: { changes: [], confirmation: { token: 't' } } }
        });
        expect(await run(same.context, ['agents', 'set', 'sdr', '--on', '--json'])).toBe(0);
        expect(only(same.out())).toEqual({ changes: [], saved: false });
    });

    it('keeps the stdout one valid JSON on hours too', async () => {
        const routes: Record<string, { status?: number; body: unknown }> = {
            'POST /v1/me/meeting-hours/preview': { body: { before: HOURS, after: HOURS, ...PREVIEW } },
            'PUT /v1/me/meeting-hours': { body: HOURS }
        };
        const preview: Harness = harness(routes);
        expect(await run(preview.context, ['agents', 'hours', '--company', '--json'])).toBe(0);
        expect(only(preview.out())).toEqual({ changes: PREVIEW.changes, saved: false });

        const saved: Harness = harness(routes);
        expect(await run(saved.context, ['agents', 'hours', '--company', '--json', '--yes'])).toBe(0);
        expect(only(saved.out())).toMatchObject({ saved: true, result: HOURS });
    });

    it('does not save when the person answers no on a terminal, and saves on yes', async () => {
        const no: Harness = harness(SET_ROUTES, 'n');
        expect(await run(no.context, ['agents', 'set', 'sdr', '--on'])).toBe(0);
        expect(no.calls.map((entry: Call) => entry.method)).toEqual(['GET', 'POST']);
        expect(no.err()).toContain('Nada foi salvo.');

        const yes: Harness = harness(SET_ROUTES, 's');
        expect(await run(yes.context, ['agents', 'set', 'sdr', '--on'])).toBe(0);
        expect(yes.calls.map((entry: Call) => entry.method)).toEqual(['GET', 'POST', 'PUT']);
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

    it('refuses contradictions and empty numbers with exit 2 before any call', async () => {
        const cases: string[][] = [
            ['--on', '--off'],
            ['--book-meeting', '--no-book-meeting'],
            ['--no-book-meeting', '--book-meeting'],
            ['--on', '--meeting-minutes', ''],
            ['--on', '--meeting-lead', '']
        ];
        for (const flags of cases) {
            const h: Harness = harness(SET_ROUTES);
            expect(await run(h.context, ['agents', 'set', 'sdr', ...flags]), flags.join(' ')).toBe(2);
            expect(h.calls, flags.join(' ')).toEqual([]);
        }
    });
});

const GUIDE_ID: string = '0192b2f0-0000-7000-8000-0000000000d1';
const GUIDES: string = '/v1/admin/attendance-agents/sdr/guides';
const GUIDE: Record<string, unknown> = {
    id: GUIDE_ID,
    role: 'sdr',
    name: 'Objeção de preço',
    description: 'Lead diz que está caro',
    status: 'active',
    version: 3,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-08T12:00:00.000Z',
    text: 'Pergunte com o que ele comparou antes de falar de desconto.'
};

describe('nexo agents guides', () => {
    it('lists the guides of an agent with the state and the status filter, and refuses a role that does not exist', async () => {
        const h: Harness = harness({
            [`GET ${GUIDES}`]: { body: { role: 'sdr', guides: [GUIDE] } },
            [`GET ${GUIDES}?status=disabled`]: { body: { role: 'sdr', guides: [] } }
        });

        expect(await run(h.context, ['agents', 'guides', 'list', 'sdr'])).toBe(0);
        expect(h.out()).toContain(`${GUIDE_ID}  ligado     v3  Objeção de preço`);
        expect(h.out()).toContain('quando usar: Lead diz que está caro');
        expect(h.out()).not.toContain('Pergunte com o que');
        expect(await run(h.context, ['agents', 'guides', 'list', 'sdr', '--status', 'disabled'])).toBe(0);
        expect(h.out()).toContain('Nenhum guia.');
        expect(await run(h.context, ['agents', 'guides', 'list', 'xx'])).toBe(2);
        expect(await run(h.context, ['agents', 'guides', 'list', 'sdr', '--status', 'deprecated'])).not.toBe(0);
        expect(h.calls.map((call: Call) => call.path)).toEqual([GUIDES, `${GUIDES}?status=disabled`]);
    });

    it('opens a guide with its text, and --json prints the API answer', async () => {
        const h: Harness = harness({ [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE } });

        expect(await run(h.context, ['agents', 'guides', 'show', 'sdr', GUIDE_ID])).toBe(0);
        expect(h.out()).toContain('Pergunte com o que ele comparou antes de falar de desconto.');

        const json: Harness = harness({ [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE } });
        expect(await run(json.context, ['agents', 'guides', 'show', 'sdr', GUIDE_ID, '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual(GUIDE);
    });

    it('creates a guide with name, description and the text of a file', async () => {
        const file: string = join(temporaryDirectory('nexo-guide-'), 'guia.md');
        writeFileSync(file, 'Linha 1\nLinha 2');
        const h: Harness = harness({ [`POST ${GUIDES}`]: { status: 201, body: GUIDE } });

        const args: string[] = [
            'agents',
            'guides',
            'create',
            'sdr',
            '--name',
            'Objeção de preço',
            '--description',
            'Lead diz que está caro'
        ];
        expect(await run(h.context, [...args, '--text-file', file])).toBe(0);
        expect(h.calls[0]?.body).toEqual({ name: 'Objeção de preço', description: 'Lead diz que está caro', text: 'Linha 1\nLinha 2' });
        expect(h.out()).toContain('Guia criado e ligado');
    });

    it('edits only what is given, keeping the rest, and sends the version it read to guard the merge', async () => {
        const h: Harness = harness({
            [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE },
            [`PUT ${GUIDES}/${GUIDE_ID}`]: { body: { ...GUIDE, description: 'Lead acha caro', version: 4 } }
        });

        expect(await run(h.context, ['agents', 'guides', 'edit', 'sdr', GUIDE_ID, '--description', 'Lead acha caro'])).toBe(0);
        expect(h.calls.map((call: Call) => call.method)).toEqual(['GET', 'PUT']);
        expect(h.calls[1]?.body).toEqual({
            name: 'Objeção de preço',
            description: 'Lead acha caro',
            text: 'Pergunte com o que ele comparou antes de falar de desconto.',
            expectedVersion: 3
        });
        expect(h.out()).toContain('Guia editado: vale no próximo turno do agente.');
    });

    it('refuses the edit (409) when someone else saved the guide between the GET and the PUT, saving nothing', async () => {
        const h: Harness = harness({
            [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE },
            [`PUT ${GUIDES}/${GUIDE_ID}`]: {
                status: 409,
                body: { title: 'Conflito', detail: 'O guia está na versão 4, não na 3: abra de novo.' }
            }
        });

        expect(await run(h.context, ['agents', 'guides', 'edit', 'sdr', GUIDE_ID, '--description', 'Lead acha caro'])).toBe(1);
        expect(h.calls[1]?.body).toMatchObject({ description: 'Lead acha caro', expectedVersion: 3 });
        expect(h.err()).toContain('O guia está na versão 4, não na 3: abra de novo.');
        expect(h.out()).not.toContain('Guia editado');
    });

    it('passes --expected-version to the API as the version the person read, not the one it reads now', async () => {
        const h: Harness = harness({
            [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE },
            [`PUT ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE }
        });

        expect(await run(h.context, ['agents', 'guides', 'edit', 'sdr', GUIDE_ID, '--name', 'Preço', '--expected-version', '2'])).toBe(0);
        expect(h.calls[1]?.body).toMatchObject({ name: 'Preço', expectedVersion: 2 });
    });

    it('reads the new text from the stdin with --text-file -', async () => {
        const h: Harness = harness(
            { [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE }, [`PUT ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE } },
            'Texto novo'
        );

        expect(await run(h.context, ['agents', 'guides', 'edit', 'sdr', GUIDE_ID, '--text-file', '-'])).toBe(0);
        expect(h.calls[1]?.body).toMatchObject({ text: 'Texto novo\n' });
    });

    it('turns a guide off and on by its status', async () => {
        const h: Harness = harness({ [`PATCH ${GUIDES}/${GUIDE_ID}/status`]: { body: { ...GUIDE, status: 'disabled' } } });

        expect(await run(h.context, ['agents', 'guides', 'off', 'sdr', GUIDE_ID])).toBe(0);
        expect(await run(h.context, ['agents', 'guides', 'on', 'sdr', GUIDE_ID])).toBe(0);
        expect(h.calls.map((call: Call) => call.body)).toEqual([{ status: 'disabled' }, { status: 'active' }]);
        expect(h.out()).toContain('Guia desligado: o agente deixa de abri-lo, sem apagar.');
        expect(h.out()).toContain('Guia ligado: o agente volta a abri-lo.');
    });

    it('refuses with exit 2 and no call what is missing or contradicts, and shows the reason the API refuses with', async () => {
        const cases: string[][] = [
            ['create', 'sdr', '--name', 'X', '--text', 'Y'],
            ['create', 'sdr', '--name', 'X', '--description', 'D', '--text', 'Y', '--text-file', '-'],
            ['edit', 'sdr', GUIDE_ID],
            ['edit', 'sdr', GUIDE_ID, '--name', 'X', '--expected-version', 'três'],
            ['create', 'xx', '--name', 'X', '--description', 'D', '--text', 'Y']
        ];
        for (const flags of cases) {
            const h: Harness = harness({});
            expect(await run(h.context, ['agents', 'guides', ...flags]), flags.join(' ')).toBe(2);
            expect(h.calls, flags.join(' ')).toEqual([]);
        }

        const stale: Harness = harness({
            [`GET ${GUIDES}/${GUIDE_ID}`]: { body: GUIDE },
            [`PUT ${GUIDES}/${GUIDE_ID}`]: { status: 409, body: { title: 'Conflito', detail: 'O guia mudou: abra de novo.' } }
        });
        expect(await run(stale.context, ['agents', 'guides', 'edit', 'sdr', GUIDE_ID, '--name', 'Novo', '--expected-version', '2'])).toBe(
            1
        );
        expect(stale.err()).toContain('O guia mudou: abra de novo.');
    });
});
