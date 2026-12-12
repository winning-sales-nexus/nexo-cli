import { clientOf, printNotice } from '../context.js';
import type { CliContext } from '../context.js';
import type { Session } from '../config/session.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse, HttpMethod } from '../http/nexo-client.js';
import type { DocumentAgent } from './journey.types.js';

const BASE: string = '/v1/agents';
const POLL_MS: number = 4000;

export const DEFAULT_TIMEOUT_SECONDS: string = '900';

export async function call(context: CliContext, session: Session, method: HttpMethod, path: string, body?: unknown): Promise<unknown> {
    const response: ApiResponse = await clientOf(context, session).request({
        method,
        path: `${BASE}${path}`,
        ...(body === undefined ? {} : { body })
    });
    return response.body;
}

export function agentOf(value: string | null | undefined): DocumentAgent {
    if (value !== 'proposal' && value !== 'contract') {
        throw usageError('Diga o agente com --agent proposal ou --agent contract.');
    }
    return value;
}

export function timeoutOf(raw: string | undefined): number {
    const text: string = raw ?? DEFAULT_TIMEOUT_SECONDS;
    if (!/^\d+$/.test(text)) {
        throw usageError('--timeout é em segundos, um número inteiro.');
    }
    return Number(text) * 1000;
}

export async function pause(context: CliContext, ms: number): Promise<void> {
    if (context.sleep !== undefined) {
        await context.sleep(ms);
        return;
    }
    await new Promise<void>((resolve: () => void) => {
        setTimeout(resolve, ms);
    });
}

export interface Polling<T> {
    readonly read: () => Promise<T>;
    readonly stateOf: (value: T) => string;
    readonly describe: (value: T) => string;
    readonly settled: (value: T) => boolean;
    readonly timeoutMs: number;
    readonly late: CliError;
}

export async function poll<T>(context: CliContext, polling: Polling<T>): Promise<T> {
    let seen: string = '';
    for (let waited: number = 0; waited <= polling.timeoutMs; waited += POLL_MS) {
        const value: T = await polling.read();
        if (polling.stateOf(value) !== seen) {
            seen = polling.stateOf(value);
            printNotice(context, polling.describe(value));
        }
        if (polling.settled(value)) {
            return value;
        }
        await pause(context, POLL_MS);
    }
    throw polling.late;
}
