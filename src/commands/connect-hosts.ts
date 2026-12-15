import { knownAppUrl } from '../config/environments.js';
import type { Session } from '../config/session.js';
import { printJson, printLine, printNotice, sessionOf } from '../context.js';
import type { CliContext } from '../context.js';
import { changeByPerson, reportLines } from '../connect/change-requests.js';
import { REQUESTED_CHANGES } from '../connect/change-requests.types.js';
import { STATE_FILE } from '../connect/project.js';
import { usageError } from '../errors.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fetchConnector } from './connect-files.js';
import type { ConnectorView } from './connect-files.js';
import { connectorIdOf } from './connect-runs.js';
import type { ConnectRunOptions } from './connect-runs.js';

/** O `GET` do conector traz `approvedHosts` dentro de `connector` e `pendingHosts` ao lado. */
export interface HostsState {
    readonly approved: readonly string[];
    readonly pending: readonly string[];
}

export function hostsOf(view: ConnectorView): HostsState {
    const approved: unknown = (view.connector as { approvedHosts?: unknown }).approvedHosts;
    return {
        approved: Array.isArray(approved) ? (approved as readonly string[]) : [],
        pending: Array.isArray(view.pendingHosts) ? view.pendingHosts : []
    };
}

/** A tela do conector aberta no ponto certo (`foco`, nexu-fe#1520), a partir do `link` que o Nexo devolve. */
export function screenLink(view: ConnectorView, focus: string): string {
    const url: URL = new URL(view.link);
    url.searchParams.set('foco', focus);
    return url.toString();
}

/** Abre a página no navegador; com a API de um ambiente que não conheço, só mostra o link. */
export async function openOrShow(context: CliContext, session: Session, url: string, what: string): Promise<void> {
    if (knownAppUrl(session.apiUrl) === null) {
        printNotice(context, `Não conheço o app do ambiente ${session.apiUrl}, então não abri o navegador.`);
        printNotice(context, `Abra ${what}: ${url}`);
        return;
    }
    const opened: boolean = await context.openUrl(url);
    printNotice(context, opened ? `Abri ${what} no navegador.` : `Abra ${what} no navegador:`);
    printNotice(context, opened ? `Se não abriu, use: ${url}` : url);
}

export async function hostsList(context: CliContext, dir: string | undefined, options: ConnectRunOptions): Promise<void> {
    const view: ConnectorView = await fetchConnector(context, sessionOf(context, options), connectorIdOf(options, dir));
    const hosts: HostsState = hostsOf(view);
    if (options.json === true) {
        printJson(context, { approvedHosts: hosts.approved, pendingHosts: hosts.pending });
        return;
    }
    printLine(context, `Aprovados: ${hosts.approved.join(', ') || 'nenhum'}.`);
    printLine(context, `Esperando o sim de uma pessoa: ${hosts.pending.join(', ') || 'nenhum'}.`);
    if (hosts.pending.length > 0) {
        printLine(context, 'Aprove com `nexo connect hosts approve`.');
    }
}

export type HostsApproveOptions = ConnectRunOptions;

/** Os argumentos são hosts; o último vira a pasta se for uma pasta de conector. */
function splitArguments(args: readonly string[]): { readonly hosts: readonly string[]; readonly dir: string | undefined } {
    const last: string | undefined = args.at(-1);
    if (last !== undefined && existsSync(join(last, STATE_FILE))) {
        return { hosts: args.slice(0, -1), dir: last };
    }
    return { hosts: args, dir: undefined };
}

function hostsToApprove(wanted: readonly string[], state: HostsState): readonly string[] {
    const approved: ReadonlySet<string> = new Set(state.approved);
    const pending: ReadonlySet<string> = new Set(state.pending);
    for (const host of wanted) {
        if (!pending.has(host) && !approved.has(host)) {
            throw usageError(
                `O host ${host} não está entre os que a versão em edição pede.`,
                `Os que esperam o sim: ${state.pending.join(', ') || 'nenhum'}. Suba a versão com \`nexo connect push\` se o host é novo.`
            );
        }
    }
    return (wanted.length === 0 ? state.pending : wanted).filter((host: string) => !approved.has(host));
}

export async function hostsApprove(context: CliContext, args: readonly string[], options: HostsApproveOptions): Promise<void> {
    const { hosts: wanted, dir } = splitArguments(args);
    const session: Session = sessionOf(context, options);
    const connectorId: string = connectorIdOf(options, dir);
    const view: ConnectorView = await fetchConnector(context, session, connectorId);
    const state: HostsState = hostsOf(view);
    const targets: readonly string[] = hostsToApprove(wanted, state);
    if (targets.length === 0) {
        if (options.json === true) {
            printJson(context, { approvedHosts: state.approved, pendingHosts: state.pending });
            return;
        }
        printLine(context, 'Nenhum host esperando o sim.');
        return;
    }
    printNotice(context, 'Confira os hosts. Cada um poderá receber chamadas do conector com os segredos dele.');
    await changeByPerson(context, session, {
        ask: { change: REQUESTED_CHANGES.approveHosts, connectorId, hosts: targets },
        options,
        previewOnly: options.wait === false,
        report: reportLines(context, () => [`Aprovados: ${targets.join(', ')}.`])
    });
}
