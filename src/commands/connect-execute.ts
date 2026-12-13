import { clientOf, printLine, sessionOf } from '../context.js';
import type { CliContext } from '../context.js';
import type { Session } from '../config/session.js';
import { CliError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { changeByPerson, reportLines } from '../connect/change-requests.js';
import { REQUESTED_CHANGES } from '../connect/change-requests.types.js';
import type { RequestedChange } from '../connect/change-requests.types.js';
import { requestChange, requestLocalChange } from '../connect/changes.js';
import { DEFAULT_WAIT, printRun, runIsClean, waitForRun } from '../connect/runs.js';
import type { Run, WaitOptions } from '../connect/runs.js';
import { fetchConnector } from './connect-files.js';
import { connectorIdOf } from './connect-runs.js';
import type { ConnectRunOptions, Rehearsal } from './connect-runs.js';

export interface ExecuteOptions extends Omit<ConnectRunOptions, 'confirm'> {
    /** Em `run-now` e `initial-load` a confirmação é local (sem token); em `undo` é o token da prévia. */
    readonly confirm?: string | boolean;
}

type ExecutionKind = 'run-now' | 'initial-load';

interface Execution {
    readonly path: string;
    readonly what: string;
    readonly change: RequestedChange;
}

const EXECUTIONS: Readonly<Record<ExecutionKind, Execution>> = {
    'run-now': { path: 'runs', what: 'roda agora, como o gatilho rodaria', change: REQUESTED_CHANGES.runNow },
    'initial-load': { path: 'initial-load', what: 'faz a carga inicial, lendo a origem inteira', change: REQUESTED_CHANGES.initialLoad }
};

function opened(body: unknown): Rehearsal {
    const fields: Partial<Rehearsal> = typeof body === 'object' && body !== null ? body : {};
    if (typeof fields.runId !== 'string') {
        throw new Error('Execução aberta em formato inesperado.');
    }
    return { runId: fields.runId, link: fields.link ?? '' };
}

interface RunRequest {
    readonly connectorId: string;
    readonly wait: WaitOptions;
    readonly noWait: boolean;
}

interface Outcome {
    run: Run | null;
    link: string;
}

function executionPreview(kind: ExecutionKind, published: number | null): { title: string; changes: readonly string[] } {
    const version: string = published === null ? 'publicada' : `${String(published)} (a publicada)`;
    return {
        title: `A versão ${version} ${EXECUTIONS[kind].what}`,
        changes: [
            'Grava no Nexo de verdade: não é ensaio.',
            'Tudo o que ela gravar no Nexo vai num conjunto que o desfazer leva de volta (`nexo connect undo <execução>`).',
            'O que ela mandar ao outro sistema não se desfaz.'
        ]
    };
}

async function openAndWait(
    context: CliContext,
    session: Session,
    path: string,
    request: RunRequest,
    outcome: Outcome
): Promise<ApiResponse> {
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'POST',
        path: `/v1/connect/connectors/${request.connectorId}/${path}`
    });
    await followRun(context, session, request, outcome, response.body);
    return outcome.run === null ? response : { status: response.status, body: outcome.run };
}

/** Espera a execução que o sim abriu, a não ser com `--no-wait`. */
async function followRun(context: CliContext, session: Session, request: RunRequest, outcome: Outcome, body: unknown): Promise<void> {
    const started: Rehearsal = opened(body);
    outcome.link = started.link;
    if (!request.noWait) {
        outcome.run = await waitForRun(context, session, { connectorId: request.connectorId, runId: started.runId }, request.wait);
    }
}

function reportOutcome(context: CliContext, outcome: Outcome, quiet: boolean, body: unknown): void {
    if (outcome.run === null) {
        printLine(context, `Execução ${opened(body).runId} começou: ${outcome.link}`);
        return;
    }
    printRun(context, outcome.run, { quiet });
    printLine(context, `Tela: ${outcome.link}`);
}

async function executeLocally(
    context: CliContext,
    session: Session,
    kind: ExecutionKind,
    request: RunRequest,
    outcome: Outcome,
    options: ExecuteOptions
): Promise<void> {
    const published: number | null = (await fetchConnector(context, session, request.connectorId)).connector.publishedSeq;
    await requestLocalChange(context, {
        preview: executionPreview(kind, published),
        command: `nexo connect ${kind}`,
        confirmed: options.confirm === true,
        yes: options.yes === true,
        json: options.json === true,
        apply: () => openAndWait(context, session, EXECUTIONS[kind].path, request, outcome),
        report: (body: unknown) => {
            reportOutcome(context, outcome, options.quiet === true, body);
        }
    });
}

export async function connectExecute(
    context: CliContext,
    kind: ExecutionKind,
    dir: string | undefined,
    options: ExecuteOptions,
    wait: WaitOptions = DEFAULT_WAIT
): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    const outcome: Outcome = { run: null, link: '' };
    const request: RunRequest = {
        connectorId,
        wait,
        noWait: options.wait === false
    };
    await changeByPerson(context, session, {
        ask: { change: EXECUTIONS[kind].change, connectorId },
        options,
        report: async (result: unknown): Promise<void> => {
            await followRun(context, session, request, outcome, result);
            reportOutcome(context, outcome, options.quiet === true, result);
        },
        afterwards: 'Depois do sim, acompanhe com `nexo connect runs` e `nexo connect run <execução>`.',
        legacy: () => executeLocally(context, session, kind, request, outcome, options)
    });
    if (outcome.run !== null && !runIsClean(outcome.run)) {
        throw new CliError(
            'A execução não terminou limpa.',
            EXIT_CODES.failure,
            'Leia o erro acima; `nexo connect undo` leva de volta o que ela gravou.'
        );
    }
}

function undoSummary(body: unknown): readonly string[] {
    const result: { records?: number; notice?: string | null } = typeof body === 'object' && body !== null ? body : {};
    return [`Registros desfeitos: ${String(result.records ?? 0)}.`, ...(typeof result.notice === 'string' ? [result.notice] : [])];
}

export async function connectUndo(context: CliContext, runId: string, dir: string | undefined, options: ExecuteOptions): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.undo, connectorId, runId },
        options,
        report: reportLines(context, undoSummary),
        legacy: () =>
            requestChange(context, session, {
                connectorId,
                path: `runs/${encodeURIComponent(runId)}/undo`,
                command: `nexo connect undo ${runId}`,
                summarize: undoSummary,
                confirm: typeof options.confirm === 'string' ? options.confirm : undefined,
                yes: options.yes === true,
                json: options.json === true
            })
    });
}
