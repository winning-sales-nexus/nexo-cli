import { clientOf, printJson, printLine, sessionOf } from '../context.js';
import type { CliContext, GlobalOptions } from '../context.js';
import type { Session } from '../config/session.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { readAll, readSecret } from '../input/read-input.js';
import { changeByPerson, reportLines } from '../connect/change-requests.js';
import { REQUESTED_CHANGES } from '../connect/change-requests.types.js';
import { requestChange } from '../connect/changes.js';
import type { ChangeKind } from '../connect/changes.types.js';
import { readArgs, readWebhookCall } from '../connect/operation-args.js';
import { projectDirectory, readState, writeState } from '../connect/project.js';
import type { ConnectorState } from '../connect/project.js';
import { companyTimeZone, formatNextRun, hasNextRun } from '../connect/schedule.js';
import type { ScheduleFields } from '../connect/schedule.js';
import { fetchConnector } from './connect-files.js';
import { DEFAULT_WAIT, fetchRun, printRun, runIsClean, waitForRun } from '../connect/runs.js';
import type { Run, WaitOptions } from '../connect/runs.js';

export interface ConnectRunOptions extends GlobalOptions {
    readonly connector?: string;
    readonly full?: boolean;
    readonly wait?: boolean;
    readonly confirm?: string;
    readonly yes?: boolean;
    readonly stdin?: boolean;
    readonly category?: string;
    readonly operation?: string;
    readonly args?: string;
    readonly quiet?: boolean;
    readonly description?: string;
    readonly input?: string;
    readonly discardExample?: boolean;
}

export interface Rehearsal {
    readonly runId: string;
    readonly link: string;
}

export function connectorIdOf(options: Pick<ConnectRunOptions, 'connector'>, dir: string | undefined): string {
    if (options.connector !== undefined) {
        return options.connector;
    }
    const state: ConnectorState = readState(projectDirectory(dir));
    if (state.connectorId === null) {
        throw usageError('Este conector ainda não foi enviado ao Nexo.', 'Suba com `nexo connect push -m "primeira versão"`.');
    }
    return state.connectorId;
}

export function reportRehearsal(context: CliContext, run: Run, rehearsal: Rehearsal, options: ConnectRunOptions): void {
    if (options.json === true) {
        printJson(context, run);
        return;
    }
    printRun(context, run, { quiet: options.quiet === true });
    printLine(context, `Tela: ${rehearsal.link}`);
}

function rehearsalBody(options: ConnectRunOptions): Record<string, unknown> {
    if (options.args !== undefined && options.operation === undefined) {
        throw usageError('--args vai com --operation.', 'Diga qual operação do manifesto ensaiar: --operation <chave>.');
    }
    if (options.input !== undefined && options.operation !== undefined) {
        throw usageError('--input não vai com --operation.', 'A chamada de exemplo é do gatilho webhook; a operação tem os seus --args.');
    }
    return {
        scope: options.full === true ? 'full' : 'sample',
        ...(options.operation === undefined ? {} : { operation: options.operation }),
        ...(options.args === undefined ? {} : { args: readArgs(options.args) }),
        ...(options.input === undefined ? {} : { webhook: readWebhookCall(options.input) })
    };
}

/** O exemplo que o último ensaio limpo da operação deixou (argumentos e um corte da resposta): sai depois do sim de uma pessoa. */
async function discardExample(context: CliContext, dir: string | undefined, options: ConnectRunOptions): Promise<void> {
    const operation: string | undefined = options.operation;
    if (operation === undefined) {
        throw usageError('--discard-example vai com --operation.', 'Diga de qual operação é o exemplo: --operation <chave>.');
    }
    if (options.args !== undefined || options.input !== undefined || options.full === true) {
        throw usageError('--discard-example não ensaia: use só com --operation.');
    }
    await changeByPerson(context, sessionOf(context, options), {
        ask: { change: REQUESTED_CHANGES.discardExample, connectorId: connectorIdOf(options, dir), operation },
        options,
        legacy: () => {
            throw new CliError(
                'O Nexo desta conexão ainda não aceita descartar o exemplo pela CLI.',
                EXIT_CODES.failure,
                'Nada foi pedido. O próximo ensaio limpo da operação troca o exemplo.'
            );
        }
    });
}

export async function connectRehearse(
    context: CliContext,
    dir: string | undefined,
    options: ConnectRunOptions,
    wait: WaitOptions = DEFAULT_WAIT
): Promise<void> {
    if (options.discardExample === true) {
        await discardExample(context, dir, options);
        return;
    }
    const body: Record<string, unknown> = rehearsalBody(options);
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'POST',
        path: `/v1/connect/connectors/${connectorId}/rehearsals`,
        body
    });
    const rehearsal: Rehearsal = response.body as Rehearsal;
    if (options.wait === false) {
        printLine(context, `Ensaio ${rehearsal.runId} começou: ${rehearsal.link}`);
        return;
    }
    const run: Run = await waitForRun(context, session, { connectorId, runId: rehearsal.runId }, wait);
    reportRehearsal(context, run, rehearsal, options);
    if (!runIsClean(run)) {
        throw new CliError(
            'O ensaio não passou limpo.',
            EXIT_CODES.failure,
            'Leia o erro acima, corrija, suba outra versão e ensaie de novo.'
        );
    }
}

export async function connectRun(context: CliContext, runId: string, dir: string | undefined, options: ConnectRunOptions): Promise<void> {
    const run: Run = await fetchRun(context, sessionOf(context, options), connectorIdOf(options, dir), runId);
    if (options.json === true) {
        printJson(context, run);
        return;
    }
    printRun(context, run, { quiet: options.quiet === true });
}

export async function connectRuns(context: CliContext, dir: string | undefined, options: ConnectRunOptions): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({
        method: 'GET',
        path: `/v1/connect/connectors/${connectorId}/runs`
    });
    const runs: readonly Run[] = (response.body as { runs?: Run[] }).runs ?? [];
    if (options.json === true) {
        printJson(context, response.body);
        return;
    }
    for (const run of runs) {
        const started: string = (run as Run & { startedAt?: string }).startedAt ?? '';
        printLine(context, `${run.id}  ${run.status.padEnd(9)} ${run.mode === 'dry_run' ? 'ensaio' : 'ao vivo'}  ${started}`);
    }
}

export async function connectChange(
    context: CliContext,
    kind: ChangeKind,
    dir: string | undefined,
    options: ConnectRunOptions
): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES[kind], connectorId },
        options,
        legacy: () =>
            requestChange(context, session, {
                connectorId,
                path: kind,
                command: `nexo connect ${kind}`,
                confirm: options.confirm,
                yes: options.yes === true,
                json: options.json === true
            })
    });
}

export async function secretValue(context: CliContext, name: string, options: Pick<ConnectRunOptions, 'stdin'>): Promise<string> {
    if (options.stdin === true) {
        return (await readAll(context.stdin)).replace(/\r?\n$/, '');
    }
    if (context.stdin.isTTY !== true) {
        throw usageError(
            'O valor de um segredo só é digitado por uma pessoa, num terminal.',
            'Rode o comando você mesmo; num script, use --stdin.'
        );
    }
    return readSecret(context.stdin, context.stderr, `Valor de ${name} (não aparece na tela): `);
}

export async function connectSecretSet(
    context: CliContext,
    name: string,
    dir: string | undefined,
    options: ConnectRunOptions
): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const value: string = await secretValue(context, name, options);
    if (value === '') {
        throw usageError('O valor veio vazio; nada foi salvo.');
    }
    await clientOf(context, sessionOf(context, options)).request({
        method: 'PUT',
        path: `/v1/connect/connectors/${connectorId}/secrets/${encodeURIComponent(name)}`,
        body: { value }
    });
    printLine(context, `Segredo ${name} salvo. O valor não volta pela API.`);
}

export async function connectSystems(context: CliContext, options: ConnectRunOptions): Promise<void> {
    const response: ApiResponse = await clientOf(context, sessionOf(context, options)).request({
        method: 'GET',
        path: '/v1/connect/systems'
    });
    const rows: readonly { slug: string; name: string; category: string; runsOn: string }[] = Array.isArray(response.body)
        ? response.body
        : [];
    const shown: readonly { slug: string; name: string; category: string; runsOn: string }[] =
        options.category === undefined ? rows : rows.filter((row) => row.category === options.category);
    if (options.json === true) {
        printJson(context, shown);
        return;
    }
    for (const row of shown) {
        printLine(context, `${row.slug.padEnd(22)} ${row.name.padEnd(28)} ${row.category.padEnd(10)} ${row.runsOn}`);
    }
}

export async function connectList(context: CliContext, options: ConnectRunOptions): Promise<void> {
    const session: Session = sessionOf(context, options);
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'GET',
        path: '/v1/connect/connectors'
    });
    const rows: readonly (ScheduleFields & { id: string; name: string; status: string; headSeq: number; publishedSeq: number | null })[] =
        Array.isArray(response.body) ? response.body : [];
    if (options.json === true) {
        printJson(context, rows);
        return;
    }
    const zone: string = hasNextRun(rows) ? await companyTimeZone(context, session) : 'UTC';
    for (const row of rows) {
        const next: string = typeof row.nextRunAt === 'string' ? formatNextRun(row.nextRunAt, zone) : '-';
        printLine(
            context,
            `${row.id}  ${row.status.padEnd(8)} v${String(row.headSeq)} (publicada ${row.publishedSeq === null ? '-' : String(row.publishedSeq)})  próxima ${next.padEnd(11)}  ${row.name}`
        );
    }
}

interface Rename {
    readonly connectorId: string;
    readonly fields: Readonly<Record<string, string>>;
    /** Guarda o nome novo na pasta do conector. */
    readonly keep: () => void;
    readonly report: (result: unknown) => void;
}

const FOLDER_KEEPS_NAME: string =
    'O nome guardado nesta pasta não mudou: depois de confirmar o pedido, rode `nexo connect pull` para trazer o novo.';

function reportRename(context: CliContext, before: string, after: string, description: string | undefined): void {
    printLine(context, `Nome: "${before}" -> "${after}".`);
    if (description !== undefined) {
        printLine(context, description === '' ? 'Descrição apagada.' : 'Descrição mudada.');
    }
}

function keepNameLocally(dir: string | undefined, options: ConnectRunOptions, name: string): void {
    if (options.connector === undefined) {
        const directory: string = projectDirectory(dir);
        writeState(directory, { ...readState(directory), name });
    }
}

export async function connectRename(context: CliContext, name: string, dir: string | undefined, options: ConnectRunOptions): Promise<void> {
    const newName: string = name.trim();
    if (newName === '') {
        throw usageError('Diga o nome novo do conector.', 'Use `nexo connect rename "<nome>"`.');
    }
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    const before: string = (await fetchConnector(context, session, connectorId)).connector.name;
    const change: Rename = {
        connectorId,
        fields: { name: newName, ...(options.description === undefined ? {} : { description: options.description }) },
        keep: () => {
            keepNameLocally(dir, options, newName);
        },
        report: (result: unknown) => {
            reportRename(context, before, (result as { name?: string } | null)?.name ?? newName, options.description);
        }
    };
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.rename, connectorId, ...change.fields },
        options,
        report: (result: unknown) => {
            change.keep();
            change.report(result);
        },
        ...(options.connector === undefined ? { afterwards: FOLDER_KEEPS_NAME } : {}),
        legacy: () => renameNow(context, session, change, options)
    });
}

/** Contra uma API sem a rota de pedidos: muda o nome na hora. */
async function renameNow(context: CliContext, session: Session, change: Rename, options: ConnectRunOptions): Promise<void> {
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'PATCH',
        path: `/v1/connect/connectors/${change.connectorId}`,
        body: change.fields
    });
    change.keep();
    if (options.json === true) {
        printJson(context, response.body);
        return;
    }
    change.report(response.body);
}

function deleted(): readonly string[] {
    return ['Conector apagado, sem volta. A pasta local continua no disco: apague você, se quiser.'];
}

export async function connectDelete(context: CliContext, dir: string | undefined, options: ConnectRunOptions): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.delete, connectorId },
        options,
        report: reportLines(context, deleted),
        legacy: () => deleteWithToken(context, session, connectorId, options)
    });
}

async function deleteWithToken(context: CliContext, session: Session, connectorId: string, options: ConnectRunOptions): Promise<void> {
    await requestChange(context, session, {
        connectorId,
        path: 'delete',
        applyAs: { method: 'DELETE', path: '' },
        command: 'nexo connect delete',
        ...(options.confirm === undefined && options.json !== true
            ? { typeToConfirm: (await fetchConnector(context, session, connectorId)).connector.name }
            : {}),
        summarize: deleted,
        confirm: options.confirm,
        yes: false,
        json: options.json === true
    });
}
