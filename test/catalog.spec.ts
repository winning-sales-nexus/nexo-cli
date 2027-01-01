import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { CredentialsStore } from '../src/config/credentials-store.js';
import type { CliContext } from '../src/context.js';
import type { FetchFunction } from '../src/http/nexo-client.js';
import { addGeneratedCommands } from '../src/program-catalog.js';
import { buildProgram } from '../src/program.js';
import { programWith, run } from '../src/run.js';
import { confirmationTokenOf } from '../src/tools/call-tool.js';
import type { ToolResult } from '../src/tools/call-tool.js';
import { cacheFileOf } from '../src/tools/catalog-cache.js';
import { emptyCatalog } from '../src/tools/catalog-state.js';
import type { CatalogState } from '../src/tools/catalog-state.js';
import { currentSession } from '../src/config/session.js';
import type { CatalogTool, ToolCommand, ToolManifest } from '../src/tools/catalog.types.js';
import { commandNames } from '../src/tools/command-names.js';
import { temporaryDirectory } from './support/temporary-directory.js';

/** Um manifesto real do `GET /v1/tools` (admin de uma empresa de teste, API local, 12/12/2026). */
const MANIFEST: ToolManifest = JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', 'tools-manifest.json'), 'utf8')
) as ToolManifest;

const API: string = 'https://mcp-nexo.winningsales.com.br';
const DEAL: string = 'ddcdccaa-6cc5-4844-b427-c557333ebf48';

interface Call {
    readonly method: string;
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: unknown;
}

interface Harness {
    readonly context: CliContext;
    readonly calls: Call[];
    readonly out: () => string;
    readonly err: () => string;
}

type Answer = (call: Call) => { status?: number; body: unknown; etag?: string };

function toolResult(value: unknown, isError: boolean = false): ToolResult {
    return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}

function catalogAnswer(manifest: ToolManifest, other: Answer): Answer {
    return (call: Call) => {
        if (call.method === 'GET' && call.url === `${API}/v1/tools`) {
            const current: boolean = call.headers['if-none-match'] === `"${manifest.version}"`;
            return current ? { status: 304, body: null } : { body: manifest, etag: `"${manifest.version}"` };
        }
        return other(call);
    };
}

const ENV: NodeJS.ProcessEnv = { NEXO_TOKEN: `nexo_pat_${'c'.repeat(38)}` };

interface HarnessTty {
    readonly answers?: readonly string[];
    readonly stdout?: boolean;
    readonly stderr?: boolean;
}

function harness(
    answer: Answer,
    directory: string = temporaryDirectory('nexo-catalog-'),
    env: NodeJS.ProcessEnv = ENV,
    tty: HarnessTty = {}
): Harness {
    const calls: Call[] = [];
    const stdout: PassThrough & { isTTY?: boolean } = new PassThrough();
    if (tty.stdout === true) {
        stdout.isTTY = true;
    }
    const stderr: PassThrough & { isTTY?: boolean } = new PassThrough();
    if (tty.stderr === true) {
        stderr.isTTY = true;
    }
    const answers: string[] = [...(tty.answers ?? [])];
    const stdin: PassThrough & { isTTY?: boolean } = new PassThrough();
    if (tty.answers !== undefined) {
        stdin.isTTY = true;
    }
    if (answers.length === 0) {
        stdin.end('');
    }
    let out: string = '';
    let err: string = '';
    stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    stderr.on('data', (chunk: Buffer) => {
        const text: string = chunk.toString();
        err += text;
        if (text.includes('(s/N) ') && answers.length > 0) {
            const next: string = answers.shift() ?? '';
            queueMicrotask(() => {
                stdin.write(`${next}\n`);
            });
        }
    });
    const fetchFn: FetchFunction = (url: string, init: RequestInit) => {
        const call: Call = {
            method: init.method ?? 'GET',
            url,
            headers: init.headers as Record<string, string>,
            body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined
        };
        calls.push(call);
        const reply: { status?: number; body: unknown; etag?: string } = answer(call);
        const status: number = reply.status ?? 200;
        const headers: Record<string, string> = {
            'content-type': 'application/json',
            ...(reply.etag === undefined ? {} : { etag: reply.etag })
        };
        return Promise.resolve(new Response(status === 304 ? null : JSON.stringify(reply.body), { status, headers }));
    };
    const context: CliContext = {
        store: new CredentialsStore(directory),
        env,
        stdin,
        stdout,
        stderr,
        fetchFn,
        openUrl: () => Promise.resolve(false)
    };
    return { context, calls, out: () => out, err: () => err };
}

function silentContext(): CliContext {
    return harness(() => ({ status: 500, body: null })).context;
}

function generatedFrom(manifest: ToolManifest): readonly ToolCommand[] {
    const context: CliContext = silentContext();
    return addGeneratedCommands(context, buildProgram(context), manifest.tools);
}

function toolCalls(h: Harness): readonly Call[] {
    return h.calls.filter((call: Call) => call.method === 'POST');
}

describe('comandos gerados do manifesto', () => {
    it('dão os nomes do card a partir dos nomes das ferramentas', () => {
        const names: ReadonlyMap<string, { path: readonly string[] }> = commandNames(MANIFEST.tools);

        expect(names.get('deals_find')?.path).toEqual(['deals', 'find']);
        expect(names.get('deal_brief')?.path).toEqual(['deals', 'brief']);
        expect(names.get('my_day')?.path).toEqual(['my-day']);
        expect(names.get('person_contact_create')?.path).toEqual(['people', 'contact-create']);
        expect(names.get('analysis_change')?.path).toEqual(['analyses', 'change']);
        expect(names.get('access_member_add')?.path).toEqual(['access', 'member-add']);
    });

    it('batem com o manifesto de fixture: cada ferramenta vira um comando, ou fica em `nexo tool` porque a mão ocupa o nome', () => {
        const generated: readonly ToolCommand[] = generatedFrom(MANIFEST);
        const listing: string = generated
            .map(
                (entry: ToolCommand) =>
                    `${entry.tool.server}/${entry.tool.name} -> ${entry.path === null ? '(nexo tool)' : entry.path.join(' ')}`
            )
            .join('\n');

        expect(generated).toHaveLength(MANIFEST.tools.length);
        expect(`${listing}\n`).toMatchSnapshot();
    });

    it('avisa as ferramentas sem comando gerado: só as de nome ocupado por um comando à mão, que saem no CU10', () => {
        const withoutCommand: readonly string[] = generatedFrom(MANIFEST)
            .filter((entry: ToolCommand) => entry.path === null)
            .map((entry: ToolCommand) => `${entry.tool.server}/${entry.tool.name}`);

        expect(withoutCommand).toEqual(['nexo/automations', 'admin/billing', 'admin/skill_load', 'connect/skill_load']);
    });

    it('tiram as opções do inputSchema: argumento do id, escolhas e o --yes só na escrita', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: {} })));

        expect(await run(h.context, ['deals', 'brief', '--help'])).toBe(0);
        expect(h.out()).toContain('Usage: nexo deals brief [options] [dealId]');
        expect(h.out()).toContain('--deal-id <valor>');
        expect(h.out()).not.toContain('--yes');
        const write: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: {} })));
        expect(await run(write.context, ['context-note-create', '--help'])).toBe(0);
        expect(write.out()).toMatch(/choices:\s+"note",\s+"whatsapp_paste"/);
        expect(write.out()).toContain('-y, --yes');
        expect(write.out()).toContain('Grava como no MCP');
        expect(write.out()).toContain('fora do terminal, --yes pode gravar direto; se devolver prévia');
        expect(write.out()).toContain('--confirmation-token (confirmationToken)');
        const required: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: {} })));
        expect(await run(required.context, ['configuration', 'apply', '--help'])).toBe(0);
        expect(required.out()).toContain('exige o token de uma prévia em --confirmation-token (confirmationToken)');
        expect(required.out()).toContain('fora do terminal, --yes não aplica prévia');
    });

    it('passa o rodapé inteiro da ajuda por terminalSafe', async () => {
        const dirty: CatalogTool = toolNamed('dirty_write', {
            kind: 'write',
            confirmation: { field: '\u001b[31mconfirmationToken\u001b[0m', required: false }
        });
        const manifest: ToolManifest = { version: 'a'.repeat(32), tools: [dirty] };
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: {} })));

        expect(await run(h.context, ['dirty-write', '--help'])).toBe(0);
        expect(h.out()).toContain('confirmationToken');
        expect(h.out()).not.toContain('\u001b[');
    });
});

describe('chamada pelo POST /v1/tools/{name}', () => {
    it('lê com o argumento posicional e devolve o resultado do MCP', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ nome: 'Negócio Alfa' }) })));

        expect(await run(h.context, ['deals', 'brief', DEAL, '--partes', 'raio_x'])).toBe(0);

        expect(toolCalls(h)).toEqual([
            expect.objectContaining({
                url: `${API}/v1/tools/deal_brief?server=nexo`,
                body: { input: { dealId: DEAL, partes: ['raio_x'] } }
            })
        ]);
        expect(h.out()).toContain('"nome": "Negócio Alfa"');
    });

    it('vale também pelo nome inteiro da ferramenta, com hífen', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['deals-find', '--json'])).toBe(0);

        expect(toolCalls(h)[0]?.url).toBe(`${API}/v1/tools/deals_find?server=nexo`);
    });

    const noteArgs: readonly string[] = [
        'context-note-create',
        '--anchor',
        JSON.stringify({ type: 'deal', id: DEAL }),
        '--kind',
        'note',
        '--body',
        'Ligação com o cliente sobre a proposta.',
        '--occurred-at',
        '2026-12-11T15:00:00-03:00'
    ];

    it('escrita com token opcional fora de terminal: --yes mostra a prévia sem aplicar e diz como confirmar', async () => {
        const answers: unknown[] = [toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } }), toolResult({ id: 'nota-1' })];
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: answers.shift() })));

        const code: number = await run(h.context, [...noteArgs, '--yes']);

        expect(code).toBe(0);
        expect(toolCalls(h)).toHaveLength(1);
        expect((toolCalls(h)[0]?.body as { input: Record<string, unknown> }).input.confirmationToken).toBeUndefined();
        expect(h.out()).toContain('"body": "prévia"');
        expect(h.out()).not.toContain('tok-1');
        expect(h.err()).toContain(
            'Mostre a prévia à pessoa e, depois do sim dela, rode de novo com --confirmation-token tok-1 (campo confirmationToken).'
        );
    });

    it('escrita com token opcional fora de terminal e --json: --yes devolve a prévia em JSON sem aplicar', async () => {
        const preview: unknown = toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } });
        const answers: unknown[] = [preview, toolResult({ id: 'nota-1' })];
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: answers.shift() })));

        expect(await run(h.context, [...noteArgs, '--yes', '--json'])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect(JSON.parse(h.out())).toEqual(preview);
        expect(h.err()).toContain('--confirmation-token tok-1 (campo confirmationToken)');
    });

    it('escrita com token na entrada e --yes fora de terminal aplica direto', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ id: 'nota-1' }) })));

        expect(await run(h.context, [...noteArgs, '--confirmation-token', 'tok-1', '--yes'])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect((toolCalls(h)[0]?.body as { input: Record<string, unknown> }).input.confirmationToken).toBe('tok-1');
        expect(h.out()).toContain('"id": "nota-1"');
        expect(h.err()).toBe('');
    });

    it('escrita com token opcional que grava direto (sem prévia) segue aplicando com --yes', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ id: 'nota-direta' }) })));

        expect(await run(h.context, [...noteArgs, '--yes'])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect(h.out()).toContain('"id": "nota-direta"');
        expect(h.err()).toBe('');
    });

    it('prévia só em structuredContent (ou com content em branco) aparece em texto e avisa como confirmar', async () => {
        for (const content of [[], [{ type: 'text', text: '   ' }]]) {
            const preview: unknown = {
                content,
                structuredContent: { aviso: 'afirmação sem fonte', confirmation: { token: 'tok-struct' } }
            };
            const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: preview })));

            expect(await run(h.context, [...noteArgs, '--yes'])).toBe(0);

            expect(toolCalls(h)).toHaveLength(1);
            expect(h.out()).toContain('"aviso": "afirmação sem fonte"');
            expect(h.out()).not.toContain('tok-struct');
            expect(h.err()).toContain('--confirmation-token tok-struct (campo confirmationToken)');
        }
    });

    it('em nexo tool, o aviso da prévia orienta colocar o campo no JSON do --input', async () => {
        const preview: unknown = toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } });
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: preview })));
        const input: string = inputJson({
            anchor: { type: 'deal', id: DEAL },
            kind: 'note',
            body: 'Ligação com o cliente.',
            occurredAt: '2026-12-11T15:00:00-03:00'
        });

        expect(await run(h.context, ['tool', 'context_note_create', '--input', input, '--yes'])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect(h.err()).toContain('"confirmationToken": "tok-1" no JSON do --input');
        expect(h.err()).not.toContain('--confirmation-token');
    });

    it('hasToken e confirmationTokenOf só aceitam texto não vazio', async () => {
        for (const bad of [false, 0, {}, '', '   ']) {
            const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ id: 'nota-1' }) })));
            expect(await run(h.context, ['tool', 'context_note_create', '--input', inputJson({ confirmationToken: bad })])).toBe(0);
            expect(toolCalls(h)).toEqual([]);
            expect(h.err()).toContain('rode de novo com --yes');
            expect(confirmationTokenOf(toolResult({ confirmation: { token: bad } }))).toBeNull();
            expect(confirmationTokenOf({ structuredContent: { confirmation: { token: bad } } })).toBeNull();
        }
        expect(confirmationTokenOf(toolResult({ confirmation: { token: 'tok-1' } }))).toBe('tok-1');
    });

    it('par real configuration_change/configuration_apply: token em texto, recusa sem token e aplicação com token', async () => {
        const preview: unknown = toolResult({ antes: 'A', depois: 'B', confirmation: { token: 'tok-cfg' } });
        const args: readonly string[] = ['--mudanca', 'empresa', '--dados', '{"nome":"B"}'];

        const change: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: preview })));
        expect(await run(change.context, ['configuration', 'change', ...args])).toBe(0);
        expect(toolCalls(change)).toHaveLength(1);
        expect(toolCalls(change)[0]?.url).toBe(`${API}/v1/tools/configuration_change?server=admin`);
        expect(change.out()).toContain('"depois": "B"');
        expect(change.out()).not.toContain('tok-cfg');
        expect(change.err()).toContain('Token da prévia para confirmar depois do sim da pessoa: tok-cfg.');

        const missingToken: unknown = toolResult(
            {
                type: 'validation_failed',
                title: 'Argumentos inválidos',
                status: 400,
                detail: 'Campo "confirmationToken". Informe um valor do tipo texto.',
                comoCorrigir: 'Passe o confirmation.token devolvido por configuration_change.'
            },
            true
        );
        const refused: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: missingToken })));
        expect(await run(refused.context, ['configuration', 'apply', ...args, '--yes'])).toBe(1);
        expect(toolCalls(refused)).toHaveLength(1);
        expect(refused.err()).toContain('Argumentos inválidos: Campo "confirmationToken". Informe um valor do tipo texto.');
        expect(refused.err()).toContain('Como corrigir: Passe o confirmation.token devolvido por configuration_change.');

        const applied: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ applied: true }) })));
        expect(await run(applied.context, ['configuration', 'apply', ...args, '--confirmation-token', 'tok-cfg', '--yes'])).toBe(0);
        expect(toolCalls(applied)[0]?.url).toBe(`${API}/v1/tools/configuration_apply?server=admin`);
        expect(inputsOf(applied)).toEqual([{ mudanca: 'empresa', dados: { nome: 'B' }, confirmationToken: 'tok-cfg' }]);
        expect(applied.out()).toContain('"applied": true');
    });

    it('com entrada no terminal mas saída redirecionada (--yes --json > arquivo), mostra a prévia sem aplicar', async () => {
        const preview: unknown = toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } });
        const answers: unknown[] = [preview, toolResult({ id: 'nota-1' })];
        const h: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: answers.shift() })),
            temporaryDirectory('nexo-catalog-redirect-'),
            ENV,
            { answers: [] }
        );

        expect(await run(h.context, [...noteArgs, '--yes', '--json'])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect(JSON.parse(h.out())).toEqual(preview);
        expect(h.err()).toContain('--confirmation-token tok-1 (campo confirmationToken)');
    });

    it('num terminal interativo (entrada e saída): --yes, --yes --json (prévia no stderr) e prompt seguem aplicando', async () => {
        const textAnswers: unknown[] = [toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } }), toolResult({ id: 'nota-1' })];
        const withYes: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: textAnswers.shift() })),
            temporaryDirectory('nexo-catalog-tty-'),
            ENV,
            { answers: [], stdout: true, stderr: true }
        );

        expect(await run(withYes.context, [...noteArgs, '--yes'])).toBe(0);
        expect(confirmationTokensOf(withYes)).toEqual([undefined, 'tok-1']);
        expect(withYes.out()).toContain('"body": "prévia"');
        expect(withYes.out()).not.toContain('tok-1');
        expect(withYes.out()).toContain('"id": "nota-1"');

        const appliedJson: unknown = toolResult({ id: 'nota-json' });
        const jsonAnswers: unknown[] = [toolResult({ body: 'prévia', confirmation: { token: 'tok-json' } }), appliedJson];
        const withYesJson: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: jsonAnswers.shift() })),
            temporaryDirectory('nexo-catalog-tty-json-'),
            ENV,
            { answers: [], stdout: true, stderr: true }
        );

        expect(await run(withYesJson.context, [...noteArgs, '--yes', '--json'])).toBe(0);
        expect(confirmationTokensOf(withYesJson)).toEqual([undefined, 'tok-json']);
        expect(JSON.parse(withYesJson.out())).toEqual(appliedJson);
        expect(withYesJson.err()).toContain('"body": "prévia"');
        expect(withYesJson.err()).not.toContain('tok-json');

        const promptAnswers: unknown[] = [toolResult({ body: 'prévia', confirmation: { token: 'tok-2' } }), toolResult({ id: 'nota-2' })];
        const prompted: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: promptAnswers.shift() })),
            temporaryDirectory('nexo-catalog-tty-prompt-'),
            ENV,
            { answers: ['s', 's'], stdout: true, stderr: true }
        );

        expect(await run(prompted.context, [...noteArgs])).toBe(0);
        expect(confirmationTokensOf(prompted)).toEqual([undefined, 'tok-2']);
        expect(prompted.out()).toContain('"body": "prévia"');
        expect(prompted.out()).toContain('"id": "nota-2"');
    });

    it('com os avisos redirecionados, --yes --json devolve a prévia e não aplica', async () => {
        const preview: unknown = toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } });
        const h: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: preview })),
            temporaryDirectory('nexo-catalog-stderr-'),
            ENV,
            {
                answers: [],
                stdout: true
            }
        );

        expect(await run(h.context, [...noteArgs, '--yes', '--json'])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect(JSON.parse(h.out())).toEqual(preview);
    });

    it('no terminal, responder não à prévia não aplica', async () => {
        const preview: unknown = toolResult({ body: 'prévia', confirmation: { token: 'tok-1' } });
        const h: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: preview })),
            temporaryDirectory('nexo-catalog-nao-'),
            ENV,
            {
                answers: ['s', 'n'],
                stdout: true,
                stderr: true
            }
        );

        expect(await run(h.context, [...noteArgs])).toBe(0);

        expect(toolCalls(h)).toHaveLength(1);
        expect(h.out()).toContain('"body": "prévia"');
    });

    it('escrita sem o sim (fora de um terminal e sem --yes) não grava', async () => {
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: toolResult({ applied: true }) })));

        expect(await run(h.context, ['access', 'apply', DEAL])).toBe(0);

        expect(toolCalls(h)).toEqual([]);
        expect(h.err()).toContain('rode de novo com --yes');
    });

    it('a recusa da ferramenta sai com o motivo e o código do status', async () => {
        const refusal: unknown = toolResult(
            { type: 'forbidden', title: 'Acesso negado', status: 403, detail: 'O seu perfil não libera esta ação.' },
            true
        );
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: refusal })));

        expect(await run(h.context, ['tool', 'access_members'])).toBe(4);

        expect(h.err()).toContain('Acesso negado: O seu perfil não libera esta ação.');
    });

    it('a recusa da ferramenta em texto mostra o campo e o comoCorrigir', async () => {
        const fromMeta: unknown = toolResult(
            {
                type: 'landing_pages.sensitive_field',
                title: 'Campo sensível',
                status: 422,
                detail: 'A página não pode pedir dados sensíveis.',
                meta: { campo: 'type="password"', comoCorrigir: 'Remova o campo sensível.' }
            },
            true
        );
        const hMeta: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: fromMeta })));

        expect(await run(hMeta.context, ['tool', 'access_members'])).toBe(1);
        expect(hMeta.err()).toContain('Campo sensível: A página não pode pedir dados sensíveis.');
        expect(hMeta.err()).toContain('Campo: type="password"');
        expect(hMeta.err()).toContain('Como corrigir: Remova o campo sensível.');

        const topLevel: unknown = toolResult(
            {
                type: 'public_mcp.call_refused',
                title: 'Não foi possível concluir',
                status: 422,
                detail: 'Mais de um negócio com esse nome.',
                campo: 'dealId',
                comoCorrigir: '\u001b[31mInforme o id do negócio escolhido.\u001b[0m'
            },
            true
        );
        const hTop: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: topLevel })));

        expect(await run(hTop.context, ['tool', 'access_members'])).toBe(1);
        expect(hTop.err()).toContain('Campo: dealId');
        expect(hTop.err()).toContain('Como corrigir: Informe o id do negócio escolhido.');
        expect(hTop.err()).not.toContain('\u001b[');
    });

    it('a recusa da ferramenta mescla content e structuredContent por campo sem perder texto comum', async () => {
        const split: unknown = {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ title: 'Campo sensível', status: 422, detail: 'Proibido.' }) }],
            structuredContent: { meta: { campo: 'type="password"', comoCorrigir: 'Remova o campo.' } }
        };
        const hSplit: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: split })));

        expect(await run(hSplit.context, ['tool', 'access_members'])).toBe(1);
        expect(hSplit.err()).toContain('Campo sensível: Proibido.');
        expect(hSplit.err()).toContain('Campo: type="password"');
        expect(hSplit.err()).toContain('Como corrigir: Remova o campo.');

        const plainWithMeta: unknown = {
            isError: true,
            content: [{ type: 'text', text: 'A página não pôde ser publicada.' }],
            structuredContent: { status: 403, meta: { campo: 'slug', comoCorrigir: 'Escolha outro endereço.' } }
        };
        const hPlain: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: plainWithMeta })));

        expect(await run(hPlain.context, ['tool', 'access_members'])).toBe(4);
        expect(hPlain.err()).toContain('A página não pôde ser publicada.');
        expect(hPlain.err()).toContain('Campo: slug');
        expect(hPlain.err()).toContain('Como corrigir: Escolha outro endereço.');
    });
});

describe('cache do manifesto', () => {
    it('guarda pela version e, na segunda execução, pergunta com If-None-Match e usa o do disco no 304', async () => {
        const directory: string = temporaryDirectory('nexo-catalog-cache-');
        const first: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: {} })),
            directory
        );
        expect(await run(first.context, ['tools'])).toBe(0);
        expect(first.err()).toContain('baixado agora');

        const second: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: {} })),
            directory
        );
        expect(await run(second.context, ['tools'])).toBe(0);

        expect(second.calls[0]?.headers['if-none-match']).toBe(`"${MANIFEST.version}"`);
        expect(second.err()).toContain('a API respondeu 304');
        expect(second.out()).toContain('deal_brief  nexo  read  nexo deals brief');
    });
});

describe('uma ferramenta nova no nexu-api', () => {
    it.each(['connect', 'erp'])('busca os subcomandos gerados de %s mesmo sem cache', async (group) => {
        const manifest: ToolManifest = { version: 'f'.repeat(32), tools: [toolNamed(`${group}_find`), toolNamed(`${group}_show`)] };
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));
        expect(await run(h.context, [group, 'find'])).toBe(0);
        expect(toolCalls(h)[0]?.url).toBe(`${API}/v1/tools/${group}_find?server=nexo`);
    });

    it('aparece no `nexo --help` sem mudar a CLI', async () => {
        const fresh: CatalogTool = {
            name: 'quote_followup',
            server: 'nexo',
            title: 'Acompanhar uma cotação',
            description: 'Ferramenta nova, só do manifesto.',
            inputSchema: { type: 'object', properties: { quoteId: { type: 'string' } }, required: ['quoteId'] },
            kind: 'read',
            hints: { readOnlyHint: true },
            confirmation: null
        };
        const manifest: ToolManifest = { version: 'f'.repeat(32), tools: [...MANIFEST.tools, fresh] };
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['--help'])).toBe(0);

        expect(h.out()).toMatch(/quote-followup \[options\] \[quoteId\]\s+Acompanhar uma cotação/);
    });
});

describe('comando à mão que repete uma ferramenta', () => {
    it('ainda roda, com o aviso do comando gerado que faz o mesmo', async () => {
        const directory: string = temporaryDirectory('nexo-catalog-legacy-');
        await run(
            harness(
                catalogAnswer(MANIFEST, () => ({ body: {} })),
                directory
            ).context,
            ['tools']
        );
        const h: Harness = harness(() => ({ body: { items: [] } }), directory);

        await run(h.context, ['skills', 'list']);

        expect(h.err()).toContain(
            'Aviso: `nexo skills list` repete a ferramenta brain_skills do catálogo e vai sair. Use `nexo brain skills`'
        );
        expect(h.calls.some((call: Call) => call.url.startsWith(`${API}/v1/tools`))).toBe(false);
    });
});

function toolNamed(name: string, extra: Partial<CatalogTool> = {}): CatalogTool {
    return {
        name,
        server: 'nexo',
        title: name,
        description: null,
        inputSchema: { type: 'object', properties: {} },
        kind: 'read',
        hints: null,
        confirmation: null,
        ...extra
    };
}

function confirmationTokensOf(h: Harness): readonly unknown[] {
    return toolCalls(h).map((call: Call) => (call.body as { input: Record<string, unknown> }).input.confirmationToken);
}

function inputJson(content: unknown): string {
    const file: string = join(temporaryDirectory('nexo-input-'), 'in.json');
    writeFileSync(file, JSON.stringify(content));
    return file;
}

function inputsOf(h: Harness): readonly unknown[] {
    return toolCalls(h).map((call: Call) => (call.body as { input: unknown }).input);
}

describe('revisão independente do #170', () => {
    it('ferramenta fora do catálogo (o GET /v1/tools falhou) é escrita: fora do terminal e sem --yes não chama', async () => {
        const h: Harness = harness((call: Call) =>
            call.method === 'GET' ? { status: 503, body: { title: 'Fora do ar', status: 503 } } : { body: toolResult({ ok: true }) }
        );

        expect(
            await run(h.context, ['tool', 'access_member_deactivate', '--server', 'admin', '--input', inputJson({ userId: 'u1' })])
        ).toBe(0);

        expect(toolCalls(h)).toEqual([]);
        expect(h.err()).toContain('Não achei a ferramenta access_member_deactivate no catálogo; rode `nexo tools`');
        expect(h.err()).toContain('rode de novo com --yes');
        const yes: Harness = harness((call: Call) =>
            call.method === 'GET' ? { status: 503, body: { title: 'Fora do ar', status: 503 } } : { body: toolResult({ ok: true }) }
        );
        expect(
            await run(yes.context, [
                'tool',
                'access_member_deactivate',
                '--server',
                'admin',
                '--input',
                inputJson({ userId: 'u1' }),
                '--yes'
            ])
        ).toBe(0);
        expect(inputsOf(yes)).toEqual([{ userId: 'u1' }]);
    });

    it('nos grupos documents e dashboards, as opções chegam ao comando gerado e o grupo sozinho só mostra a ajuda', async () => {
        const answer: Answer = catalogAnswer(MANIFEST, () => ({ body: toolResult({ ok: true }) }));
        const outputs: Harness = harness(answer);
        expect(
            await run(outputs.context, ['documents', 'outputs', '--saida', 'pdf', '--document-id', 'DOC1', '--version-id', 'V1', '--yes'])
        ).toBe(0);
        expect(inputsOf(outputs)).toEqual([{ saida: 'pdf', documentId: 'DOC1', versionId: 'V1' }]);

        const alerts: Harness = harness(answer);
        expect(await run(alerts.context, ['dashboards', 'alerts', '--dashboard-id', 'X'])).toBe(0);
        expect(inputsOf(alerts)).toEqual([{ dashboardId: 'X' }]);

        const group: Harness = harness(answer);
        await run(group.context, ['documents']);
        expect(toolCalls(group)).toEqual([]);
        expect(`${group.out()}${group.err()}`).toContain('Usage: nexo documents');

        const show: Harness = harness(answer);
        expect(await run(show.context, ['documents', 'show', '--visao', 'lista'])).toBe(0);
        expect(toolCalls(show)[0]?.url).toBe(`${API}/v1/tools/documents?server=nexo`);
    });

    it('um manifesto com ferramentas de forma inesperada não derruba nada: as boas viram comando, a mão segue rodando', async () => {
        const broken: unknown = {
            version: 'b'.repeat(32),
            tools: [
                { name: 5 },
                { name: 'deals_find', server: 'nexo', kind: 'apagar' },
                'x',
                null,
                toolNamed('my_day', { inputSchema: { properties: 'x' } as never })
            ]
        };
        const directory: string = temporaryDirectory('nexo-catalog-broken-');
        const h: Harness = harness(
            (call: Call) => (call.url === `${API}/v1/tools` ? { body: broken } : { body: toolResult({ ok: true }) }),
            directory
        );

        expect(await run(h.context, ['tools'])).toBe(0);
        expect(h.out().trim()).toBe('my_day  nexo  read  nexo my-day');

        const file: string = cacheFileOf(h.context, currentSession(h.context.store, 'default', ENV) as never);
        writeFileSync(file, JSON.stringify({ manifest: { version: 'v', tools: [{ name: ['x'] }, 7] } }));
        const hand: Harness = harness(() => ({ body: { items: [] } }), directory);
        expect(await run(hand.context, ['whatsapp', 'numbers'])).toBe(0);
        expect(hand.out()).toContain('Nenhum número de WhatsApp conectado.');
    });

    it('se gerar os comandos falhar, o programa sobe só com os comandos à mão e diz o motivo', () => {
        const exploding: CatalogTool = Object.defineProperty(toolNamed('deals_find'), 'inputSchema', {
            get: () => {
                throw new Error('schema ilegível');
            }
        });
        const catalog: CatalogState = { ...emptyCatalog(), manifest: { version: 'v', tools: [exploding] }, source: 'network' };

        const h: Harness = harness(() => ({ body: {} }));
        const program: ReturnType<typeof programWith> = programWith(h.context, catalog);
        program.outputHelp();

        expect(program.commands.map((command) => command.name())).toContain('skills');
        expect(program.commands.map((command) => command.name())).not.toContain('deals-find');
        expect(h.out()).toContain('Os comandos do catálogo do Nexo não carregaram: schema ilegível');
    });

    it('propriedade com prefixo no vira --prop-no-..., não uma opção negada', async () => {
        const tool: CatalogTool = toolNamed('reply_mute', {
            inputSchema: { type: 'object', properties: { noReply: { type: 'string', description: 'não responder' } } }
        });
        const manifest: ToolManifest = { version: 'e'.repeat(32), tools: [tool] };
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['reply-mute', '--prop-no-reply', 'sim'])).toBe(0);

        expect(inputsOf(h)).toEqual([{ noReply: 'sim' }]);
    });

    it('lê o perfil colado (-pvendedor) e o --profile=vendedor', async () => {
        for (const flag of [['-pvendedor'], ['--profile=vendedor']]) {
            const directory: string = temporaryDirectory('nexo-catalog-profile-');
            const store: CredentialsStore = new CredentialsStore(directory);
            store.save('vendedor', { kind: 'pat', apiUrl: API, token: `nexo_pat_${'v'.repeat(38)}`, savedAt: '2026-12-12T00:00:00.000Z' });
            const h: Harness = harness(
                catalogAnswer(MANIFEST, () => ({ body: {} })),
                directory,
                {}
            );

            expect(await run(h.context, [...flag, 'tools']), flag.join(' ')).toBe(0);

            expect(h.calls[0]?.headers.authorization, flag.join(' ')).toBe(`Bearer nexo_pat_${'v'.repeat(38)}`);
        }
    });

    it('o arquivo de cache que já existia fica só legível pelo dono', async () => {
        const directory: string = temporaryDirectory('nexo-catalog-mode-');
        const h: Harness = harness(
            catalogAnswer(MANIFEST, () => ({ body: {} })),
            directory
        );
        const file: string = cacheFileOf(h.context, currentSession(h.context.store, 'default', ENV) as never);
        mkdirSync(join(directory, 'tools'), { recursive: true });
        writeFileSync(file, '{}');
        chmodSync(file, 0o644);

        expect(await run(h.context, ['tools'])).toBe(0);

        expect(statSync(file).mode & 0o777).toBe(0o600);
    });

    it('uma ferramenta com nome de comando do commander (help) fica em `nexo tool`, e a ajuda segue funcionando', async () => {
        const manifest: ToolManifest = { version: 'a'.repeat(32), tools: [...MANIFEST.tools, toolNamed('help'), toolNamed('deals_help')] };
        const listed: readonly ToolCommand[] = generatedFrom(manifest).filter((entry: ToolCommand) => entry.tool.name.endsWith('help'));
        expect(listed.map((entry: ToolCommand) => entry.path)).toEqual([null, null]);

        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: {} })));
        expect(await run(h.context, ['help', 'deals'])).toBe(0);
        expect(h.out()).toContain('Usage: nexo deals');
    });

    it('tira o escape do terminal (ANSI e OSC) do texto da ferramenta', async () => {
        const result: unknown = { content: [{ type: 'text', text: '\u001b]0;pwn\u0007oi \u001b[31mvermelho\u001b[0m' }] };
        const h: Harness = harness(catalogAnswer(MANIFEST, () => ({ body: result })));

        expect(await run(h.context, ['my-day'])).toBe(0);

        expect(h.out()).toBe('oi vermelho\n');
    });
});

describe('campo de arquivo (contentEncoding base64)', () => {
    const icon: CatalogTool = toolNamed('app_icon', {
        inputSchema: {
            type: 'object',
            properties: {
                iconPng: { type: ['string', 'null'], description: 'O ícone', contentEncoding: 'base64', contentMediaType: 'image/png' }
            }
        }
    });
    const manifest: ToolManifest = { version: 'f'.repeat(32), tools: [icon] };

    it('lê o arquivo do caminho (com ou sem @) e manda o conteúdo em base64', async () => {
        const directory: string = temporaryDirectory('nexo-file-');
        const png: Buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
        const path: string = join(directory, 'logo.png');
        writeFileSync(path, png);
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['app-icon', '--icon-png', path])).toBe(0);
        expect(await run(h.context, ['app-icon', '--icon-png', `@${path}`])).toBe(0);

        expect(inputsOf(h)).toEqual([{ iconPng: png.toString('base64') }, { iconPng: png.toString('base64') }]);
    });

    it('null tira o arquivo quando o campo aceita, e a ajuda diz que é um arquivo', async () => {
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['app-icon', '--icon-png', 'null'])).toBe(0);
        expect(inputsOf(h)).toEqual([{ iconPng: null }]);
        const help: Harness = harness(catalogAnswer(manifest, () => ({ body: {} })));
        expect(await run(help.context, ['app-icon', '--help'])).toBe(0);
        expect(help.out()).toContain('--icon-png <arquivo>');
        expect(help.out()).toContain('caminho do arquivo image/png; null tira');
    });

    it('arquivo que não existe para antes de chamar, com o motivo', async () => {
        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));

        expect(await run(h.context, ['app-icon', '--icon-png', '/nao/existe/logo.png'])).not.toBe(0);
        expect(toolCalls(h)).toHaveLength(0);
        expect(h.err()).toContain('Não consegui ler o arquivo /nao/existe/logo.png');
    });
});

describe('agentes e horários gerados pelo catálogo sem comando legado à mão', () => {
    const manifest: ToolManifest = {
        version: 'e'.repeat(32),
        tools: [
            toolNamed('agent_change'),
            toolNamed('agent_apply'),
            toolNamed('agent_tests', {
                inputSchema: {
                    type: 'object',
                    properties: {
                        agentId: { type: 'string', description: 'Id do agente' },
                        acao: { type: 'string', enum: ['listar', 'executar', 'historico', 'comparar'], description: 'Ação' }
                    },
                    required: ['agentId', 'acao']
                }
            }),
            toolNamed('agent_revision_rollback'),
            toolNamed('meeting_hours'),
            toolNamed('meeting_hours_preview'),
            toolNamed('meeting_hours_save')
        ]
    };

    it('gera nexo agent <subcomando> e nexo meeting <subcomando> sem colisão com comando à mão', async () => {
        const generated: readonly ToolCommand[] = generatedFrom(manifest);
        expect(generated.map((entry: ToolCommand) => entry.path)).toEqual([
            ['agent', 'change'],
            ['agent', 'apply'],
            ['agent', 'tests'],
            ['agent', 'revision-rollback'],
            ['meeting', 'hours'],
            ['meeting', 'hours-preview'],
            ['meeting', 'hours-save']
        ]);

        const h: Harness = harness(catalogAnswer(manifest, () => ({ body: toolResult({ ok: true }) })));
        expect(await run(h.context, ['agent', 'tests', '--agent-id', DEAL, '--acao', 'listar'])).toBe(0);
        expect(inputsOf(h)).toEqual([{ agentId: DEAL, acao: 'listar' }]);
    });
});
