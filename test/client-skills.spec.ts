import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import { run } from '../src/run.js';

interface ServedSkill {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly scope: 'company' | 'personal';
    readonly status?: 'active' | 'disabled';
    readonly version?: number;
    readonly body: string;
    readonly files?: readonly { readonly relativePath: string; readonly content: string }[];
}

const COMPANY_SKILL: ServedSkill = {
    id: '0192b2f0-0000-7000-8000-000000000101',
    slug: 'regra-da-empresa',
    title: 'Regra da empresa',
    scope: 'company',
    body: 'Procedimento secreto da empresa.',
    files: [{ relativePath: 'scripts/calc.py', content: 'print("ok")\n' }]
};
const PERSONAL_SKILL: ServedSkill = {
    id: '0192b2f0-0000-7000-8000-000000000102',
    slug: 'meu-checklist',
    title: 'Meu checklist',
    scope: 'personal',
    body: 'Checklist pessoal.'
};

interface Harness {
    readonly context: CliContext;
    readonly out: () => string;
    readonly err: () => string;
    readonly project: string;
    readonly home: string;
    readonly calls: string[];
    served: ServedSkill[];
    productIndex: { readonly name: string; readonly sha256?: string }[] | null;
}

function respond(body: unknown, status: number = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function summaryViewOf(skill: ServedSkill): Record<string, unknown> {
    return {
        id: skill.id,
        scope: skill.scope,
        ownerUserId: skill.scope === 'personal' ? 'u1' : null,
        slug: skill.slug,
        title: skill.title,
        status: skill.status ?? 'active',
        currentVersion: skill.version ?? 1,
        description: `Quando usar: ${skill.slug}`,
        hasScripts: (skill.files?.length ?? 0) > 0,
        origin: 'manual',
        fileCount: skill.files?.length ?? 0,
        totalBytes: 256,
        createdAt: '2026-12-09T10:00:00.000Z',
        updatedAt: '2026-12-09T10:00:00.000Z'
    };
}

function detailViewOf(skill: ServedSkill): Record<string, unknown> {
    return {
        ...summaryViewOf(skill),
        body: skill.body,
        files: (skill.files ?? []).map((file, idx: number) => ({
            id: `f-${String(idx)}`,
            relativePath: file.relativePath,
            kind: 'script',
            mimeType: 'text/plain',
            sizeBytes: file.content.length,
            sha256: 'a'.repeat(64)
        })),
        versions: []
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
        served: [COMPANY_SKILL, PERSONAL_SKILL],
        productIndex: null,
        out: () => out,
        err: () => err,
        context: undefined as unknown as CliContext
    };
    const routeRequest = (parsed: URL): Response => {
        if (parsed.pathname === '/v1/agent-skills') {
            const statusFilter: string | null = parsed.searchParams.get('status');
            const filtered: ServedSkill[] = state.served.filter(
                (skill: ServedSkill) => statusFilter === null || (skill.status ?? 'active') === statusFilter
            );
            return respond({ skills: filtered.map(summaryViewOf), included: [] });
        }
        const fileMatch: RegExpExecArray | null = /^\/v1\/agent-skills\/([^/]+)\/file$/.exec(parsed.pathname);
        if (fileMatch !== null) {
            const found: ServedSkill | undefined = state.served.find((skill: ServedSkill) => skill.id === fileMatch[1]);
            const reqPath: string = parsed.searchParams.get('path') ?? '';
            const aux: { readonly relativePath: string; readonly content: string } | undefined = found?.files?.find(
                (f) => f.relativePath === reqPath
            );
            if (aux !== undefined) {
                return respond({ relativePath: aux.relativePath, isText: true, textContent: aux.content, contentBase64: null });
            }
        }
        const detailMatch: RegExpExecArray | null = /^\/v1\/agent-skills\/([^/]+)$/.exec(parsed.pathname);
        const foundDetail: ServedSkill | undefined =
            detailMatch === null ? undefined : state.served.find((skill: ServedSkill) => skill.id === detailMatch[1]);
        return foundDetail === undefined ? respond({ title: 'Não encontrado', status: 404 }, 404) : respond(detailViewOf(foundDetail));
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
        return Promise.resolve(routeRequest(parsed));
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

function foldersIn(directory: string): string[] {
    return existsSync(directory)
        ? readdirSync(directory)
              .filter((name: string) => statSync(join(directory, name)).isDirectory())
              .sort()
        : [];
}

describe('nexo skills install with /v1/agent-skills', () => {
    it('syncs active skills + auxiliary scripts into user folder with pure SKILL.md and .nexo-sync.json', async () => {
        const h: Harness = harness();
        h.served = [
            COMPANY_SKILL,
            PERSONAL_SKILL,
            {
                id: '0192b2f0-0000-7000-8000-000000000103',
                slug: 'desligada',
                title: 'Desligada',
                scope: 'company',
                status: 'disabled',
                body: 'Nao deve instalar.'
            }
        ];
        mkdirSync(join(h.project, '.claude'));

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);

        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual(['nexo-default-meu-checklist', 'nexo-default-regra-da-empresa']);
        const skillDir: string = join(h.home, '.claude/skills/nexo-default-regra-da-empresa');
        const skillMd: string = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
        expect(skillMd).toContain('name: nexo-default-regra-da-empresa');
        expect(skillMd).toContain('Procedimento secreto da empresa.');
        expect(skillMd).not.toContain('nexo-id');
        expect(skillMd).not.toContain('nexo-version');
        const syncMeta: Record<string, unknown> = JSON.parse(readFileSync(join(skillDir, '.nexo-sync.json'), 'utf8')) as Record<
            string,
            unknown
        >;
        expect(syncMeta).toMatchObject({ profile: 'default', id: COMPANY_SKILL.id, scope: 'company', version: 1 });
        expect(readFileSync(join(skillDir, 'scripts/calc.py'), 'utf8')).toBe('print("ok")\n');
    });

    it('is incremental (does not re-fetch details or rewrite SKILL.md when unchanged) and cleans up legacy .nexo-profile folders', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        const legacy: string = join(h.home, '.claude/skills/nexo-default-indice-do-cerebro');
        mkdirSync(legacy, { recursive: true });
        writeFileSync(join(legacy, '.nexo-profile'), 'default\n');
        writeFileSync(join(legacy, 'SKILL.md'), 'velho');

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);
        expect(existsSync(legacy)).toBe(false);

        const skillMdPath: string = join(h.home, '.claude/skills/nexo-default-regra-da-empresa/SKILL.md');
        const before: string = readFileSync(skillMdPath, 'utf8');
        h.calls.length = 0;

        expect(await run(h.context, ['skills', 'install', '--dir', h.project])).toBe(0);
        expect(h.calls).toEqual(['/v1/agent-skills?status=active&includeIncluded=false']);
        expect(readFileSync(skillMdPath, 'utf8')).toBe(before);
        expect(h.out()).toContain('0 novas ou atualizadas, 2 já em dia, 0 removidas');
    });

    it('keeps profiles apart and logout removes only the profile that leaves', async () => {
        const h: Harness = harness();
        mkdirSync(join(h.project, '.claude'));
        await run(h.context, ['skills', 'install', '--dir', h.project]);
        h.served = [
            {
                id: '0192b2f0-0000-7000-8000-000000000109',
                slug: 'regra-da-outra',
                title: 'Regra da outra',
                scope: 'company',
                body: 'Outra empresa.'
            }
        ];
        await run(h.context, ['skills', 'install', '--dir', h.project, '--profile', 'outra']);

        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual([
            'nexo-default-meu-checklist',
            'nexo-default-regra-da-empresa',
            'nexo-outra-regra-da-outra'
        ]);

        await run(h.context, ['logout', '--profile', 'default']);
        expect(foldersIn(join(h.home, '.claude/skills'))).toEqual(['nexo-outra-regra-da-outra']);
    });
});
