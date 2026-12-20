import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { cliReference } from '../scripts/command-tree.js';
import type { CommandEntry } from '../scripts/command-tree.js';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { run } from '../src/run.js';

const API: string = 'https://mcp-nexo.winningsales.com.br';
const KEY: string = `nexo_pat_${'b'.repeat(38)}`;
const LOGIN: string = 'login-da-pessoa';
const CONNECTOR: string = '019fd0a4-6b1e-7c2a-9d3f-5a8e2b7c4d10';
const AGENT: string = '019fd0a4-7777-7c2a-9d3f-5a8e2b7c4d10';
const APP: string = '019fd0a4-8888-7c2a-9d3f-5a8e2b7c4d10';
const REQUEST: string = '019fd0a4-9999-7c2a-9d3f-5a8e2b7c4d10';
const BASE: string = `/v1/connect/connectors/${CONNECTOR}`;
const ASK: string = '/v1/connect/confirmations';
const LINK: string = `https://app.nexo.winningsales.com.br/automations/connections/${CONNECTOR}?foco=pedido:${REQUEST}`;
const NAME: string = 'Clientes do ERP';

interface Call {
    readonly method: string;
    readonly path: string;
    readonly body: unknown;
}

type Route = (call: Call) => unknown;

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly posts: () => Call[];
    readonly out: () => string;
    readonly err: () => string;
    readonly root: string;
}

function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function problem(status: number, type: string, detail: string): Response {
    return json(status, { type, title: 'Não foi possível concluir', status, detail });
}

function requestOf(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: REQUEST,
        status: 'pending',
        change: 'publicar',
        connectorId: CONNECTOR,
        agentId: null,
        subjectName: NAME,
        title: 'Publicar a versão 3 de Clientes do ERP',
        changes: ['Os gatilhos passam a rodar a versão 3.'],
        surface: 'cli',
        link: LINK,
        requestedAt: '2026-12-12T13:00:00.000Z',
        expiresAt: '2026-12-12T13:10:00.000Z',
        decidedAt: null,
        failure: null,
        result: null,
        ...extra
    };
}

/** A API com a rota de pedidos: a sondagem (um id que não existe) responde que aquele pedido não existe. */
function asking(result: unknown = null, extra: Record<string, unknown> = {}): Record<string, Route> {
    return {
        [`POST ${ASK}`]: () => json(201, requestOf(extra)),
        [`GET ${ASK}/${REQUEST}`]: () => requestOf(extra),
        [`POST ${ASK}/${REQUEST}/confirm`]: () => requestOf({ ...extra, status: 'done', result }),
        [`POST ${ASK}/${REQUEST}/refuse`]: () => requestOf({ ...extra, status: 'refused' })
    };
}

function typing(text: string): CliContext['stdin'] {
    const stream: PassThrough & { isTTY?: boolean } = new PassThrough();
    stream.isTTY = true;
    stream.end(text);
    return stream;
}

function harness(
    routes: Readonly<Record<string, Route>>,
    options: { readonly typed?: string; readonly token?: string; readonly unread?: boolean } = {}
): Harness {
    const calls: Call[] = [];
    const stdout: PassThrough = new PassThrough();
    const stderr: PassThrough & { isTTY?: boolean } = new PassThrough();
    stderr.isTTY = options.typed !== undefined && options.unread !== true;
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    const fetchFn: FetchFunction = (url: string, init: RequestInit) => {
        const call: Call = {
            method: init.method ?? 'GET',
            path: url.replace(API, ''),
            body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : null
        };
        calls.push(call);
        const route: Route | undefined = routes[`${call.method} ${call.path}`];
        if (route === undefined) {
            return Promise.resolve(
                /^\/v1\/(connect|erp)\/confirmations\//.test(call.path)
                    ? problem(404, 'connect.change_request_not_found', 'Pedido não encontrado.')
                    : problem(404, 'internal_error', `Cannot ${call.method} ${call.path}`)
            );
        }
        const answer: unknown = route(call);
        return Promise.resolve(answer instanceof Response ? answer : json(200, answer));
    };
    const context: CliContext = {
        store: new CredentialsStore(mkdtempSync(join(tmpdir(), 'nexo-confirm-config-'))),
        env: { NEXO_TOKEN: options.token ?? LOGIN },
        stdin: options.typed === undefined ? Readable.from(['']) : typing(options.typed),
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return {
        context,
        calls,
        posts: () => calls.filter((call: Call) => call.method !== 'GET'),
        out: () => out,
        err: () => err,
        root: mkdtempSync(join(tmpdir(), 'nexo-confirm-'))
    };
}

function connect(...args: string[]): string[] {
    return ['connect', '--connector', CONNECTOR, ...args];
}

const AGENT_VIEW: unknown = {
    id: AGENT,
    name: 'Matriz',
    status: 'active',
    pairedAt: '2026-11-27T10:00:00.000Z',
    connectors: [],
    reach: []
};

const APP_VIEW: unknown = {
    id: APP,
    slug: 'vendas',
    name: 'Painel de vendas',
    description: null,
    headSeq: 3,
    publishedSeq: 2,
    allowedProfileIds: [],
    allowedTeamIds: [],
    allowedUserIds: [],
    iconUrl: null,
    link: '/apps/vendas',
    updatedAt: '2026-12-12T13:00:00.000Z',
    html: null,
    versionSeq: 3
};

const ICON: Buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ICON_FILE: string = join(mkdtempSync(join(tmpdir(), 'nexo-confirm-icon-')), 'logo.png');
writeFileSync(ICON_FILE, ICON);

describe('nexo connect: a person confirms each change (CU12)', () => {
    const asks: readonly (readonly [string[], Record<string, unknown>])[] = [
        [connect('publish'), { change: 'publicar', connectorId: CONNECTOR }],
        [connect('enable'), { change: 'ligar', connectorId: CONNECTOR }],
        [connect('pause'), { change: 'pausar', connectorId: CONNECTOR }],
        [connect('delete'), { change: 'apagar', connectorId: CONNECTOR }],
        [connect('run-now'), { change: 'rodar_agora', connectorId: CONNECTOR }],
        [connect('initial-load'), { change: 'carga_inicial', connectorId: CONNECTOR }],
        [connect('undo', 'run-7'), { change: 'desfazer', connectorId: CONNECTOR, runId: 'run-7' }],
        [
            connect('quarantine', 'fix', 'q-1', '--set', 'cnpj=12345678000190', '--set', 'properties.porte=grande'),
            {
                change: 'corrigir_quarentena',
                connectorId: CONNECTOR,
                itemId: 'q-1',
                correction: { values: { cnpj: '12345678000190' }, properties: { porte: 'grande' } }
            }
        ],
        [connect('quarantine', 'discard', 'q-1'), { change: 'descartar_quarentena', connectorId: CONNECTOR, itemId: 'q-1' }],
        [connect('quarantine', 'reprocess'), { change: 'reprocessar', connectorId: CONNECTOR }],
        [connect('writes', 'confirm', 'hw-1'), { change: 'confirmar_escrita_externa', connectorId: CONNECTOR, heldWriteId: 'hw-1' }],
        [
            connect('write-hosts', 'confirm', 'api.erp.example.com.br'),
            { change: 'confirmar_escrita_no_host', connectorId: CONNECTOR, host: 'api.erp.example.com.br' }
        ],
        [
            connect('write-hosts', 'revoke', 'api.erp.example.com.br'),
            { change: 'revogar_escrita_no_host', connectorId: CONNECTOR, host: 'api.erp.example.com.br' }
        ],
        [connect('webhook', 'rotate'), { change: 'renovar_webhook', connectorId: CONNECTOR }],
        [connect('email', 'renew'), { change: 'renovar_email', connectorId: CONNECTOR }],
        [connect('oauth', 'client', 'remove'), { change: 'remover_cliente_oauth', connectorId: CONNECTOR }],
        [['connect', 'agents', 'revoke', AGENT], { change: 'revogar_agente', agentId: AGENT }],
        [
            connect('rehearse', '--operation', 'pedidos', '--discard-example'),
            { change: 'descartar_exemplo', connectorId: CONNECTOR, operation: 'pedidos' }
        ],
        [
            ['erp', 'note', `${CONNECTOR}:pedidos`, '--field', 'sku', 'Em maiúsculas.'],
            { change: 'anotar_operacao', connectorId: CONNECTOR, operation: 'pedidos', field: 'sku', text: 'Em maiúsculas.' }
        ],
        [
            ['erp', 'note', `${CONNECTOR}:pedidos`, '--remove'],
            { change: 'apagar_nota_da_operacao', connectorId: CONNECTOR, operation: 'pedidos' }
        ],
        [
            connect('rename', 'Clientes da matriz', '--description', 'Da matriz'),
            { change: 'renomear', connectorId: CONNECTOR, name: 'Clientes da matriz', description: 'Da matriz' }
        ],
        [['apps', 'publish', APP, '--seq', '3'], { change: 'publicar_app', appId: APP, seq: 3 }],
        [['apps', 'unpublish', APP], { change: 'tirar_app_do_ar', appId: APP }],
        [['apps', 'delete', APP], { change: 'apagar_app', appId: APP }],
        [['apps', 'update', APP, '--slug', 'vendas-novo'], { change: 'mudar_app', appId: APP, app: { slug: 'vendas-novo' } }],
        [['apps', 'update', APP, '--icon', ICON_FILE], { change: 'mudar_app', appId: APP, app: { iconPng: ICON.toString('base64') } }]
    ];
    const reads: Record<string, Route> = {
        [`GET /v1/connect/agents/${AGENT}`]: () => AGENT_VIEW,
        [`GET ${BASE}/operations/pedidos/notes`]: () => ({ notes: [{ field: null, text: 'Só os faturados.' }] }),
        [`GET ${BASE}`]: () => ({ connector: { id: CONNECTOR, name: NAME } }),
        [`GET /v1/connect/apps/${APP}`]: () => APP_VIEW
    };

    it.each(asks)('%j without a terminal only asks and shows the decision commands', async (args, body) => {
        const h: Harness = harness({ ...asking(), ...reads });

        expect(await run(h.context, args)).toBe(0);

        expect(h.posts()).toEqual([{ method: 'POST', path: ASK, body }]);
        expect(h.out()).toContain('Os gatilhos passam a rodar a versão 3.');
        expect(h.out()).toContain('depois desta prévia');
        expect(h.out()).toContain(`nexo connect confirmar ${REQUEST}`);
        expect(h.out()).toContain(`nexo connect recusar ${REQUEST}`);
        expect(h.out()).toContain(LINK);
    });

    it.each(asks)('%j refuses --yes before asking for anything', async (args) => {
        const h: Harness = harness({ ...asking(), ...reads }, { typed: `${NAME}\n` });

        expect(await run(h.context, [...args, '--yes'])).toBe(2);

        expect(h.posts()).toEqual([]);
    });

    it('refuses --confirm too, with a token or without one', async () => {
        const token: Harness = harness(asking());
        expect(await run(token.context, connect('publish', '--confirm', 'v1.tok'))).toBe(2);
        expect(token.err()).toContain('espera o sim de uma pessoa');
        expect(token.posts()).toEqual([]);

        const local: Harness = harness(asking());
        expect(await run(local.context, connect('run-now', '--confirm'))).toBe(2);
        expect(local.posts()).toEqual([]);
    });

    it('with the app on the air, an API before the icon refuses the field and the CLI says so, with nothing asked', async () => {
        const h: Harness = harness({
            [`GET /v1/connect/apps/${APP}`]: () => APP_VIEW,
            [`GET ${ASK}/${REQUEST}`]: () => requestOf(),
            [`POST ${ASK}`]: () =>
                json(400, {
                    type: 'validation_failed',
                    title: 'BadRequestException',
                    status: 400,
                    detail: 'Dados inválidos.',
                    meta: { errors: [{ code: 'unrecognized_keys', keys: ['iconPng'], path: ['app'], message: 'Unrecognized key(s)' }] }
                })
        });

        expect(await run(h.context, ['apps', 'update', APP, '--icon', ICON_FILE])).toBe(1);

        expect(h.err()).toContain('A API do Nexo ainda não aceita o ícone pela CLI. Nada foi mudado.');
    });

    it('in a terminal, the name typed confirms and the change is reported', async () => {
        const h: Harness = harness(asking({ id: CONNECTOR }), { typed: `${NAME}\n` });

        expect(await run(h.context, connect('publish'))).toBe(0);

        expect(h.posts()).toEqual([
            { method: 'POST', path: ASK, body: { change: 'publicar', connectorId: CONNECTOR } },
            { method: 'POST', path: `${ASK}/${REQUEST}/confirm`, body: { name: NAME } }
        ]);
        expect(h.out()).toContain('Publicar a versão 3');
        expect(h.out()).toContain('Feito.');
    });

    it('with both outputs redirected, does not wait for a name nobody can read and shows the next step', async () => {
        const h: Harness = harness(asking({ id: CONNECTOR }), { typed: `${NAME}\n`, unread: true });

        expect(await run(h.context, connect('publish'))).toBe(0);

        expect(h.posts().map((call: Call) => call.path)).toEqual([ASK]);
        expect(h.out()).toContain(`nexo connect confirmar ${REQUEST}`);
    });

    it('in a terminal with the output redirected, the request is shown where the person reads before the name is asked', async () => {
        const h: Harness = harness(asking({ id: CONNECTOR }), { typed: `${NAME}\n` });

        expect(await run(h.context, connect('publish'))).toBe(0);

        expect(h.err()).toContain('Publicar a versão 3');
        expect(h.err().indexOf('Publicar a versão 3')).toBeLessThan(h.err().indexOf('Para confirmar'));
    });

    it.each(['s\n', 'sim\n', 'clientes do erp\n', 'Outro conector\n'])('in a terminal, %j does not confirm', async (typed) => {
        const h: Harness = harness(asking(), { typed });

        expect(await run(h.context, connect('publish'))).toBe(0);

        expect(h.posts().map((call: Call) => call.path)).toEqual([ASK]);
        expect(h.err()).toContain('O nome não confere, e nada foi confirmado');
        expect(h.err()).toContain(LINK);
    });

    it('in a terminal, an empty Enter refuses the request', async () => {
        const h: Harness = harness(asking(), { typed: '\n' });

        expect(await run(h.context, connect('delete'))).toBe(0);

        expect(h.posts().at(-1)).toMatchObject({ path: `${ASK}/${REQUEST}/refuse` });
        expect(h.err()).toContain('Recusado. Este pedido não fez nada.');
    });

    it('a personal key can confirm by name in a terminal', async () => {
        const h: Harness = harness(asking(), { typed: `${NAME}\n`, token: KEY });
        expect(await run(h.context, connect('publish'))).toBe(0);
        expect(h.posts().at(-1)).toEqual({ method: 'POST', path: `${ASK}/${REQUEST}/confirm`, body: { name: NAME } });
    });

    it('--json first returns the preview and exact commands, then the same request with the result', async () => {
        const h: Harness = harness(asking(), { typed: `${NAME}\n`, token: KEY });
        expect(await run(h.context, connect('publish', '--profile', 'matriz', '--json'))).toBe(0);
        const preview: { confirmCommand: string } = JSON.parse(h.out()) as { confirmCommand: string };
        expect(preview).toEqual({
            ...requestOf(),
            nextStep: 'Mostre o título e todas as mudanças à pessoa. Só confirme com o sim dela depois desta prévia.',
            confirmCommand: `nexo connect confirmar ${REQUEST} --profile=matriz --json`,
            refuseCommand: `nexo connect recusar ${REQUEST} --profile=matriz --json`
        });
        expect(h.posts().map((call: Call) => call.path)).toEqual([ASK]);

        const second: Harness = harness(asking({ seq: 3 }), { token: KEY });
        expect(await run(second.context, preview.confirmCommand.split(' ').slice(1))).toBe(0);
        expect(second.calls).toEqual([
            { method: 'GET', path: `${ASK}/${REQUEST}`, body: null },
            { method: 'POST', path: `${ASK}/${REQUEST}/confirm`, body: { name: NAME } }
        ]);
        expect(JSON.parse(second.out())).toEqual(requestOf({ status: 'done', result: { seq: 3 } }));
    });

    it('preserves an explicit default profile over NEXO_PROFILE', async () => {
        const h: Harness = harness(asking());
        const context: CliContext = { ...h.context, env: { ...h.context.env, NEXO_PROFILE: 'outro' } };
        expect(await run(context, connect('publish', '-p', 'default'))).toBe(0);
        expect(h.out()).toContain(`nexo connect confirmar ${REQUEST} --profile=default`);
    });

    it('refuses a pending request without a terminal or another preview', async () => {
        const h: Harness = harness(asking(), { token: KEY });
        expect(await run(h.context, ['connect', 'recusar', REQUEST])).toBe(0);
        expect(h.posts()).toEqual([{ method: 'POST', path: `${ASK}/${REQUEST}/refuse`, body: null }]);
        expect(h.err()).toContain('Recusado');
    });

    it.each(['expired', 'done', 'refused', 'running', 'failed'])('never posts a decision for a %s request', async (status) => {
        const h: Harness = harness(asking(null, { status }));
        expect(await run(h.context, ['connect', 'confirmar', REQUEST, '--json'])).toBe(1);
        expect(h.posts()).toEqual([]);
        expect(JSON.parse(h.out())).toMatchObject({ status });
    });

    it('stops on a mismatched request id or failed decision', async () => {
        const other: Harness = harness(asking(null, { id: AGENT }));
        expect(await run(other.context, ['connect', 'confirmar', REQUEST])).toBe(1);
        expect(other.posts()).toEqual([]);
        const failed: Harness = harness({
            ...asking(),
            [`POST ${ASK}/${REQUEST}/confirm`]: () =>
                requestOf({ status: 'failed', failure: { code: 'connect.confirmation_stale', message: 'Mudou.' } })
        });
        expect(await run(failed.context, ['connect', 'confirmar', REQUEST, '--json'])).toBe(1);
        expect(JSON.parse(failed.out())).toMatchObject({ status: 'failed' });
        expect(failed.err()).toContain('Mudou.');
    });

    it('confirmar in a terminal shows the request and asks for the name before confirming', async () => {
        const wrong: Harness = harness(asking(), { typed: 'Outro conector\n' });
        expect(await run(wrong.context, ['connect', 'confirmar', REQUEST])).toBe(0);
        expect(wrong.err()).toContain('Publicar a versão 3');
        expect(wrong.posts()).toEqual([]);

        const right: Harness = harness(asking(), { typed: `${NAME}\n` });
        expect(await run(right.context, ['connect', 'confirmar', REQUEST])).toBe(0);
        expect(right.posts().map((call: Call) => call.path)).toEqual([`${ASK}/${REQUEST}/confirm`]);
    });

    it('confirmar in a terminal with stderr redirected refuses instead of confirming unseen', async () => {
        const h: Harness = harness(asking(), { typed: `${NAME}\n`, unread: true });
        expect(await run(h.context, ['connect', 'confirmar', REQUEST])).toBe(2);
        expect(h.posts()).toEqual([]);
    });

    it('confirmar refuses --connector, since the request already names its connector', async () => {
        const h: Harness = harness(asking());
        expect(await run(h.context, ['connect', '--connector', CONNECTOR, 'confirmar', REQUEST])).toBe(2);
        expect(h.posts()).toEqual([]);
    });

    it.each([
        ['confirmar', 'sim'],
        ['confirmar', REQUEST, '22222222-2222-4222-8222-222222222222'],
        ['confirmar', REQUEST, 'publish'],
        ['hosts', 'approve', '--recusar', REQUEST]
    ])('does not mix a decision with other actions or accept an invalid id (%s)', async (...args) => {
        const h: Harness = harness(asking());
        expect(await run(h.context, ['connect', ...args])).toBe(2);
        expect(h.posts()).toEqual([]);
    });

    describe('hosts approve', () => {
        const host: string = 'api.erp.example.com.br';
        const routes: Record<string, Route> = {
            ...asking(null, { change: 'aprovar_hosts', title: 'Aprovar hosts', changes: [host] }),
            [`GET ${BASE}`]: () => ({ connector: { approvedHosts: ['api.a.com'] }, pendingHosts: [host, 'api.b.com'] })
        };

        it.each([KEY, LOGIN])('asks only for selected pending hosts and uses the connector name', async (token) => {
            const h: Harness = harness(routes, { token, typed: `${NAME}\n` });
            const context: CliContext = { ...h.context, openUrl: () => Promise.reject(new Error('unexpected browser')) };
            expect(await run(context, connect('hosts', 'approve', host, 'api.a.com'))).toBe(0);
            expect(h.posts()).toEqual([
                { method: 'POST', path: ASK, body: { change: 'aprovar_hosts', connectorId: CONNECTOR, hosts: [host] } },
                { method: 'POST', path: `${ASK}/${REQUEST}/confirm`, body: { name: NAME } }
            ]);
            expect(h.err()).toContain('segredos');
            expect(h.out()).toContain(`Aprovados: ${host}`);
        });

        it('asks for all pending hosts with --no-wait and skips the terminal prompt', async () => {
            const h: Harness = harness(routes, { typed: `${NAME}\n` });
            expect(await run(h.context, connect('hosts', 'approve', '--no-wait'))).toBe(0);
            expect(h.posts()).toEqual([
                { method: 'POST', path: ASK, body: { change: 'aprovar_hosts', connectorId: CONNECTOR, hosts: [host, 'api.b.com'] } }
            ]);
            expect(h.out()).toContain(`nexo connect confirmar ${REQUEST}`);
        });

        it('does not accept shortcuts', async () => {
            const h: Harness = harness(routes);
            expect(await run(h.context, connect('hosts', 'approve', '-y'))).toBe(2);
            expect(await run(h.context, connect('hosts', 'approve', '--confirm', REQUEST))).toBe(2);
            expect(h.posts()).toEqual([]);
        });
    });

    it('says why when the connector changed after the request, or when the change is refused', async () => {
        const stale: Harness = harness(
            {
                ...asking(),
                [`POST ${ASK}/${REQUEST}/confirm`]: () => problem(409, 'connect.confirmation_stale', 'O conector mudou depois do pedido.')
            },
            { typed: `${NAME}\n` }
        );
        expect(await run(stale.context, connect('publish'))).toBe(1);
        expect(stale.err()).toContain('O conector mudou depois do pedido.');
        expect(stale.err()).toContain('rode o comando de novo');

        const failed: Harness = harness(
            {
                ...asking(),
                [`POST ${ASK}/${REQUEST}/confirm`]: () =>
                    requestOf({ status: 'failed', failure: { code: 'connect.run_in_progress', message: 'Há uma execução em andamento.' } })
            },
            { typed: `${NAME}\n` }
        );
        expect(await run(failed.context, connect('publish'))).toBe(1);
        expect(failed.err()).toContain('Há uma execução em andamento.');

        const refused: Harness = harness({ [`POST ${ASK}`]: () => problem(409, 'connect.not_rehearsed', 'Falta um ensaio limpo.') });
        expect(await run(refused.context, connect('publish'))).toBe(1);
        expect(refused.err()).toContain('Falta um ensaio limpo.');
    });

    it('a name with terminal escapes is shown clean and still confirmed by what the person reads', async () => {
        const h: Harness = harness(asking(null, { title: 'Pausar \u001b]0;outro\u0007Pedidos' }), { typed: `${NAME}\n` });

        expect(await run(h.context, connect('pause'))).toBe(0);

        expect(h.out()).toContain('Pausar Pedidos');
        expect(h.out()).not.toContain('\u001b');
    });

    it('run-now waits for the run the yes opened', async () => {
        const opened: unknown = { connectorId: CONNECTOR, runId: 'run-7', status: 'running', link: `${LINK}/run-7` };
        const routes: Record<string, Route> = {
            ...asking(opened),
            [`GET ${BASE}/runs/run-7`]: () => ({
                id: 'run-7',
                status: 'succeeded',
                mode: 'live',
                failureReason: null,
                counters: { read: 3 },
                plannedNexoWrites: [],
                plannedWrites: [],
                steps: [],
                error: null
            })
        };
        const waits: Harness = harness(routes, { typed: `${NAME}\n` });
        expect(await run(waits.context, connect('run-now'))).toBe(0);
        expect(waits.calls.at(-1)?.path).toBe(`${BASE}/runs/run-7`);
        expect(waits.out()).toContain(`Tela: ${LINK}/run-7`);

        const leaves: Harness = harness(routes, { typed: `${NAME}\n` });
        expect(await run(leaves.context, connect('run-now', '--no-wait'))).toBe(0);
        expect(leaves.calls.at(-1)?.path).toBe(`${ASK}/${REQUEST}/confirm`);
        expect(leaves.out()).toContain('Execução run-7 começou');
    });

    it('webhook rotate shows the new address once confirmed', async () => {
        const url: string = `${API}/webhooks/connect/novo`;
        const h: Harness = harness(asking({ url, autenticacao: null, autenticacaoEmEdicao: null }), { typed: `${NAME}\n` });

        expect(await run(h.context, connect('webhook', 'rotate'))).toBe(0);

        expect(h.out()).toContain(`Novo endereço: ${url}`);
    });

    it('agents revoke asks for the name of the agent', async () => {
        const h: Harness = harness(
            {
                ...asking(null, { connectorId: null, agentId: AGENT, subjectName: 'Matriz' }),
                [`GET /v1/connect/agents/${AGENT}`]: () => AGENT_VIEW
            },
            { typed: 'Matriz\n' }
        );

        expect(await run(h.context, ['connect', 'agents', 'revoke', AGENT])).toBe(0);

        expect(h.err()).toContain('digite o nome do agente (Matriz)');
        expect(h.posts().at(-1)?.body).toEqual({ name: 'Matriz' });
        expect(h.out()).toContain('Agente Matriz revogado');
    });

    describe('restore', () => {
        const version: unknown = {
            seq: 1,
            origin: 'api',
            summary: 'primeira',
            createdAt: '2026-11-20T10:00:00.000Z',
            code: 'old',
            manifest: { version: 1 }
        };

        function folder(h: Harness): string {
            writeFileSync(join(h.root, 'connector.ts'), 'new');
            writeFileSync(join(h.root, 'manifest.json'), '{"version":1}');
            writeFileSync(
                join(h.root, 'nexo-connector.json'),
                JSON.stringify({ connectorId: CONNECTOR, name: NAME, systemId: null, baseSeq: 3 })
            );
            return h.root;
        }

        it('rewrites the folder only after the name is typed', async () => {
            const routes: Record<string, Route> = { ...asking({ seq: 4 }), [`GET ${BASE}/versions/1`]: () => version };
            const left: Harness = harness(routes);
            const untouched: string = folder(left);
            expect(await run(left.context, ['connect', 'restore', '1', untouched, '--force'])).toBe(0);
            expect(left.posts()).toEqual([
                { method: 'POST', path: ASK, body: { change: 'restaurar_versao', connectorId: CONNECTOR, seq: 1 } }
            ]);
            expect(readFileSync(join(untouched, 'connector.ts'), 'utf8')).toBe('new');
            expect(left.err()).toContain('Esta pasta não mudou');

            const confirmed: Harness = harness(routes, { typed: `${NAME}\n` });
            const rewritten: string = folder(confirmed);
            expect(await run(confirmed.context, ['connect', 'restore', '1', rewritten, '--force'])).toBe(0);
            expect(readFileSync(join(rewritten, 'connector.ts'), 'utf8')).toBe('old\n');
            expect(JSON.parse(readFileSync(join(rewritten, 'nexo-connector.json'), 'utf8'))).toMatchObject({ baseSeq: 4 });
            expect(confirmed.out()).toContain('voltou como a versão 4');
        });
    });

    it('nexo api does not confirm a request, however the path is written, and still reads it', async () => {
        for (const path of [
            `connect/confirmations/${REQUEST}/confirm`,
            `/v1/erp/confirmations/${REQUEST}/confirm`,
            `/v1/connect/confirmations/${REQUEST}/confirm/`,
            `/v1/connect//confirmations/${REQUEST}/%63onfirm`,
            `/v1/deals/../connect/confirmations/${REQUEST}/confirm?x=1`
        ]) {
            const h: Harness = harness(asking());
            expect(await run(h.context, ['api', path, '-X', 'POST', '-f', `name=${NAME}`])).toBe(2);
            expect(h.calls).toEqual([]);
        }

        const reading: Harness = harness({ [`GET ${ASK}/${REQUEST}`]: () => requestOf() });
        expect(await run(reading.context, ['api', `connect/confirmations/${REQUEST}`])).toBe(0);
        expect(JSON.parse(reading.out())).toMatchObject({ status: 'pending' });
    });

    it('against an API without the route, follows the preview and the token as before', async () => {
        const preview: unknown = {
            title: 'Publicar',
            changes: ['Passa a rodar'],
            confirmation: { token: 'v1.tok', expiresAt: '2026-12-12T13:10:00.000Z' }
        };
        const routes: Record<string, Route> = {
            [`POST ${BASE}/publish/preview`]: () => preview,
            [`POST ${BASE}/publish`]: () => ({ id: CONNECTOR })
        };
        const old = (h: Harness): CliContext => ({
            ...h.context,
            fetchFn: (url: string, init: RequestInit) =>
                url.includes(ASK)
                    ? Promise.resolve(problem(404, 'internal_error', 'Cannot GET /v1/connect/confirmations'))
                    : h.context.fetchFn(url, init)
        });

        const yes: Harness = harness(routes);
        expect(await run(old(yes), connect('publish', '--yes'))).toBe(0);
        expect(yes.posts().at(-1)).toEqual({ method: 'POST', path: `${BASE}/publish`, body: { confirmationToken: 'v1.tok' } });

        const piped: Harness = harness(routes);
        expect(await run(old(piped), connect('publish'))).toBe(0);
        expect(piped.err()).toContain('nexo connect publish --confirm v1.tok');
    });

    it('does not fall back to the old way when the probe fails for another reason', async () => {
        const h: Harness = harness({});
        const down: CliContext = { ...h.context, fetchFn: () => Promise.resolve(problem(503, 'internal_error', 'Fora do ar.')) };

        expect(await run(down, connect('publish', '--yes'))).toBe(2);
    });

    it.each([
        ['connect', 'publsh'],
        ['erp', 'acton']
    ])('still names an unknown command and suggests the right one (%s %s)', async (...args) => {
        const h: Harness = harness({});
        expect(await run(h.context, args)).not.toBe(0);
        expect(h.err()).toContain(`unknown command '${args[1]}'`);
        expect(h.err()).toMatch(/Did you mean/);
        expect(h.posts()).toEqual([]);
    });

    it('with only stderr redirected, does not wait for a name whose question nobody sees', async () => {
        const h: Harness = harness(asking({ id: CONNECTOR }), { typed: `${NAME}\n`, unread: true });
        Object.defineProperty(h.context.stdout, 'isTTY', { value: true });

        expect(await run(h.context, connect('publish'))).toBe(0);

        expect(h.posts().map((call: Call) => call.path)).toEqual([ASK]);
    });

    it.each([
        ['connect', 'help', 'publish'],
        ['erp', 'help', 'action']
    ])('keeps the help command of each group (%s %s %s)', async (...args) => {
        const h: Harness = harness({});
        expect(await run(h.context, args)).toBe(0);
        expect(h.posts()).toEqual([]);
    });

    it('no covered command lists --yes or --confirm in the reference', () => {
        const entries = (entry: CommandEntry): readonly CommandEntry[] => [entry, ...entry.commands.flatMap(entries)];
        const listed: readonly string[] = entries(cliReference().program)
            .filter((entry: CommandEntry) => /^nexo (connect|erp|apps)/.test(entry.path))
            .filter((entry: CommandEntry) => entry.options.some((option) => /--(yes|confirm)\b/.test(option.flags)))
            .map((entry: CommandEntry) => entry.path);

        expect(listed).toEqual(['nexo connect oauth client set', 'nexo connect sftp accept']);
    });
});

describe('nexo erp action: a person confirms each write to the ERP (CU12)', () => {
    const ERP_ASK: string = '/v1/erp/confirmations';
    const OPERATION: string = `${CONNECTOR}:incluir_pedido`;
    const asked: Record<string, unknown> = {
        change: 'gravar_no_erp',
        operationId: OPERATION,
        title: 'Gravar em Clientes do ERP: Incluir pedido',
        changes: ['Conector: Clientes do ERP.', 'Operação: Incluir pedido (incluir_pedido).', 'numero: 1042'],
        link: `https://app.nexo.winningsales.com.br/erp/requests/${REQUEST}`
    };
    const result: unknown = { id: OPERATION, saida: { pedido: '1042' }, repetida: false, situacao: 'succeeded' };
    const routes: Record<string, Route> = {
        [`GET ${ERP_ASK}/${REQUEST}`]: () => requestOf(asked),
        [`POST ${ERP_ASK}`]: () => json(201, requestOf(asked)),
        [`POST ${ERP_ASK}/${REQUEST}/confirm`]: () => requestOf({ ...asked, status: 'done', result })
    };
    const command: string[] = ['erp', 'action', OPERATION, '--args', '{"numero":"1042"}'];

    it('asks with the exact values and, without a terminal, leaves the write pending', async () => {
        const h: Harness = harness(routes);

        expect(await run(h.context, command)).toBe(0);

        expect(h.posts()).toEqual([{ method: 'POST', path: ERP_ASK, body: { id: OPERATION, args: { numero: '1042' } } }]);
        expect(h.out()).toContain('Operação: Incluir pedido (incluir_pedido).');
        expect(h.out()).toContain('numero: 1042');
        expect(h.out()).toContain(`/erp/requests/${REQUEST}`);
        expect(h.out()).toContain(`nexo erp confirmar ${REQUEST}`);
        const second: Harness = harness(routes, { token: KEY });
        expect(await run(second.context, ['erp', 'confirmar', REQUEST, '--json'])).toBe(0);
        expect(second.posts()).toEqual([{ method: 'POST', path: `${ERP_ASK}/${REQUEST}/confirm`, body: { name: NAME } }]);
        expect(JSON.parse(second.out())).toMatchObject({ status: 'done', result });
    });

    it('in a terminal, writes once after the name of the connector and shows what the ERP answered', async () => {
        const h: Harness = harness(routes, { typed: `${NAME}\n` });

        expect(await run(h.context, command)).toBe(0);

        expect(h.posts().at(-1)).toEqual({ method: 'POST', path: `${ERP_ASK}/${REQUEST}/confirm`, body: { name: NAME } });
        expect(h.out()).toContain('Situação: succeeded');
        expect(h.out()).toContain('1042');
    });

    it('refuses the token of the old way, and does not say that a failed write wrote nothing', async () => {
        const token: Harness = harness(routes);
        expect(await run(token.context, [...command, '--confirm', 'tok.1'])).toBe(2);
        expect(token.posts()).toEqual([]);

        const failed: Harness = harness(
            {
                ...routes,
                [`POST ${ERP_ASK}/${REQUEST}/confirm`]: () =>
                    requestOf({
                        ...asked,
                        status: 'failed',
                        failure: { code: 'connect.action_failed', message: 'O sistema não respondeu.' }
                    })
            },
            { typed: `${NAME}\n` }
        );
        expect(await run(failed.context, command)).toBe(1);
        expect(failed.err()).toContain('Confira no outro sistema se algo foi gravado');
    });
});

describe('nexo apps update: off the air nobody is asked (CU12)', () => {
    it('changes at once an app that is not published', async () => {
        const h: Harness = harness({
            ...asking(),
            [`GET /v1/connect/apps/${APP}`]: () => ({ ...(APP_VIEW as object), publishedSeq: null }),
            [`PATCH /v1/connect/apps/${APP}`]: () => ({ ...(APP_VIEW as object), publishedSeq: null, name: 'Outro' })
        });

        expect(await run(h.context, ['apps', 'update', APP, '--name', 'Outro'])).toBe(0);

        expect(h.posts()).toEqual([{ method: 'PATCH', path: `/v1/connect/apps/${APP}`, body: { name: 'Outro' } }]);
        expect(h.out()).toContain('Outro atualizado.');
    });

    it('asks for the name of the app in a terminal', async () => {
        const h: Harness = harness(
            {
                ...asking(APP_VIEW, { connectorId: null, appId: APP, subjectName: 'Painel de vendas' }),
                [`GET /v1/connect/apps/${APP}`]: () => APP_VIEW
            },
            { typed: 'Painel de vendas\n' }
        );

        expect(await run(h.context, ['apps', 'publish', APP])).toBe(0);

        expect(h.err()).toContain('digite o nome do app (Painel de vendas)');
        expect(h.out()).toContain('No ar: versão 2');
    });
});

describe('nexo apps delete: a person confirms, and only an app off the air goes', () => {
    const OFF_AIR: Record<string, unknown> = { ...(APP_VIEW as Record<string, unknown>), publishedSeq: null };
    const DELETION: Record<string, unknown> = {
        change: 'apagar_app',
        connectorId: null,
        appId: APP,
        subjectName: 'Painel de vendas',
        title: 'Apagar Painel de vendas',
        changes: [
            'Para sempre: o Nexo apaga o app, todas as versões e o ícone, e não há como desfazer.',
            'Depois, ninguém poderá exportar os dados do app pelo inventário.'
        ],
        link: `https://app.nexo.winningsales.com.br/apps/vendas?foco=pedido:${REQUEST}`
    };
    const listed: Record<string, Route> = { ['GET /v1/connect/apps']: () => [OFF_AIR] };

    it('by its address, asks for apagar_app and deletes once after the name of the app is typed', async () => {
        const h: Harness = harness({ ...asking({ appId: APP, deleted: true }, DELETION), ...listed }, { typed: 'Painel de vendas\n' });

        expect(await run(h.context, ['apps', 'delete', 'vendas'])).toBe(0);

        expect(h.posts()).toEqual([
            { method: 'POST', path: ASK, body: { change: 'apagar_app', appId: APP } },
            { method: 'POST', path: `${ASK}/${REQUEST}/confirm`, body: { name: 'Painel de vendas' } }
        ]);
        expect(h.err()).toContain('digite o nome do app (Painel de vendas)');
        expect(h.out()).toContain('Apagar Painel de vendas');
        expect(h.out()).toContain('não há como desfazer');
        expect(h.out()).toContain('Painel de vendas foi apagado, com as versões e o ícone.');
    });

    it('a name that does not match deletes nothing and leaves the confirm command', async () => {
        const h: Harness = harness({ ...asking(null, DELETION), ...listed }, { typed: 'vendas\n' });

        expect(await run(h.context, ['apps', 'delete', 'vendas'])).toBe(0);

        expect(h.posts().map((call: Call) => call.path)).toEqual([ASK]);
        expect(h.err()).toContain('O nome não confere, e nada foi confirmado');
        expect(h.err()).toContain(`nexo connect confirmar ${REQUEST}`);
    });

    it('--json returns the preview that says it is permanent, and confirmar deletes it', async () => {
        const h: Harness = harness({ ...asking(null, DELETION), ...listed }, { token: KEY });

        expect(await run(h.context, ['apps', 'delete', 'vendas', '--json'])).toBe(0);

        const preview: { title: string; changes: string[]; confirmCommand: string } = JSON.parse(h.out()) as {
            title: string;
            changes: string[];
            confirmCommand: string;
        };
        expect(preview.title).toBe('Apagar Painel de vendas');
        expect(preview.changes[0]).toContain('Para sempre');
        expect(preview.confirmCommand).toBe(`nexo connect confirmar ${REQUEST} --json`);
        expect(h.posts()).toEqual([{ method: 'POST', path: ASK, body: { change: 'apagar_app', appId: APP } }]);

        const second: Harness = harness(asking({ appId: APP, deleted: true }, DELETION), { token: KEY });
        expect(await run(second.context, preview.confirmCommand.split(' ').slice(1))).toBe(0);
        expect(second.posts()).toEqual([{ method: 'POST', path: `${ASK}/${REQUEST}/confirm`, body: { name: 'Painel de vendas' } }]);
        expect(JSON.parse(second.out())).toMatchObject({ status: 'done', result: { appId: APP, deleted: true } });
    });

    it('an app on the air is refused at the request, nothing is pending, and the CLI points to unpublish', async () => {
        const h: Harness = harness(
            {
                ['GET /v1/connect/apps']: () => [APP_VIEW],
                [`POST ${ASK}`]: () =>
                    problem(409, 'connect.app_on_air', 'Este app está no ar: tire-o do ar antes de apagar. Nada foi apagado.')
            },
            { typed: 'Painel de vendas\n' }
        );

        expect(await run(h.context, ['apps', 'delete', 'vendas'])).toBe(1);

        expect(h.posts()).toEqual([{ method: 'POST', path: ASK, body: { change: 'apagar_app', appId: APP } }]);
        expect(h.err()).toContain('tire-o do ar antes de apagar');
        expect(h.err()).toContain('nexo apps unpublish vendas');
    });

    it('the same refusal, seen from the id, names the id in the unpublish command', async () => {
        const h: Harness = harness({
            [`GET /v1/connect/apps/${APP}`]: () => APP_VIEW,
            [`POST ${ASK}`]: () => problem(409, 'connect.app_on_air', 'Este app está no ar.')
        });

        expect(await run(h.context, ['apps', 'delete', APP])).toBe(1);

        expect(h.err()).toContain(`nexo apps unpublish ${APP}`);
    });

    it('an app not found by slug or by id (unseen, or of another company, which the API answers 404) is asked nothing', async () => {
        const unseen: Harness = harness({ ...asking(null, DELETION), ...listed });
        expect(await run(unseen.context, ['apps', 'delete', 'outro-app'])).toBe(5);
        expect(unseen.err()).toContain('Não achei o app outro-app');
        expect(unseen.posts()).toEqual([]);

        const elsewhere: Harness = harness(asking(null, DELETION));
        expect(await run(elsewhere.context, ['apps', 'delete', APP])).toBe(5);
        expect(elsewhere.posts()).toEqual([]);
    });

    it('an app the person sees but does not edit is refused as not found at the request', async () => {
        const h: Harness = harness(
            { ...listed, [`POST ${ASK}`]: () => problem(404, 'connect.app_not_found', 'App não encontrado.') },
            { typed: 'Painel de vendas\n' }
        );

        expect(await run(h.context, ['apps', 'delete', 'vendas'])).toBe(5);

        expect(h.posts().map((call: Call) => call.path)).toEqual([ASK]);
        expect(h.err()).toContain('App não encontrado.');
    });
});
