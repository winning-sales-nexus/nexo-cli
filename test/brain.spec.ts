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
const ID: string = '0192b2f0-0000-7000-8000-0000000000b1';
const ID2: string = '0192b2f0-0000-7000-8000-0000000000b2';
const AREA: string = '0192b2f0-0000-7000-8000-0000000000a1';
const TEAM: string = '0192b2f0-0000-7000-8000-0000000000t1';
const ACCOUNT: string = '0192b2f0-0000-7000-8000-0000000000c1';
const REV: string = '0192b2f0-0000-7000-8000-0000000000r1';
const RUN: string = '0192b2f0-0000-7000-8000-0000000000e1';
const NOTICE: string = '0192b2f0-0000-7000-8000-0000000000n1';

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

function harness(routes: Readonly<Record<string, { status?: number; body: unknown }>>, stdin: string = ''): Harness {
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
            body: { title: 'Não encontrado', status: 404 }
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
        store: new CredentialsStore(temporaryDirectory('nexo-brain-')),
        env: { NEXO_TOKEN: `nexo_pat_${'d'.repeat(38)}` },
        stdin: Readable.from([stdin]),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err };
}

const CLAIM: Record<string, unknown> = {
    id: ID,
    subjectType: 'company',
    subjectId: null,
    kind: 'norm',
    level: 'company',
    scopeId: null,
    scopeName: null,
    taskScope: null,
    audience: 'internal',
    origin: 'human',
    externalPublishedVersion: null,
    externalPublished: false,
    title: 'Desconto anual',
    text: 'Desconto máximo de 10% no plano anual.',
    topics: ['preço', 'desconto'],
    rule: { subject: 'discount', condition: 'plano anual', limit: '10%', exception: null, approver: 'Diretoria' },
    status: 'active',
    pin: 'auto',
    supersededByClaimId: null,
    validUntil: null,
    version: 1,
    createdByUserId: '0192b2f0-0000-7000-8000-0000000000u1',
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z'
};

const INDEX: Record<string, unknown> = {
    company: { id: null, name: null, claimCount: 2, normCount: 1, factCount: 1, mannerCount: 0, externalCount: 1 },
    areas: [{ id: AREA, name: 'Vendas', claimCount: 1, normCount: 0, factCount: 1, mannerCount: 0, externalCount: 0 }],
    teams: [{ id: TEAM, name: 'Enterprise', claimCount: 0, normCount: 0, factCount: 0, mannerCount: 0, externalCount: 0 }],
    person: {
        id: '0192b2f0-0000-7000-8000-0000000000u1',
        name: null,
        claimCount: 1,
        normCount: 0,
        factCount: 0,
        mannerCount: 1,
        externalCount: 0
    },
    noticesCount: 1,
    claims: [
        {
            id: ID,
            title: 'Desconto anual',
            kind: 'norm',
            level: 'company',
            scopeId: null,
            scopeName: null,
            origin: 'human',
            audience: 'internal',
            externalPublished: false,
            status: 'active',
            version: 1,
            updatedAt: '2026-12-09T10:00:00.000Z'
        }
    ]
};

const DETAIL: Record<string, unknown> = {
    claim: CLAIM,
    sources: [
        {
            id: '0192b2f0-0000-7000-8000-0000000000s1',
            claimId: ID,
            claimVersion: 1,
            sourceKind: 'human',
            stance: 'supports',
            materialVersionId: null,
            pageIndex: null,
            pageLabel: null,
            webPageId: null,
            conversationChannel: null,
            conversationId: null,
            excerpt: 'Definido em reunião de diretoria.',
            answeredByUserId: null,
            occurredAt: '2026-12-09T09:00:00.000Z',
            createdAt: '2026-12-09T10:00:00.000Z'
        }
    ],
    revisions: [
        {
            id: REV,
            claimId: ID,
            version: 1,
            event: 'created',
            actorType: 'human',
            actorUserId: '0192b2f0-0000-7000-8000-0000000000u1',
            consolidationRunId: null,
            title: 'Desconto anual',
            text: 'Desconto máximo de 10% no plano anual.',
            audience: 'internal',
            status: 'active',
            rule: CLAIM.rule,
            reason: null,
            createdAt: '2026-12-09T10:00:00.000Z'
        },
        {
            id: '0192b2f0-0000-7000-8000-0000000000r2',
            claimId: ID,
            version: 2,
            event: 'edited',
            actorType: 'consolidation',
            actorUserId: null,
            consolidationRunId: RUN,
            title: 'Desconto anual',
            text: 'Desconto máximo de 10%.',
            audience: 'internal',
            status: 'active',
            rule: CLAIM.rule,
            reason: 'consolidation_merge',
            createdAt: '2026-12-10T03:00:00.000Z'
        }
    ]
};

describe('nexo brain reads', () => {
    it('shows the index with company, areas, teams, person, notices count and active claims, and prints raw JSON with --json', async () => {
        const h: Harness = harness({ 'GET /v1/brain/index': { body: INDEX } });

        expect(await run(h.context, ['brain', 'index'])).toBe(0);
        expect(h.out()).toContain('Empresa: 2 afirmações (1 normas, 1 fatos, 0 preferências, 1 para clientes)');
        expect(h.out()).toContain(`${AREA}  Vendas`);
        expect(h.out()).toContain(`${TEAM}  Enterprise`);
        expect(h.out()).toContain('Avisos de conflito: 1 (veja com `nexo brain notices`)');
        expect(h.out()).toContain(`${ID}  [norma, empresa, interno, v1]  Desconto anual`);

        const json: Harness = harness({ 'GET /v1/brain/index': { body: INDEX } });
        expect(await run(json.context, ['brain', 'index', '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual(INDEX);
    });

    it('lists and searches claims sending only the provided query parameters with no local filtering or default limit', async () => {
        const filteredPath: string =
            `/v1/brain/claims?q=orcamento+anual&kind=norm&level=area&scopeId=${AREA}` +
            `&origin=human&audience=external&status=disabled&subjectType=account&subjectId=${ACCOUNT}&limit=15`;
        const h: Harness = harness({
            'GET /v1/brain/claims': { body: { items: [CLAIM] } },
            [`GET ${filteredPath}`]: { body: { items: [] } }
        });

        expect(await run(h.context, ['brain', 'list'])).toBe(0);
        expect(h.out()).toContain(`${ID}  [norma, empresa, ativa, humano, interno, v1]  Desconto anual`);
        expect(h.out()).toContain('Desconto máximo de 10% no plano anual.');
        expect(h.out()).toContain('assunto: discount | condição: plano anual | limite: 10% | aprovador: Diretoria');

        expect(
            await run(h.context, [
                'brain',
                'list',
                'orcamento',
                'anual',
                '--kind',
                'norm',
                '--level',
                'area',
                '--scope',
                AREA,
                '--origin',
                'human',
                '--audience',
                'external',
                '--status',
                'disabled',
                '--subject-type',
                'account',
                '--subject-id',
                ACCOUNT,
                '--limit',
                '15'
            ])
        ).toBe(0);
        expect(h.out()).toContain('Nenhuma afirmação.');
        expect(h.calls.map((call: Call) => call.path)).toEqual(['/v1/brain/claims', filteredPath]);
    });

    it('shows one claim with its metadata, sources and revision history (including consolidationRunId) and supports --json', async () => {
        const h: Harness = harness({ [`GET /v1/brain/claims/${ID}`]: { body: DETAIL } });

        expect(await run(h.context, ['brain', 'show', ID])).toBe(0);
        expect(h.out()).toContain('Desconto máximo de 10% no plano anual.');
        expect(h.out()).toContain('tópicos: preço, desconto');
        expect(h.out()).toContain('Fontes (1):');
        expect(h.out()).toContain('Definido em reunião de diretoria.');
        expect(h.out()).toContain('Histórico (2):');
        expect(h.out()).toContain(`${REV}  v1  created`);
        expect(h.out()).toContain(`rodada:${RUN}`);

        const json: Harness = harness({ [`GET /v1/brain/claims/${ID}`]: { body: DETAIL } });
        expect(await run(json.context, ['brain', 'show', ID, '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual(DETAIL);
    });

    it('lists consolidation conflict notices and handles an empty list', async () => {
        const noticeBody: Record<string, unknown> = {
            items: [
                {
                    id: NOTICE,
                    claimId: ID,
                    claimVersion: 1,
                    summary: 'Conflita com o desconto de 15% citado no manual.',
                    occurredAt: '2026-12-10T04:00:00.000Z',
                    createdAt: '2026-12-10T04:00:00.000Z',
                    updatedAt: '2026-12-10T04:00:00.000Z',
                    claim: CLAIM
                }
            ]
        };
        const h: Harness = harness({ 'GET /v1/brain/notices': { body: noticeBody } });
        expect(await run(h.context, ['brain', 'notices'])).toBe(0);
        expect(h.out()).toContain(`${NOTICE}  afirmação ${ID} (v1)`);
        expect(h.out()).toContain('conflito: Conflita com o desconto de 15% citado no manual.');

        const empty: Harness = harness({ 'GET /v1/brain/notices': { body: { items: [] } } });
        expect(await run(empty.context, ['brain', 'notices'])).toBe(0);
        expect(empty.out()).toContain('Nenhum aviso de conflito.');

        const json: Harness = harness({ 'GET /v1/brain/notices': { body: noticeBody } });
        expect(await run(json.context, ['brain', 'notices', '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual(noticeBody);
    });
});

describe('nexo brain writes', () => {
    it('creates a claim with immediate effect, no acceptVerdict, always internal', async () => {
        const h: Harness = harness({ 'POST /v1/brain/claims': { status: 201, body: CLAIM } });

        expect(
            await run(h.context, [
                'brain',
                'create',
                '--kind',
                'norm',
                '--level',
                'company',
                '--title',
                'Desconto anual',
                '--text',
                'Desconto máximo de 10% no plano anual.',
                '--topic',
                'preço',
                '--topic',
                'desconto',
                '--rule-subject',
                'discount',
                '--rule-condition',
                'plano anual',
                '--rule-limit',
                '10%',
                '--rule-approver',
                'Diretoria',
                '--pin',
                'always'
            ])
        ).toBe(0);
        expect(h.calls[0]).toEqual({
            method: 'POST',
            path: '/v1/brain/claims',
            body: {
                kind: 'norm',
                level: 'company',
                title: 'Desconto anual',
                text: 'Desconto máximo de 10% no plano anual.',
                topics: ['preço', 'desconto'],
                rule: { subject: 'discount', condition: 'plano anual', limit: '10%', approver: 'Diretoria' },
                pin: 'always'
            }
        });
        expect(h.out()).toContain('Afirmação criada; já está em vigor.');
    });

    const CREATE_EXTERNAL: readonly string[] = ['brain', 'create', '--kind', 'fact', '--text', 'Garantia de 30 dias.', '--external'];

    it('creates internal and then publishes as its own step with --external, since the API refuses a claim born external', async () => {
        const published: Record<string, unknown> = { ...CLAIM, audience: 'external', externalPublished: true, version: 2 };
        const routes: Parameters<typeof harness>[0] = {
            'POST /v1/brain/claims': { status: 201, body: { ...CLAIM, version: 1 } },
            [`POST /v1/brain/claims/${ID}/external`]: { body: published }
        };
        const h: Harness = harness(routes);

        expect(await run(h.context, [...CREATE_EXTERNAL, '--level', 'company'])).toBe(0);
        expect(h.calls).toEqual([
            { method: 'POST', path: '/v1/brain/claims', body: { kind: 'fact', level: 'company', text: 'Garantia de 30 dias.' } },
            { method: 'POST', path: `/v1/brain/claims/${ID}/external`, body: { publish: true, expectedVersion: 1 } }
        ]);
        expect(h.out()).toContain('Afirmação criada e publicada para clientes; já está em vigor.');

        const json: Harness = harness(routes);
        expect(await run(json.context, [...CREATE_EXTERNAL, '--level', 'company', '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual(published);
    });

    it('keeps the API reason and the created claim when the publication is refused after the creation', async () => {
        const routes: Parameters<typeof harness>[0] = {
            'POST /v1/brain/claims': { status: 201, body: { ...CLAIM, version: 1 } },
            [`POST /v1/brain/claims/${ID}/external`]: {
                status: 403,
                body: { type: 'brain.claim_permission_denied', title: 'Sem permissão', status: 403, detail: 'Exige perfil Administrador.' }
            }
        };
        const h: Harness = harness(routes);

        expect(await run(h.context, [...CREATE_EXTERNAL, '--level', 'company'])).toBe(4);
        expect(h.out()).toContain(`Afirmação criada (${ID}), mas a publicação para clientes não foi confirmada.`);
        expect(h.err()).toContain('Exige perfil Administrador.');
        expect(h.err()).toContain('Não crie de novo.');

        const json: Harness = harness(routes);
        expect(await run(json.context, [...CREATE_EXTERNAL, '--level', 'company', '--json'])).toBe(4);
        expect(JSON.parse(json.out())).toMatchObject({ id: ID, audience: 'internal', version: 1 });
        expect(JSON.parse(json.err())).toMatchObject({ type: 'brain.claim_permission_denied', status: 403 });
    });

    it.each([
        ['the API answers 504', () => Promise.resolve(new Response('{}', { status: 504 }))],
        ['someone edited the claim in between', () => Promise.resolve(new Response('{"type":"brain.claim_changed"}', { status: 409 }))],
        ['the connection drops', () => Promise.reject(new TypeError('fetch failed'))],
        [
            'the answer is cut in the middle',
            () =>
                Promise.resolve(
                    new Response(
                        new ReadableStream({
                            start: (stream) => {
                                stream.error(new TypeError('terminated'));
                            }
                        }),
                        { status: 200 }
                    )
                )
        ]
    ] as const)(
        'never says the claim is still internal nor guesses its version when %s',
        async (_name: string, answer: () => Promise<Response>) => {
            const h: Harness = harness({ 'POST /v1/brain/claims': { status: 201, body: { ...CLAIM, version: 1 } } });
            const fetchFn: FetchFunction = (url: string, init: RequestInit) =>
                url.endsWith('/external') ? answer() : h.context.fetchFn(url, init);

            const code: number = await run({ ...h.context, fetchFn }, ['--profile', 'loja', ...CREATE_EXTERNAL, '--level', 'company']);

            expect(code).toBe(1);
            expect(h.out()).toContain('a publicação para clientes não foi confirmada');
            expect(h.out()).not.toMatch(/intern/);
            expect(h.err()).toContain(`nexo --profile "loja" brain show ${ID}`);
            expect(h.err()).toContain(`nexo --profile "loja" brain publish ${ID} --expected-version <versão atual>`);
            expect(h.err()).not.toContain('--expected-version 1');
        }
    );

    it('refuses --external outside the company layer before creating anything', async () => {
        const h: Harness = harness({});

        expect(await run(h.context, [...CREATE_EXTERNAL, '--level', 'area', '--scope', AREA])).toBe(2);
        expect(h.calls).toEqual([]);
    });

    it('reads claim text from --text-file and stdin (-) on create and edit', async () => {
        const file: string = join(temporaryDirectory('nexo-claim-'), 'afirmacao.txt');
        writeFileSync(file, 'Prazo padrão de implantação: 15 dias.');
        const created: Harness = harness({ 'POST /v1/brain/claims': { status: 201, body: CLAIM } });

        expect(
            await run(created.context, ['brain', 'create', '--kind', 'fact', '--level', 'area', '--scope', AREA, '--text-file', file])
        ).toBe(0);
        expect(created.calls[0]?.body).toEqual({
            kind: 'fact',
            level: 'area',
            scopeId: AREA,
            text: 'Prazo padrão de implantação: 15 dias.'
        });

        const edited: Harness = harness({ [`PATCH /v1/brain/claims/${ID}`]: { body: { ...CLAIM, version: 2 } } }, 'Texto pelo stdin');
        expect(await run(edited.context, ['brain', 'edit', ID, '--expected-version', '1', '--text-file', '-'])).toBe(0);
        expect(edited.calls[0]?.body).toEqual({ expectedVersion: 1, text: 'Texto pelo stdin' });
    });

    it('edits a claim with expectedVersion (CAS), clear flags and status toggle, and tells to re-enable before publishing when disabled', async () => {
        const disabled: Record<string, unknown> = {
            ...CLAIM,
            audience: 'external',
            externalPublished: false,
            externalPublishedVersion: 1,
            version: 2,
            status: 'disabled'
        };
        const h: Harness = harness({ [`PATCH /v1/brain/claims/${ID}`]: { body: disabled } });

        expect(
            await run(h.context, [
                'brain',
                'edit',
                ID,
                '--expected-version',
                '1',
                '--clear-title',
                '--clear-topics',
                '--clear-rule',
                '--clear-valid-until',
                '--status',
                'disabled'
            ])
        ).toBe(0);
        expect(h.calls).toEqual([
            {
                method: 'PATCH',
                path: `/v1/brain/claims/${ID}`,
                body: {
                    expectedVersion: 1,
                    title: null,
                    topics: [],
                    rule: null,
                    validUntil: null,
                    status: 'disabled'
                }
            }
        ]);
        expect(h.out()).toContain('Afirmação atualizada: versão 2.');
        expect(h.out()).toContain('desligada');
        expect(h.out()).toContain('--status active');
        expect(h.out()).toContain('nexo brain publish');

        const activeEdit: Harness = harness({
            [`PATCH /v1/brain/claims/${ID}`]: {
                body: {
                    ...CLAIM,
                    audience: 'external',
                    externalPublished: false,
                    externalPublishedVersion: 1,
                    version: 3,
                    status: 'active'
                }
            }
        });
        expect(await run(activeEdit.context, ['brain', 'edit', ID, '--expected-version', '2', '--text', 'Texto novo'])).toBe(0);
        expect(activeEdit.out()).toContain('Saiu do atendimento externo até nova publicação (`nexo brain publish`).');
        expect(activeEdit.out()).not.toContain('--status active');
    });

    it('merges partial --rule-* edits over current.rule from GET while keeping the caller expectedVersion', async () => {
        const h: Harness = harness({
            [`GET /v1/brain/claims/${ID}`]: { body: { ...DETAIL, claim: { ...CLAIM, version: 4 } } },
            [`PATCH /v1/brain/claims/${ID}`]: {
                body: { ...CLAIM, version: 5, rule: { ...(CLAIM.rule as Record<string, unknown>), limit: '12%' } }
            }
        });

        expect(await run(h.context, ['brain', 'edit', ID, '--expected-version', '1', '--rule-limit', '12%'])).toBe(0);
        expect(h.calls).toEqual([
            { method: 'GET', path: `/v1/brain/claims/${ID}`, body: undefined },
            {
                method: 'PATCH',
                path: `/v1/brain/claims/${ID}`,
                body: {
                    expectedVersion: 1,
                    rule: {
                        subject: 'discount',
                        condition: 'plano anual',
                        limit: '12%',
                        exception: null,
                        approver: 'Diretoria'
                    }
                }
            }
        ]);

        const fromNull: Harness = harness({
            [`GET /v1/brain/claims/${ID}`]: { body: { ...DETAIL, claim: { ...CLAIM, rule: null } } },
            [`PATCH /v1/brain/claims/${ID}`]: { body: { ...CLAIM, version: 2 } }
        });
        expect(await run(fromNull.context, ['brain', 'edit', ID, '--expected-version', '1', '--rule-subject', 'deadline'])).toBe(0);
        expect(fromNull.calls[1]?.body).toEqual({
            expectedVersion: 1,
            rule: { subject: 'deadline', condition: null, limit: null, exception: null, approver: null }
        });
    });

    it('publishes and unpublishes a claim with POST /v1/brain/claims/:id/external and expectedVersion', async () => {
        const published: Record<string, unknown> = {
            ...CLAIM,
            audience: 'external',
            externalPublished: true,
            externalPublishedVersion: 2,
            version: 2
        };
        const revoked: Record<string, unknown> = {
            ...CLAIM,
            audience: 'internal',
            externalPublished: false,
            externalPublishedVersion: null,
            version: 3
        };
        const h: Harness = harness({ [`POST /v1/brain/claims/${ID}/external`]: { body: published } });
        expect(await run(h.context, ['brain', 'publish', ID, '--expected-version', '1'])).toBe(0);
        expect(h.calls[0]).toEqual({
            method: 'POST',
            path: `/v1/brain/claims/${ID}/external`,
            body: { publish: true, expectedVersion: 1 }
        });
        expect(h.out()).toContain('Afirmação publicada para clientes: versão 2.');

        const unpub: Harness = harness({ [`POST /v1/brain/claims/${ID}/external`]: { body: revoked } });
        expect(await run(unpub.context, ['brain', 'unpublish', ID, '--expected-version', '2'])).toBe(0);
        expect(unpub.calls[0]).toEqual({
            method: 'POST',
            path: `/v1/brain/claims/${ID}/external`,
            body: { publish: false, expectedVersion: 2 }
        });
        expect(unpub.out()).toContain('Afirmação revogada para uso interno: versão 3.');
    });

    it('undoes by revisionId or consolidationRunId with expectedVersion and shows all restored claim ids', async () => {
        const revUndo: Harness = harness({
            [`POST /v1/brain/claims/${ID}/undo`]: { body: { claim: { ...CLAIM, version: 3 }, restoredClaimIds: [ID] } }
        });
        expect(await run(revUndo.context, ['brain', 'undo', ID, '--expected-version', '2', '--revision', REV])).toBe(0);
        expect(revUndo.calls[0]).toEqual({
            method: 'POST',
            path: `/v1/brain/claims/${ID}/undo`,
            body: { expectedVersion: 2, revisionId: REV }
        });
        expect(revUndo.out()).toContain('Desfeito: afirmação na versão 3.');
        expect(revUndo.out()).not.toContain('Também restauradas');

        const runUndo: Harness = harness({
            [`POST /v1/brain/claims/${ID}/undo`]: { body: { claim: { ...CLAIM, version: 4 }, restoredClaimIds: [ID, ID2] } }
        });
        expect(await run(runUndo.context, ['brain', 'undo', ID, '--expected-version', '3', '--consolidation-run', RUN])).toBe(0);
        expect(runUndo.calls[0]).toEqual({
            method: 'POST',
            path: `/v1/brain/claims/${ID}/undo`,
            body: { expectedVersion: 3, consolidationRunId: RUN }
        });
        expect(runUndo.out()).toContain(`Também restauradas: ${ID2}.`);

        const json: Harness = harness({
            [`POST /v1/brain/claims/${ID}/undo`]: { body: { claim: { ...CLAIM, version: 4 }, restoredClaimIds: [ID, ID2] } }
        });
        expect(await run(json.context, ['brain', 'undo', ID, '--expected-version', '3', '--consolidation-run', RUN, '--json'])).toBe(0);
        expect(JSON.parse(json.out())).toEqual({ claim: { ...CLAIM, version: 4 }, restoredClaimIds: [ID, ID2] });
    });

    it('propagates API CAS 409 and permission 403/422 errors cleanly', async () => {
        const conflict: Harness = harness({
            [`PATCH /v1/brain/claims/${ID}`]: {
                status: 409,
                body: {
                    type: 'brain.claim_changed',
                    title: 'Conflito',
                    status: 409,
                    detail: 'Isto mudou desde que você abriu: abra de novo para ver como está.'
                }
            }
        });
        expect(await run(conflict.context, ['brain', 'edit', ID, '--expected-version', '1', '--text', 'Novo'])).toBe(1);
        expect(conflict.err()).toContain('Isto mudou desde que você abriu');

        const forbidden: Harness = harness({
            [`POST /v1/brain/claims/${ID}/external`]: {
                status: 403,
                body: { type: 'brain.claim_permission_denied', title: 'Sem permissão', status: 403, detail: 'Exige perfil Administrador.' }
            }
        });
        expect(await run(forbidden.context, ['brain', 'publish', ID, '--expected-version', '1'])).toBe(4);
        expect(forbidden.err()).toContain('Exige perfil Administrador.');
    });

    it('rejects missing or conflicting CLI options with exit 2 and no API call', async () => {
        const cases: string[][] = [
            ['brain', 'list', '--limit', '0'],
            ['brain', 'list', '--limit', 'abc'],
            ['brain', 'create', '--kind', 'norm', '--level', 'company'],
            ['brain', 'create', '--kind', 'norm', '--level', 'company', '--text', 'a', '--text-file', '-'],
            ['brain', 'edit', ID, '--text', 'a'],
            ['brain', 'edit', ID, '--expected-version', '0', '--text', 'a'],
            ['brain', 'edit', ID, '--expected-version', '1'],
            ['brain', 'edit', ID, '--expected-version', '1', '--title', 'a', '--clear-title'],
            ['brain', 'edit', ID, '--expected-version', '1', '--topic', 'a', '--clear-topics'],
            ['brain', 'edit', ID, '--expected-version', '1', '--rule-limit', '10%', '--clear-rule'],
            ['brain', 'edit', ID, '--expected-version', '1', '--valid-until', '2026-12-31T00:00:00Z', '--clear-valid-until'],
            ['brain', 'publish', ID],
            ['brain', 'unpublish', ID, '--expected-version', 'dois'],
            ['brain', 'undo', ID, '--expected-version', '1'],
            ['brain', 'undo', ID, '--expected-version', '1', '--revision', REV, '--consolidation-run', RUN]
        ];
        for (const args of cases) {
            const h: Harness = harness({});
            expect(await run(h.context, args), args.join(' ')).toBe(2);
            expect(h.calls, args.join(' ')).toEqual([]);
        }
    });
});

describe('nexo brain legacy removal', () => {
    it('no longer exposes legacy brain skill commands, knowledge commands, acceptVerdict, held, tentative or blocking curator flags', async () => {
        const removed: string[][] = [
            ['brain', 'areas'],
            ['brain', 'remove', 'company', ID],
            ['brain', 'blind-test', ID],
            ['brain', 'choose', ID, 'a'],
            ['brain', 'moments'],
            ['brain', 'templates'],
            ['brain', 'from-template', 'tpl-1'],
            ['brain', 'create', '--kind', 'norm', '--level', 'company', '--text', 'x', '--confirm-replace'],
            ['brain', 'edit', ID, '--expected-version', '1', '--text', 'x', '--confirm-shrink'],
            ['knowledge', 'items', 'list'],
            ['knowledge', 'items', 'create', '--type', 'price', '--text', 'x'],
            ['base', 'items', 'list']
        ];
        for (const args of removed) {
            const h: Harness = harness({});
            expect(await run(h.context, args), args.join(' ')).not.toBe(0);
            expect(
                h.calls.filter((call: Call) => call.path !== '/v1/tools'),
                `${args.join(' ')}: um nome que a mão não tem só consulta o catálogo`
            ).toEqual([]);
        }

        const help: Harness = harness({});
        await run(help.context, ['brain', '--help']);
        await run(help.context, ['brain', 'create', '--help']);
        await run(help.context, ['brain', 'edit', '--help']);
        expect(help.out()).not.toContain('acceptVerdict');
        expect(help.out()).not.toContain('confirm-replace');
        expect(help.out()).not.toContain('confirm-shrink');
        expect(help.out()).not.toContain('tentative');
        expect(help.out()).not.toContain('em teste');
        expect(help.out()).not.toContain('held');
    });
});
