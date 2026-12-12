import { clientOf, printJson, printLine, sessionOf } from '../context.js';
import type { CliContext } from '../context.js';
import type { Session } from '../config/session.js';
import { CliError, usageError } from '../errors.js';
import { EXIT_CODES } from '../exit-codes.types.js';
import type { ApiResponse } from '../http/nexo-client.js';
import { changeByPerson } from '../connect/change-requests.js';
import { REQUESTED_CHANGES } from '../connect/change-requests.types.js';
import { requestLocalChange } from '../connect/changes.js';
import { projectDirectory, readFiles, readState, writeFiles, writeState } from '../connect/project.js';
import type { ConnectorFiles, ConnectorState } from '../connect/project.js';
import { describeVersion, isVersionDiff, isVersionFiles, isVersionList, sameFiles, filesDigest } from '../connect/versions.js';
import type { VersionFiles } from '../connect/versions.js';
import { fetchConnector } from './connect-files.js';
import type { ConnectorView } from './connect-files.js';
import { connectorIdOf } from './connect-runs.js';
import type { ConnectRunOptions } from './connect-runs.js';

export interface VersionOptions extends Omit<ConnectRunOptions, 'confirm'> {
    /** Em `restore` a confirmação é local (sem token). */
    readonly confirm?: boolean;
    readonly force?: boolean;
}

function base(connectorId: string): string {
    return `/v1/connect/connectors/${connectorId}`;
}

function seqOf(raw: string): number {
    const seq: number = Number(raw);
    if (!Number.isInteger(seq) || seq < 1) {
        throw usageError(`"${raw}" não é um número de versão.`, 'Veja as versões com `nexo connect versions`.');
    }
    return seq;
}

async function fetchVersion(context: CliContext, session: Session, connectorId: string, seq: number): Promise<VersionFiles> {
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'GET',
        path: `${base(connectorId)}/versions/${String(seq)}`
    });
    if (!isVersionFiles(response.body)) {
        throw new Error('Versão em formato inesperado.');
    }
    return response.body;
}

export async function connectVersions(context: CliContext, dir: string | undefined, options: VersionOptions): Promise<void> {
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    const response: ApiResponse = await clientOf(context, session).request({ method: 'GET', path: `${base(connectorId)}/versions` });
    if (!isVersionList(response.body)) {
        throw new Error('Lista de versões em formato inesperado.');
    }
    if (options.json === true) {
        printJson(context, response.body);
        return;
    }
    const view: ConnectorView['connector'] = (await fetchConnector(context, session, connectorId)).connector;
    for (const version of response.body) {
        printLine(context, describeVersion(version, { head: view.headSeq, published: view.publishedSeq }));
    }
}

interface DiffArguments {
    readonly from: number;
    readonly to: number | null;
    readonly dir: string | undefined;
}

/** `diff <de> [para] [pasta]`: o segundo argumento que não é número é a pasta. */
function diffArguments(from: string, second: string | undefined, third: string | undefined): DiffArguments {
    if (second !== undefined && !/^\d+$/.test(second) && third === undefined) {
        return { from: seqOf(from), to: null, dir: second };
    }
    return { from: seqOf(from), to: second === undefined ? null : seqOf(second), dir: third };
}

export async function connectDiff(
    context: CliContext,
    from: string,
    second: string | undefined,
    third: string | undefined,
    options: VersionOptions
): Promise<void> {
    const wanted: DiffArguments = diffArguments(from, second, third);
    const connectorId: string = connectorIdOf(options, wanted.dir);
    const session: Session = sessionOf(context, options);
    const to: number = wanted.to ?? (await fetchConnector(context, session, connectorId)).connector.headSeq;
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'GET',
        path: `${base(connectorId)}/versions/${String(to)}/diff?against=${String(wanted.from)}`
    });
    if (options.json === true) {
        printJson(context, response.body);
        return;
    }
    if (!isVersionDiff(response.body)) {
        throw new Error('Comparação em formato inesperado.');
    }
    if (response.body.same) {
        printLine(context, `A versão ${String(wanted.from)} e a ${String(to)} têm o mesmo código e o mesmo manifesto.`);
        return;
    }
    printLine(context, `Da versão ${String(wanted.from)} para a ${String(to)}:`);
    if (response.body.code !== '') {
        printLine(context, `--- código\n${response.body.code.trimEnd()}`);
    }
    if (response.body.manifest !== '') {
        printLine(context, `--- manifesto\n${response.body.manifest.trimEnd()}`);
    }
}

async function assertFolderUnchanged(
    context: CliContext,
    session: Session,
    connectorId: string,
    directory: string,
    state: ConnectorState
): Promise<void> {
    const local: ConnectorFiles = readFiles(directory);
    if (state.baseDigest !== undefined) {
        if (filesDigest(local) !== state.baseDigest) {
            throw changedFolder();
        }
        return;
    }
    const origin: VersionFiles | null = state.baseSeq === null ? null : await fetchVersion(context, session, connectorId, state.baseSeq);
    if (origin === null || !sameFiles(local, origin)) {
        throw changedFolder();
    }
}

function changedFolder(): CliError {
    return new CliError(
        'A pasta tem mudanças que não foram para o Nexo; restaurar as apagaria.',
        EXIT_CODES.failure,
        'Suba com `nexo connect push -m "..."`, ou use --force para descartá-las.'
    );
}

function restorePreview(target: VersionFiles, seq: number): { title: string; changes: readonly string[] } {
    return {
        title: `Voltar à versão ${String(seq)}${target.summary === null ? '' : `: ${target.summary}`}`,
        changes: [
            `Escrita em ${target.createdAt.slice(0, 16).replace('T', ' ')} (${target.origin}).`,
            'O Nexo guarda isto como uma versão nova, em edição; o que está publicado não muda.',
            'connector.ts e manifest.json desta pasta são reescritos com ela.'
        ]
    };
}

interface Folder {
    readonly connectorId: string;
    readonly directory: string;
    readonly state: ConnectorState;
}

async function applyRestore(context: CliContext, session: Session, where: Folder, target: VersionFiles): Promise<ApiResponse> {
    const response: ApiResponse = await clientOf(context, session).request({
        method: 'POST',
        path: `${base(where.connectorId)}/versions/${String(target.seq)}/restore`
    });
    rewriteFolder(where, target, response.body);
    return response;
}

/** A pasta passa a ser a versão restaurada, que o Nexo guardou com um número novo. */
function rewriteFolder(where: Folder, target: VersionFiles, restored: unknown): void {
    const created: number = (restored as { seq?: number }).seq ?? target.seq;
    writeFiles(where.directory, { code: target.code, manifest: target.manifest });
    writeState(where.directory, {
        ...where.state,
        connectorId: where.connectorId,
        baseSeq: created,
        baseDigest: filesDigest({ code: target.code, manifest: target.manifest })
    });
}

function reportRestored(context: CliContext, seq: number, body: unknown): void {
    const created: number | undefined = (body as { seq?: number }).seq;
    printLine(
        context,
        `A versão ${String(seq)} voltou como a versão ${String(created ?? '?')}, em edição. Ensaie com \`nexo connect rehearse\` e publique.`
    );
}

async function restoreLocally(
    context: CliContext,
    session: Session,
    where: Folder,
    target: VersionFiles,
    options: VersionOptions
): Promise<void> {
    await requestLocalChange(context, {
        preview: restorePreview(target, target.seq),
        command: `nexo connect restore ${String(target.seq)}`,
        confirmed: options.confirm === true,
        yes: options.yes === true,
        json: options.json === true,
        apply: () => applyRestore(context, session, where, target),
        report: (body: unknown) => {
            reportRestored(context, target.seq, body);
        }
    });
}

export async function connectRestore(
    context: CliContext,
    seqText: string,
    dir: string | undefined,
    options: VersionOptions
): Promise<void> {
    const seq: number = seqOf(seqText);
    const directory: string = projectDirectory(dir);
    const state: ConnectorState = readState(directory);
    const connectorId: string = connectorIdOf(options, dir);
    const session: Session = sessionOf(context, options);
    if (options.force !== true) {
        await assertFolderUnchanged(context, session, connectorId, directory, state);
    }
    const target: VersionFiles = await fetchVersion(context, session, connectorId, seq);
    const where: Folder = { connectorId, directory, state };
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.restore, connectorId, seq },
        options,
        report: (result: unknown): void => {
            rewriteFolder(where, target, result);
            reportRestored(context, seq, result);
        },
        afterwards: `Esta pasta não mudou. Depois do sim, baixe a versão restaurada com \`nexo connect pull ${connectorId} <pasta nova>\`.`,
        legacy: () => restoreLocally(context, session, where, target, options)
    });
}
