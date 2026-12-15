import { randomUUID } from 'node:crypto';
import { DEFAULT_PROFILE } from '../config/session.js';
import type { Session } from '../config/session.js';
import { clientOf, printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiRequest, ApiResponse } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import { ask, isInteractive } from '../input/ask.js';
import { terminalSafe } from '../tools/terminal-text.js';
import type { ChangeAsk, ChangeRequestView, ErpActionAsk } from './change-requests.types.js';

export type Channel = 'connect' | 'erp';

const REQUEST_ID: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNKNOWN_REQUEST: string = 'connect.change_request_not_found';
const NEXT_STEP: string = 'Mostre o título e todas as mudanças à pessoa. Só confirme com o sim dela depois desta prévia.';

export interface PersonChange {
    readonly ask: ChangeAsk | ErpActionAsk;
    /** `confirm` e `yes` só existem para uma API sem a rota de pedidos; com ela, são recusados. */
    readonly options: GlobalOptions & { readonly confirm?: string | boolean; readonly yes?: boolean };
    /** Como contar o resultado depois do sim dado aqui; sem isto, `Feito.`. */
    readonly report?: (result: unknown) => void | Promise<void>;
    readonly previewOnly?: boolean;
    readonly afterwards?: string;
    /** Como a mudança é feita numa API que ainda não tem a rota de pedidos: igual à 0.17.0. */
    readonly legacy?: () => Promise<void>;
}

/** Quem grava no ERP pode não ter Integrações: a gravação é pedida por uma rota própria. */
function pathOf(channel: Channel): string {
    return `/v1/${channel}/confirmations`;
}

/** A API sem a rota responde 404 sem conhecer o pedido; a que tem a rota diz que aquele pedido não existe. */
async function keepsRequests(context: CliContext, session: Session, base: string): Promise<boolean> {
    try {
        await clientOf(context, session).request({ method: 'GET', path: `${base}/${randomUUID()}` });
        return true;
    } catch (error: unknown) {
        if (!(error instanceof NexoApiError)) {
            throw error;
        }
        return error.problem.status !== 404 || error.problem.type === UNKNOWN_REQUEST;
    }
}

function isChangeRequest(value: unknown): value is ChangeRequestView {
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const fields: Partial<Record<keyof ChangeRequestView, unknown>> = value;
    return (
        typeof fields.id === 'string' &&
        REQUEST_ID.test(fields.id) &&
        [fields.status, fields.subjectName, fields.title, fields.link, fields.expiresAt].every(
            (field: unknown) => typeof field === 'string'
        ) &&
        Array.isArray(fields.changes) &&
        fields.changes.every((line: unknown) => typeof line === 'string')
    );
}

async function send(context: CliContext, session: Session, call: ApiRequest, id?: string): Promise<ChangeRequestView> {
    const response: ApiResponse = await clientOf(context, session).request(call);
    if (!isChangeRequest(response.body) || (id !== undefined && response.body.id !== id)) {
        throw new Error('Pedido em formato inesperado.');
    }
    return response.body;
}

function refuseShortcuts(options: PersonChange['options']): void {
    if (options.yes === true || options.confirm !== undefined) {
        throw usageError(
            'Esta mudança espera o sim de uma pessoa: --yes e --confirm não valem mais. Nada foi pedido.',
            'Rode sem essas opções. Confira a prévia e digite o nome ou use o comando confirmar que a CLI mostrar.'
        );
    }
}

function someoneReads(context: CliContext): boolean {
    return (context.stderr as { readonly isTTY?: boolean }).isTTY === true;
}

function timeOf(iso: string): string {
    return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function showRequest(context: CliContext, request: ChangeRequestView): void {
    printLine(context, terminalSafe(request.title));
    for (const change of request.changes) {
        printLine(context, `  - ${terminalSafe(change)}`);
    }
}

function decisionCommand(channel: Channel, flag: string, id: string, profile: string | undefined, json: boolean): string {
    const command: string = `nexo ${channel} ${flag} ${id}`;
    const format: string = json ? ' --json' : '';
    if (profile === undefined) {
        return command + format;
    }
    const quoted: string = /^[a-zA-Z0-9_.-]+$/.test(profile) ? profile : `'${profile.replaceAll("'", `'\\''`)}'`;
    return `${command} --profile=${quoted}${format}`;
}

function showNextStep(
    context: CliContext,
    session: Session,
    channel: Channel,
    request: ChangeRequestView,
    change: PersonChange,
    print: (context: CliContext, text: string) => void = printLine
): void {
    const json: boolean = change.options.json === true;
    const profile: string | undefined = change.options.profile ?? (session.profile === DEFAULT_PROFILE ? undefined : session.profile);
    const confirmCommand: string = decisionCommand(channel, 'confirmar', request.id, profile, json);
    const refuseCommand: string = decisionCommand(channel, 'recusar', request.id, profile, json);
    if (json) {
        printJson(context, { ...request, nextStep: NEXT_STEP, confirmCommand, refuseCommand, afterwards: change.afterwards });
        return;
    }
    print(context, NEXT_STEP);
    print(context, `Para confirmar até ${timeOf(request.expiresAt)}, execute`);
    print(context, `  ${confirmCommand}`);
    print(context, 'Para recusar, execute');
    print(context, `  ${refuseCommand}`);
    print(context, `Consultar pedido: ${terminalSafe(request.link)}`);
    if (change.afterwards !== undefined) {
        printNotice(context, change.afterwards);
    }
}

function expectStatus(request: ChangeRequestView, status: ChangeRequestView['status'], channel: Channel): void {
    if (request.status === status) {
        return;
    }
    const reason: string = request.failure?.message ?? `Estado do pedido: ${request.status}.`;
    const advice: string = channel === 'erp' ? ' Confira no outro sistema se algo foi gravado antes de pedir de novo.' : '';
    throw new CliError(terminalSafe(reason + advice), EXIT_CODES.failure, `Consulte o pedido: ${terminalSafe(request.link)}`);
}

async function decide(
    context: CliContext,
    session: Session,
    channel: Channel,
    request: ChangeRequestView,
    confirm: boolean,
    json: boolean
): Promise<ChangeRequestView> {
    const path: string = `${pathOf(channel)}/${request.id}/${confirm ? 'confirm' : 'refuse'}`;
    const body: unknown = confirm ? { name: request.subjectName } : undefined;
    const answer: ChangeRequestView = await send(context, session, { method: 'POST', path, body }, request.id);
    if (json) {
        printJson(context, answer);
    }
    expectStatus(answer, confirm ? 'done' : 'refused', channel);
    if (!confirm && !json) {
        printNotice(context, 'Recusado. Este pedido não fez nada.');
    }
    return answer;
}

function checkDecisionInput(id: string, options: GlobalOptions): void {
    if (!REQUEST_ID.test(id)) {
        throw usageError('Use o id do pedido mostrado na prévia.');
    }
    if ((options as { readonly connector?: string }).connector !== undefined) {
        throw usageError('O pedido já diz o conector: use só o id, sem --connector.');
    }
}

async function seenHere(context: CliContext, request: ChangeRequestView): Promise<boolean> {
    if (!isInteractive(context)) {
        return true;
    }
    if (!someoneReads(context)) {
        throw usageError(
            'Num terminal, o pedido aparece e o nome é pedido na saída de erro: rode sem redirecioná-la.',
            'Fora do terminal ou com --json, a CLI confirma pelo id da prévia.'
        );
    }
    return namedHere(context, request);
}

async function namedHere(context: CliContext, request: ChangeRequestView): Promise<boolean> {
    printNotice(context, terminalSafe(request.title));
    for (const line of request.changes) {
        printNotice(context, `  - ${terminalSafe(line)}`);
    }
    const typed: string = await ask(context, `Para confirmar, digite o nome (${terminalSafe(request.subjectName)}): `);
    if (typed === request.subjectName.trim()) {
        return true;
    }
    printNotice(context, 'O nome não confere, e nada foi confirmado.');
    return false;
}

export async function decideRequest(
    context: CliContext,
    channel: Channel,
    id: string,
    confirm: boolean,
    options: GlobalOptions
): Promise<void> {
    checkDecisionInput(id, options);
    const session: Session = sessionOf(context, options);
    const request: ChangeRequestView = await send(context, session, { method: 'GET', path: `${pathOf(channel)}/${id}` }, id);
    const json: boolean = options.json === true;
    if (json && request.status !== 'pending') {
        printJson(context, request);
    }
    expectStatus(request, 'pending', channel);
    if (confirm && !json && !(await seenHere(context, request))) {
        return;
    }
    const answer: ChangeRequestView = await decide(context, session, channel, request, confirm, json);
    if (confirm && !json) {
        printLine(context, `Feito. ${terminalSafe(answer.title)}`);
    }
}

function subjectOf(asked: PersonChange['ask']): string {
    if ('agentId' in asked) {
        return 'do agente';
    }
    return 'appId' in asked ? 'do app' : 'do conector';
}

async function decideHere(
    context: CliContext,
    session: Session,
    channel: Channel,
    request: ChangeRequestView,
    change: PersonChange
): Promise<void> {
    if ((context.stdout as { readonly isTTY?: boolean }).isTTY !== true) {
        printNotice(context, terminalSafe(request.title));
        for (const line of request.changes) {
            printNotice(context, `  - ${terminalSafe(line)}`);
        }
    }
    const typed: string = await ask(
        context,
        `Para confirmar, digite o nome ${subjectOf(change.ask)} (${terminalSafe(request.subjectName)}); Enter vazio recusa: `
    );
    if (typed !== '' && typed !== request.subjectName.trim()) {
        printNotice(context, 'O nome não confere, e nada foi confirmado.');
        showNextStep(context, session, channel, request, change, printNotice);
        return;
    }
    const answer: ChangeRequestView = await decide(context, session, channel, request, typed !== '', false);
    if (typed === '') {
        return;
    }
    if (change.report === undefined) {
        printLine(context, 'Feito.');
        return;
    }
    await change.report(answer.result);
}

export async function changeByPerson(context: CliContext, session: Session, change: PersonChange): Promise<void> {
    const channel: Channel = 'change' in change.ask ? 'connect' : 'erp';
    const path: string = pathOf(channel);
    if (change.legacy !== undefined && !(await keepsRequests(context, session, path))) {
        await change.legacy();
        return;
    }
    refuseShortcuts(change.options);
    const request: ChangeRequestView = await send(context, session, { method: 'POST', path, body: change.ask });
    expectStatus(request, 'pending', channel);
    if (change.options.json !== true) {
        showRequest(context, request);
        if (isInteractive(context) && someoneReads(context) && change.previewOnly !== true) {
            await decideHere(context, session, channel, request, change);
            return;
        }
    }
    showNextStep(context, session, channel, request, change);
}

/** O relato de sempre: `Feito.` e as linhas do resultado. */
export function reportLines(context: CliContext, describe: (result: unknown) => readonly string[]): (result: unknown) => void {
    return (result: unknown): void => {
        for (const line of ['Feito.', ...describe(result)]) {
            printLine(context, line);
        }
    };
}
