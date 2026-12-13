import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import { run } from '../src/run.js';
import { sha256Of } from '../src/skills/bundled-freshness.js';
import { bundledSkills } from '../src/skills/skill-files.js';

interface ServedSkill {
    readonly id: string;
    readonly name: string;
    readonly level: 'company' | 'area' | 'team' | 'person';
    readonly status?: 'active' | 'disabled';
    readonly version?: number;
    readonly body: string;
}

const COMPANY_SKILL: ServedSkill = {
    id: '0192b2f0-0000-7000-8000-000000000101',
    name: 'regra-da-empresa',
    level: 'company',
    body: 'Procedimento secreto da empresa.'
};
const TEAM_SKILL: ServedSkill = {
    id: '0192b2f0-0000-7000-8000-000000000102',
    name: 'time-meu',
    level: 'team',
    body: 'Procedimento do time.'
};

interface Harness {
    readonly context: CliContext;
    readonly out: () => string;
    readonly err: () => string;
    readonly project: string;
    readonly home: string;
    readonly calls: string[];
    served: ServedSkill[];
    /** What `/docs/skills/index.json` answers: null is a 404. */
    productIndex: { readonly name: string; readonly sha256?: string }[] | null;
}

function respond(body: unknown, status: number = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function skillViewOf(skill: ServedSkill): Record<string, unknown> {
    return {
        id: skill.id,
        level: skill.level,
        scopeId: '0192b2f0-0000-7000-8000-0000000000s1',
        name: skill.name,
        status: skill.status ?? 'active',
        version: skill.version ?? 1,
        description: `Quando usar: ${skill.name}`,
        body: skill.body,
        origin: 'manual',
        authorId: '0192b2f0-0000-7000-8000-0000000000u1',
        normConflictNotice: null,
        normConflictCheckedAt: null,
        createdAt: '2026-12-09T10:00:00.000Z',
        updatedAt: '2026-12-09T10:00:00.000Z'
    };
}

function harness(options: { readonly login?: boolean; readonly offline?: boolean } = {}): Harness {
    const project: string = mkdtempSync(join(tmpdir(), 'nexo-project-'));
    const home: string = mkdtempSync(join(tmpdir(), 'nexo-home-'));
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const store: CredentialsStore = new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-config-')));
    if (options.login !== false) {
        store.save('default', { kind: 'pat', apiUrl: 'https://api.test', token: 'token', savedAt: '2026-11-19T00:00:00Z' });
        store.save('outra', { kind: 'pat', apiUrl: 'https://api.test', token: 'token-outra', savedAt: '2026-11-19T00:00:00Z' });
    }
    const state: Harness = {
        project,
        home,
        calls: [],
        served: [COMPANY_SKILL, TEAM_SKILL],
        productIndex: null,
        out: () => out,
        err: () => err,
        context: undefined as unknown as CliContext
    };
    const fetchFn = (input: string): Promise<Response> => {
        if (options.offline === true) {
            return Promise.reject(new Error('sem rede'));
        }
        const parsed: URL = new URL(input);
        if (parsed.pathname === '/docs/skills/index.json') {
            return Promise.resolve(state.productIndex === null ? respond({}, 404) : respond({ skills: state.productIndex }));
        }
        state.calls.push(`${parsed.pathname}${parsed.search}`);
        if (parsed.pathname === '/v1/brain/skills') {
            const statusFilter: string | null = parsed.searchParams.get('status');
            const filtered: ServedSkill[] = state.served.filter(
                (skill: ServedSkill) => statusFilter === null || (skill.status ?? 'active') === statusFilter
            );
            return Promise.resolve(respond({ skills: filtered.map(skillViewOf), total: filtered.length }));
        }
        return Promise.resolve(respond({ title: 'Não encontrado', status: 404 }, 404));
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

function foldersIn(directory: string): string[] {
    return existsSync(directory)
        ? readdirSync(directory)
              .filter((name: string) => statSync(join(directory, name)).isDirectory())
              .sort()
        : [];
}

describe('nexo skills install with a login', () => {
    it('syncs active skills from GET /v1/brain/skills?status=active into the user folder and nothing of them in the project', async () => {
        const h: Harness = harness();
        h.served = [
            COMPANY_SKILL,
            TEAM_SKILL,
            {
                id: '0192b2f0-0000-7000-8000-000000000103',
                name: 'desligada',
                level: 'company',
                status: 'disabled',
                body: 'Nao deve instalar.'
            }
        ];
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        expect(h.calls).toEqual(['/v1/brain/skills?status=active']);
        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual(['nexo-default-regra-da-empresa', 'nexo-default-time-meu']);
        const file: string = readFileSync(join(h.home, '.claude/skills/nexo-default-regra-da-empresa/SKILL.md'), 'utf8');
        expect(file).toContain('name: nexo-default-regra-da-empresa');
        expect(file).toContain(`nexo-id: "${COMPANY_SKILL.id}"`);
        expect(file).toContain('nexo-version: "v1"');
        expect(file).toContain('Procedimento secreto da empresa.');
        const inProject: string = filesUnder(h.project)
            .map((path: string) => `${path}\n${readFileSync(path, 'utf8')}`)
            .join('\n');
        expect(inProject).not.toContain('Procedimento secreto da empresa.');
        expect(inProject).not.toContain('regra-da-empresa');
        expect(foldersIn(join(h.project, '.claude/skills'))).toEqual([
            'nexo-api',
            'nexo-apps',
            'nexo-automations',
            'nexo-connect',
            'nexo-dashboards'
        ]);
    });

    it('writes in Codex and Claude Code folders by the tool, and each skill once in Cursor', async () => {
        const codex: Harness = harness();
        await run(codex.context, ['skills', 'install', '--agents', '--dir', codex.project]);
        expect(foldersIn(join(codex.home, '.codex/skills'))).toHaveLength(2);
        expect(foldersIn(join(codex.home, '.claude/skills'))).toEqual([]);

        const both: Harness = harness();
        mkdirSync(join(both.home, '.claude'));
        await run(both.context, ['skills', 'install', '--cursor', '--claude', '--dir', both.project]);
        expect(foldersIn(join(both.home, '.claude/skills'))).toHaveLength(2);
        expect(foldersIn(join(both.home, '.cursor/skills'))).toEqual([]);

        const cursor: Harness = harness();
        await run(cursor.context, ['skills', 'install', '--cursor', '--dir', cursor.project]);
        expect(foldersIn(join(cursor.home, '.cursor/skills'))).toHaveLength(2);
    });

    it('keeps two profiles apart and logout clears only the profile that leaves', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        await run(h.context, ['skills', 'install', '--dir', h.project]);
        h.served = [{ id: '0192b2f0-0000-7000-8000-000000000109', name: 'regra-da-outra', level: 'company', body: 'Outra empresa.' }];
        await run(h.context, ['skills', 'install', '--dir', h.project, '--profile', 'outra']);

        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual([
            'nexo-default-regra-da-empresa',
            'nexo-default-time-meu',
            'nexo-outra-regra-da-outra'
        ]);

        await run(h.context, ['logout', '--profile', 'default']);

        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual(['nexo-outra-regra-da-outra']);
        expect(foldersIn(join(h.project, '.claude/skills'))).toContain('nexo-api');
    });

    it('drops disabled or unreachable skills and cleans up legacy indice-do-cerebro folders', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        const legacy: string = join(h.home, '.claude/skills/nexo-default-indice-do-cerebro');
        mkdirSync(legacy, { recursive: true });
        writeFileSync(join(legacy, '.nexo-profile'), 'default\n');
        writeFileSync(join(legacy, 'SKILL.md'), 'velho');

        await run(h.context, ['skills', 'install', '--dir', h.project]);
        expect(existsSync(legacy)).toBe(false);

        h.served = [COMPANY_SKILL, { ...TEAM_SKILL, status: 'disabled' }];
        await run(h.context, ['skills', 'install', '--dir', h.project]);

        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual(['nexo-default-regra-da-empresa']);
    });

    it('disambiguates folder names using the id tail even for same-layer skills sharing a UUIDv7 prefix', async () => {
        const h: Harness = harness();
        h.served = [
            { id: '0192b2f0-0000-7000-8000-0000a1b2c3d4', name: 'Follow up', level: 'area', body: 'Área A.' },
            { id: '0192b2f0-0000-7000-8000-0000e5f60708', name: 'Follow-up', level: 'area', body: 'Área B.' }
        ];
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual([
            'nexo-default-follow-up-area-a1b2c3d4',
            'nexo-default-follow-up-area-e5f60708'
        ]);
        expect(readFileSync(join(h.home, '.claude/skills/nexo-default-follow-up-area-a1b2c3d4/SKILL.md'), 'utf8')).toContain('Área A.');
        expect(readFileSync(join(h.home, '.claude/skills/nexo-default-follow-up-area-e5f60708/SKILL.md'), 'utf8')).toContain('Área B.');

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);
        expect(h.out()).toContain('0 novas ou atualizadas, 2 já em dia, 0 removidas');
    });

    it('normalizes diacritics with NFD and uses a valid fallback when the name slug would be empty', async () => {
        const h: Harness = harness();
        h.served = [
            { id: '0192b2f0-0000-7000-8000-000000000301', name: 'Follow-up pós-demo', level: 'company', body: 'Pós-demo.' },
            { id: '0192b2f0-0000-7000-8000-000000000302', name: 'Ação', level: 'company', body: 'Ação.' },
            { id: '0192b2f0-0000-7000-8000-000000000303', name: 'Aço', level: 'company', body: 'Aço.' },
            { id: '0192b2f0-0000-7000-8000-000000000304', name: '---', level: 'company', body: 'Símbolos.' }
        ];
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        const folders: string[] = foldersIn(join(h.home, '.claude/skills'));
        expect(folders).toEqual(['nexo-default-acao', 'nexo-default-aco', 'nexo-default-follow-up-pos-demo', 'nexo-default-skill']);
        for (const folder of folders) {
            expect(folder).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        }
    });

    it('prints clean JSON output without contextUnits', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project, '--json'])).toBe(0);
        const parsed: Record<string, unknown> = JSON.parse(h.out()) as Record<string, unknown>;
        expect(parsed.clientSkills).toEqual(['regra-da-empresa', 'time-meu']);
        expect('contextUnits' in parsed).toBe(false);
    });
});

describe('nexo skills install, incremental', () => {
    async function installed(h: Harness): Promise<void> {
        mkdirSync(join(h.project, '.claude'), { recursive: true });
        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);
    }

    it('does not rewrite what did not change, only refreshes the date', async () => {
        const h: Harness = harness();
        await installed(h);
        const file: string = join(h.home, '.claude/skills/nexo-default-regra-da-empresa/SKILL.md');
        const before: string = readFileSync(file, 'utf8');
        h.calls.length = 0;

        await installed(h);

        expect(h.calls).toEqual(['/v1/brain/skills?status=active']);
        const after: string = readFileSync(file, 'utf8');
        expect(after.replace(/nexo-installed-at: .*/, '')).toBe(before.replace(/nexo-installed-at: .*/, ''));
        expect(h.out()).toContain('0 novas ou atualizadas, 2 já em dia, 0 removidas');
    });

    it('rewrites only the skill whose version changed and removes what left the reach', async () => {
        const h: Harness = harness();
        await installed(h);
        h.served = [{ ...COMPANY_SKILL, version: 2, body: 'Procedimento novo.' }];
        h.calls.length = 0;

        await installed(h);

        expect(h.calls).toEqual(['/v1/brain/skills?status=active']);
        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual(['nexo-default-regra-da-empresa']);
        const file: string = readFileSync(join(h.home, '.claude/skills/nexo-default-regra-da-empresa/SKILL.md'), 'utf8');
        expect(file).toContain('Procedimento novo.');
        expect(file).toContain('nexo-version: "v2"');
        expect(h.out()).toContain('1 novas ou atualizadas, 0 já em dia, 1 removidas');
    });
});

describe('nexo skills install with the product skills bundled out of date', () => {
    const current = (): { name: string; sha256: string }[] =>
        bundledSkills().map((skill) => ({ name: skill.name, sha256: sha256Of(skill.content) }));

    it('warns when the hash in index.json is not the one of the bundled skill', async () => {
        const h: Harness = harness({ login: false });
        h.productIndex = [...current().slice(1), { name: 'nexo-api', sha256: 'velho' }];
        mkdirSync(join(h.project, '.claude'));

        await run(h.context, ['skills', 'install', '--dir', h.project]);

        expect(h.err()).toContain('estão velhas (nexo-api)');
        expect(h.err()).toContain('nexo skills install');
    });

    it('warns about a skill the Nexo serves and the CLI does not carry', async () => {
        const h: Harness = harness({ login: false });
        h.productIndex = [...current(), { name: 'nexo-nova', sha256: 'abc' }];
        mkdirSync(join(h.project, '.claude'));

        await run(h.context, ['skills', 'install', '--dir', h.project]);

        expect(h.err()).toContain('estão velhas (nexo-nova)');
    });

    it('says nothing when the hashes match, with no network, or when the index has no hash', async () => {
        const same: Harness = harness({ login: false });
        same.productIndex = current();
        mkdirSync(join(same.project, '.claude'));
        await run(same.context, ['skills', 'install', '--dir', same.project]);
        expect(same.err()).not.toContain('velhas');

        const noHash: Harness = harness({ login: false });
        noHash.productIndex = [{ name: 'nexo-api' }];
        mkdirSync(join(noHash.project, '.claude'));
        await run(noHash.context, ['skills', 'install', '--dir', noHash.project]);
        expect(noHash.err()).not.toContain('velhas');

        const offline: Harness = harness({ login: false, offline: true });
        mkdirSync(join(offline.project, '.claude'));
        expect(await run(offline.context, ['skills', 'install', '--dir', offline.project])).toBe(0);
        expect(offline.err()).not.toContain('velhas');
    });
});

describe('nexo skills install without a login or without network', () => {
    it('installs only the product skills offline and says why', async () => {
        const h: Harness = harness({ login: false });
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        expect(foldersIn(join(h.project, '.claude/skills'))).toHaveLength(5);
        expect(existsSync(join(h.home, '.claude'))).toBe(false);
        expect(h.err()).toContain('Sem login');
        expect(h.calls).toEqual([]);
    });

    it('keeps the product skills and what was already in the folder when the network fails', async () => {
        const ok: Harness = harness();
        mkdirSync(join(ok.project, '.claude'));
        await run(ok.context, ['skills', 'install', '--dir', ok.project]);
        const offline: Harness = harness({ offline: true });
        mkdirSync(join(offline.project, '.claude'));

        expect(await run(offline.context, ['skills', 'install', '--dir', offline.project])).toBe(0);

        expect(foldersIn(join(offline.project, '.claude/skills'))).toHaveLength(5);
        expect(offline.err()).toContain('Não consegui ler as skills do Cérebro');
    });
});
