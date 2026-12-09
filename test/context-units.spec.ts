import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import { run } from '../src/run.js';

interface Served {
    readonly name: string;
    readonly kind: string;
    readonly title: string;
    readonly level: string;
    readonly status?: string | null;
    readonly body: string;
    readonly hidden?: boolean;
}

const SKILL: Served = {
    name: 'regra-da-empresa',
    kind: 'skill',
    title: 'regra-da-empresa',
    level: 'company',
    body: 'Procedimento da empresa.'
};
const UNIT: Served = {
    name: 'u-123',
    kind: 'preferencia',
    title: 'Tom de voz',
    level: 'company',
    body: 'CORPO SECRETO DA UNIDADE: fale sempre em tom informal.'
};
const NOTE: Served = { name: 'u-999', kind: 'nota_do_caso', title: 'Caso Acme', level: 'record', body: 'CORPO SECRETO DA NOTA.' };
const OUT_OF_INDEX: Served = {
    name: 'u-cut',
    kind: 'base',
    title: 'Base cortada',
    level: 'area',
    body: 'Fora do orçamento.',
    hidden: true
};

interface Harness {
    readonly context: CliContext;
    readonly out: () => string;
    readonly err: () => string;
    readonly project: string;
    readonly home: string;
    served: Served[];
    readonly queries: string[];
}

let OLD_API: boolean = false;

function respond(body: unknown, status: number = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function harness(login: boolean = true): Harness {
    const project: string = mkdtempSync(join(tmpdir(), 'nexo-project-'));
    const home: string = mkdtempSync(join(tmpdir(), 'nexo-home-'));
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const store: CredentialsStore = new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-config-')));
    if (login) {
        store.save('default', { kind: 'pat', apiUrl: 'https://api.test', token: 'token', savedAt: '2026-11-19T00:00:00Z' });
    }
    const state: Harness = {
        project,
        home,
        served: [SKILL, UNIT, NOTE, OUT_OF_INDEX],
        queries: [],
        out: () => out,
        err: () => err,
        context: undefined as unknown as CliContext
    };
    const viewOf = (item: Served): Record<string, string> => ({
        name: item.name,
        kind: item.kind,
        title: item.title,
        level: item.level,
        ...(item.status === null ? {} : { status: item.status ?? 'active' }),
        description: `Quando usar: ${item.title}`,
        version: 'v1'
    });
    const fetchFn = (input: string): Promise<Response> => {
        const path: string = new URL(input).pathname;
        if (path === '/docs/skills/index.json') {
            return Promise.resolve(respond({}, 404));
        }
        if (path === '/v1/skills') {
            const asked: string | null = new URL(input).searchParams.get('includeContext');
            state.queries.push(asked ?? 'ausente');
            const sent: Served[] = state.served.filter((item: Served) => item.hidden !== true && (!OLD_API || item.kind === 'skill'));
            return Promise.resolve(respond({ skills: sent.map(viewOf), reachVersion: 'r' }));
        }
        const found: Served | undefined = state.served.find((item: Served) => path === `/v1/skills/${encodeURIComponent(item.name)}`);
        return Promise.resolve(
            found === undefined
                ? respond({ title: 'Skill não encontrada', detail: 'CORPO_INDEVIDO_404', status: 404 }, 404)
                : respond({ ...viewOf(found), body: found.body })
        );
    };
    return Object.assign(state, {
        context: {
            store,
            env: { HOME: home },
            stdin: Readable.from(['']),
            stdout,
            stderr,
            fetchFn,
            openUrl: () => Promise.resolve(false)
        } satisfies CliContext
    });
}

function filesUnder(directory: string): string[] {
    if (!existsSync(directory)) {
        return [];
    }
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? filesUnder(join(directory, entry.name)) : [join(directory, entry.name)]
    );
}

function parsed(text: string): never {
    return JSON.parse(text) as never;
}

function everythingUnder(directory: string): string {
    return filesUnder(directory)
        .map((path: string) => `${path}\n${readFileSync(path, 'utf8')}`)
        .join('\n');
}

describe('nexo skills list with units of context', () => {
    it('lists units and skills with kind, level and description, and --json brings the same fields', async () => {
        const h: Harness = harness();

        expect(await run(h.context, ['skills', 'list', '--dir', h.project])).toBe(0);

        expect(h.out()).toContain('u-123 [contexto: preferencia, empresa] Tom de voz');
        expect(h.out()).toContain('u-999 [contexto: nota_do_caso, registro] Caso Acme');
        expect(h.out()).toContain('regra-da-empresa [empresa]');

        const json: Harness = harness();
        await run(json.context, ['skills', 'list', '--json', '--dir', json.project]);
        const rows: { name: string; kind: string; title: string; level: string; description: string }[] = parsed(json.out());
        expect(rows.find((row) => row.name === 'u-123')).toMatchObject({
            kind: 'preferencia',
            title: 'Tom de voz',
            level: 'empresa',
            description: 'Quando usar: Tom de voz'
        });
        expect(rows.find((row) => row.name === 'regra-da-empresa')).toMatchObject({ kind: 'skill' });
    });
});

describe('nexo skills show with units of context', () => {
    it('opens a unit by the id of the index and writes nothing', async () => {
        const h: Harness = harness();

        expect(await run(h.context, ['skills', 'show', 'u-123'])).toBe(0);

        expect(h.out()).toContain('CORPO SECRETO DA UNIDADE');
        expect(filesUnder(h.home)).toEqual([]);
    });

    it('opens a unit the index cut for the budget of the channel, since the API decides what is reachable', async () => {
        const h: Harness = harness();

        await run(h.context, ['skills', 'show', 'u-cut']);

        expect(h.out()).toContain('Fora do orçamento.');
    });

    it('answers that a unit out of reach does not exist, as the API does', async () => {
        const h: Harness = harness();

        expect(await run(h.context, ['skills', 'show', 'u-alheia'])).toBe(5);

        expect(h.err()).toContain('Não achei');
        expect(h.out()).toBe('');
    });

    it('returns a clean not-found error with no body when showing a lente: id that answers 404', async () => {
        const h: Harness = harness();

        expect(await run(h.context, ['skills', 'show', 'lente:qualificacao'])).toBe(5);
        expect(h.out()).toBe('');
        expect(h.err()).toContain('Não achei a skill ou a unidade de contexto lente:qualificacao.');
        expect(h.err()).not.toContain('CORPO_INDEVIDO_404');

        const json: Harness = harness();
        expect(await run(json.context, ['skills', 'show', 'lente:qualificacao', '--json'])).toBe(5);
        expect(json.out()).toBe('');
        expect(json.err()).toContain('Não achei a skill ou a unidade de contexto lente:qualificacao.');
        expect(json.err()).not.toContain('CORPO_INDEVIDO_404');
    });

    it('returns a clean not-found error with no body even when an indexed entry answers 404 on fetch', async () => {
        const h: Harness = harness();
        const blocked: CliContext = {
            ...h.context,
            fetchFn: (input: string, init: RequestInit) => {
                const path: string = new URL(input).pathname;
                if (path === '/v1/skills/lente%3Aqualificacao') {
                    return Promise.resolve(respond({ title: 'Não encontrada', detail: 'CORPO_WINNING', status: 404 }, 404));
                }
                return h.context.fetchFn(input, init);
            }
        };
        h.served = [...h.served, { name: 'lente:qualificacao', kind: 'contexto', title: 'Lente', level: 'product', body: 'CORPO_WINNING' }];

        expect(await run(blocked, ['skills', 'show', 'lente:qualificacao'])).toBe(5);
        expect(h.out()).toBe('');
        expect(h.err()).toContain('Não achei a skill ou a unidade de contexto lente:qualificacao.');
        expect(h.err()).not.toContain('CORPO_WINNING');
    });

    it('keeps exit code 2 when the skills index was not reached (logged out, 401, 500 or network error)', async () => {
        const loggedOut: Harness = harness(false);
        expect(await run(loggedOut.context, ['skills', 'show', 'lente:qualificacao'])).toBe(2);
        expect(loggedOut.out()).toBe('');
        expect(loggedOut.err()).toContain('Sem login');

        for (const reply of [
            () => Promise.resolve(respond({ title: 'Credencial inválida', status: 401 }, 401)),
            () => Promise.resolve(respond({ title: 'Erro interno', status: 500 }, 500)),
            () => Promise.reject(new Error('sem rede'))
        ]) {
            const h: Harness = harness();
            const failed: CliContext = { ...h.context, fetchFn: () => reply() };
            expect(await run(failed, ['skills', 'show', 'lente:qualificacao'])).toBe(2);
            expect(h.out()).toBe('');
            expect(h.err()).toContain('Não consegui ler as skills da empresa');
        }
    });
});

describe('nexo skills install with units of context', () => {
    it('writes the index in the folder of the user of each tool, never in the project, and no body of a unit', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        const index: string = readFileSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro/SKILL.md'), 'utf8');
        expect(index).toContain('`u-123` (preferencia, empresa): Tom de voz. Quando usar: Tom de voz');
        expect(index).toContain('`u-999` (nota_do_caso, registro)');
        expect(index).toContain('nexo skills show <id>');
        expect(everythingUnder(h.home)).not.toContain('CORPO SECRETO');
        expect(everythingUnder(h.project)).not.toContain('u-123');
        expect(everythingUnder(h.project)).not.toContain('CORPO SECRETO');
        expect(existsSync(join(h.home, '.claude/skills/nexo-default-u-123'))).toBe(false);
        expect(h.out()).toContain('índice');
    });

    it('updates the index at the next install, removing what left, and drops it when no unit is left', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        await run(h.context, ['skills', 'install', '--dir', h.project]);
        h.served = [SKILL, NOTE];

        await run(h.context, ['skills', 'install', '--dir', h.project]);

        const index: string = readFileSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro/SKILL.md'), 'utf8');
        expect(index).not.toContain('u-123');
        expect(index).toContain('u-999');

        h.served = [SKILL];
        await run(h.context, ['skills', 'install', '--dir', h.project]);

        expect(existsSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro'))).toBe(false);
        expect(existsSync(join(h.home, '.claude/skills/nexo-default-regra-da-empresa'))).toBe(true);
    });

    it('does not count the index among the skills of the company, and logout removes it', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        await run(h.context, ['skills', 'install', '--json', '--dir', h.project]);
        const result: { clientSkills: string[]; contextUnits: string[] } = parsed(h.out());

        expect(result.clientSkills).toEqual(['regra-da-empresa']);
        expect(result.contextUnits).toEqual(['u-123', 'u-999']);

        await run(h.context, ['logout']);

        expect(existsSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro'))).toBe(false);
    });

    it('without a login installs only the skills of the package and warns', async () => {
        const h: Harness = harness(false);
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        expect(existsSync(join(h.home, '.claude'))).toBe(false);
        expect(h.err()).toContain('Sem login');
        expect(existsSync(join(h.project, '.claude/skills/nexo-api/SKILL.md'))).toBe(true);
    });
});

describe('nexo skills with the includeContext parameter and the notes of the review', () => {
    it('asks for the units of context with includeContext=true, and an old API that ignores it still lists the skills', async () => {
        const h: Harness = harness();
        await run(h.context, ['skills', 'list', '--dir', h.project]);
        expect(h.queries).toEqual(['true']);
        expect(h.out()).toContain('u-123 [contexto: preferencia, empresa]');

        OLD_API = true;
        try {
            const old: Harness = harness();
            expect(await run(old.context, ['skills', 'list', '--dir', old.project])).toBe(0);
            expect(old.out()).toContain('regra-da-empresa [empresa]');
            expect(old.out()).not.toContain('u-123');
        } finally {
            OLD_API = false;
        }
    });

    it('opens a unit of context of level product, which the CLI does not carry', async () => {
        const h: Harness = harness();
        h.served = [{ name: 'u-prod', kind: 'base', title: 'Base do produto', level: 'product', body: 'CORPO DO PRODUTO.' }];

        expect(await run(h.context, ['skills', 'show', 'u-prod'])).toBe(0);

        expect(h.out()).toContain('CORPO DO PRODUTO.');
    });

    it('ignores a unit of a level the CLI does not know, without dropping the list', async () => {
        const h: Harness = harness();
        h.served = [SKILL, { name: 'u-novo', kind: 'base', title: 'Nível novo', level: 'galaxy', body: 'x' }, UNIT];

        expect(await run(h.context, ['skills', 'list', '--dir', h.project])).toBe(0);

        expect(h.out()).toContain('regra-da-empresa [empresa]');
        expect(h.out()).toContain('u-123');
        expect(h.out()).not.toContain('u-novo');
    });

    it('escapes title and description in the index and handles an empty title', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        h.served = [
            { name: 'u-1', kind: 'base', title: '', level: 'company', body: 'x' },
            { name: 'u-2', kind: 'base', title: '# Título\n- falso item `x`', level: 'company', body: 'x' }
        ];

        await run(h.context, ['skills', 'install', '--dir', h.project]);

        const index: string = readFileSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro/SKILL.md'), 'utf8');
        expect(index).toContain('`u-1` (base, empresa): sem título. Quando usar:');
        expect(index).not.toContain(': .');
        expect(index).toContain('`u-2` (base, empresa): \\# Título - falso item \\`x\\`. Quando usar:');
        expect(index.split('\n').filter((line: string) => line.startsWith('- '))).toHaveLength(2);
    });

    it('opens a unit of a level the CLI does not know, and escapes its id and type in the index', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        h.served = [{ name: 'u`x\n- falso', kind: 'tipo*novo', title: 'T', level: 'company', body: 'x' }];
        await run(h.context, ['skills', 'install', '--dir', h.project]);
        const index: string = readFileSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro/SKILL.md'), 'utf8');
        expect(index).toContain("`u'x - falso` (tipo_novo, empresa)");

        const novel: Harness = harness();
        novel.served = [{ name: 'u-novo', kind: 'base', title: 'Novo', level: 'galaxy', body: 'CORPO NOVO' }];
        expect(await run(novel.context, ['skills', 'show', 'u-novo'])).toBe(0);
        expect(novel.out()).toContain('CORPO NOVO');
    });

    it('ignores tentative status on context units in list and index, and accepts entries without status', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        h.served = [
            { ...SKILL, status: null },
            { ...UNIT, status: 'tentative' },
            { ...NOTE, status: null }
        ];

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);
        expect(await run(h.context, ['skills', 'list', '--dir', h.project])).toBe(0);

        const index: string = readFileSync(join(h.home, '.claude/skills/nexo-default-indice-do-cerebro/SKILL.md'), 'utf8');
        expect(index).toContain('`u-123` (preferencia, empresa): Tom de voz.');
        expect(index).toContain('`u-999` (nota_do_caso, registro): Caso Acme.');
        expect(index).not.toContain('em teste');
        expect(h.out()).toContain('u-123 [contexto: preferencia, empresa] Tom de voz');
        expect(h.out()).not.toContain('em teste');

        const json: Harness = harness();
        json.served = [{ ...UNIT, status: 'tentative' }];
        expect(await run(json.context, ['skills', 'list', '--json', '--dir', json.project])).toBe(0);
        const rows: { name: string; level: string }[] = parsed(json.out());
        expect(rows.find((row) => row.name === 'u-123')?.level).toBe('empresa');
    });
});
