import { randomUUID } from 'node:crypto';
import type { Session } from '../config/session.js';
import { clientOf, printJson, printLine, printNotice } from '../context.js';
import type { CliContext } from '../context.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { NexoApiError } from '../http/problem.js';
import { ask, isInteractive } from '../input/ask.js';
import { terminalSafe } from '../tools/terminal-text.js';
import type { ChangeAsk, ChangeRequestView, ErpActionAsk } from './change-requests.types.js';

const CONFIRMATIONS_PATH: string = '/v1/connect/confirmations';
const ERP_CONFIRMATIONS_PATH: string = '/v1/erp/confirmations';
const UNKNOWN_REQUEST: string = 'connect.change_request_not_found';
const PERSONAL_KEY: string = 'nexo_pat_';

export interface PersonChange {
    readonly ask: ChangeAsk | ErpActionAsk;
    /** `confirm` e `yes` só existem para uma API sem a rota de pedidos; com ela, são recusados. */
    readonly options: { readonly confirm?: string | boolean; readonly yes?: boolean; readonly json?: boolean };
    /** Como contar o resultado depois do sim dado aqui; sem isto, `Feito.`. */
    readonly report?: (result: unknown) => void | Promise<void>;
    /** O que falta fazer nesta máquina quando o sim é dado na tela. */
    readonly afterwards?: string;
    /** Como a mudança é feita numa API que ainda não tem a rota de pedidos: igual à 0.17.0. */
    readonly legacy: () => Promise<void>;
}

function isErpAction(asked: PersonChange['ask']): asked is ErpActionAsk {
    return !('change' in asked);
}

/** Quem grava no ERP pode não ter Integrações: a gravação é pedida por uma rota própria. */
function pathOf(asked: PersonChange['ask']): string {
    return isErpAction(asked) ? ERP_CONFIRMATIONS_PATH : CONFIRMATIONS_PATH;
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
        [fields.id, fields.status, fields.subjectName, fields.title, fields.link, fields.expiresAt].every(
            (field: unknown) => typeof field === 'string'
        ) && Array.isArray(fields.changes)
    );
}

async function send(context: CliContext, session: Session, path: string, body?: unknown): Promise<ChangeRequestView> {
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'POST',
        path,
        ...(body === undefined ? {} : { body })
    });
    if (!isChangeRequest(response.body)) {
        throw new Error('Pedido em formato inesperado.');
    }
    return response.body;
}

function refuseShortcuts(options: PersonChange['options']): void {
    if (options.yes === true || options.confirm !== undefined) {
        throw usageError(
            'Esta mudança espera o sim de uma pessoa: --yes e --confirm não valem mais. Nada foi pedido.',
            'Rode sem eles: num terminal, a pessoa digita o nome do que muda; fora dele, a CLI mostra o link da confirmação.'
        );
    }
}

/** O sim daqui é de uma pessoa com o login dela, num terminal. Uma chave de API pede e não confirma. */
function decidesHere(context: CliContext, session: Session): boolean {
    return isInteractive(context) && !session.token.startsWith(PERSONAL_KEY);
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

function leaveToScreen(context: CliContext, request: ChangeRequestView, afterwards: string | undefined): void {
    printLine(context, `O pedido espera o sim: uma pessoa confirma ou recusa na tela, até ${timeOf(request.expiresAt)}.`);
    printLine(context, terminalSafe(request.link));
    if (afterwards !== undefined) {
        printNotice(context, afterwards);
    }
}

async function confirmTyped(context: CliContext, session: Session, request: ChangeRequestView, change: PersonChange): Promise<void> {
    const done: ChangeRequestView = await send(context, session, `${pathOf(change.ask)}/${request.id}/confirm`, {
        name: request.subjectName
    });
    if (done.status !== 'done') {
        const reason: string = done.failure === null ? '' : `: ${terminalSafe(done.failure.message)}`;
        throw new CliError(
            isErpAction(change.ask)
                ? `A gravação não terminou${reason} Confira no outro sistema se algo foi gravado antes de pedir de novo.`
                : `A mudança não foi feita${reason}`,
            EXIT_CODES.failure,
            `Veja o pedido na tela: ${terminalSafe(done.link)}`
        );
    }
    if (change.report === undefined) {
        printLine(context, 'Feito.');
        return;
    }
    await change.report(done.result);
}

function subjectOf(asked: PersonChange['ask']): string {
    if ('agentId' in asked) {
        return 'do agente';
    }
    return 'appId' in asked ? 'do app' : 'do conector';
}

async function decideHere(context: CliContext, session: Session, request: ChangeRequestView, change: PersonChange): Promise<void> {
    const typed: string = await ask(
        context,
        `Para confirmar, digite o nome ${subjectOf(change.ask)} (${terminalSafe(request.subjectName)}); Enter vazio recusa: `
    );
    if (typed === '') {
        await send(context, session, `${pathOf(change.ask)}/${request.id}/refuse`);
        printNotice(context, 'Recusado. Este pedido não fez nada.');
        return;
    }
    if (typed !== request.subjectName.trim()) {
        printNotice(context, `O nome não confere, e nada foi confirmado; o pedido espera na tela até ${timeOf(request.expiresAt)}:`);
        printNotice(context, `  ${terminalSafe(request.link)}`);
        return;
    }
    await confirmTyped(context, session, request, change);
}

/**
 * Toda mudança do Connect espera o sim de uma pessoa: a CLI pede, mostra o que muda e, num terminal, a pessoa confirma digitando o
 * nome do conector (do agente ou do app). Fora de um terminal, com uma chave de API ou com `--json`, só pede e entrega o link da tela.
 */
export async function changeByPerson(context: CliContext, session: Session, change: PersonChange): Promise<void> {
    if (!(await keepsRequests(context, session, pathOf(change.ask)))) {
        await change.legacy();
        return;
    }
    refuseShortcuts(change.options);
    const request: ChangeRequestView = await send(context, session, pathOf(change.ask), change.ask);
    if (change.options.json === true) {
        printJson(context, request);
        return;
    }
    showRequest(context, request);
    if (decidesHere(context, session)) {
        await decideHere(context, session, request, change);
        return;
    }
    leaveToScreen(context, request, change.afterwards);
}

/** O relato de sempre: `Feito.` e as linhas do resultado. */
export function reportLines(context: CliContext, describe: (result: unknown) => readonly string[]): (result: unknown) => void {
    return (result: unknown): void => {
        for (const line of ['Feito.', ...describe(result)]) {
            printLine(context, line);
        }
    };
}
