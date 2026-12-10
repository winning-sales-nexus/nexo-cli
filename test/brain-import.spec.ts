import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const AREA: string = '0192b2f0-0000-7000-8000-0000000000a1';
const STORAGE: string = 'https://storage.example/put';
const MATERIALS: string = '/v1/knowledge/materials';
const SKILLS: string = '/v1/brain/skills';

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
    readonly contentType: string | undefined;
}

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly out: () => string;
    readonly err: () => string;
}

interface Route {
    readonly status?: number;
    readonly body: unknown;
}

type Routes = Record<string, Route | Route[]>;

function contentTypeOf(init: RequestInit | undefined): string | undefined {
    const headers: Record<string, string> = (init?.headers ?? {}) as Record<string, string>;
    return headers['content-type'];
}

/** A route given as a list answers each call with the next entry, and repeats the last one. */
function answerOf(routes: Routes, key: string): Route {
    const route: Route | Route[] | undefined = routes[key];
    if (!Array.isArray(route)) {
        return route ?? { status: 404, body: { title: 'Não encontrado' } };
    }
    return (route.length > 1 ? route.shift() : route[0]) ?? { status: 404, body: { title: 'Não encontrado' } };
}

function harness(routes: Routes): Harness {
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
        const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
        calls.push({ method, path, body, contentType: contentTypeOf(init) });
        const route: Route = answerOf(routes, `${method} ${path}`);
        const status: number = route.status ?? 200;
        return Promise.resolve(
            new Response(status === 204 ? null : JSON.stringify(route.body), {
                status,
                headers: { 'content-type': 'application/json' }
            })
        );
    };
    const context: CliContext = {
        store: new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-import-'))),
        env: { NEXO_TOKEN: `nexo_pat_${'d'.repeat(38)}` },
        stdin: Readable.from(['']),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err };
}

function ticket(index: number, contentType: string): Route {
    return {
        status: 201,
        body: {
            material: { id: `m${String(index)}`, audience: 'internal' },
            versionId: `v${String(index)}`,
            upload: {
                url: `${STORAGE}/${String(index)}`,
                method: 'PUT',
                headers: { 'Content-Type': contentType },
                expiresAt: '2026-12-09T12:15:00Z'
            }
        }
    };
}

function material(index: number, audience: string = 'internal'): Route {
    return { body: { id: `m${String(index)}`, name: `material ${String(index)}`, audience, level: 'company', topics: [] } };
}

function skillCreated(id: string = 's1', name: string = 'follow-up'): Route {
    return { status: 201, body: { id, name, status: 'active', version: 1, level: 'company' } };
}

function routesFor(extra: Routes = {}): Routes {
    return {
        [`POST ${MATERIALS}`]: [ticket(1, 'text/plain; charset=utf-8'), ticket(2, 'application/pdf')],
        [`PUT ${STORAGE}/1`]: { body: {} },
        [`PUT ${STORAGE}/2`]: { body: {} },
        [`POST ${MATERIALS}/m1/versions/v1/confirm`]: material(1),
        [`POST ${MATERIALS}/m2/versions/v2/confirm`]: material(2),
        [`POST ${SKILLS}`]: skillCreated(),
        ...extra
    };
}

function sequence(h: Harness): readonly string[] {
    return h.calls.map((call: Call) => `${call.method} ${call.path}`);
}

let folder: string;

beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'nexo-project-'));
    mkdirSync(join(folder, 'notas'));
    mkdirSync(join(folder, '.git'));
    writeFileSync(join(folder, 'SKILL.md'), '---\nname: follow-up\ndescription: quando escrever\n---\ncorpo');
    writeFileSync(join(folder, 'notas', 'contexto.txt'), 'contexto da empresa');
    writeFileSync(join(folder, 'proposta.pdf'), '%PDF-1.4 proposta');
    writeFileSync(join(folder, 'foto.png'), 'png');
    writeFileSync(join(folder, '.git', 'config.md'), 'oculto');
});

describe('nexo brain import', () => {
    it('asks for the level (usage error) when there is no terminal and no --scope, and sends nothing', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['brain', 'import', folder, '--yes'])).toBe(2);
        expect(h.err()).toContain('--scope company');
        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'area', '--yes'])).toBe(2);
        expect(h.err()).toContain('--area');
        expect(h.calls).toEqual([]);
    });

    it('lists both documents and skills before asking, ignores unsupported and hidden files, and sends nothing without the yes', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'company'])).toBe(0);

        expect(h.err()).toContain(
            '2 documento(s) (material interno (só o time)) e 1 skill(s) (já ativas) para mandar para a empresa toda.'
        );
        expect(h.err()).toContain('Ignorado: foto.png');
        expect(h.err()).toContain('Ignorado: .git (oculto)');
        expect(h.err()).not.toContain('Ignorado: SKILL.md');
        expect(h.calls).toEqual([]);
    });

    it('sends documents via presigned S3 + confirm and SKILL.md directly to POST /v1/brain/skills (active, with chosen level and scope)', async () => {
        const h: Harness = harness(routesFor());

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'area', '--area', AREA, '--yes'])).toBe(0);

        expect(sequence(h)).toEqual([
            `POST ${MATERIALS}`,
            `PUT ${STORAGE}/1`,
            `POST ${MATERIALS}/m1/versions/v1/confirm`,
            `POST ${MATERIALS}`,
            `PUT ${STORAGE}/2`,
            `POST ${MATERIALS}/m2/versions/v2/confirm`,
            `POST ${SKILLS}`
        ]);
        expect(h.calls[0]?.body).toEqual({
            level: 'area',
            scopeId: AREA,
            fileName: 'contexto.txt',
            name: 'notas/contexto.txt',
            sizeInBytes: 19
        });
        expect(h.calls[3]?.body).toEqual({ level: 'area', scopeId: AREA, fileName: 'proposta.pdf', sizeInBytes: 17 });
        expect(h.calls[6]?.body).toEqual({
            level: 'area',
            scopeId: AREA,
            name: 'follow-up',
            description: 'quando escrever',
            body: 'corpo',
            origin: 'upload'
        });
        expect(h.calls[1]?.contentType).toBe('text/plain; charset=utf-8');
        expect(h.calls[4]?.contentType).toBe('application/pdf');
        expect(h.out()).toContain('  entrou: notas/contexto.txt (material m1, interno)');
        expect(h.out()).toContain('  entrou: SKILL.md (skill s1, follow-up, ativa)');
        expect(h.out()).toContain('Entraram 3; já estavam 0; ficaram de fora 0.');
        expect(h.out()).toContain('As skills criadas já estão ativas no Cérebro.');
    });

    it('works on a folder containing only SKILL.md, skill.markdown or skill.txt (with or without frontmatter)', async () => {
        const only: string = mkdtempSync(join(tmpdir(), 'nexo-only-skills-'));
        mkdirSync(join(only, 'pos-demo'));
        writeFileSync(join(only, 'SKILL.md'), '---\nname: "Follow-up"\ndescription: "Após demo"\n---\n\nEnvie resumo em 24h.');
        writeFileSync(join(only, 'pos-demo', 'skill.markdown'), '# Pós-demo\n\nValide próximos passos.');
        writeFileSync(join(only, 'skill.txt'), 'Sempre confirmar o decisor.');
        const h: Harness = harness({
            [`POST ${SKILLS}`]: [skillCreated('s1', 'Follow-up'), skillCreated('s2', 'Pós-demo'), skillCreated('s3', 'skill.txt')]
        });

        expect(await run(h.context, ['brain', 'import', only, '--scope', 'company', '--yes'])).toBe(0);

        expect(sequence(h)).toEqual([`POST ${SKILLS}`, `POST ${SKILLS}`, `POST ${SKILLS}`]);
        expect(h.calls.map((call: Call) => call.body)).toEqual([
            {
                level: 'company',
                name: 'Pós-demo',
                description: 'Valide próximos passos.',
                body: '# Pós-demo\n\nValide próximos passos.',
                origin: 'upload'
            },
            {
                level: 'company',
                name: 'Follow-up',
                description: 'Após demo',
                body: 'Envie resumo em 24h.',
                origin: 'upload'
            },
            {
                level: 'company',
                name: 'skill.txt',
                description: 'Sempre confirmar o decisor.',
                body: 'Sempre confirmar o decisor.',
                origin: 'upload'
            }
        ]);
        expect(h.err()).toContain('3 skill(s) para mandar para a empresa toda, já ativa(s).');
        expect(h.out()).toContain('Entraram 3; já estavam 0; ficaram de fora 0.');
        expect(h.out()).not.toContain('entra na Base');
    });

    it('marks documents external and sends topics only on materials, keeping POST /v1/brain/skills clean', async () => {
        const h: Harness = harness(
            routesFor({
                [`POST ${MATERIALS}/m1/versions/v1/confirm`]: material(1, 'external'),
                [`POST ${MATERIALS}/m2/versions/v2/confirm`]: material(2, 'external')
            })
        );

        const args: string[] = [
            'brain',
            'import',
            folder,
            '--scope',
            'company',
            '--external',
            '--topic',
            'preço',
            '--topic',
            'prazo',
            '--yes'
        ];
        expect(await run(h.context, args)).toBe(0);

        expect(h.calls[0]?.body).toEqual({
            level: 'company',
            audience: 'external',
            topics: ['preço', 'prazo'],
            fileName: 'contexto.txt',
            name: 'notas/contexto.txt',
            sizeInBytes: 19
        });
        expect(h.calls[6]?.body).toEqual({
            level: 'company',
            name: 'follow-up',
            description: 'quando escrever',
            body: 'corpo',
            origin: 'upload'
        });
        expect(h.err()).toContain('material para clientes (externo)');
        expect(h.out()).toContain('(material m1, para clientes)');
    });

    it('reports duplicate or refused documents and skills without stopping the rest, and --json keeps one JSON', async () => {
        const h: Harness = harness(
            routesFor({
                [`POST ${MATERIALS}/m1/versions/v1/confirm`]: {
                    status: 409,
                    body: { type: 'knowledge.duplicate_material', title: 'DuplicateMaterialError', status: 409, detail: 'Já está na Base.' }
                },
                [`POST ${MATERIALS}/m2/versions/v2/confirm`]: {
                    status: 422,
                    body: {
                        type: 'knowledge.content_mismatch',
                        title: 'MaterialContentMismatchError',
                        status: 422,
                        detail: 'Não é um PDF.'
                    }
                },
                [`POST ${SKILLS}`]: {
                    status: 409,
                    body: { type: 'skills.name_taken', title: 'Conflito', status: 409, detail: 'Já existe skill com este nome.' }
                }
            })
        );

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'company', '--yes', '--json'])).toBe(0);

        const printed: { files: unknown[]; ignored: unknown[] } = JSON.parse(h.out()) as { files: unknown[]; ignored: unknown[] };
        expect(printed.files).toEqual([
            { fileName: 'notas/contexto.txt', outcome: 'already_there', reason: 'Já está na Base.' },
            { fileName: 'proposta.pdf', outcome: 'left_out', reason: 'Não é um PDF.' },
            { fileName: 'SKILL.md', outcome: 'already_there', reason: 'Já existe skill com este nome.' }
        ]);
        expect(printed.ignored).toContainEqual({ fileName: 'foto.png', reason: 'formato que o Nexo não lê' });

        const refusedSkill: Harness = harness(
            routesFor({
                [`POST ${SKILLS}`]: {
                    status: 422,
                    body: { type: 'skills.security_refused', title: 'Recusado', status: 422, detail: 'Texto recusado pela guarda.' }
                }
            })
        );
        expect(await run(refusedSkill.context, ['brain', 'import', folder, '--scope', 'company', '--yes'])).toBe(0);
        expect(refusedSkill.out()).toContain('  ficou de fora: SKILL.md (Texto recusado pela guarda.)');
        expect(refusedSkill.out()).toContain('Entraram 2; já estavam 0; ficaram de fora 1.');
    });

    it('waits as the API asks on its rate limit, up to 60 s each time, and goes on', async () => {
        const limited = (retryAfterSeconds: number): Route => ({
            status: 429,
            body: { type: 'public_api.rate_limited', title: 'Limite', status: 429, meta: { retryAfterSeconds } }
        });
        const h: Harness = harness(
            routesFor({
                [`POST ${MATERIALS}`]: [limited(90), limited(5), ticket(1, 'text/plain; charset=utf-8'), ticket(2, 'application/pdf')]
            })
        );
        const waited: number[] = [];
        const context: CliContext = {
            ...h.context,
            sleep: (ms: number) => {
                waited.push(ms);
                return Promise.resolve();
            }
        };

        expect(await run(context, ['brain', 'import', folder, '--scope', 'company', '--yes'])).toBe(0);

        expect(waited).toEqual([60000, 5000]);
        expect(h.err()).toContain('Limite de envios da API: esperando 60 s.');
        expect(h.err()).toContain('Limite de envios da API: esperando 5 s.');
        expect(sequence(h).filter((call: string) => call === `POST ${MATERIALS}`)).toHaveLength(4);
        expect(h.out()).toContain('Entraram 3');
    });

    it('stops on a refusal of the request, before sending the file, with the reason of the API', async () => {
        const h: Harness = harness({
            [`POST ${MATERIALS}`]: {
                status: 422,
                body: {
                    type: 'knowledge.external_material_requires_company',
                    title: 'ExternalMaterialAreaError',
                    status: 422,
                    detail: 'Material para clientes só no nível da empresa.'
                }
            }
        });

        const code: number = await run(h.context, ['brain', 'import', folder, '--scope', 'area', '--area', AREA, '--external', '--yes']);

        expect(code).toBe(1);
        expect(h.err()).toContain('Material para clientes só no nível da empresa.');
        expect(sequence(h)).toEqual([`POST ${MATERIALS}`]);
    });

    it('stops when the upload link fails, without confirming', async () => {
        const h: Harness = harness(routesFor({ [`PUT ${STORAGE}/1`]: { status: 403, body: {} } }));

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'company', '--yes'])).toBe(1);

        expect(h.err()).toContain('Não consegui enviar notas/contexto.txt: o link respondeu 403.');
        expect(sequence(h)).toEqual([`POST ${MATERIALS}`, `PUT ${STORAGE}/1`]);
    });

    it('passes a 403 of the profile as the API gave it, with the generic hint, and no admin-only rule of its own', async () => {
        const role: Harness = harness({
            [`POST ${MATERIALS}`]: { status: 403, body: { title: 'Forbidden', status: 403, detail: 'sem perfil' } }
        });
        expect(await run(role.context, ['brain', 'import', folder, '--scope', 'company', '--yes'])).toBe(4);
        expect(role.err()).toContain('Forbidden: sem perfil');
        expect(role.err()).toContain('O token não tem o escopo, ou o seu perfil no Nexo não libera esta operação.');
        expect(role.err()).not.toContain('só de admin');
        const help: Harness = harness({});
        await run(help.context, ['brain', 'import', '--help']);
        expect(help.out() + help.err()).not.toMatch(/só admin/i);

        const scope: Harness = harness({
            [`POST ${MATERIALS}`]: {
                status: 403,
                body: {
                    type: 'public_api.insufficient_scope',
                    title: 'Escopo insuficiente',
                    status: 403,
                    detail: 'falta calibration:write'
                }
            }
        });
        expect(await run(scope.context, ['brain', 'import', folder, '--scope', 'company', '--yes'])).toBe(4);
        expect(scope.err()).toContain('Escopo insuficiente');
        expect(scope.err()).not.toContain('só de admin');
    });

    it('with --json, a stop in the middle still prints what already went before the error', async () => {
        const h: Harness = harness(
            routesFor({
                [`POST ${MATERIALS}`]: [
                    ticket(1, 'text/plain; charset=utf-8'),
                    { status: 422, body: { type: 'knowledge.quota_exceeded', title: 'Cota', status: 422, detail: 'A Base está cheia.' } }
                ]
            })
        );

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'company', '--yes', '--json'])).toBe(1);

        const printed: { files: unknown[]; ignored: unknown[] } = JSON.parse(h.out()) as { files: unknown[]; ignored: unknown[] };
        expect(printed.files).toEqual([
            {
                fileName: 'notas/contexto.txt',
                outcome: 'entered',
                material: { id: 'm1', name: 'material 1', audience: 'internal', level: 'company', topics: [] }
            }
        ]);
        expect(printed.ignored).toContainEqual({ fileName: 'foto.png', reason: 'formato que o Nexo não lê' });
        expect(h.err()).toContain('A Base está cheia.');
    });

    it('has no cap of its own on the number of documents: the count goes in the question and the limits stay with the API', async () => {
        for (let index: number = 0; index < 60; index += 1) {
            writeFileSync(join(folder, 'notas', `nota-${String(index).padStart(2, '0')}.md`), 'texto');
        }
        const h: Harness = harness({});

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'company'])).toBe(0);

        expect(h.err()).toContain('62 documento(s)');
        expect(h.err()).toContain('1 skill(s)');
        expect(h.calls).toEqual([]);
    });

    it('sends the base name as the file and the relative path as the name, so two objecoes.md in different folders stay apart', async () => {
        const project: string = mkdtempSync(join(tmpdir(), 'nexo-names-'));
        mkdirSync(join(project, 'vendas'));
        mkdirSync(join(project, 'suporte'));
        writeFileSync(join(project, 'vendas', 'objecoes.md'), 'vendas');
        writeFileSync(join(project, 'suporte', 'objecoes.md'), 'suporte');
        const h: Harness = harness(routesFor());

        expect(await run(h.context, ['brain', 'import', project, '--scope', 'company', '--yes'])).toBe(0);

        const sent: unknown[] = h.calls.filter((call: Call) => call.path === MATERIALS).map((call: Call) => call.body);
        expect(sent).toEqual([
            { level: 'company', fileName: 'objecoes.md', name: 'suporte/objecoes.md', sizeInBytes: 7 },
            { level: 'company', fileName: 'objecoes.md', name: 'vendas/objecoes.md', sizeInBytes: 6 }
        ]);
    });

    it('does not break on a path longer than 255 characters: the file name is the base one and the name keeps the last 200', async () => {
        const project: string = mkdtempSync(join(tmpdir(), 'nexo-long-'));
        const deep: string = join(project, 'a'.repeat(100), 'b'.repeat(100), 'c'.repeat(100));
        mkdirSync(deep, { recursive: true });
        writeFileSync(join(deep, 'objecoes.md'), 'texto');
        const h: Harness = harness(routesFor());

        expect(await run(h.context, ['brain', 'import', project, '--scope', 'company', '--yes'])).toBe(0);

        const body: { fileName: string; name: string } = h.calls[0]?.body as { fileName: string; name: string };
        expect(body.fileName).toBe('objecoes.md');
        expect(body.name).toHaveLength(200);
        expect(body.name.startsWith('…')).toBe(true);
        expect(body.name.endsWith(`${'c'.repeat(100)}/objecoes.md`)).toBe(true);
        expect(h.out()).toContain('Entraram 1');
    });

    it('names the area (not its id) before asking for the yes', async () => {
        const h: Harness = harness({ 'GET /v1/brain/index': { body: { areas: [{ id: AREA, name: 'Financeiro' }] } } });

        expect(await run(h.context, ['brain', 'import', folder, '--scope', 'area', '--area', AREA])).toBe(0);

        expect(h.err()).toContain('para a área Financeiro');
        expect(h.err() + h.out()).not.toContain(AREA);
    });

    it('does not follow a symbolic link and refuses a folder with no supported document or skill', async () => {
        symlinkSync(join(folder, 'notas'), join(folder, 'atalho'));
        const h: Harness = harness({});

        await run(h.context, ['brain', 'import', folder, '--scope', 'company']);
        expect(h.err()).toContain('Ignorado: atalho (link simbólico)');
        expect(h.err()).toContain('2 documento(s)');
        expect(h.err()).toContain('1 skill(s)');

        const empty: string = mkdtempSync(join(tmpdir(), 'nexo-empty-'));
        writeFileSync(join(empty, 'foto.png'), 'png');
        expect(await run(h.context, ['brain', 'import', empty, '--scope', 'company', '--yes'])).toBe(2);
        expect(h.err()).toContain('Não há documentos nem skills para importar nesta pasta.');
        expect(h.calls).toEqual([]);
    });
});
