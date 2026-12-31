import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';
import { temporaryDirectory } from './support/temporary-directory.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const APP_ID: string = '0192b2f0-0000-7000-8000-0000000000a9';
const PROFILE: string = '0192b2f0-0000-7000-8000-0000000000f1';
const USER: string = '0192b2f0-0000-7000-8000-0000000000e1';
const LINK: string = 'https://app.nexo.winningsales.com.br/apps/vendas';

const SUMMARY: Record<string, unknown> = {
    id: APP_ID,
    slug: 'vendas',
    name: 'Painel de vendas',
    description: 'O funil do ERP',
    headSeq: 3,
    publishedSeq: 2,
    allowedProfileIds: [PROFILE],
    allowedTeamIds: [],
    allowedUserIds: [],
    iconUrl: null,
    link: LINK,
    updatedAt: '2026-12-11T10:00:00Z'
};
const DETAIL: Record<string, unknown> = {
    ...SUMMARY,
    html: '<html><body>v3</body></html>',
    versionSeq: 3,
    previewLink: `${LINK}/edit?previa=3`,
    versions: [
        { seq: 3, baseSeq: 2, origin: 'cli', summary: 'gráfico novo', createdAt: '2026-12-11T10:00:00Z' },
        { seq: 2, baseSeq: 1, origin: 'mcp', summary: null, createdAt: '2026-12-10T10:00:00Z' }
    ]
};
const PREVIEW: unknown = {
    change: 'publicar_app',
    appId: APP_ID,
    seq: 3,
    title: 'Publicar a versão 3 de Painel de vendas',
    changes: ['A versão 3 passa a ficar disponível em /apps/vendas.', 'Substitui a versão publicada 2.'],
    confirmation: { token: 'tok-123', expiresAt: '2026-12-11T10:10:00Z' }
};

const LIST: string = 'GET /v1/connect/apps';
const GET: string = `GET /v1/connect/apps/${APP_ID}`;
const VERSIONS: string = `POST /v1/connect/apps/${APP_ID}/versions`;
const PUBLISH_PREVIEW: string = `POST /v1/connect/apps/${APP_ID}/publish/preview`;
const PUBLISH: string = `POST /v1/connect/apps/${APP_ID}/publish`;

/** A API daqui é a de antes da rota de pedidos (CU12): a sondagem leva 404 e fica fora de `calls`. Com a rota, veja `connect-confirmations.spec.ts`. */
const CHANGE_REQUESTS: RegExp = /^\/v1\/(connect|erp)\/confirmations\//;

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
}

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly opened: string[];
    readonly out: () => string;
    readonly err: () => string;
}

function harness(routes: Readonly<Record<string, { status?: number; body: unknown }>>): Harness {
    const calls: Call[] = [];
    const opened: string[] = [];
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough = new PassThrough();
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const fetchFn: FetchFunction = (url: string, init?: RequestInit) => {
        const path: string = url.replace(API, '');
        const method: string = init?.method ?? 'GET';
        if (CHANGE_REQUESTS.test(path)) {
            return Promise.resolve(new Response(JSON.stringify({ title: 'Não encontrado', status: 404 }), { status: 404 }));
        }
        calls.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
        const route: { status?: number; body: unknown } = routes[`${method} ${path}`] ?? {
            status: 404,
            body: { title: 'Não encontrado', status: 404 }
        };
        return Promise.resolve(
            new Response(JSON.stringify(route.body), { status: route.status ?? 200, headers: { 'content-type': 'application/json' } })
        );
    };
    const context: CliContext = {
        store: new CredentialsStore(temporaryDirectory('nexo-apps-')),
        env: { NEXO_TOKEN: `nexo_pat_${'d'.repeat(38)}` },
        stdin: Readable.from(['']),
        stdout,
        stderr,
        fetchFn,
        openUrl: (url: string) => {
            opened.push(url);
            return Promise.resolve(true);
        }
    };
    return { context, calls, opened, out: () => out, err: () => err };
}

function htmlFile(content: string): string {
    const path: string = join(temporaryDirectory('nexo-apps-html-'), 'app.html');
    writeFileSync(path, content);
    return path;
}

/** Só os bytes importam para a CLI: quem confere se é um PNG de 128 px ou mais é o Nexo. */
const PNG_BYTES: Buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function iconFile(bytes: Buffer = PNG_BYTES): string {
    const path: string = join(temporaryDirectory('nexo-apps-icon-'), 'logo.png');
    writeFileSync(path, bytes);
    return path;
}

function routesOf(calls: readonly Call[]): string[] {
    return calls.map((call: Call) => `${call.method} ${call.path}`);
}

describe('nexo apps list and get', () => {
    it('lists the apps with what is published, the newest version and the link', async () => {
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] } });

        expect(await run(h.context, ['apps', 'list'])).toBe(0);

        expect(h.out()).toContain('vendas  Painel de vendas  (publicada a versão 2, a mais nova é a 3)');
        expect(h.out()).toContain(LINK);
    });

    it('leaves the newest version out for who does not manage apps, and push then asks for --base-seq', async () => {
        const { headSeq: _hidden, ...viewer } = SUMMARY;
        const h: Harness = harness({ [LIST]: { body: [viewer] } });

        expect(await run(h.context, ['apps', 'list'])).toBe(0);
        expect(h.out()).toContain('vendas  Painel de vendas  (publicada a versão 2)  ');

        expect(await run(h.context, ['apps', 'push', 'vendas', htmlFile('<p>x</p>')])).toBe(2);
        expect(h.err()).toContain('--base-seq');
        expect(routesOf(h.calls)).toEqual([LIST, LIST]);
    });

    it('finds the app by its address, saves the HTML and tells the push command with the version read', async () => {
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [GET]: { body: DETAIL } });
        const out: string = join(temporaryDirectory('nexo-apps-out-'), 'vendas.html');

        expect(await run(h.context, ['apps', 'get', 'vendas', '--out', out])).toBe(0);

        expect(routesOf(h.calls)).toEqual([LIST, GET]);
        expect(readFileSync(out, 'utf8')).toBe('<html><body>v3</body></html>');
        expect(h.err()).toContain(`nexo apps push vendas ${out} --base-seq 3`);
        expect(h.out()).toContain('Acesso além de quem edita: 1 perfis, 0 equipes e 0 usuários.');
        expect(h.out()).toContain(`${LINK}/edit?previa=3`);
        expect(h.out()).toContain('3  2026-12-11T10:00:00Z  cli  gráfico novo');
    });

    it('reads a version by id with one call and answers 5 for an address nobody sees', async () => {
        const h: Harness = harness({ [`${GET}?seq=2`]: { body: { ...DETAIL, versionSeq: 2 } }, [LIST]: { body: [] } });

        expect(await run(h.context, ['apps', 'get', APP_ID, '--seq', '2', '--json'])).toBe(0);
        expect(routesOf(h.calls)).toEqual([`${GET}?seq=2`]);
        expect(await run(h.context, ['apps', 'get', 'outro'])).toBe(5);
        expect(h.err()).toContain('nexo apps list');
    });
});

describe('nexo apps preview and restore', () => {
    it('opens the version returned by the API for the editor without publishing', async () => {
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [GET]: { body: DETAIL } });
        expect(await run(h.context, ['apps', 'open', 'vendas', '--preview'])).toBe(0);
        expect(h.opened).toEqual([`${LINK}/edit?previa=3`]);
        expect(routesOf(h.calls)).toEqual([LIST, GET]);
    });

    it('shows how to restore a historical preview against the actual latest version', async () => {
        const previewLink: string = `${LINK}/edit?previa=1`;
        const h: Harness = harness({ [`${GET}?seq=1`]: { body: { ...DETAIL, versionSeq: 1, previewLink } } });
        expect(await run(h.context, ['apps', 'get', APP_ID, '--seq', '1'])).toBe(0);
        expect(h.out()).toContain(previewLink);
        expect(h.err()).toContain(`nexo apps push ${APP_ID} --restore-seq 1 --base-seq 3`);
        expect(h.err()).toContain(`nexo apps get ${APP_ID} --seq 1 --out app.html`);
    });

    it('prints the selected version as JSON or a plain URL without opening it', async () => {
        const previewLink: string = `${LINK}/edit?previa=1`;
        const route: Parameters<typeof harness>[0] = { [`${GET}?seq=1`]: { body: { ...DETAIL, versionSeq: 1, previewLink } } };
        const h: Harness = harness(route);
        expect(await run(h.context, ['apps', 'open', APP_ID, '--preview', '--seq', '1', '--json'])).toBe(0);
        expect(JSON.parse(h.out())).toEqual({ id: APP_ID, slug: 'vendas', versionSeq: 1, previewLink });
        expect(h.opened).toEqual([]);
        const plain: Harness = harness(route);
        expect(await run(plain.context, ['apps', 'open', APP_ID, '--preview', '--seq', '1', '--no-browser'])).toBe(0);
        expect(plain.out()).toBe(`${previewLink}\n`);
        expect(plain.opened).toEqual([]);
    });

    it('does not open a published page when the app has no draft or the API has no preview', async () => {
        const h: Harness = harness({ [GET]: { body: { ...SUMMARY, versionSeq: null } } });
        expect(await run(h.context, ['apps', 'open', APP_ID, '--preview'])).toBe(5);
        expect(h.opened).toEqual([]);
        const older: Harness = harness({ [GET]: { body: { ...SUMMARY, versionSeq: 3 } } });
        expect(await run(older.context, ['apps', 'open', APP_ID, '--preview'])).toBe(1);
        expect(older.opened).toEqual([]);
    });

    it('rejects invalid or missing versions before calling the API', async () => {
        const h: Harness = harness({});
        expect(await run(h.context, ['apps', 'open', APP_ID, '--preview', '--seq', '0'])).toBe(2);
        expect(await run(h.context, ['apps', 'push', APP_ID, '--restore-seq', '1.5'])).toBe(2);
        expect(await run(h.context, ['apps', 'push', APP_ID])).toBe(2);
        expect(await run(h.context, ['apps', 'push', APP_ID, 'app.html', '--restore-seq', '1'])).toBe(2);
        expect(h.calls).toEqual([]);
    });

    it('restores a whole version in one draft write and reports its own link', async () => {
        const previewLink: string = `${LINK}/edit?previa=4`;
        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [VERSIONS]: { status: 201, body: { ...DETAIL, versionSeq: 4, headSeq: 4, previewLink } }
        });
        expect(await run(h.context, ['apps', 'push', 'vendas', '--restore-seq', '1', '--base-seq', '3', '-m', 'voltar'])).toBe(0);
        expect(routesOf(h.calls)).toEqual([LIST, VERSIONS]);
        expect(h.calls[1]?.body).toEqual({ baseSeq: 3, restoreSeq: 1, summary: 'voltar' });
        expect(h.out()).toContain(previewLink);
        expect(h.out()).toContain('nexo apps publish vendas --seq 4');
    });

    it('stops at a stale draft and suggests reviewing changes before another restore', async () => {
        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [VERSIONS]: { status: 409, body: { status: 409, title: 'Conflito', meta: { headSeq: 4 } } }
        });
        expect(await run(h.context, ['apps', 'push', 'vendas', '--restore-seq', '1', '--base-seq', '3'])).toBe(1);
        expect(h.err()).toContain('Nada foi restaurado');
        expect(h.err()).not.toContain('push');
        expect(routesOf(h.calls)).toEqual([LIST, VERSIONS]);
    });
});

describe('nexo apps push', () => {
    it('writes the file as a new version on top of the version read', async () => {
        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [VERSIONS]: { status: 201, body: { ...DETAIL, headSeq: 4, versionSeq: 4, previewLink: `${LINK}/edit?previa=4` } }
        });
        const file: string = htmlFile('<html>v4</html>');

        expect(await run(h.context, ['apps', 'push', 'vendas', file, '--base-seq', '3', '-m', 'tabela nova'])).toBe(0);

        expect(h.calls[1]).toEqual({
            method: 'POST',
            path: `/v1/connect/apps/${APP_ID}/versions`,
            body: { baseSeq: 3, html: '<html>v4</html>', summary: 'tabela nova' }
        });
        expect(h.out()).toContain('Versão 4 de Painel de vendas gravada');
        expect(h.out()).toContain(`${LINK}/edit?previa=4`);
        expect(h.out()).toContain('nexo apps publish vendas');
        expect(h.err()).not.toContain('Gravando sobre');
    });

    it('without --base-seq writes on top of the newest version and says how to be protected', async () => {
        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [VERSIONS]: { status: 201, body: { ...DETAIL, headSeq: 4, versionSeq: 4, previewLink: `${LINK}/edit?previa=4` } }
        });

        expect(await run(h.context, ['apps', 'push', 'vendas', htmlFile('<p>x</p>')])).toBe(0);

        expect(h.calls[1]?.body).toEqual({ baseSeq: 3, html: '<p>x</p>' });
        expect(h.err()).toContain('Gravando sobre a versão 3');
    });

    it('explains a conflict: someone wrote a newer version, nothing was written, and how to merge', async () => {
        const conflict: unknown = {
            type: 'connect.app_version_conflict',
            title: 'Conflito',
            status: 409,
            detail: 'Alguém gravou uma versão mais nova desse app (5) antes da sua (3). Releia e tente de novo.',
            meta: { appId: APP_ID, baseSeq: 3, headSeq: 5 }
        };
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [VERSIONS]: { status: 409, body: conflict } });
        const file: string = htmlFile('<p>x</p>');

        expect(await run(h.context, ['apps', 'push', 'vendas', file, '--base-seq', '3'])).toBe(1);

        expect(h.err()).toContain('Alguém gravou uma versão mais nova desse app (5)');
        expect(h.err()).toContain('nada foi gravado');
        expect(h.err()).toContain(`nexo apps push vendas ${file} --base-seq 5`);
        expect(h.out()).toBe('');
    });

    it('refuses an HTML over 512 KB before calling the Nexo', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['apps', 'push', 'vendas', htmlFile('a'.repeat(512 * 1024 + 1))])).toBe(2);

        expect(h.calls).toEqual([]);
        expect(h.err()).toContain('até 512 KB');
    });
});

describe('nexo apps publish', () => {
    it('outside a terminal shows the preview and the command with the token, and publishes nothing', async () => {
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [PUBLISH_PREVIEW]: { body: PREVIEW } });

        expect(await run(h.context, ['apps', 'publish', 'vendas'])).toBe(0);

        expect(routesOf(h.calls)).toEqual([LIST, PUBLISH_PREVIEW]);
        expect(h.out()).toContain('Publicar a versão 3 de Painel de vendas');
        expect(h.out()).toContain('Substitui a versão publicada 2.');
        expect(h.err()).toContain('nexo apps publish vendas --confirm tok-123');
    });

    it('applies with the token of the preview, sending the version asked', async () => {
        const published: unknown = { ...SUMMARY, publishedSeq: 3 };
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [PUBLISH]: { body: published } });

        expect(await run(h.context, ['apps', 'publish', 'vendas', '--seq', '3', '--confirm', 'tok-123'])).toBe(0);

        expect(h.calls[1]).toEqual({
            method: 'POST',
            path: `/v1/connect/apps/${APP_ID}/publish`,
            body: { seq: 3, confirmationToken: 'tok-123' }
        });
        expect(h.out()).toContain(`No ar: versão 3 em ${LINK}`);
    });

    it('with -y previews and then publishes with the token the preview returned', async () => {
        const h: Harness = harness({
            [GET]: { body: DETAIL },
            [PUBLISH_PREVIEW]: { body: PREVIEW },
            [PUBLISH]: { body: { ...SUMMARY, publishedSeq: 3 } }
        });

        expect(await run(h.context, ['apps', 'publish', APP_ID, '-y'])).toBe(0);

        expect(routesOf(h.calls)).toEqual([GET, PUBLISH_PREVIEW, PUBLISH]);
        expect(h.calls[1]?.body).toEqual({});
        expect(h.calls[2]?.body).toEqual({ confirmationToken: 'tok-123' });
    });
});

describe('nexo apps update, unpublish, create and open', () => {
    it('sends only what changes, and an empty list takes everyone out', async () => {
        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [`PATCH /v1/connect/apps/${APP_ID}`]: { body: { ...SUMMARY, allowedProfileIds: [], allowedUserIds: [USER] } }
        });

        expect(
            await run(h.context, ['apps', 'update', 'vendas', '--name', 'Vendas', '--description', '', '--profiles', '', '--users', USER])
        ).toBe(0);

        expect(h.calls[1]?.body).toEqual({ name: 'Vendas', description: null, allowedProfileIds: [], allowedUserIds: [USER] });
        expect(h.out()).toContain('Acesso além de quem edita: 0 perfis, 0 equipes e 1 usuários.');
    });

    it('refuses an access list that is not of ids, and an update with nothing to change, without calling the Nexo', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['apps', 'update', 'vendas', '--teams', 'vendas-sul'])).toBe(2);
        expect(await run(h.context, ['apps', 'update', 'vendas'])).toBe(2);

        expect(h.calls).toEqual([]);
        expect(h.err()).toContain('estes não são: vendas-sul');
    });

    it('takes the app out of the air only after the yes', async () => {
        const unpublish: string = `POST /v1/connect/apps/${APP_ID}/unpublish`;
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [unpublish]: { body: { ...SUMMARY, publishedSeq: null } } });

        expect(await run(h.context, ['apps', 'unpublish', 'vendas'])).toBe(0);
        expect(routesOf(h.calls)).toEqual([LIST]);
        expect(h.err()).toContain('nexo apps unpublish vendas --confirm');
        expect(h.out()).toContain('só quem edita continua abrindo a prévia');

        expect(await run(h.context, ['apps', 'unpublish', 'vendas', '--confirm'])).toBe(0);
        expect(routesOf(h.calls)).toEqual([LIST, LIST, unpublish]);
        expect(h.out()).toContain('Painel de vendas saiu do ar.');
    });

    it('creates the app with the first version and the access lists', async () => {
        const created: unknown = { ...DETAIL, headSeq: 1, publishedSeq: null, versionSeq: 1, previewLink: `${LINK}/edit?previa=1` };
        const h: Harness = harness({ 'POST /v1/connect/apps': { status: 201, body: created } });

        expect(
            await run(h.context, [
                'apps',
                'create',
                'vendas',
                '--name',
                'Painel de vendas',
                '--file',
                htmlFile('<p>1</p>'),
                '--profiles',
                PROFILE
            ])
        ).toBe(0);

        expect(h.calls[0]?.body).toEqual({ slug: 'vendas', name: 'Painel de vendas', allowedProfileIds: [PROFILE], html: '<p>1</p>' });
        expect(h.out()).toContain(`App Painel de vendas criado em ${LINK}.`);
        expect(h.out()).toContain(`${LINK}/edit?previa=1`);
        expect(h.out()).toContain('nexo apps publish vendas');
    });

    it('opens the link of the app in the browser, or only prints it with --no-browser', async () => {
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] } });

        expect(await run(h.context, ['apps', 'open', 'vendas'])).toBe(0);
        expect(h.opened).toEqual([LINK]);

        expect(await run(h.context, ['apps', 'open', 'vendas', '--no-browser'])).toBe(0);
        expect(h.opened).toEqual([LINK]);
        expect(h.out()).toBe(`${LINK}\n`);
    });
});

describe('nexo apps update and create --icon', () => {
    const PATCH: string = `PATCH /v1/connect/apps/${APP_ID}`;
    const OFF_AIR: Record<string, unknown> = { ...SUMMARY, publishedSeq: null };

    it('sends the PNG of the file in base64 with the other fields, and "" takes the icon off', async () => {
        const h: Harness = harness({ [LIST]: { body: [OFF_AIR] }, [PATCH]: { body: { ...OFF_AIR, iconUrl: 'https://cdn/icon-1.png' } } });

        expect(await run(h.context, ['apps', 'update', 'vendas', '--name', 'Vendas', '--icon', iconFile()])).toBe(0);
        expect(h.calls[1]).toEqual({
            method: 'PATCH',
            path: `/v1/connect/apps/${APP_ID}`,
            body: { name: 'Vendas', iconPng: PNG_BYTES.toString('base64') }
        });
        expect(h.out()).toContain('Ícone trocado.');

        expect(await run(h.context, ['apps', 'update', 'vendas', '--icon', ''])).toBe(0);
        expect(h.calls[3]?.body).toEqual({ iconPng: null });
        expect(h.out()).toContain('Ícone tirado.');
    });

    it('refuses a file it cannot read, an empty one or one over 512 KB without calling the Nexo', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, ['apps', 'update', 'vendas', '--icon', join(tmpdir(), 'nao-existe-nexo.png')])).toBe(2);
        expect(await run(h.context, ['apps', 'update', 'vendas', '--icon', iconFile(Buffer.alloc(0))])).toBe(2);
        expect(await run(h.context, ['apps', 'update', 'vendas', '--icon', iconFile(Buffer.alloc(512 * 1024 + 1))])).toBe(2);

        expect(h.calls).toEqual([]);
        expect(h.err()).toContain('o Nexo aceita um ícone PNG de até 512 KB');
    });

    it('shows the refusal of the Nexo when the file is not an icon it takes', async () => {
        const refusal: unknown = {
            type: 'connect.app_invalid_icon',
            title: 'Não foi possível concluir',
            status: 422,
            detail: 'O ícone precisa ter pelo menos 128 px de lado.',
            meta: { reason: 'too_small' }
        };
        const h: Harness = harness({ [LIST]: { body: [OFF_AIR] }, [PATCH]: { status: 422, body: refusal } });

        expect(await run(h.context, ['apps', 'update', 'vendas', '--icon', iconFile()])).toBe(1);
        expect(h.err()).toContain('O ícone precisa ter pelo menos 128 px de lado.');
    });

    it('says plainly that the API does not take the icon yet when it refuses the field it does not know', async () => {
        const unknown: unknown = {
            type: 'validation_failed',
            title: 'BadRequestException',
            status: 400,
            detail: 'Dados inválidos.',
            meta: {
                statusCode: 400,
                message: 'Validation failed',
                errors: [{ code: 'unrecognized_keys', keys: ['iconPng'], path: [], message: "Unrecognized key(s) in object: 'iconPng'" }]
            }
        };
        const h: Harness = harness({ [LIST]: { body: [OFF_AIR] }, [PATCH]: { status: 400, body: unknown } });

        expect(await run(h.context, ['apps', 'update', 'vendas', '--icon', iconFile()])).toBe(1);
        expect(h.err()).toContain('A API do Nexo ainda não aceita o ícone pela CLI. Nada foi mudado.');

        const other: Harness = harness({ [LIST]: { body: [OFF_AIR] }, [PATCH]: { status: 400, body: unknown } });
        expect(await run(other.context, ['apps', 'update', 'vendas', '--name', 'Vendas'])).toBe(1);
        expect(other.err()).not.toContain('ícone');
    });

    it('creates the app and then puts the icon on it, off the air, in one command', async () => {
        const created: unknown = { ...DETAIL, headSeq: 1, publishedSeq: null, versionSeq: 1, previewLink: `${LINK}/edit?previa=1` };
        const h: Harness = harness({
            'POST /v1/connect/apps': { status: 201, body: created },
            [PATCH]: { body: { ...OFF_AIR, iconUrl: 'https://cdn/icon-1.png' } }
        });

        expect(
            await run(h.context, [
                'apps',
                'create',
                'vendas',
                '--name',
                'Painel de vendas',
                '--file',
                htmlFile('<p>1</p>'),
                '--icon',
                iconFile()
            ])
        ).toBe(0);

        expect(routesOf(h.calls)).toEqual(['POST /v1/connect/apps', PATCH]);
        expect(h.calls[0]?.body).not.toHaveProperty('iconPng');
        expect(h.calls[1]?.body).toEqual({ iconPng: PNG_BYTES.toString('base64') });
        expect(h.out()).toContain('Ícone posto.');
    });

    it('on create, refuses --icon "" and says the app exists without the icon when the icon is refused', async () => {
        const nothing: Harness = harness({});
        expect(await run(nothing.context, ['apps', 'create', 'vendas', '--name', 'Painel de vendas', '--icon', ''])).toBe(2);
        expect(nothing.calls).toEqual([]);

        const created: unknown = { ...DETAIL, headSeq: 0, publishedSeq: null, versionSeq: null, html: null };
        const refusal: unknown = {
            type: 'connect.app_invalid_icon',
            title: 'Não foi possível concluir',
            status: 422,
            detail: 'Não é um PNG.'
        };
        const h: Harness = harness({ 'POST /v1/connect/apps': { status: 201, body: created }, [PATCH]: { status: 422, body: refusal } });

        expect(await run(h.context, ['apps', 'create', 'vendas', '--name', 'Painel de vendas', '--icon', iconFile()])).toBe(1);
        expect(h.err()).toContain('criado em');
        expect(h.err()).toContain('nexo apps update vendas --icon <arquivo.png>');
        expect(h.err()).toContain('Não é um PNG.');
    });
});

describe('nexo apps backend push and get --out-dir', () => {
    it('pushes backend manifest + code (alone or alongside HTML) and validates mismatched options', async () => {
        const dir: string = temporaryDirectory('nexo-apps-backend-');
        const manifestPath: string = join(dir, 'manifest.json');
        const codePath: string = join(dir, 'backend.ts');
        const htmlPath: string = join(dir, 'app.html');
        writeFileSync(manifestPath, JSON.stringify({ operations: [{ key: 'listar', kind: 'query' }] }));
        writeFileSync(codePath, 'export default {};\n');
        writeFileSync(htmlPath, '<main>ok</main>');

        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [VERSIONS]: { status: 201, body: { ...DETAIL, versionSeq: 4, headSeq: 4 } }
        });

        expect(
            await run(h.context, ['apps', 'push', 'vendas', htmlPath, '--manifest', manifestPath, '--code', codePath, '--base-seq', '3'])
        ).toBe(0);
        expect(h.calls[1]).toEqual({
            method: 'POST',
            path: `/v1/connect/apps/${APP_ID}/versions`,
            body: {
                baseSeq: 3,
                html: '<main>ok</main>',
                backend: { manifest: { operations: [{ key: 'listar', kind: 'query' }] }, code: 'export default {};\n' }
            }
        });

        expect(await run(h.context, ['apps', 'push', 'vendas', '--manifest', manifestPath, '--code', codePath, '--base-seq', '3'])).toBe(0);
        expect(h.calls[3]?.body).toEqual({
            baseSeq: 3,
            backend: { manifest: { operations: [{ key: 'listar', kind: 'query' }] }, code: 'export default {};\n' }
        });

        expect(await run(h.context, ['apps', 'push', 'vendas', '--manifest', manifestPath])).toBe(2);
        expect(h.err()).toContain('--manifest e --code juntos');

        expect(await run(h.context, ['apps', 'push', 'vendas', '--restore-seq', '1', '--manifest', manifestPath, '--code', codePath])).toBe(
            2
        );
    });

    it.each([true, false])('preserves backend paths on conflict (with HTML: %s)', async (withHtml: boolean) => {
        const dir: string = temporaryDirectory('nexo-apps-conflict-');
        const manifest: string = join(dir, 'custom.json');
        const code: string = join(dir, 'custom.ts');
        writeFileSync(manifest, '{}');
        writeFileSync(code, 'export default {};');
        const html: string[] = withHtml ? [htmlFile('<main>local</main>')] : [];
        const files: string[] = [...html, '--manifest', manifest, '--code', code];
        const h: Harness = harness({
            [LIST]: { body: [SUMMARY] },
            [VERSIONS]: { status: 409, body: { status: 409, title: 'Conflito', meta: { headSeq: 5 } } }
        });

        expect(await run(h.context, ['apps', 'push', 'vendas', ...files, '--base-seq', '3'])).toBe(1);
        expect(h.err()).toContain('nada foi gravado');
        expect(h.err()).not.toContain('restaurado');
        expect(h.err()).toContain('nexo apps get vendas --out-dir <outra-pasta>');
        expect(h.err()).toContain(`nexo apps push vendas ${files.join(' ')} --base-seq 5`);
    });

    it('reports a friendly error when the output directory is an existing file', async () => {
        const file: string = htmlFile('<main>local</main>');
        const h: Harness = harness({ [GET]: { body: DETAIL } });

        expect(await run(h.context, ['apps', 'get', APP_ID, '--out-dir', file])).toBe(1);
        expect(h.err()).toContain(`Não consegui criar a pasta ${file}.`);
        expect(readFileSync(file, 'utf8')).toBe('<main>local</main>');
    });

    it('downloads HTML, manifest.json and backend.ts into --out-dir and rejects combining --out with --out-dir', async () => {
        const outDir: string = join(temporaryDirectory('nexo-apps-dir-'), 'exported');
        const withBackend: Record<string, unknown> = {
            ...DETAIL,
            backend: { manifest: { sources: ['erp'] }, code: 'export default {};\n' }
        };
        const h: Harness = harness({ [LIST]: { body: [SUMMARY] }, [GET]: { body: withBackend } });

        expect(await run(h.context, ['apps', 'get', 'vendas', '--out-dir', outDir])).toBe(0);
        expect(readFileSync(join(outDir, 'app.html'), 'utf8')).toBe('<html><body>v3</body></html>');
        expect(JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'))).toEqual({ sources: ['erp'] });
        expect(readFileSync(join(outDir, 'backend.ts'), 'utf8')).toBe('export default {};\n');
        expect(h.err()).toContain('--manifest');
        expect(h.err()).toContain('--code');
        expect(h.err()).not.toContain('--out app.html');

        expect(await run(h.context, ['apps', 'get', 'vendas', '--out', 'a.html', '--out-dir', outDir])).toBe(2);
    });
});
